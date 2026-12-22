/**
 * r4: Tauschen (Swap) – anbieter-neutral über den Kallubi-Swap-Proxy (Cloudflare Worker "kallubi-swap-proxy").
 *
 *  - Kauf  (X → BSV): ChangeNOW.   Verkauf (BSV → X): Exolix (nur wenn Build-Flag UND Proxy es freigeben).
 *  - API-Schlüssel liegen NUR als Worker-Secrets im Proxy – nie in der App.
 *  - Proxy-Adresse: nur die Build-Variable EXPO_PUBLIC_KALLUBI_SWAP_URL (https), fest im Build. Kein Nutzer-Override.
 *  - Auszahlungs-/Rückerstattungsadresse für BSV = eigene Adresse der entsperrten Wallet (nie vom Server).
 *  - Nur Mainnet. Seeds/Schlüssel werden hier nicht verwendet.
 */
import { bsvToSats } from './bsvAmount';
import { SWAP_BASE } from './swapUrl';
import { readTextCapped } from './httpSafe';
import { SWAP_COIN_DATA, type SwapCoin } from './swapCoins';
import { isP2pkhFor } from './addressKind';
import { amountMachine } from './amountInput';
export { normalizeProxyUrl, SWAP_BASE, resolveSwapBase } from './swapUrl';

export type ProviderId = 'changenow' | 'exolix';
export const PROVIDERS: Record<ProviderId, { name: string; terms: string; aml: string; txUrl: (id: string) => string }> = {
  changenow: { name: 'ChangeNOW', terms: 'https://changenow.io/terms-of-use', aml: 'https://changenow.io/terms-of-use/aml-kyc', txUrl: (id) => 'https://changenow.io/exchange/txs/' + encodeURIComponent(id) },
  exolix: { name: 'Exolix', terms: 'https://exolix.com/terms', aml: 'https://exolix.com/aml-policy', txUrl: (id) => 'https://exolix.com/transaction/' + encodeURIComponent(id) },
};
/** Kauf (X → BSV) = ChangeNOW, Verkauf (BSV → X) = Exolix. */
export const providerFor = (from: string): ProviderId => (from === 'bsv' ? 'exolix' : 'changenow');
export const SWAP_TIMEOUT_MS = 15000;
/** Platzhalter-Adresse der DEMO-Antworten – darf nie bezahlt werden. */
export const DEMO_PAYIN_BSV = '1111111111111111111114oLvT2';

const B58 = '[1-9A-HJ-NP-Za-km-z]';
/**
 * UI-Fix 2.12.2026: Coin-Liste aus EINER Quelle (swapCoins.ts, gleich wie Desktop swap-coins.js und Proxy coins.js).
 * Je Coin: Nachkommastellen (dec) + Adressformat (re) – gilt für Rückerstattungs-/Zieladresse UND die Einzahlungsadresse.
 */
export const COINS: Record<string, { dec: number; re: RegExp; memo?: boolean }> = (() => {
  // Launch-Fix 8.12.2026 (Befund B): ohne Prototyp – '__proto__', 'constructor', 'toString' sind keine Coins (sauber abgelehnt, kein TypeError)
  const out: Record<string, { dec: number; re: RegExp; memo?: boolean }> = Object.assign(Object.create(null), { bsv: { dec: 8, re: new RegExp('^1' + B58 + '{25,34}$') } });
  for (const c of SWAP_COIN_DATA.coins) out[c.id] = { dec: c.dec, re: new RegExp(SWAP_COIN_DATA.re[c.re]), memo: c.memo };
  return out;
})();
/** Braucht die Coin bei der Einzahlung ein Memo/Tag (XRP, XLM, TON, ATOM …)? */
export const needsMemo = (coin: string): boolean => !!(Object.prototype.hasOwnProperty.call(COINS, coin) && COINS[coin].memo);
export const COIN_IDS = Object.keys(COINS);

/**
 * R3 (Punkt 11, Karl-Screenshot: BSV-Adresse im USDT-ERC20-Rückerstattungsfeld): Netz und typischer Anfang der Adresse je Coin,
 * für den Hinweis unter dem Feld. Gleiche Tabelle wie Desktop swap-coins.js REFUND_PREFIX. Ohne festen Anfang (z. B. Solana): leer.
 */
const PREFIX: Record<string, string[]> = {
  evm: ['0x'], sui: ['0x'], tron: ['T'], btc: ['bc1', '1', '3'], ltc: ['ltc1', 'L', 'M'], doge: ['D'], xrp: ['r'], ada: ['addr1'],
  bch: ['q', 'bitcoincash:'], dot: ['1'], xlm: ['G'], ton: ['EQ', 'UQ'], atom: ['cosmos1'], dash: ['X'], zec: ['t1', 't3'],
};
export function refundInfo(coin: string): { sym: string; net: string; prefixes: string[] } | null {
  const c = SWAP_COIN_DATA.coins.find((x) => x.id === coin);
  // „Ethereum (ERC20)“ → „Ethereum ERC20“ (keine Klammer in der Klammer)
  return c ? { sym: c.sym, net: c.net.replace(/\s*\(([^()]+)\)\s*$/, ' $1'), prefixes: PREFIX[c.re] ?? [] } : null;
}
/** Ist das eine BSV-Adresse (Mainnet oder Testnet, gültige Prüfsumme)? Nur für die Meldung – die Prüfung selbst bleibt checkAddress. */
export function looksLikeBsvAddress(addr: unknown): boolean {
  const a = typeof addr === 'string' ? addr.trim() : '';
  return isP2pkhFor(a, 'main') || isP2pkhFor(a, 'test');
}
/** Prüfer A3: Nachkommastellen beim Tippen – wie Desktop: Verkauf (BSV) 8, Kaufen laut Coin-Liste, höchstens 8 (z. B. USDT 6). */
export function swapAmountDecimals(dir: 'in' | 'out', coin: string): number {
  return dir === 'out' ? 8 : Math.min(8, COINS[coin]?.dec || 8);
}
/**
 * Karl-OK B2 (3.12.): Problem im Rückerstattungsfeld (Kaufen). 'own' = eine Adresse DIESER Wallet (Empfang, Wechselgeld, gemerkte Pfade) –
 * wird immer abgelehnt, auch wenn sie formal als BTC/BCH-Altadresse gilt (BSV-Mainnet „1…“ sieht gleich aus, eine Rückerstattung wäre verloren).
 * 'bsv' = andere BSV-Adresse, die für die Coin ungültig ist. null = kein Problem dieser Art (die Format-Prüfung bleibt checkAddress).
 */
export function refundProblem(addr: unknown, coin: string, own: Iterable<string>): 'own' | 'bsv' | null {
  const a = typeof addr === 'string' ? addr.trim() : '';
  if (!a) return null;
  for (const o of own) if (o && o === a) return 'own';
  if (!checkAddress(a, coin) && looksLikeBsvAddress(a)) return 'bsv';
  return null;
}
const FINAL = ['finished', 'failed', 'refunded', 'expired'];
const ID_RE = /^[A-Za-z0-9]{8,32}$/;

export type SwapConfig = {
  ok?: boolean; configured?: boolean; demo?: boolean; flow?: string;
  /** Verkauf (BSV → X) vom Proxy freigegeben? (Flag + Exolix-Secret gesetzt) */
  sellEnabled?: boolean;
  coins?: { id: string; name: string; ticker: string; network: string; decimals: number }[];
  terms?: string; aml?: string;
};
export type SwapQuote = {
  /** false = Paar beim Anbieter gerade nicht aktiv → Richtung nicht anbieten */
  active?: boolean; provider?: ProviderId;
  fromAmount?: string; minAmount?: number | string; belowMin?: boolean; toAmount?: number | string;
  speed?: string; warning?: string | null; demo?: boolean;
};
export type SwapCreated = {
  id: string; provider?: ProviderId; from?: string; to?: string; fromAmount?: string | number; toAmount?: string | number;
  payinAddress: string; payinExtraId?: string | null; payoutAddress: string; refundAddress?: string; demo?: boolean;
};
export type SwapStatus = {
  id: string; provider?: ProviderId; status: string; demo?: boolean; fromCurrency?: string; toCurrency?: string;
  expectedAmountFrom?: string | number; amountFrom?: string | number; amountTo?: string | number;
  payinAddress?: string; payoutAddress?: string; refundAddress?: string; payinHash?: string; payoutHash?: string;
};
export type CreateRequest = { from: string; to: string; amount: string; address: string; refundAddress: string };

export function normCoin(c: unknown): string | null {
  return typeof c === 'string' && Object.prototype.hasOwnProperty.call(COINS, c) ? c : null;
}

export { bsvToSats, satsToBsvStr } from './bsvAmount';

export function checkAmount(amount: unknown, coin: string): string {
  const c = COINS[coin];
  // i18n-105: Eingabe in allen Sprachen lesen; Ergebnis maschinenlesbar (Punkt, ohne Tausendertrenner) für den Anbieter
  const s = amountMachine(amount) ?? '';
  if (!c || !/^\d{1,9}(\.\d{1,18})?$/.test(s)) throw new Error('Ungültiger Betrag');
  if ((s.split('.')[1] || '').length > c.dec) throw new Error('Zu viele Nachkommastellen (max. ' + c.dec + ')');
  if (!(Number(s) > 0)) throw new Error('Ungültiger Betrag');
  if (coin === 'bsv' && Number(s) > 21_000_000) throw new Error('Ungültiger Betrag'); // Befund C: höchstens 21 Mio. BSV
  return s;
}

export function checkAddress(addr: unknown, coin: string): boolean {
  const c = COINS[coin];
  return !!c && typeof addr === 'string' && addr.length <= 128 && c.re.test(addr.trim());
}

/**
 * Create-Anfrage bauen. ownAddress = aktuelle Adresse der entsperrten Wallet.
 *  - BSV → X: payout = Adresse der anderen Coin (Eingabe), refund = eigene BSV-Adresse (fest)
 *  - X → BSV: payout = eigene BSV-Adresse (fest), refund = PFLICHT (Adresse der anderen Coin)
 */
export function buildCreate(
  p: { from?: string; to?: string; amount?: string; address?: string; refundAddress?: string },
  ownAddress: string,
  network: string,
  ownSet?: Iterable<string>
): CreateRequest {
  if (network !== 'main') throw new Error('Swap nur im Mainnet');
  if (!ownAddress || !COINS.bsv.re.test(ownAddress)) throw new Error('Eigene BSV-Adresse fehlt');
  const from = normCoin(p?.from);
  const to = normCoin(p?.to);
  if (!from || !to || from === to || (from !== 'bsv' && to !== 'bsv')) throw new Error('Ungültiges Tauschpaar');
  const amount = checkAmount(p.amount, from);
  if (from === 'bsv') {
    const addr = String(p.address || '').trim();
    if (!checkAddress(addr, to)) throw new Error('Zieladresse passt nicht zur gewählten Coin');
    if (addr === ownAddress || isOwnPayout(addr, ownSet)) throw new Error('Das ist deine eigene BSV-Adresse – bitte die Adresse der anderen Coin eintragen');
    return { from, to, amount, address: addr, refundAddress: ownAddress };
  }
  const refund = String(p?.refundAddress || '').trim();
  // RC1 (Entscheidung 1.12.): Rückerstattungsadresse beim Kauf ist PFLICHT (eigene Adresse der Quell-Coin), gleich auf Desktop und Android
  if (!refund) throw new Error('Rückerstattungsadresse fehlt');
  if (!checkAddress(refund, from)) throw new Error('Rückerstattungsadresse passt nicht zur gewählten Coin');
  return { from, to, amount, address: ownAddress, refundAddress: refund };
}

/** Proxy-Antwort von create gegen die Anfrage prüfen. */
/** Adressgleichheit; bei 0x-Adressen (ETH/USDT) ohne Beachtung der Groß-/Kleinschreibung (wie Desktop sameAddr). */
function sameAddr(a: string, b: string): boolean {
  return a === b || (/^0x/i.test(a) && /^0x/i.test(b) && String(a).toLowerCase() === String(b).toLowerCase());
}
export function checkCreated(res: SwapCreated | null | undefined, req: CreateRequest): true {
  if (!res || typeof res.id !== 'string' || !ID_RE.test(res.id)) throw new Error('Swap: ungültige Antwort');
  // Vollprüfung 30.11. (V-03, gleich wie Desktop checkCreated): Paar, Rückerstattung und Zusatz-ID der Antwort prüfen
  if (res.from != null && res.from !== req.from) throw new Error('Swap: ungültige Antwort');
  if (res.to != null && res.to !== req.to) throw new Error('Swap: ungültige Antwort');
  if (res.payoutAddress !== req.address) throw new Error('Swap: Auszahlungsadresse stimmt nicht – abgebrochen');
  if (!res.payinAddress || typeof res.payinAddress !== 'string') throw new Error('Swap: keine Einzahlungsadresse');
  if (req.from === 'bsv' && !res.demo && !COINS.bsv.re.test(res.payinAddress)) throw new Error('Swap: Einzahlungsadresse ist keine BSV-Adresse');
  // Kauf (X → BSV): die Einzahlungsadresse muss zum Format der Quell-Coin passen (sonst zeigt die App nichts zum Bezahlen an)
  if (req.from !== 'bsv' && !res.demo && !checkAddress(res.payinAddress, req.from)) throw new Error('Swap: Einzahlungsadresse passt nicht zur Coin – abgebrochen');
  // Kauf: ohne eigene Rückerstattungsadresse wird nichts angenommen (RC1: Pflichtfeld)
  if (req.from !== 'bsv' && !String(req.refundAddress || '').trim()) throw new Error('Rückerstattungsadresse fehlt');
  // V-P5 (RC1): nennt der Dienst eine Rückerstattungsadresse, muss sie GENAU die angefragte sein – sonst abgebrochen (auch wenn wir keine angefragt hätten)
  if (res.refundAddress != null && res.refundAddress !== '' && !(req.refundAddress && sameAddr(String(res.refundAddress), req.refundAddress))) throw new Error('Swap: Rückerstattungsadresse stimmt nicht – abgebrochen');
  if (res.payinExtraId != null && (typeof res.payinExtraId !== 'string' || res.payinExtraId.length > 64 || /[\u0000-\u001f<>]/.test(res.payinExtraId))) throw new Error('Swap: ungültige Antwort');
  return true;
}

/**
 * Daten für die BSV-Einzahlung (BSV → X). Quelle = Status von ChangeNOW (über Proxy),
 * verglichen mit dem lokal gemerkten Datensatz. Ergebnis: { address, satoshis }.
 */
export function depositFromStatus(
  st: SwapStatus | null | undefined,
  ownAddress: string,
  mem?: { payinAddress?: string; sats?: number } | null
): { address: string; satoshis: number } {
  if (!st || st.demo) throw new Error('DEMO-Swap: keine echte Zahlung möglich');
  if (st.fromCurrency !== 'bsv') throw new Error('Kein BSV-Swap');
  if (st.status !== 'new' && st.status !== 'waiting') throw new Error('Swap wartet nicht mehr auf eine Einzahlung (Status: ' + st.status + ')');
  if (st.refundAddress !== ownAddress) throw new Error('Swap gehört nicht zu dieser Wallet');
  const payin = String(st.payinAddress || '');
  if (!COINS.bsv.re.test(payin)) throw new Error('Einzahlungsadresse ungültig');
  // r2: zusätzliche Sperre (Android) – Demo-Platzhalter und eigene Adresse nie bezahlen
  if (payin === DEMO_PAYIN_BSV) throw new Error('DEMO-Swap: keine echte Zahlung möglich');
  if (payin === ownAddress) throw new Error('Einzahlungsadresse ist die eigene Adresse – abgebrochen');
  if (mem && mem.payinAddress && mem.payinAddress !== payin) throw new Error('Einzahlungsadresse hat sich geändert – abgebrochen');
  const satoshis = bsvToSats(st.expectedAmountFrom);
  if (mem && mem.sats && mem.sats !== satoshis) throw new Error('Einzahlungsbetrag hat sich geändert – abgebrochen');
  return { address: payin, satoshis };
}

/** r5: Status-Antwort muss zu genau diesem Tausch und (beim Kauf) zu dieser Wallet gehören – sonst nicht anzeigen/speichern. */
/** 1.0.5: buy payout belongs to this wallet = any own address (main, rotated receive addresses, change, known paths). */
export function isOwnPayout(addr: unknown, own: string | Iterable<string> | null | undefined): boolean {
  const a = String(addr ?? '').trim();
  if (!a || own == null) return false;
  if (typeof own === 'string') return own === a;
  for (const o of own) if (o === a) return true;
  return false;
}
export function checkStatusFor(st: SwapStatus | null | undefined, id: string, own: string | Iterable<string>): SwapStatus {
  if (!st || typeof st.id !== 'string' || st.id !== id) throw new Error('Swap: ungültige Antwort');
  if (st.payoutAddress && st.toCurrency === 'bsv' && !isOwnPayout(st.payoutAddress, own)) throw new Error('Swap gehört nicht zu dieser Wallet');
  return st;
}
/** r5: Schätzung darf beim Anlegen höchstens so alt sein (wie Desktop). */
export const ESTIMATE_MAX_AGE_MS = 10 * 60 * 1000;

export function isFinal(status: unknown): boolean {
  return FINAL.includes(String(status));
}

type FetchLike = (url: string, init: any) => Promise<{ ok: boolean; status: number; json(): Promise<any>; text?: () => Promise<string>; headers?: { get?: (k: string) => string | null } }>;
/** Vollprüfung 30.11. (V-03, wie Desktop): höchstens 1 MB Antwort; das Zeitlimit gilt auch fürs Lesen. */
export const SWAP_MAX_RESPONSE = 1024 * 1024;

function qs(query?: Record<string, string | number>): string {
  // bewusst ohne URLSearchParams (in React Native nicht vollständig vorhanden)
  const k = Object.keys(query || {});
  if (!k.length) return '';
  return '?' + k.map((x) => encodeURIComponent(x) + '=' + encodeURIComponent(String(query![x]))).join('&');
}

export function createSwapClient(fetchImpl?: FetchLike, base: string = SWAP_BASE) {
  const f: FetchLike = fetchImpl || (globalThis.fetch as unknown as FetchLike);
  async function req(method: 'GET' | 'POST', path: string, query?: Record<string, string | number> | null, body?: unknown) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), SWAP_TIMEOUT_MS);
    let res;
    let data: any = null;
    try {
      res = await f(base + '/' + path + qs(query || undefined), {
        method,
        headers: { 'X-Kallubi-Client': 'wallet', Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined,
        signal: ctrl.signal,
        redirect: 'error',
      });
      const cl = Number(res.headers && res.headers.get ? res.headers.get('content-length') : NaN);
      if (Number.isFinite(cl) && cl > SWAP_MAX_RESPONSE) throw new Error('Antwort zu groß');
      if (typeof res.text === 'function' || ((res as any).body && typeof (res as any).body.getReader === 'function')) {
        // RC2 (M5): stückweise lesen und beim Überschreiten sofort abbrechen (gleich wie Desktop wallet-swap.cjs readCapped)
        const text = await readTextCapped(res, SWAP_MAX_RESPONSE, () => ctrl.abort());
        try { data = JSON.parse(text); } catch { data = null; }
      } else {
        try { data = await res.json(); } catch { data = null; }
      }
    } catch (e: any) {
      if (e && e.name === 'AbortError') throw new Error('Zeitüberschreitung bei der Netzwerkanfrage');
      if (e && e.message === 'Antwort zu groß') throw e;
      throw new Error('Swap-Server nicht erreichbar');
    } finally {
      clearTimeout(timer);
    }
    if (!res.ok || !data || data.ok === false) {
      const code = (data && typeof data.error === 'string' && data.error.slice(0, 60)) || 'HTTP ' + res.status;
      const msg = data && data.message ? ' – ' + String(data.message).replace(/[\u0000-\u001f<>]/g, ' ').slice(0, 200) : '';
      const err = new Error('Swap: ' + code + msg) as Error & { code?: string };
      err.code = String(code);
      throw err;
    }
    return data;
  }
  return {
    /** Fähigkeiten des Proxys + Coin-Liste (Kauf = ChangeNOW). */
    config: async (): Promise<SwapConfig> => {
      if (!base) {
        const e = new Error('Swap: swap_not_configured') as Error & { code?: string };
        e.code = 'swap_not_configured';
        throw e;
      }
      const caps = await req('GET', 'capabilities');
      let coins: SwapConfig['coins'];
      try {
        const cur = await req('GET', 'currencies');
        coins = Array.isArray(cur.coins) ? cur.coins.filter((c: any) => c && c.listed && c.buy !== false) : undefined;
      } catch { coins = undefined; }
      return { ok: true, configured: !!(caps.buy && caps.buy.configured), sellEnabled: !!(caps.sell && caps.sell.enabled), coins };
    },
    quote: (from: string, to: string, amount: string): Promise<SwapQuote> => req('GET', 'estimate', { from, to, amount }),
    create: (body: CreateRequest): Promise<SwapCreated> => req('POST', 'exchange', null, body),
    status: (id: string, provider: ProviderId = 'changenow'): Promise<SwapStatus> => {
      if (!ID_RE.test(String(id || ''))) return Promise.reject(new Error('Ungültige Swap-ID'));
      return req('GET', 'exchange/status', { id, provider });
    },
  };
}

/** Suche in der Coin-Auswahl (wie Desktop ui-r4.js coinMatches): Kürzel, Name, Netz, ChangeNOW-Ticker/Netz, ID. */
export function coinMatches(c: SwapCoin, q: string): boolean {
  const t = q.trim().toLowerCase();
  if (!t) return true;
  return [c.sym, c.name, c.net, c.ticker, c.network, c.id].some((x) => String(x ?? '').toLowerCase().includes(t));
}
