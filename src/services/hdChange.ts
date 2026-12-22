/**
 * r4 (Runde 4): Wechselgeld-Adressen aus dem Seed (wie ElectrumSV: Wechselgeld-Kette …/1/i).
 *
 * Jede ausgehende Transaktion schickt ihr Wechselgeld an eine FRISCHE, nie benutzte Adresse der Wechselgeld-Kette desselben
 * HD-Kontos, aus dem die Wallet auch empfängt (m/44'/0'/0'/0/i → Wechselgeld m/44'/0'/0'/1/i; Rock m/0'/0/i → m/0'/1/i; …).
 *
 * Regeln (identisch zur Desktop-Wallet r8, wallet-change.cjs – gleiche Testvektoren):
 *  1. HD-fähig = Wallet hat einen Seed UND ihr Pfad ist …/<Konto>/<0|1>/<Index> (nicht kallubi/WIF/Einzel-/gehärtete Pfade).
 *     Alle anderen Wallets (Einzelschlüssel/WIF, Kallubi-Original, Einzel-Pfade) behalten Wechselgeld an der Sendeadresse – bewusst, dokumentiert.
 *  2. Nächster Index = max(gespeicherter Zähler, höchster BENUTZTER Index auf der Kette + 1, höchster lokal gemerkter Index + 1).
 *     Die Kette (Adress-Verlauf) ist die Wahrheit: ein fehlender/zurückgesetzter Zähler kann nie zu Wiederverwendung führen.
 *  3. Vor der Verwendung wird die gewählte Adresse noch einmal einzeln auf „nie benutzt“ geprüft (sonst nächster Index).
 *  4. Der Zähler wird nur ERHÖHT (nie gesenkt), nach einem Senden, das angekommen sein KÖNNTE (angenommen ODER unklar). Klar abgelehnt = kein Vorrücken.
 *  5. Beim Wiederherstellen findet die Gap-Suche (beide Ketten) alle benutzten Wechselgeld-Adressen → der Zähler ergibt sich aus der Kette.
 *  6. Die signierte TX wird vor dem Senden aus den Bytes neu gelesen; der Wechselgeld-Ausgang muss an die SEPARAT neu aus dem Seed
 *     abgeleitete Adresse gehen und darf nicht an einen Empfänger gehen.
 * Reine Funktionen + Abhängigkeiten per Parameter → ohne Netz/Gerät testbar (tests/hd-change.test.ts).
 */
import { P2PKH, Transaction } from '@bsv/sdk';
import { txFromCheckedHex } from './txShape';
import { Net } from './network';
import { HdDeriver, scanStream, withRetry, type Family } from './restore';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { deriveAddress } from './wallet';
import { changePath, hdBase } from './hdPath';

/** Obergrenze der Wechselgeld-Kette (so tief sucht der Scan; danach: klarer Fehler statt Wiederverwendung). */
export const MAX_CHANGE_INDEX = 1000;
/** Gap-Limit der Wechselgeld-Kette (unbenutzte Adressen in Folge). */
export const CHANGE_GAP = 20;

export { hdBase, changePath };

/** Was die Wechselgeld-Logik von einer Wallet wissen muss (kommt aus der Sitzung). */
/** r22: extraPaths = beim Wiederherstellen gefundene Pfade desselben Seeds (alle Wallet-Arten) – zählen bei Saldo, Senden, Verlauf mit. */
export type WalletCtx = { mnemonic: string; passphrase: string; path: string; address: string; net: Net; extraPaths?: string[] };

/** Wechselgeld-Basis einer entsperrten Wallet (null = Wechselgeld bleibt an der Sendeadresse). */
export function changeBaseFor(ctx: Pick<WalletCtx, 'mnemonic' | 'path'> | null | undefined): string | null {
  if (!ctx || !ctx.mnemonic) return null;
  if (!ctx.path || ctx.path === 'wif' || ctx.path === 'kallubi') return null;
  return hdBase(ctx.path);
}

/** Nächster Index (rein): Zähler, Kette und lokale Merkliste – das Maximum gewinnt. usedMax/pendingMax = -1, wenn nichts. */
export function nextIndex(persisted: unknown, usedMax: unknown, pendingMax: unknown): number {
  const p = Number.isSafeInteger(persisted) && (persisted as number) > 0 ? (persisted as number) : 0;
  const u = Number.isSafeInteger(usedMax) ? (usedMax as number) + 1 : 0;
  const q = Number.isSafeInteger(pendingMax) ? (pendingMax as number) + 1 : 0;
  return Math.max(p, u, q, 0);
}

/** Höchster benutzter Index aus Scan-Treffern (Pfade …/1/i). -1 = keiner. */
export function usedMaxFromHits(hits: { path: string }[], base: string): number {
  let m = -1;
  const pre = base + '/1/';
  for (const h of hits) {
    if (typeof h.path !== 'string' || !h.path.startsWith(pre)) continue;
    const i = Number(h.path.slice(pre.length));
    if (Number.isInteger(i) && i > m) m = i;
  }
  return m;
}

export class ChangeError extends Error {
  constructor(public code: string, msg: string) {
    super(msg);
  }
}

export type ChainView = {
  base: string;
  net: Net;
  d: HdDeriver;
  /** Adresse …/1/i */
  addr: (i: number) => string;
  /** Kennung der Kette = Adresse von …/1/0 (öffentlich; kennzeichnet Seed + Konto + Netz). */
  chainId: string;
};

/* Schlüssel-Ableiter: PBKDF2 (BIP39-Seed) nur EINMAL pro Sitzung – beim Sperren verworfen (clearDeriverCache). */
let cacheKey: string | null = null;
let cacheVal: HdDeriver | null = null;
export function getDeriver(mnemonic: string, passphrase: string, net: Net): HdDeriver {
  // Zwischenspeicher-Schlüssel = Prüfsumme (der Seed selbst steht nicht noch einmal als Klartext-Schlüssel im Speicher)
  const key = bytesToHex(sha256(new TextEncoder().encode(net + '\u0000' + passphrase + '\u0000' + mnemonic)));
  if (cacheVal && cacheKey === key) return cacheVal;
  cacheVal = new HdDeriver(mnemonic, passphrase, net);
  cacheKey = key;
  return cacheVal;
}
export function clearDeriverCache() {
  cacheKey = null;
  cacheVal = null;
}

export function chainView(ctx: WalletCtx): ChainView | null {
  const base = changeBaseFor(ctx);
  if (!base) return null;
  const d = getDeriver(ctx.mnemonic, ctx.passphrase ?? '', ctx.net);
  const addr = (i: number) => d.address(changePath(base, i));
  return { base, net: ctx.net, d, addr, chainId: addr(0) };
}

export type IsUsed = (addresses: string[]) => Promise<Map<string, number>>;

/** Gap-Suche über die Wechselgeld-Kette: höchster BENUTZTER Index (-1 = keiner). Wirft bei Netzfehlern (nie als „leer“ werten). */
export async function discoverUsedMax(view: ChainView, isUsed: IsUsed, gap = CHANGE_GAP): Promise<number> {
  const fam: Family = { id: 'chg', label: 'chg', base: view.base, chains: [1], gap };
  const hits = await scanStream(view.d, fam, 1, (a) => withRetry(() => isUsed(a)), () => {}, MAX_CHANGE_INDEX);
  return usedMaxFromHits(hits, view.base);
}

/**
 * Frische Wechselgeld-Adresse wählen.
 *  isUsed(addresses[]) → Map(address → Anzahl TX) · hasPending(address) → bool
 * Wirft bei Netzfehlern (nie raten) und wenn die Kette erschöpft ist.
 */
export async function pickFresh(o: {
  view: ChainView;
  persisted: number;
  usedMax: number;
  isUsed: IsUsed;
  hasPending?: (address: string) => boolean;
  gap?: number;
}): Promise<{ index: number; path: string; address: string }> {
  const { view } = o;
  const gap = o.gap ?? CHANGE_GAP;
  const persisted = Number.isSafeInteger(o.persisted) ? o.persisted : 0;
  let pendingMax = -1;
  if (o.hasPending) {
    const top = Math.min(MAX_CHANGE_INDEX, Math.max(persisted, o.usedMax + 1) + gap);
    for (let i = 0; i < top; i++) if (o.hasPending(view.addr(i))) pendingMax = i;
  }
  let idx = nextIndex(persisted, o.usedMax, pendingMax);
  for (let tries = 0; tries < 25; tries++, idx++) {
    if (idx >= MAX_CHANGE_INDEX) throw new ChangeError('CHANGE_EXHAUSTED', `Wechselgeld-Adressen aufgebraucht (${MAX_CHANGE_INDEX})`);
    const path = changePath(view.base, idx);
    const address = view.addr(idx);
    const used = await withRetry(() => o.isUsed([address]));
    const c = used.get(address);
    if (c == null) throw new ChangeError('CHANGE_UNKNOWN', 'Verlauf der Wechselgeld-Adresse unbekannt');
    if (c === 0) return { index: idx, path, address };
  }
  throw new ChangeError('CHANGE_EXHAUSTED', 'Keine unbenutzte Wechselgeld-Adresse gefunden');
}

/**
 * Prüfung der FERTIGEN Transaktion (aus den Bytes). Die Adresse kommt von `rederive(path)` – ein ANDERER Rechenweg als beim Bauen
 * (voller Pfad aus dem Seed, @bsv/sdk HD.derive, statt Zwischenspeicher). Der Wechselgeld-Ausgang steht an der erwarteten Stelle
 * (nach den Empfängern), geht an genau diese Adresse mit genau diesem Betrag und NICHT an einen Empfänger.
 */
export function verifyChangeOutput(
  rawHex: string,
  o: { rederive: (path: string) => string; path: string; address: string; recipientCount: number; changeSats: number }
): true {
  let tx: Transaction;
  try {
    tx = txFromCheckedHex(rawHex);
  } catch {
    throw new ChangeError('CHANGE_VERIFY', 'Gebaute Transaktion unlesbar – Senden abgebrochen');
  }
  const mine = o.rederive(o.path);
  if (typeof mine !== 'string' || mine !== o.address) {
    throw new ChangeError('CHANGE_VERIFY', 'Wechselgeld-Adresse stimmt nicht mit der Neuableitung aus dem Seed überein – Senden abgebrochen');
  }
  const scriptHex = new P2PKH().lock(mine).toHex();
  const n = o.recipientCount;
  if (o.changeSats > 0) {
    if (tx.outputs.length !== n + 1) throw new ChangeError('CHANGE_VERIFY', 'Wechselgeld-Ausgang fehlt – Senden abgebrochen');
    const c = tx.outputs[n];
    if (c.lockingScript.toHex() !== scriptHex || Number(c.satoshis) !== o.changeSats) {
      throw new ChangeError('CHANGE_VERIFY', 'Wechselgeld geht nicht an die eigene Wechselgeld-Adresse – Senden abgebrochen');
    }
  } else if (tx.outputs.length !== n) {
    throw new ChangeError('CHANGE_VERIFY', 'Unerwarteter Zusatz-Ausgang – Senden abgebrochen');
  }
  for (let i = 0; i < n; i++) {
    if (tx.outputs[i].lockingScript.toHex() === scriptHex) throw new ChangeError('CHANGE_VERIFY', 'Ein Empfänger ist die eigene Wechselgeld-Adresse – Senden abgebrochen');
  }
  return true;
}

/** Unabhängige Neuableitung (voller Pfad aus dem Seed) – ANDERER Rechenweg als HdDeriver. */
export function rederiveAddress(ctx: WalletCtx): (path: string) => string {
  return (p) => deriveAddress(ctx.mnemonic, p, ctx.passphrase ?? '', ctx.net);
}

/** Fehlertext/-code eines gescheiterten Sendens → KÖNNTE die TX im Netz sein? Nur eine KLARE Ablehnung (HTTP-Fehler vom Server) heißt: nein. */
export function mayHaveBeenBroadcast(err: unknown): boolean {
  const e = err as { code?: string; message?: string } | null;
  if (e?.code === 'BROADCAST_UNCERTAIN') return true;
  const msg = String(e?.message ?? '');
  return !/^Broadcast HTTP \d+:/.test(msg) || /^Broadcast HTTP (5\d\d|429|408):/.test(msg);
}
