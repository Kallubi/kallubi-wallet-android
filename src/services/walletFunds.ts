/**
 * r4 (Runde 4): Guthaben + ausgebbare Münzen einer Wallet über ALLE eigenen Adressen:
 * die Wallet-Adresse (Empfang) UND die vergebenen Wechselgeld-Adressen der Kette …/1/i (siehe hdChange.ts).
 * Wallets ohne HD-Kette (WIF, Kallubi-Original, Einzel-Pfade) verhalten sich wie bisher (nur die eine Adresse).
 *
 * Fehler → Fehler (nie stillschweigend 0): die Oberfläche zeigt dann „Saldo unbekannt“.
 * Abruf sparsam (Datendienst: 3 Anfragen/Sekunde): Salden aller Adressen in Bulk (20 je Anfrage), UTXO-Listen nur für Adressen mit Guthaben
 * oder lokalem Eintrag. Die Wechselgeld-Kette wird je Sitzung EINMAL mit Gap-Suche durchsucht (und bei jedem Senden frisch);
 * danach genügen Zähler + Sitzungswissen.
 */
import { applyPendingToUtxos, hasPendingFor, pendingCount } from './pending';
import { fetchAddressUtxos, fetchAddressUtxosRaw, fetchAddressUtxosRawBulk, fetchAddressesUsed, fetchBalancesBulk, Utxo } from './chain';
import { bumpChange, loadChange, repairChange } from './changeStore';
import { chainView, changePath, clearDeriverCache, discoverUsedMax, getDeriver, MAX_CHANGE_INDEX, nextIndex, CHANGE_GAP, type WalletCtx } from './hdChange';
import { accountBaseFromPath } from './scan';
import { scanStream, withRetry, type Family } from './restore';
import { GAP_LIMIT_CHANGE, GAP_LIMIT_RECEIVE, MAX_SCAN_ADDRESSES } from '../config/wallet';
import { clearOfflineReceive, hasHistory } from './offline/offlineReceive';
import { clearConfirm, confirmAhead, decideReceive, MAX_RECEIVE_INDEX, RECEIVE_GAP, receivePath, receiveView, seenTop, type ReceiveInfo, type ReceiveView } from './hdReceive';

export type Coin = Utxo & { address: string; path: string };
export type FundSource = { address: string; path: string; utxos: Utxo[]; sats: number };
export type ChangeInfo = {
  base: string;
  chainId: string;
  /** gespeicherter Zähler (Absicherung) */
  persisted: number;
  /** höchster benutzter Index laut Kette (-1 = keiner) */
  usedMax: number;
  /** alle bisher vergebenen Wechselgeld-Adressen 0…Frontier-1 */
  addresses: string[];
};
/** found = r24: bei der Konto-Suche NEU gefundene Pfade (noch nicht in extraPaths) – der Aufrufer merkt sie dauerhaft (knownPaths). */
/** receive = 1.0.5: address to show on the receive screen (rotating for HD wallets); null = the fixed wallet address. */
export type Funds = { sats: number; sources: FundSource[]; coins: Coin[]; change: ChangeInfo | null; found: string[]; receive: ReceiveInfo | null };

/** Je Sitzung: höchster benutzter Index je Kette (Kennung → Index). Beim Sperren geleert. */
const knownUsed = new Map<string, number>();
/** 1.0.5: Kallubi original addresses known as used in this session (cleared on lock). */
const kallubiUsedMem = new Set<string>();
/** r24: je Sitzung: Treffer der Konto-Suche je Konto (Kennung = Adresse von <Konto>/0/0 → Pfade). Beim Sperren geleert. */
const accountHits = new Map<string, string[]>();
/**
 * Nachtrag 9 (gleich wie Desktop wallet-sweep.cjs): UTXO-Listen je Sitzung (öffentlich, ohne Schlüssel) – nur für die ANZEIGE wiederverwendet,
 * wenn der Saldo der Adresse gleich blieb, nichts lokal offen ist und sie höchstens UTXO_REUSE_MS alt ist. Senden (strict) holt immer frisch.
 */
export const UTXO_REUSE_MS = 3 * 60 * 1000;
const utxoMemo = new Map<string, { sats: number; at: number; raw: Utxo[] }>();
export function clearFundsSession(): void {
  clearOfflineReceive();
  clearConfirm();
  knownUsed.clear();
  kallubiUsedMem.clear();
  accountHits.clear();
  utxoMemo.clear();
  clearDeriverCache();
}

/** Zähler einer Kette hinter `index` setzen (Sitzungswissen sofort, Platte best effort). Nach einem Senden, das angekommen sein KÖNNTE. */
export async function noteChangeUsed(chainId: string, index: number): Promise<void> {
  knownUsed.set(chainId, Math.max(knownUsed.get(chainId) ?? -1, index));
  await bumpChange(chainId, index + 1).catch(() => {});
}

/** r22: wie viele gemerkte Pfade höchstens (wie Desktop knownPaths) */
export const MAX_EXTRA_PATHS = 2000;
const EXTRA_PATH_RE = /^(kallubi|m(\/\d{1,10}'?){1,8})$/;

/**
 * r22: gemerkte Pfade (Wiederherstellung über mehrere Pfade/Arten) → Adressen, IMMER neu aus dem Seed abgeleitet.
 * Ein veränderter Datensatz kann so nie eine fremde Adresse einschleusen. WIF-Wallets haben keine weiteren Pfade.
 */
export function extraAddresses(ctx: WalletCtx): { address: string; path: string }[] {
  const list = Array.isArray(ctx.extraPaths) ? ctx.extraPaths : [];
  if (!list.length || !ctx.mnemonic || ctx.path === 'wif') return [];
  const d = getDeriver(ctx.mnemonic, ctx.passphrase ?? '', ctx.net);
  const out: { address: string; path: string }[] = [];
  for (const p of list.slice(0, MAX_EXTRA_PATHS)) {
    if (typeof p !== 'string' || !EXTRA_PATH_RE.test(p)) continue;
    try { out.push({ address: d.address(p), path: p }); } catch { /* ungültiger Pfad → ignorieren */ }
  }
  return out;
}

/** r24: Standard-Konto, das Desktop immer mitsucht (wallet-scan.cjs BIP44_ACCOUNT). */
export const BIP44_ACCOUNT = "m/44'/0'/0'";

/** r24: Konten, die bei jedem Laden neu durchsucht werden – GLEICHE Regel wie Desktop wallet-sweep.cjs accountBases. */
export function accountBases(ctx: WalletCtx): string[] {
  if (!ctx.mnemonic || ctx.path === 'wif') return [];
  const set = new Set<string>([BIP44_ACCOUNT]);
  const own = accountBaseFromPath(ctx.path);
  if (own) set.add(own);
  for (const p of Array.isArray(ctx.extraPaths) ? ctx.extraPaths.slice(0, MAX_EXTRA_PATHS) : []) {
    if (typeof p !== 'string' || !EXTRA_PATH_RE.test(p)) continue;
    const b = accountBaseFromPath(p);
    if (b) set.add(b);
  }
  return Array.from(set);
}

/**
 * r24 (Kallubi 12:32 „sicher und gleich“): Gap-Suche je Konto wie Desktop fundsForSession (Empfang Lücke 20, Wechselgeld Lücke 20).
 * Je Sitzung einmal, bei jedem Senden (discover) frisch. Netzfehler/unvollständige Antwort → Fehler (nie als „leer“ werten).
 * Gemerkte Pfade bleiben immer zusätzlich dabei (extraAddresses) – es geht nie ein gefundener Pfad verloren.
 */
export async function discoverAccounts(ctx: WalletCtx, force = false): Promise<{ address: string; path: string }[]> {
  const bases = accountBases(ctx);
  if (!bases.length) return [];
  const d = getDeriver(ctx.mnemonic, ctx.passphrase ?? '', ctx.net);
  const isUsed = (a: string[]) => withRetry(() => fetchAddressesUsed(a));
  const out: { address: string; path: string }[] = [];
  for (const base of bases) {
    const key = d.address(base + '/0/0');
    let paths = force ? undefined : accountHits.get(key);
    if (!paths) {
      const fam: Family = { id: 'acct', label: base, base, chains: [0, 1], gap: GAP_LIMIT_RECEIVE };
      const recv = await scanStream(d, fam, 0, isUsed, () => {}, MAX_SCAN_ADDRESSES);
      const chg = await scanStream(d, { ...fam, gap: Math.max(GAP_LIMIT_CHANGE, GAP_LIMIT_RECEIVE) }, 1, isUsed, () => {}, MAX_SCAN_ADDRESSES);
      paths = [...recv, ...chg].map((h) => h.path);
      accountHits.set(key, paths);
    }
    for (const p of paths) out.push({ address: d.address(p), path: p });
  }
  return out;
}

export async function collectFunds(ctx: WalletCtx, opts: { discover?: boolean; strict?: boolean; fresh?: boolean } = {}): Promise<Funds> {
  const fresh = !!(opts.fresh || opts.strict); // Nachtrag 9: Senden = immer frische UTXO-Listen
  const view = chainView(ctx);
  const extras = extraAddresses(ctx);
  const accounts = await discoverAccounts(ctx, !!opts.discover); // r24: Konto-Suche wie Desktop
  const knownSet = new Set<string>([ctx.path, ...(Array.isArray(ctx.extraPaths) ? ctx.extraPaths : [])]);
  const found = Array.from(new Set(accounts.map((a) => a.path).filter((p) => !knownSet.has(p))));
  const rview = receiveView(ctx); // 1.0.5: rotating receive chain → never the single-address shortcut
  if (!view && !rview && !extras.length && !accounts.some((a) => a.address !== ctx.address)) {
    const utxos = await fetchAddressUtxos(ctx.address);
    const sats = utxos.reduce((s, u) => s + u.value, 0);
    const sources = utxos.length ? [{ address: ctx.address, path: ctx.path, utxos, sats }] : [];
    return { sats, sources, coins: utxos.map((u) => ({ ...u, address: ctx.address, path: ctx.path })), change: null, found, receive: null };
  }
  let change: ChangeInfo | null = null;
  const all: { address: string; path: string }[] = [{ address: ctx.address, path: ctx.path }];
  if (view) {
  // 1) Zähler (Lesefehler: beim Senden streng = Abbruch, sonst nur das Sitzungswissen)
  let persisted = 0;
  try {
    persisted = (await loadChange())[view.chainId] ?? 0;
  } catch (e) {
    if (opts.strict) {
      // beschädigt: sichern + leer neu beginnen (die Kette bestimmt die nächste Adresse); nicht schreibbar → Abbruch
      try { await repairChange(); } catch { throw new Error('Wechselgeld-Zähler nicht lesbar – Senden abgebrochen'); }
      persisted = 0;
    }
  }
  // 2) Kette: je Sitzung einmal, bei jedem Senden frisch (Gap-Suche über …/1/i; Netzfehler → Fehler)
  let usedMax = knownUsed.get(view.chainId) ?? -1;
  if (opts.discover || !knownUsed.has(view.chainId)) {
    const found = await discoverUsedMax(view, fetchAddressesUsed);
    usedMax = Math.max(usedMax, found);
    knownUsed.set(view.chainId, usedMax);
  }
  if (usedMax + 1 > persisted) bumpChange(view.chainId, usedMax + 1).catch(() => {}); // Zähler an die Kette angleichen (nur erhöhen)
  // 3) Kandidaten: alle vergebenen Wechselgeld-Adressen (auch hinter einer Lücke) + Empfangsadresse
  let pendingMax = -1;
  const top = Math.min(MAX_CHANGE_INDEX, Math.max(persisted, usedMax + 1) + CHANGE_GAP);
  if (pendingCount() > 0) for (let i = 0; i < top; i++) if (hasPendingFor(view.addr(i))) pendingMax = i;
  // Nächste Wechselgeld-Adresse plus Lücke mit abfragen: eine extern gesendete TX (anderes Gerät, gleicher Seed)
  // legt Wechselgeld auf den nächsten Index, ohne dass diese App den Zähler erhöht. Solange die Sitzung die Kette
  // schon einmal durchsucht hat, bliebe usedMax sonst alt, und das neue Wechselgeld fehlte im Saldo, bis gesperrt wird.
  const assigned = Math.min(MAX_CHANGE_INDEX, nextIndex(persisted, usedMax, pendingMax));
  const frontier = Math.min(MAX_CHANGE_INDEX, assigned + CHANGE_GAP);
  const addresses: string[] = [];
  for (let i = 0; i < assigned; i++) addresses.push(view.addr(i));
  change = { base: view.base, chainId: view.chainId, persisted, usedMax, addresses };
  all.push(...addresses.map((a, i) => ({ address: a, path: changePath(view.base, i) })));
  // Lookahead nur für den Saldo, nicht als „vergebene“ Wechselgeld-Adressen.
  for (let i = assigned; i < frontier; i++) all.push({ address: view.addr(i), path: changePath(view.base, i) });
  }
  // 1.0.5: rotating receive chain – every receive address 0..shown is always a candidate (balance, coins, sending)
  let receive: ReceiveInfo | null = null;
  if (rview) {
    const rc = await receiveCursor(rview, accounts.map((a) => a.path), !opts.discover, true);
    const { top, ...shown } = rc;
    receive = shown;
    // final round: every receive address 0..max(saved cursor, shown) is a candidate (no gap cap)
    for (let i = 0; i <= top; i++) all.push({ address: rview.addr(i), path: receivePath(rview.base, i) });
  }
  all.push(...extras); // r22: alle beim Wiederherstellen gefundenen Adressen (andere Arten/Konten/Ketten)
  all.push(...accounts); // r24: Treffer der Konto-Suche (wie Desktop)
  const uniq = all.filter((x, i) => all.findIndex((y) => y.address === x.address) === i);
  let balances: Map<string, number> | null = null;
  if (uniq.length > 1) balances = await fetchBalancesBulk(uniq.map((x) => x.address));
  // Nachtrag 9: UTXO-Listen parallel (vorher eine nach der anderen; Takt/Limit regelt chain.ts), Reihenfolge bleibt die der Kandidaten
  const todo = uniq.filter((a) => !(balances && (balances.get(a.address) ?? 0) === 0 && !hasPendingFor(a.address)));
  // 1.0.5: Listen, die nicht aus dem Zwischenspeicher kommen, in einem Rutsch (20 Adressen je Anfrage) statt eine Anfrage je Adresse
  const cached = new Map<string, Utxo[]>();
  const missing: string[] = [];
  for (const a of todo) {
    const hit = utxoMemo.get(a.address);
    const bal = balances ? balances.get(a.address) ?? 0 : -1;
    if (!fresh && balances && hit && hit.sats === bal && Date.now() - hit.at <= UTXO_REUSE_MS && !hasPendingFor(a.address)) cached.set(a.address, hit.raw);
    else missing.push(a.address);
  }
  const loaded = missing.length > 1 ? await fetchAddressUtxosRawBulk(missing) : new Map<string, Utxo[]>(missing.length ? [[missing[0]!, await fetchAddressUtxosRaw(missing[0]!)]] : []);
  const got = todo.map((a) => {
    let raw = cached.get(a.address);
    if (!raw) {
      raw = loaded.get(a.address);
      if (!raw) throw new Error('Unerwartete Antwort vom Server');
      if (balances) utxoMemo.set(a.address, { sats: balances.get(a.address) ?? 0, at: Date.now(), raw });
    }
    return applyPendingToUtxos(a.address, raw);
  });
  const sources: FundSource[] = [];
  todo.forEach((a, i) => {
    const utxos = got[i] as Utxo[];
    const sats = utxos.reduce((s, u) => s + u.value, 0);
    if (sats > 0) sources.push({ address: a.address, path: a.path, utxos, sats });
  });
  const sats = sources.reduce((s, x) => s + x.sats, 0);
  const coins: Coin[] = sources.flatMap((s) => s.utxos.map((u) => ({ ...u, address: s.address, path: s.path })));
  return { sats, sources, coins, change, found, receive };
}

/** 1.0.5: saved cursor + Kallubi flag (encrypted counter store). Read errors → 0/false (the chain decides). */
async function receiveState(rview: ReceiveView): Promise<{ persisted: number; kUsed: boolean }> {
  let m: Record<string, number> = {};
  try { m = await loadChange(); } catch { /* the chain decides */ }
  const persisted = m[rview.chainId] ?? 0;
  const kUsed = !rview.kallubi || (!!rview.kallubiAddr && (kallubiUsedMem.has(rview.kallubiAddr) || (m[rview.kallubiAddr] ?? 0) >= 1));
  return { persisted, kUsed };
}

/**
 * 1.0.5: receive address to show. Chain knowledge = session memory + account scan hits. check = also ask the network about the shown
 * address and the next RECEIVE_GAP-1 in ONE bulk request (Kallubi phase: the Kallubi address + the first RECEIVE_GAP-1 of the chain).
 * A send runs the full account scan instead and skips this. Unknown answer → error (never guess). Cursor only grows.
 */
async function historyOk(a: string): Promise<boolean> {
  try { return (await hasHistory(a)) === true; } catch { return false; }
}
/** N10: ein benutzt-Treffer, der den angezeigten Index vorruecken wuerde, zaehlt nur mit Verlaufs-Eintrag.
 *  Ohne Guthaben auf der Adresse gilt je Sitzung ein Limit von RECEIVE_GAP Schritten. */
async function acceptReceiveHit(rview: ReceiveView, persisted: number, used: number, kUsed: boolean, i: number, addr: string): Promise<number> {
  if (!(i > used)) return used;
  const before = decideReceive(rview, persisted, used, kUsed);
  const after = decideReceive(rview, persisted, i, kUsed);
  const advances = (after.index ?? 0) > (before.index ?? 0) || ((before.index ?? 0) < 0 && (after.index ?? 0) >= 0);
  if (!advances) return i;
  if (!(await historyOk(addr))) return used;
  return i; // N10: bestaetigter Verlauf rueckt vor; kein Sitzungslimit, weil eine ausgegebene echte Zahlung Guthaben 0 hat
}

/** N10 (F3): indices i of base/0/i in the scanned paths. */
function receiveIdxFromPaths(paths: string[], base: string): number[] {
  const out: number[] = [];
  const pre = base + '/0/';
  for (const p of paths) {
    if (typeof p !== 'string' || !p.startsWith(pre)) continue;
    const rest = p.slice(pre.length);
    if (!/^\d+$/.test(rest)) continue;
    const i = Number(rest);
    if (Number.isSafeInteger(i) && i < MAX_RECEIVE_INDEX) out.push(i);
  }
  return out;
}

async function receiveCursor(rview: ReceiveView, scannedPaths: string[], check: boolean, deep = false): Promise<ReceiveInfo & { top: number }> {
  const st = await receiveState(rview);
  let kUsed = st.kUsed;
  // N10 (F3, 16.12.): hits of the account gap scan are bulk "used" answers without a history check. A hit that would move the shown
  // address on counts only when its history has a real entry (highest first, at most CONFIRM_TRIES requests, same as Desktop confirmFunds).
  // Hits inside the range handed out before (saved cursor) do not move anything and count without a request.
  let used = knownUsed.get(rview.chainId) ?? -1;
  const scanIdx = receiveIdxFromPaths(scannedPaths, rview.base).filter((i) => i > used);
  if (scanIdx.length) {
    const before = decideReceive(rview, st.persisted, used, kUsed);
    const advances = (i: number) => {
      const after = decideReceive(rview, st.persisted, i, kUsed);
      return (after.index ?? 0) > (before.index ?? 0) || ((before.index ?? 0) < 0 && (after.index ?? 0) >= 0);
    };
    const quiet = scanIdx.filter((i) => !advances(i));
    if (quiet.length) used = Math.max(used, ...quiet);
    const ahead = scanIdx.filter((i) => i > used && advances(i)).map((i) => ({ i, a: rview.addr(i) }));
    if (ahead.length) {
      const ok = await confirmAhead(ahead, historyOk);
      if (ok > used) used = ok;
    }
  }
  // Final round: addresses handed out before (saved cursor) beyond the gap scan's reach are asked too (balance load only; normally none)
  if (deep && st.persisted > used + RECEIVE_GAP) {
    const from = used + RECEIVE_GAP + 1;
    const to = Math.min(MAX_RECEIVE_INDEX - 1, st.persisted);
    for (let s0 = from; s0 <= to; s0 += RECEIVE_GAP) {
      const group: { i: number; a: string }[] = [];
      for (let i = s0; i <= Math.min(to, s0 + RECEIVE_GAP - 1); i++) group.push({ i, a: rview.addr(i) });
      const m = await withRetry(() => fetchAddressesUsed(group.map((g) => g.a)));
      for (const g of group) {
        const c = m.get(g.a);
        if (c == null) throw new Error('Verlauf unbekannt (Antwort unvollständig)');
        if (c > 0 && g.i > used) used = await acceptReceiveHit(rview, st.persisted, used, kUsed, g.i, g.a);
      }
    }
  }
  let d = decideReceive(rview, st.persisted, used, kUsed);
  if (check) {
    const start = Math.max(0, d.index ?? 0);
    const win: string[] = [];
    if ((d.index ?? 0) < 0 && rview.kallubiAddr) win.push(rview.kallubiAddr);
    for (let i = start; i < Math.min(MAX_RECEIVE_INDEX, start + RECEIVE_GAP) && win.length < RECEIVE_GAP; i++) win.push(rview.addr(i));
    const m = await withRetry(() => fetchAddressesUsed(win));
    const kPhase = (d.index ?? 0) < 0;
    // shown range = the shown address and everything handed out before (saved cursor); the Kallubi phase shows only the Kallubi address
    const hits: { i: number; a: string }[] = [];
    let kHit = false;
    win.forEach((a, k) => {
      const c = m.get(a);
      if (c == null) throw new Error('Verlauf unbekannt (Antwort unvollständig)');
      if (!(c > 0)) return;
      if (kPhase && k === 0) { kHit = true; return; }
      const i = start + (kPhase ? k - 1 : k);
      hits.push({ i, a });
    });
    if (kHit && !kUsed && rview.kallubiAddr) {
      if (await historyOk(rview.kallubiAddr)) {
        kUsed = true;
      }
    }
    hits.sort((x, y) => x.i - y.i);
    for (const h of hits) used = await acceptReceiveHit(rview, st.persisted, used, kUsed, h.i, h.a);
    d = decideReceive(rview, st.persisted, used, kUsed);
  }
  knownUsed.set(rview.chainId, used);
  if (rview.kallubi && rview.kallubiAddr && kUsed && !kallubiUsedMem.has(rview.kallubiAddr)) {
    kallubiUsedMem.add(rview.kallubiAddr);
    bumpChange(rview.kallubiAddr, 1).catch(() => {});
  }
  if ((d.index ?? 0) > st.persisted) bumpChange(rview.chainId, d.index as number).catch(() => {});
  return { ...d, top: seenTop(st.persisted, d.index) };
}

/** 1.0.5: light check for the receive screen (no balance load). advanced = the shown address changed → caller reloads the balance. */
export async function checkReceive(ctx: WalletCtx): Promise<{ advanced: boolean; receive: ReceiveInfo | null }> {
  const rview = receiveView(ctx);
  if (!rview) return { advanced: false, receive: null };
  const scanned = accountHits.get(rview.chainId) ?? [];
  const before = await receiveCursor(rview, scanned, false);
  const after = await receiveCursor(rview, scanned, true);
  const { top: _t, ...receive } = after;
  void _t;
  return { advanced: after.address !== before.address, receive };
}

/** 1.0.5: receive addresses 0..shown without network (session memory + saved cursor). [] = no rotating chain. */
async function receiveAddressesLocal(ctx: WalletCtx, extra = 0): Promise<string[]> {
  const rview = receiveView(ctx);
  if (!rview) return [];
  const st = await receiveState(rview);
  const d = decideReceive(rview, st.persisted, knownUsed.get(rview.chainId) ?? -1, st.kUsed);
  const out: string[] = [];
  for (let i = 0; i <= Math.min(MAX_RECEIVE_INDEX - 1, seenTop(st.persisted, d.index) + extra); i++) out.push(rview.addr(i));
  return out;
}

/** 1.0.5: receive address to show before the first balance load (no network). */
export async function receiveInfoLocal(ctx: WalletCtx): Promise<ReceiveInfo> {
  const rview = receiveView(ctx);
  if (!rview) return { address: ctx.address, path: ctx.path, index: null, rotating: false };
  const st = await receiveState(rview);
  return decideReceive(rview, st.persisted, knownUsed.get(rview.chainId) ?? -1, st.kUsed);
}

/**
 * Alle eigenen Adressen (Empfang + vergebene Wechselgeld-Adressen) für den Verlauf. Ist die Kette in dieser Sitzung noch nicht durchsucht,
 * wird das zuerst nachgeholt (sonst würde das Wechselgeld einer Sendung im Verlauf als „gesendet“ gezählt). Netzfehler → Fehler.
 */
export async function ownAddresses(ctx: WalletCtx): Promise<string[]> {
  const view = chainView(ctx);
  const extras = [...extraAddresses(ctx), ...(await discoverAccounts(ctx))].map((x) => x.address); // r24: auch Konto-Suche
  extras.push(...(await receiveAddressesLocal(ctx))); // 1.0.5: rotating receive addresses
  if (!view) return [ctx.address, ...extras].filter((a, i, l) => l.indexOf(a) === i);
  let persisted = 0;
  try {
    persisted = (await loadChange())[view.chainId] ?? 0;
  } catch { /* nur Sitzungswissen + Kette */ }
  if (!knownUsed.has(view.chainId)) {
    const found = await discoverUsedMax(view, fetchAddressesUsed);
    knownUsed.set(view.chainId, Math.max(found, knownUsed.get(view.chainId) ?? -1));
  }
  // Wie beim Saldo: nächste Wechselgeld-Adresse + Lücke, damit extern erzeugtes Wechselgeld im Verlauf als eigenes gilt.
  const n = Math.min(MAX_CHANGE_INDEX, nextIndex(persisted, knownUsed.get(view.chainId) ?? -1, -1) + CHANGE_GAP);
  const out = [ctx.address];
  for (let i = 0; i < n; i++) out.push(view.addr(i));
  out.push(...extras);
  return out.filter((a, i) => out.indexOf(a) === i);
}

/**
 * Karl-OK B2 (3.12.): eigene Adressen OHNE Netz – für die Prüfung des Rückerstattungsfelds beim Tausch.
 * Empfang, gemerkte Pfade, in dieser Sitzung gefundene Konto-Pfade, Wechselgeld bis zum gespeicherten Stand (mindestens die
 * ersten CHANGE_GAP) und die ersten Adressen der Standard-Konten. Alles neu aus dem Seed abgeleitet.
 */
export async function ownAddressesLocal(ctx: WalletCtx, gap = CHANGE_GAP): Promise<string[]> {
  const out: string[] = [ctx.address];
  try { out.push(...extraAddresses(ctx).map((x) => x.address)); } catch { /* weiter */ }
  if (ctx.mnemonic && ctx.path !== 'wif') {
    try {
      const d = getDeriver(ctx.mnemonic, ctx.passphrase ?? '', ctx.net);
      for (const base of accountBases(ctx)) {
        for (const p of accountHits.get(d.address(base + '/0/0')) ?? []) out.push(d.address(p));
        for (let i = 0; i < gap; i++) { out.push(d.address(`${base}/0/${i}`)); out.push(d.address(`${base}/1/${i}`)); }
      }
    } catch { /* weiter */ }
  }
  try { out.push(...(await receiveAddressesLocal(ctx, gap))); } catch { /* weiter */ } // 1.0.5: rotating receive addresses + gap
  const view = chainView(ctx);
  if (view) {
    let persisted = 0;
    try { persisted = (await loadChange())[view.chainId] ?? 0; } catch { /* nur Sitzungswissen */ }
    const n = Math.min(MAX_CHANGE_INDEX, Math.max(gap, nextIndex(persisted, knownUsed.get(view.chainId) ?? -1, -1) + gap));
    for (let i = 0; i < n; i++) { try { out.push(view.addr(i)); } catch { break; } }
  }
  return out.filter((a, i) => !!a && out.indexOf(a) === i);
}
