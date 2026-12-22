import { Transaction } from '@bsv/sdk';
import { DATA_SOURCE, FETCH_TIMEOUT_MS, KALLUBI_API_BASE, MAX_CONCURRENT_REQUESTS, RATE_BACKOFF_MS, RATE_RETRY_AFTER_MAX_MS, WOC_BULK_MAX, WOC_MIN_INTERVAL_MS } from '../config/wallet';
import { fetchPrices } from './fiat';
import { applyPendingToUtxos, pendingForAddresses } from './pending';
import { classifyTx } from './historyCalc';
import { FEATURES } from '../config/features';
import { dataApiBase, getNetwork } from './network';
import { getSyncStatus, sendRawViaNode } from './node';
import { formatBsvDisplay } from './bsvAmount';
import { assertNoRedirect, readJsonCapped, readTextCapped } from './httpSafe';

export type HistoryItem = {
  txid: string;
  height: number;
  /** Eingang: erhalten · Ausgang: an andere gesendet (ohne Gebühr, ohne Wechselgeld) */
  valueSats?: number;
  direction?: 'in' | 'out' | 'self' | 'unknown';
  time?: number;
  /** r2: Netzgebühr getrennt (nur wenn alle Eingänge bekannt) */
  feeSats?: number;
  changeSats?: number;
  /** r2: gerade aus dieser App gesendet, Server kennt sie noch nicht */
  local?: boolean;
};

export type Utxo = {
  tx_hash: string;
  tx_pos: number;
  value: number;
  height?: number;
  isSpentInMempoolTx?: boolean;
  status?: string;
};

type ChainConfig = {
  provider: 'whatsonchain' | 'kallubi';
  kallubiBaseUrl: string;
};

export const chainConfig: ChainConfig = {
  provider: DATA_SOURCE === 'kallubi' ? 'kallubi' : 'whatsonchain',
  kallubiBaseUrl: KALLUBI_API_BASE,
};

/** Erlaubt sind nur die eigenen Server unter *.kallubi-bsv-explorer.de (https). */
export function isAllowedKallubiUrl(url: string): boolean {
  return /^https:\/\/([a-z0-9-]+\.)*kallubi-bsv-explorer\.de(\/|$)/i.test(url);
}

/** Datendienst-Adresse für das AKTIVE Netz (Mainnet oder Testnet). */
function wocBase() {
  return dataApiBase(getNetwork());
}

function kallubiEnabled(): boolean {
  return chainConfig.provider === 'kallubi' && isAllowedKallubiUrl(chainConfig.kallubiBaseUrl) && getNetwork() === 'main';
}
export function kallubiV1(): string {
  if (!isAllowedKallubiUrl(chainConfig.kallubiBaseUrl)) throw new Error('Kallubi-Server-URL nicht erlaubt');
  return chainConfig.kallubiBaseUrl.replace(/\/$/, '') + '/v1/bsv/main';
}
/**
 * Vorschlag schneller Rückfall: nach NODE_BREAKER_FAILS Fehlern des eigenen Node in Folge geht jede Lese-Anfrage
 * NODE_BREAKER_OPEN_MS lang direkt an die Ersatzquelle (kein erneutes Warten auf den Node). Senden ist nicht betroffen.
 */
export const NODE_BREAKER_FAILS = 2;
export const NODE_BREAKER_OPEN_MS = 60_000;
const nodeBreaker = { fails: 0, openUntil: 0 };
export function resetNodeBreaker() { nodeBreaker.fails = 0; nodeBreaker.openUntil = 0; }
export function nodeBreakerOpen(now = Date.now()): boolean { return now < nodeBreaker.openUntil; }
async function withFallback<T>(primary: () => Promise<T>, fallback: () => Promise<T>): Promise<T> {
  if (!kallubiEnabled()) return fallback();
  if (nodeBreakerOpen()) return fallback();
  try {
    const r = await primary();
    nodeBreaker.fails = 0;
    return r;
  } catch {
    if (++nodeBreaker.fails >= NODE_BREAKER_FAILS) { nodeBreaker.openUntil = Date.now() + NODE_BREAKER_OPEN_MS; nodeBreaker.fails = 0; }
    return fallback();
  }
}

/** Vorschlag: Zeitlimit für Lese-Anfragen an den eigenen Node */
export const NODE_READ_TIMEOUT_MS = 6_000;

/** Mehr als 21 Mio. BSV kann es nicht geben – alles darüber ist eine gefälschte/kaputte Serverantwort. */
export const MAX_SATS = 21_000_000 * 1e8;

const ADDRESS_RE = /^[1-9A-HJ-NP-Za-km-z]{25,35}$/;
const TXID_RE = /^[0-9a-fA-F]{64}$/;

export function isPlausibleAddress(a: string): boolean {
  return typeof a === 'string' && ADDRESS_RE.test(a);
}

function assertAddress(a: string) {
  if (!isPlausibleAddress(a)) throw new Error('Ungültige Adresse');
}
function assertTxid(t: string) {
  if (typeof t !== 'string' || !TXID_RE.test(t)) throw new Error('Ungültige txid');
}

/* ------------------------------------------------------------------ */
/* Netzwerk-Helfer: Timeout + max. 3 gleichzeitige Anfragen            */
/* ------------------------------------------------------------------ */

let active = 0;
const waiting: (() => void)[] = [];
async function acquire() {
  if (active < MAX_CONCURRENT_REQUESTS) {
    active++;
    return;
  }
  await new Promise<void>((resolve) => waiting.push(resolve));
  active++;
}
function release() {
  active--;
  const next = waiting.shift();
  if (next) next();
}

/*
 * Nachtrag 9 (gleich wie Desktop wallet-chain.cjs): alle Anfragen an den Datendienst laufen durch EINEN Takt (WOC_MIN_INTERVAL_MS Abstand,
 * unter dem Free-Tier-Limit 3/s). Bei HTTP 429 wird Retry-After befolgt (sonst 1/2/4/8 s) und der Takt pausiert für ALLE Anfragen.
 * Vorher: einmal 1,2 s warten, dann Fehler → „Saldo unbekannt“.
 */
const woc429 = { nextAt: 0, pauseUntil: 0 };
export const _woc429 = woc429;
function isWocUrl(url: string): boolean {
  return /^https:\/\/api\.whatsonchain\.com\//.test(String(url));
}
/*
 * 1.0.5 fix: own Kallubi API allows per IP 60 requests at once, then about 2 per second. All own-node requests share one bucket
 * (KALLUBI_BURST, refill KALLUBI_PER_SEC) and a 429 pauses ALL of them together (no retry storm). Bulk routes: 20 addresses per request.
 */
export const KALLUBI_BURST = 55;
export const KALLUBI_PER_SEC = 2.4;
export const KALLUBI_BULK_MAX = 20;
const KALLUBI_BULK_RETRY_MS = 10 * 60 * 1000;
const own429 = { tokens: KALLUBI_BURST, at: Date.now(), pauseUntil: 0 };
export const _own429 = own429;
export const _bulkState = { offUntil: 0 };
function isOwnUrl(url: string): boolean {
  const b = String(chainConfig.kallubiBaseUrl || '').replace(/\/$/, '');
  return !!b && url.indexOf(b + '/') === 0;
}
async function ownSlot(): Promise<void> {
  for (;;) {
    const now = Date.now();
    own429.tokens = Math.min(KALLUBI_BURST, own429.tokens + ((now - own429.at) * KALLUBI_PER_SEC) / 1000);
    own429.at = now;
    if (own429.pauseUntil > now) { await new Promise((r) => setTimeout(r, own429.pauseUntil - now)); continue; }
    if (own429.tokens >= 1) { own429.tokens -= 1; return; }
    await new Promise((r) => setTimeout(r, Math.ceil(((1 - own429.tokens) * 1000) / KALLUBI_PER_SEC)));
  }
}
async function wocSlot(): Promise<void> {
  for (;;) {
    const now = Date.now();
    const at = Math.max(woc429.nextAt, woc429.pauseUntil);
    if (at <= now) { woc429.nextAt = now + WOC_MIN_INTERVAL_MS; return; }
    await new Promise((r) => setTimeout(r, at - now));
  }
}
/** Retry-After lesen (Sekunden oder HTTP-Datum) → Millisekunden, begrenzt auf 0,5…30 s; null wenn fehlt/ungültig. Gleich wie Desktop. */
export function retryAfterMs(res: { headers?: { get?: (k: string) => string | null } } | null | undefined, now = Date.now()): number | null {
  let v: string | null | undefined = null;
  try { v = res?.headers?.get?.('retry-after'); } catch { v = null; }
  if (v == null || v === '') return null;
  const s = String(v).trim();
  let ms: number | null = null;
  if (/^\d{1,6}(\.\d+)?$/.test(s)) ms = Math.round(Number(s) * 1000);
  else { const d = Date.parse(s); if (Number.isFinite(d)) ms = d - now; }
  if (ms == null || !Number.isFinite(ms)) return null;
  return Math.min(Math.max(ms, 500), RATE_RETRY_AFTER_MAX_MS);
}

/** fetch mit Abbruch nach FETCH_TIMEOUT_MS (Standard 15 s) je Versuch; Datendienst-Takt + 429-Backoff (Nachtrag 9). */
export async function fetchWithTimeout(
  url: string,
  init: RequestInit = {},
  timeoutMs?: number
): Promise<Response> {
  const paced = isWocUrl(url);
  const own = !paced && isOwnUrl(url);
  // Vorschlag: Lese-Anfragen an den eigenen Node kürzer (Ersatzquelle übernimmt schneller); Senden (POST) und Ersatzquelle unverändert 15 s
  if (timeoutMs == null) timeoutMs = own && String(init.method ?? 'GET').toUpperCase() === 'GET' ? NODE_READ_TIMEOUT_MS : FETCH_TIMEOUT_MS;
  await acquire();
  try {
    for (let attempt = 0; ; attempt++) {
      if (paced) await wocSlot();
      if (own) await ownSlot();
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), timeoutMs);
      let res: Response;
      try {
        // RC2 (M5): keine Umleitungen (gleich wie Desktop fetchText). React Native kennt `redirect` nicht → zusätzlich End-Adresse prüfen.
        res = await fetch(url, { ...init, signal: ctrl.signal, redirect: 'error' as any });
        assertNoRedirect(url, res);
      } catch (e) {
        if ((e as any)?.name === 'AbortError') throw new Error('Zeitüberschreitung bei der Netzwerkanfrage');
        throw e;
      } finally {
        clearTimeout(timer);
      }
      if (res.status === 429 && attempt < RATE_BACKOFF_MS.length) {
        const ra = retryAfterMs(res as any);
        const wait = ra != null ? ra : (RATE_BACKOFF_MS[attempt] as number) + (Date.now() % 250); // kleine Streuung ohne Zufallszahl (Sicherheitsprüfung)
        if (paced) woc429.pauseUntil = Math.max(woc429.pauseUntil, Date.now() + wait);
        if (own) { own429.pauseUntil = Math.max(own429.pauseUntil, Date.now() + wait); own429.tokens = 0; }
        await new Promise((r) => setTimeout(r, wait));
        continue;
      }
      return res;
    }
  } finally {
    release();
  }
}

/** r2: Kontostand/UTXOs/Verlauf nie aus einem Zwischenspeicher lesen (alter Saldo nach Senden). */
const NO_CACHE: RequestInit =
  typeof document !== 'undefined'
    ? { cache: 'no-store' } // im Browser keine Extra-Header (sonst CORS-Vorabfrage)
    : { cache: 'no-store', headers: { 'Cache-Control': 'no-cache', Pragma: 'no-cache' } };

/** r4: Auch das LESEN des Antwort-Textes begrenzen (ein Server, der Kopfzeilen schickt und dann hängt, blockiert sonst endlos). */
export function withReadTimeout<T>(p: Promise<T>, ms = FETCH_TIMEOUT_MS): Promise<T> {
  let t: ReturnType<typeof setTimeout>;
  const timeout = new Promise<never>((_, rej) => { t = setTimeout(() => rej(new Error('Zeitüberschreitung bei der Netzwerkanfrage')), ms); });
  return Promise.race([p, timeout]).finally(() => clearTimeout(t));
}

async function getJson(url: string): Promise<any> {
  const res = await fetchWithTimeout(url, NO_CACHE);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return withReadTimeout(readJsonCapped(res)); // RC2 (M5): höchstens 8 MB (gleich wie Desktop)
}

async function postJson(url: string, body: unknown): Promise<any> {
  const res = await fetchWithTimeout(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) { const err: any = new Error(`HTTP ${res.status}`); err.status = res.status; throw err; }
  return withReadTimeout(readJsonCapped(res));
}

function chunks<T>(arr: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

/** Bearbeitet Elemente mit höchstens `limit` gleichzeitig. */
export async function mapLimit<T, R>(items: T[], limit: number, fn: (x: T, i: number) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i], i);
    }
  });
  await Promise.all(workers);
  return out;
}

/* ------------------------------------------------------------------ */

export function formatBsv(sats: number, lang: string = 'EN'): string {
  return formatBsvDisplay(sats, lang);
}

export function formatUsd(sats: number, price: number): string {
  return ((sats / 1e8) * price).toFixed(4);
}

/** Kurs ist nur Anzeige – bei Fehler null ("unbekannt"). */
export async function fetchBsvUsdPrice(): Promise<number | null> {
  const p = await fetchPrices();
  return p && p.USD > 0 ? p.USD : null;
}

/**
 * r4 (Runde 3): ganze Satoshis im möglichen Bereich – NaN, Brüche, Unsinnsgrößen = Serverantwort unplausibel.
 * RC2 (M3, 1.12.2026): NUR eine echte JSON-Zahl. null / fehlendes Feld (vorher 0), true (vorher 1), Text („100“, „1e5“, „0x10“), [5]
 * = unplausibel → „Saldo unbekannt“ statt eines falschen Werts. Gleich wie Desktop wallet-chain.cjs num().
 */
export function num(v: unknown): number {
  if (typeof v !== 'number' || !Number.isFinite(v) || !Number.isSafeInteger(v) || Math.abs(v) > MAX_SATS) throw new Error('Unerwartete Antwort vom Server');
  return v;
}
/** RC2 (M3): Wert eintragen; steht dieselbe Adresse schon mit ANDEREM Wert drin → widersprüchliche Antwort. Gleich wie Desktop setOnce. */
function setOnce(map: Map<string, number>, key: string, value: number): void {
  if (map.has(key) && map.get(key) !== value) throw new Error('Unerwartete Antwort vom Server');
  map.set(key, value);
}
/** RC2 (M3): bestätigter / unbestätigter Saldo aus einem Bulk-Eintrag – gleiche Feldregel wie Desktop pickBal. */
export function pickBal(e: any, field: 'confirmed' | 'unconfirmed'): unknown {
  if (e[field] !== undefined) return e[field];
  if (e.balance && typeof e.balance === 'object') return e.balance[field];
  return e.balance;
}

function satsStrict(v: unknown): number {
  const n = num(v);
  if (n < 0) throw new Error('Unerwartete Antwort vom Server');
  return n;
}

/** Balance der Explorer-API: { confirmed, unconfirmed, utxos }. */
export function parseKallubiBalance(data: any): { confirmed: number; unconfirmed: number; total: number } {
  if (!data || typeof data !== 'object' || Array.isArray(data) || data.error) throw new Error(data?.error ? String(data.error) : 'Unerwartete Antwort vom Server');
  const confirmed = satsStrict(data.confirmed);
  const unconfirmed = num(data.unconfirmed);
  const total = confirmed + unconfirmed;
  if (!Number.isSafeInteger(total) || total < 0 || total > MAX_SATS) throw new Error('Unerwartete Antwort vom Server');
  return { confirmed, unconfirmed, total };
}

/** Unspent der Explorer-API: { unspent: [{txid,vout,value,height,spentInMempool}], truncated }. */
export function parseKallubiUnspent(data: any): { utxos: Utxo[] } {
  if (!data || typeof data !== 'object' || data.error) throw new Error(data?.error ? String(data.error) : 'Unerwartete UTXO-Antwort vom Server');
  if (!Array.isArray(data.unspent)) throw new Error('Unerwartete UTXO-Antwort vom Server');
  if (data.truncated === true) throw new Error('Zu viele UTXOs (Liste unvollständig)');
  return parseUnspentResponse(data.unspent.map((u: any) => ({
    tx_hash: u?.txid || u?.tx_hash || '',
    tx_pos: u?.vout != null ? u.vout : u?.tx_pos,
    value: u?.value,
    height: u?.height,
    isSpentInMempoolTx: u?.spentInMempool === true || u?.isSpentInMempoolTx === true,
  })));
}

/** Verlauf der Explorer-API: { unconfirmed, confirmed, next }. */
export function parseKallubiHistory(data: any): { items: { txid: string; height: number; time?: number }[]; next: string | null } {
  if (!data || typeof data !== 'object' || Array.isArray(data) || data.error) throw new Error(data?.error ? String(data.error) : 'Unerwartete Verlaufs-Antwort vom Server');
  const out: { txid: string; height: number; time?: number }[] = [];
  const seen = new Set<string>();
  for (const list of [data.unconfirmed, data.confirmed]) {
    if (list == null) continue;
    if (!Array.isArray(list)) throw new Error('Unerwartete Verlaufs-Antwort vom Server');
    for (const h of list) {
      const txid = String(h?.tx_hash ?? h?.txid ?? '').toLowerCase();
      if (!TXID_RE.test(txid) || seen.has(txid)) continue;
      seen.add(txid);
      out.push({ txid, height: Number(h?.height ?? 0) || 0, time: Number(h?.time ?? 0) || undefined });
    }
  }
  const next = typeof data.next === 'string' && /^\d{1,9}:[0-9a-f]{64}:\d{1,9}$/.test(data.next) ? data.next : null;
  return { items: out, next };
}

async function getText(url: string): Promise<string> {
  const res = await fetchWithTimeout(url, NO_CACHE);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await withReadTimeout(readTextCapped(res))).trim();
}

export async function rawTxFromOwnNode(txid: string): Promise<string> {
  assertTxid(txid);
  const text = (await getText(`${kallubiV1()}/tx/${txid.toLowerCase()}/hex`)).replace(/^"|"$/g, '');
  if (!/^[0-9a-fA-F]+$/.test(text) || text.length < 20) throw new Error('Quell-Transaktion nicht gefunden: ' + txid.slice(0, 12) + '…');
  return text;
}

function isUnclearNodeBroadcast(e: unknown): boolean {
  const m = String((e as any)?.message || e || '');
  if (/fremde txid|passt nicht/i.test(m)) return false;
  return /Antwort unklar|HTTP \d+|Zeitüberschreitung|Netzwerk/i.test(m);
}

/**
 * Guthaben (bestätigt + unbestätigt) einer Adresse.
 * WIRFT bei jedem Fehler – niemals stillschweigend 0 (UI zeigt dann "Saldo unbekannt").
 */
export async function fetchAddressBalanceSats(address: string): Promise<number> {
  assertAddress(address);
  const m = await fetchBalancesBulk([address]);
  const v = m.get(address);
  if (v == null) throw new Error('Saldo unbekannt');
  return v;
}

/** Guthaben für viele Adressen (je 20 pro Anfrage). Wirft bei Fehler. */
async function fetchBalancesBulkWoc(addresses: string[]): Promise<Map<string, number>> {
  addresses.forEach(assertAddress);
  const result = new Map<string, number>();
  const groups = chunks([...new Set(addresses)], WOC_BULK_MAX);
  await mapLimit(groups, MAX_CONCURRENT_REQUESTS, async (group) => {
    const [conf, unconf] = await Promise.all([
      postJson(`${wocBase()}/addresses/confirmed/balance`, { addresses: group }),
      postJson(`${wocBase()}/addresses/unconfirmed/balance`, { addresses: group }),
    ]);
    if (!Array.isArray(conf) || !Array.isArray(unconf)) throw new Error('Unerwartete Antwort vom Server');
    const c = new Map<string, number>();
    for (const e of conf) {
      if (!e || typeof e !== 'object' || e.error) throw new Error(String(e?.error || 'Saldo unbekannt'));
      setOnce(c, String(e.address), num(pickBal(e, 'confirmed')));
    }
    const u = new Map<string, number>();
    for (const e of unconf) {
      if (!e || typeof e !== 'object' || e.error) throw new Error(String(e?.error || 'Saldo unbekannt'));
      setOnce(u, String(e.address), num(pickBal(e, 'unconfirmed')));
    }
    for (const a of group) {
      if (!c.has(a) || !u.has(a)) throw new Error('Saldo unbekannt (Antwort unvollständig)');
      const total = (c.get(a) as number) + (u.get(a) as number);
      if (c.get(a)! < 0 || total < 0 || total > MAX_SATS) throw new Error('Unerwartete Antwort vom Server'); // bestätigt/gesamt nie negativ
      result.set(a, total);
    }
  });
  return result;
}

/** Strict bulk answer: every requested address exactly once, nothing else, no error entry. Otherwise error (never a partial list). */
export function parseKallubiBulk<T>(data: any, group: string[], mapEntry: (e: any) => T): Map<string, T> {
  if (!Array.isArray(data) || data.length !== group.length) throw new Error('Unerwartete Antwort vom Server');
  const want = new Set(group);
  const out = new Map<string, T>();
  for (const e of data) {
    if (!e || typeof e !== 'object' || e.error) throw new Error('Unerwartete Antwort vom Server');
    const a = String(e.address);
    if (!want.has(a) || out.has(a)) throw new Error('Unerwartete Antwort vom Server');
    out.set(a, mapEntry(e));
  }
  for (const a of group) if (!out.has(a)) throw new Error('Unerwartete Antwort vom Server');
  return out;
}
/** Bulk route first; unknown route (404/405) → remembered, per-address routes. Other errors go to the caller (fallback source). */
async function kallubiBulk<T>(kind: string, uniq: string[], mapEntry: (e: any) => T, perAddress: (list: string[]) => Promise<Map<string, T>>): Promise<Map<string, T>> {
  if (Date.now() < _bulkState.offUntil) return perAddress(uniq);
  const result = new Map<string, T>();
  try {
    await mapLimit(chunks(uniq, KALLUBI_BULK_MAX), 2, async (group) => {
      for (const [k, v] of parseKallubiBulk(await postJson(kallubiV1() + '/addresses/' + kind, { addresses: group }), group, mapEntry)) result.set(k, v);
    });
  } catch (e: any) {
    if (e && (e.status === 404 || e.status === 405)) { _bulkState.offUntil = Date.now() + KALLUBI_BULK_RETRY_MS; return perAddress(uniq); }
    throw e;
  }
  for (const a of uniq) if (!result.has(a)) throw new Error('Unerwartete Antwort vom Server');
  return result;
}

export async function fetchBalancesBulk(addresses: string[]): Promise<Map<string, number>> {
  return withFallback(async () => {
    addresses.forEach(assertAddress);
    const uniq = [...new Set(addresses)];
    return kallubiBulk('balance', uniq, (e) => parseKallubiBalance(e).total, async (list) => {
    const result = new Map<string, number>();
    await mapLimit(list, MAX_CONCURRENT_REQUESTS, async (a) => {
      result.set(a, parseKallubiBalance(await getJson(`${kallubiV1()}/address/${a}/balance`)).total);
    });
    for (const a of list) if (!result.has(a)) throw new Error('Saldo unbekannt (Antwort unvollständig)');
    return result;
    });
  }, () => fetchBalancesBulkWoc(addresses));
}

/** Wurde eine Adresse je benutzt? (bestätigte oder unbestätigte Transaktionen). Wirft bei Fehler. */
async function fetchAddressesUsedWoc(addresses: string[]): Promise<Map<string, number>> {
  addresses.forEach(assertAddress);
  const result = new Map<string, number>();
  const groups = chunks([...new Set(addresses)], WOC_BULK_MAX);
  await mapLimit(groups, MAX_CONCURRENT_REQUESTS, async (group) => {
    const data = await postJson(`${wocBase()}/addresses/history/all`, { addresses: group });
    if (!Array.isArray(data)) throw new Error('Unerwartete Antwort vom Server');
    for (const e of data) {
      if (e?.error) throw new Error(String(e.error));
      const confirmed = e?.confirmed?.result;
      const unconfirmed = e?.unconfirmed?.result;
      const count = (Array.isArray(confirmed) ? confirmed.length : 0) + (Array.isArray(unconfirmed) ? unconfirmed.length : 0);
      result.set(String(e.address), count);
    }
    for (const a of group) if (!result.has(a)) throw new Error('Verlauf unbekannt (Antwort unvollständig)');
  });
  return result;
}

export async function fetchAddressesUsed(addresses: string[]): Promise<Map<string, number>> {
  return withFallback(async () => {
    addresses.forEach(assertAddress);
    const uniq = [...new Set(addresses)];
    return kallubiBulk('used', uniq, (e) => {
      if (typeof e.used !== 'boolean') throw new Error('Unerwartete Antwort vom Server');
      return e.used ? 1 : 0;
    }, async (list) => {
    const result = new Map<string, number>();
    await mapLimit(list, MAX_CONCURRENT_REQUESTS, async (a) => {
      const parsed = parseKallubiHistory(await getJson(`${kallubiV1()}/address/${a}/history?limit=1`));
      result.set(a, parsed.items.length);
    });
    for (const a of list) if (!result.has(a)) throw new Error('Verlauf unbekannt (Antwort unvollständig)');
    return result;
    });
  }, () => fetchAddressesUsedWoc(addresses));
}

/** Antwort von /unspent/all robust lesen (Objekt mit result[] ODER direkt ein Array). */
export function parseUnspentResponse(data: any): { utxos: Utxo[]; next: string | null } {
  let list: any[];
  if (Array.isArray(data)) list = data;
  else if (data && Array.isArray(data.result)) list = data.result;
  else if (data && typeof data === 'object' && data.error) throw new Error(String(data.error));
  else throw new Error('Unerwartete UTXO-Antwort vom Server');
  if (data && !Array.isArray(data) && data.error) throw new Error(String(data.error));
  if (list.length > 100000) throw new Error('Unerwartete UTXO-Antwort vom Server');
  const utxos: Utxo[] = [];
  const seenOut = new Map<string, number>();
  for (const u of list) {
    const tx_hash = String(u?.tx_hash ?? '');
    const tx_pos = Number(u?.tx_pos);
    const value = Number(u?.value);
    // Boolean darf nicht als 1 Sat gelesen werden (Number(true) === 1). Gleichstand mit Desktop.
    if (!TXID_RE.test(tx_hash) || !Number.isInteger(tx_pos) || tx_pos < 0 || tx_pos > 0xffffffff || typeof (u && u.value) === 'boolean' || !Number.isSafeInteger(value) || value <= 0 || value > MAX_SATS) {
      throw new Error('Ungültiger UTXO-Eintrag vom Server');
    }
    // r4 (Runde 3): derselbe Ausgang darf nur EINMAL vorkommen (doppelte Einträge würden den Saldo aufblähen / eine ungültige TX bauen)
    const key = tx_hash.toLowerCase() + ':' + tx_pos;
    const dup = seenOut.get(key);
    if (dup != null) {
      if (dup !== value) throw new Error('Ungültiger UTXO-Eintrag vom Server');
      continue;
    }
    seenOut.set(key, value);
    utxos.push({
      tx_hash: tx_hash.toLowerCase(),
      tx_pos,
      value,
      height: Number(u?.height ?? 0) || 0,
      isSpentInMempoolTx: u?.isSpentInMempoolTx === true,
      status: u?.status ? String(u.status) : undefined,
    });
  }
  const next = data && !Array.isArray(data) && typeof data.nextPageToken === 'string' && data.nextPageToken ? data.nextPageToken : null;
  return { utxos, next };
}

/**
 * Alle UTXOs (bestätigt + unbestätigt) laut Datendienst – roh, ohne lokale Korrektur.
 * Nutzt /unspent/all (das alte /unspent ist veraltet).
 */
async function fetchAddressUtxosRawWoc(address: string): Promise<Utxo[]> {
  assertAddress(address);
  const all: Utxo[] = [];
  let token: string | null = null;
  for (let page = 0; page < 20; page++) {
    const url: string = `${wocBase()}/address/${address}/unspent/all` + (token ? `?token=${encodeURIComponent(token)}` : '');
    const data = await getJson(url);
    const { utxos, next } = parseUnspentResponse(data);
    all.push(...utxos);
    if (!next || next === token) { token = null; break; }
    token = next;
  }
  // r4 (Runde 3): auch seitenübergreifend nie denselben Ausgang doppelt zählen
  const uniq = new Map<string, Utxo>();
  for (const u of all) {
    const k = u.tx_hash + ':' + u.tx_pos;
    const prev = uniq.get(k);
    if (prev && prev.value !== u.value) throw new Error('Ungültiger UTXO-Eintrag vom Server');
    if (!prev) uniq.set(k, u);
  }
  all.length = 0;
  all.push(...uniq.values());
  // r4: Seitenlimit erreicht, aber es gäbe mehr → nie eine unvollständige Liste als Saldo ausgeben (Fehler = „Saldo unbekannt“)
  if (token) throw new Error('Saldo unbekannt (Antwort unvollständig)');
  return all;
}

export async function fetchAddressUtxosRaw(address: string): Promise<Utxo[]> {
  return withFallback(async () => {
    assertAddress(address);
    return parseKallubiUnspent(await getJson(`${kallubiV1()}/address/${address}/unspent`)).utxos;
  }, () => fetchAddressUtxosRawWoc(address));
}

/**
 * UTXO-Listen vieler Adressen auf einmal (roh, wie fetchAddressUtxosRaw): eigene API POST /addresses/unspent (20 je Anfrage),
 * strenge Prüfung (jede Adresse genau einmal, kein Fehlereintrag, nie eine Teilliste). Route unbekannt oder Fehler → je Adresse einzeln;
 * scheitert auch das, Rückfall auf WhatsOnChain (je Adresse).
 */
export async function fetchAddressUtxosRawBulk(addresses: string[]): Promise<Map<string, Utxo[]>> {
  const uniq = [...new Set(addresses)];
  return withFallback(async () => {
    uniq.forEach(assertAddress);
    const perAddress = async (list: string[]) => {
      const result = new Map<string, Utxo[]>();
      await mapLimit(list, MAX_CONCURRENT_REQUESTS, async (a) => {
        result.set(a, parseKallubiUnspent(await getJson(`${kallubiV1()}/address/${a}/unspent`)).utxos);
      });
      for (const a of list) if (!result.has(a)) throw new Error('Unerwartete Antwort vom Server');
      return result;
    };
    try {
      return await kallubiBulk('unspent', uniq, (e) => parseKallubiUnspent(e).utxos, perAddress);
    } catch {
      return perAddress(uniq);
    }
  }, async () => {
    const result = new Map<string, Utxo[]>();
    await mapLimit(uniq, MAX_CONCURRENT_REQUESTS, async (a) => { result.set(a, await fetchAddressUtxosRawWoc(a)); });
    return result;
  });
}

/**
 * Ausgebbare UTXOs:
 *  - ohne UTXOs, die laut WoC schon in einer Mempool-TX ausgegeben sind (isSpentInMempoolTx)
 *  - ohne UTXOs, die DIESE App gerade selbst ausgegeben hat (lokale Liste, bis WoC nachzieht)
 *  - plus Wechselgeld eigener, gerade gesendeter TX, falls WoC es noch nicht kennt
 */
export async function fetchAddressUtxos(address: string): Promise<Utxo[]> {
  const raw = await fetchAddressUtxosRaw(address);
  return applyPendingToUtxos(address, raw);
}

/** Verfügbares Guthaben = Summe der ausgebbaren UTXOs (stimmt sofort nach dem Senden). Wirft bei Fehler. */
export async function fetchSpendableSats(address: string): Promise<number> {
  const utxos = await fetchAddressUtxos(address);
  return utxos.reduce((s, u) => s + u.value, 0);
}

export async function fetchRawTxHex(txid: string): Promise<string> {
  assertTxid(txid);
  return withFallback(
    () => rawTxFromOwnNode(txid),
    async () => {
      const res = await fetchWithTimeout(`${wocBase()}/tx/${txid}/hex`);
      if (!res.ok) throw new Error(`Rawtx HTTP ${res.status}`);
      return (await withReadTimeout(readTextCapped(res))).trim();
    },
  );
}

/** Mehrere Roh-Transaktionen (je 20 pro Anfrage). Wirft, wenn eine fehlt. */
async function fetchRawTxHexBulkWoc(txids: string[]): Promise<Map<string, string>> {
  txids.forEach(assertTxid);
  const result = new Map<string, string>();
  const groups = chunks([...new Set(txids.map((t) => t.toLowerCase()))], WOC_BULK_MAX);
  await mapLimit(groups, MAX_CONCURRENT_REQUESTS, async (group) => {
    const data = await postJson(`${wocBase()}/txs/hex`, { txids: group });
    if (!Array.isArray(data)) throw new Error('Unerwartete Antwort vom Server');
    for (const e of data) {
      if (e?.txid && typeof e.hex === 'string' && e.hex && !e.error) result.set(String(e.txid).toLowerCase(), e.hex.trim());
    }
  });
  for (const t of txids) if (!result.has(t.toLowerCase())) throw new Error('Quell-Transaktion nicht gefunden: ' + t.slice(0, 12) + '…');
  return result;
}

export async function fetchRawTxHexBulk(txids: string[]): Promise<Map<string, string>> {
  return withFallback(async () => {
    txids.forEach(assertTxid);
    const result = new Map<string, string>();
    const uniq = [...new Set(txids.map((x) => x.toLowerCase()))];
    await mapLimit(uniq, MAX_CONCURRENT_REQUESTS, async (id) => {
      result.set(id, await rawTxFromOwnNode(id));
    });
    for (const id of uniq) if (!result.has(id)) throw new Error('Quell-Transaktion nicht gefunden: ' + id.slice(0, 12) + '…');
    return result;
  }, () => fetchRawTxHexBulkWoc(txids));
}

/** txid einer signierten Roh-TX lokal berechnen (ohne den Server). */
export function localTxid(rawHex: string): string {
  return String(Transaction.fromHex(rawHex).id('hex')).toLowerCase();
}

/**
 * Broadcast.
 *  - Standard (FEATURES.NODE_BROADCAST = 'auto'): Mainnet zuerst eigener Node, nur wenn
 *    dessen Status „synchronisiert“ meldet (wie Desktop). Testnet immer Datendienst.
 *  - Unklare Node-Antwort: erst auf dem eigenen Node nachsehen (Roh-TX), dann Datendienst.
 *  - 'off': nur Datendienst.
 * Als txid wird IMMER die lokal berechnete verwendet – der Server bestätigt nur Erfolg/Fehler.
 */
export async function broadcastTx(rawHex: string): Promise<string> {
  const txid = localTxid(rawHex);
  if (FEATURES.NODE_BROADCAST === 'auto' && getNetwork() === 'main') {
    try {
      const st = await getSyncStatus((u, i, t) => fetchWithTimeout(u, i, t));
      if (st.synced) return await sendRawViaNode((u, i, t) => fetchWithTimeout(u, i, t), rawHex, txid);
    } catch (e) {
      if (isUnclearNodeBroadcast(e)) {
        try { return await resolveUncertainBroadcast(txid, rawTxFromOwnNode, 500); }
        catch { /* nicht auf dem Node gefunden → Datendienst */ }
      }
    }
  }
  let res: Response;
  let text: string;
  try {
    res = await fetchWithTimeout(`${wocBase()}/tx/raw`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ txhex: rawHex }),
    });
    text = (await withReadTimeout(readTextCapped(res))).trim();
  } catch {
    // Netzfehler/Zeitüberschreitung NACH dem Absenden: die TX kann trotzdem im Netz sein → prüfen statt blind „Fehler“ zu melden
    return resolveUncertainBroadcast(txid);
  }
  const verdict = classifyBroadcastReply(res.ok, res.status, text, txid);
  if (verdict === 'accepted') return txid;
  if (verdict === 'mismatch') throw new Error('Broadcast-Antwort passt nicht zur Transaktion – bitte in der Historie prüfen');
  if (verdict === 'uncertain') return resolveUncertainBroadcast(txid);
  throw new Error(`Broadcast HTTP ${res.status}: ${text.slice(0, 200)}`);
}

/** r4 (Runde 3): Fehler mit txid, wenn unklar bleibt, ob die Transaktion gesendet wurde. */
export class BroadcastUncertainError extends Error {
  code = 'BROADCAST_UNCERTAIN';
  constructor(public txid: string) {
    super(`Broadcast unklar: ${txid}`);
  }
}

/**
 * Antwort des Datendienstes einordnen (rein, getestet): accepted | mismatch | rejected (sicher abgelehnt) | uncertain (5xx/429/leer).
 * RC2 (H1, 1.12.2026): HTTP 2xx OHNE unsere txid (HTML-Seite eines WLAN-Portals, leerer Text, JSON-Fehler) ist KEIN Erfolg mehr,
 * sondern „unklar“ → resolveUncertainBroadcast prüft, ob die TX wirklich im Netz ist. Gleich wie Desktop wallet-core.cjs.
 */
export function classifyBroadcastReply(ok: boolean, status: number, text: string, txid: string): 'accepted' | 'mismatch' | 'rejected' | 'uncertain' {
  const body = String(text ?? '');
  const already = /already in (the )?mempool|txn-already-known|txn-already-in-mempool|transaction already (exists|known)|already known/i.test(body);
  if (ok) {
    const m = body.replace(/"/g, '').match(/[0-9a-f]{64}/i);
    if (m) return m[0].toLowerCase() === String(txid).toLowerCase() ? 'accepted' : 'mismatch';
    if (already) return 'accepted';
    return 'uncertain';
  }
  if (already) return 'accepted';
  if (status >= 500 || status === 429 || status === 408) return 'uncertain';
  return 'rejected';
}

/** Ist die TX dem Netz schon bekannt? (Datendienst liefert die Roh-TX, und deren lokale txid stimmt.) Nie Fehler nach außen. */
export async function txIsKnown(txid: string, fetchHex: (txid: string) => Promise<string> = fetchRawTxHex): Promise<boolean> {
  try {
    const hex = await fetchHex(txid);
    return localTxid(hex) === txid.toLowerCase();
  } catch {
    return false;
  }
}

/** Nach unklarem Broadcast bis zu 3× kurz prüfen, ob die TX angekommen ist; sonst BroadcastUncertainError. */
export async function resolveUncertainBroadcast(txid: string, fetchHex?: (txid: string) => Promise<string>, waitMs = 2500): Promise<string> {
  for (let i = 0; i < 3; i++) {
    if (await txIsKnown(txid, fetchHex)) return txid;
    if (i < 2 && waitMs > 0) await new Promise((r) => setTimeout(r, waitMs));
  }
  throw new BroadcastUncertainError(txid);
}

/* ------------------------------------------------------------------ */
/* Historie                                                            */
/* ------------------------------------------------------------------ */

/** Transaktions-Details per Bulk-Endpunkt (je 20). Fehlende werden ausgelassen. */
async function fetchTxDetailsBulkWoc(txids: string[]): Promise<Map<string, any>> {
  const result = new Map<string, any>();
  const groups = chunks([...new Set(txids)], WOC_BULK_MAX);
  await mapLimit(groups, MAX_CONCURRENT_REQUESTS, async (group) => {
    try {
      const data = await postJson(`${wocBase()}/txs`, { txids: group });
      if (Array.isArray(data)) for (const t of data) if (t?.txid) result.set(String(t.txid).toLowerCase(), t);
    } catch {
      /* Details fehlen -> Eintrag bleibt "unknown" */
    }
  });
  return result;
}

async function fetchTxDetailsBulk(txids: string[]): Promise<Map<string, any>> {
  if (!txids.length) return new Map();
  return withFallback(async () => {
    const result = new Map<string, any>();
    const groups = chunks([...new Set(txids)], 20); // Explorer-API: max. 20 txids
    await mapLimit(groups, MAX_CONCURRENT_REQUESTS, async (group) => {
      const data = await postJson(`${kallubiV1()}/txs`, { txids: group });
      if (Array.isArray(data)) for (const row of data) if (row?.txid && !row.error) result.set(String(row.txid).toLowerCase(), row);
    });
    return result;
  }, () => fetchTxDetailsBulkWoc(txids));
}

async function fetchHistoryIdsKallubi(addresses: string[]): Promise<{ txid: string; height: number; time?: number }[]> {
  const out: { txid: string; height: number; time?: number }[] = [];
  const seen = new Set<string>();
  const uniq = [...new Set(addresses)];
  // 1.0.5 fix: first page of every address from the bulk route (20 per request); only addresses with more pages are paged one by one
  let firsts: Map<string, { items: { txid: string; height: number; time?: number }[]; next: string | null }> | null = null;
  if (Date.now() >= _bulkState.offUntil) {
    firsts = await kallubiBulk('history', uniq, (e) => parseKallubiHistory(e), async () => new Map());
    if (firsts.size === 0) firsts = null;
  }
  await mapLimit(uniq, MAX_CONCURRENT_REQUESTS, async (a) => {
    let cursor: string | null = null;
    let pre = firsts ? firsts.get(a) || null : null;
    // 1.0.5: höchstens 10 Seiten à 100. Bleibt danach noch eine Seite übrig (sehr langer Verlauf) oder
    // wiederholt sich der Zeiger, gilt die Antwort als unvollständig → Fehler → Rückfall auf WhatsOnChain.
    for (let page = 0; ; page++) {
      if (page >= 10) throw new Error('Verlauf unvollständig (zu viele Seiten)');
      const q: string = '?limit=100' + (cursor ? '&before=' + encodeURIComponent(cursor) : '');
      const parsed: { items: { txid: string; height: number; time?: number }[]; next: string | null } = pre || parseKallubiHistory(await getJson(`${kallubiV1()}/address/${a}/history${q}`));
      pre = null;
      for (const h of parsed.items) {
        if (seen.has(h.txid)) continue;
        seen.add(h.txid);
        out.push(h);
      }
      if (!parsed.next) break;
      if (parsed.next === cursor) throw new Error('Verlauf unvollständig (Seitenzeiger)');
      cursor = parsed.next;
    }
  });
  return out;
}

/** r4 (Runde 4): Verlaufs-Kennungen mehrerer Adressen in Bulk (20 je Anfrage) – für die Wechselgeld-Adressen. Wirft bei Fehler/unvollständiger Antwort. */
async function fetchHistoryIdsBulkWoc(addresses: string[]): Promise<{ txid: string; height: number; time?: number }[]> {
  addresses.forEach(assertAddress);
  const out: { txid: string; height: number; time?: number }[] = [];
  const groups = chunks([...new Set(addresses)], WOC_BULK_MAX);
  await mapLimit(groups, MAX_CONCURRENT_REQUESTS, async (group) => {
    const data = await postJson(`${wocBase()}/addresses/history/all`, { addresses: group });
    if (!Array.isArray(data)) throw new Error('Unerwartete Antwort vom Server');
    const seen = new Set<string>();
    for (const e of data) {
      if (e?.error) throw new Error(String(e.error));
      seen.add(String(e?.address));
      for (const part of [e?.unconfirmed?.result, e?.confirmed?.result]) {
        if (!Array.isArray(part)) continue;
        for (const h of part) {
          const txid = String(h?.tx_hash ?? h?.txid ?? '').toLowerCase();
          if (!TXID_RE.test(txid)) continue;
          out.push({ txid, height: Number(h?.height ?? 0), time: Number(h?.time ?? 0) || undefined });
        }
      }
    }
    for (const a of group) if (!seen.has(a)) throw new Error('Verlauf unbekannt (Antwort unvollständig)');
  });
  return out;
}

export async function fetchHistoryIdsBulk(addresses: string[]): Promise<{ txid: string; height: number; time?: number }[]> {
  addresses.forEach(assertAddress);
  return withFallback(() => fetchHistoryIdsKallubi(addresses), () => fetchHistoryIdsBulkWoc(addresses));
}

/** `extraOwn`: weitere EIGENE Adressen derselben Wallet (Wechselgeld-Kette …/1/i) – ihr Verlauf wird mit dem der Hauptadresse vereinigt. */
export async function fetchAddressHistory(address: string, extraOwn: string[] = []): Promise<HistoryItem[]> {
  assertAddress(address);
  const own = new Set<string>([address, ...extraOwn]);
  const raw: { txid: string; height: number; time?: number }[] = [];
  let fromKallubi = false;
  if (kallubiEnabled()) {
    try {
      raw.push(...await fetchHistoryIdsKallubi([address, ...extraOwn.filter((a) => a !== address)]));
      fromKallubi = true;
    } catch {
      /* Rückfall unten */
    }
  }
  if (!fromKallubi) {
    const urls = [
      `${wocBase()}/address/${address}/unconfirmed/history`,
      `${wocBase()}/address/${address}/confirmed/history`,
    ];
    for (const url of urls) {
      const res = await fetchWithTimeout(url);
      if (res.status === 404) continue;
      if (!res.ok) throw new Error(`History HTTP ${res.status}`);
      const data = await withReadTimeout(readJsonCapped(res));
      const list = Array.isArray(data) ? data : data?.result ?? [];
      for (const h of list) {
        const txid = String(h?.tx_hash ?? h?.txid ?? '').toLowerCase();
        if (!TXID_RE.test(txid)) continue;
        raw.push({ txid, height: Number(h?.height ?? 0), time: Number(h?.time ?? 0) || undefined });
      }
    }
    if (extraOwn.length) {
      const have = new Set(raw.map((r) => r.txid));
      for (const h of await fetchHistoryIdsBulkWoc(extraOwn.filter((a) => a !== address))) {
        if (!have.has(h.txid)) { have.add(h.txid); raw.push(h); }
      }
    }
  }
  // neueste zuerst (unbestätigt = Höhe 0 ganz oben)
  raw.sort((a, b) => (a.height === 0 ? Infinity : a.height) < (b.height === 0 ? Infinity : b.height) ? 1 : -1);
  const slice = raw.slice(0, 50);

  const details = await fetchTxDetailsBulk(slice.map((h) => h.txid));
  // Vorgänger-TX, deren Ausgabe-Adressen fehlen
  const prevIds: string[] = [];
  for (const t of details.values()) {
    for (const inn of t.vin ?? []) {
      const id = String(inn?.txid ?? '').toLowerCase();
      // r2: nur fehlende Vorgänger nachladen (eigene TX sind schon in "details"), keine Doppelten
      if (!inn?.prevout?.scriptPubKey?.addresses && TXID_RE.test(id) && !details.has(id) && !prevIds.includes(id)) prevIds.push(id);
    }
  }
  const prevs = await fetchTxDetailsBulk(prevIds.slice(0, 200));

  // r2: Vorgänger zuerst in den eigenen TX suchen (die sind meist schon geladen), dann in den nachgeladenen
  const prevLookup = (txid: string, vout: number) => (details.get(txid) ?? prevs.get(txid))?.vout?.[vout];
  const items: HistoryItem[] = slice.map((h) => {
    const tx = details.get(h.txid);
    if (!tx) return { txid: h.txid, height: h.height, direction: 'unknown' as const, time: h.time };
    const c = classifyTx(tx, own, prevLookup);
    const time = Number(tx.time ?? h.time ?? 0) || undefined;
    return { txid: h.txid, height: h.height, direction: c.direction, valueSats: c.valueSats, feeSats: c.feeSats, changeSats: c.changeSats, time };
  });
  // r2: eigene, gerade gesendete TX sofort zeigen, auch wenn der Server sie noch nicht listet
  const known = new Set(items.map((i) => i.txid));
  const local: HistoryItem[] = pendingForAddresses(own)
    .filter((p) => !known.has(p.txid) && p.sentSats != null)
    .map((p) => ({
      txid: p.txid, height: 0, direction: 'out' as const, valueSats: p.sentSats, feeSats: p.feeSats,
      changeSats: p.change?.value ?? 0, time: Math.floor(p.createdAt / 1000), local: true,
    }));
  return [...local, ...items];
}
