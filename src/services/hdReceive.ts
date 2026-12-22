/**
 * 1.0.5: Rotating receive addresses for HD wallets (same rules as Desktop wallet-receive.cjs, same test vectors).
 *
 * The receive screen shows the first UNUSED address of the wallet's HD receive chain (<account>/0/i) and moves on once a payment
 * has arrived there.
 *  1. Every seed wallet rotates. Path <account>/0/<index>: on that chain. Kallubi original derivation: its own address is shown while
 *     unused; once used, the first unused address of the BIP44 receive chain m/44'/0'/0'/0/i of the SAME seed + passphrase (always
 *     scanned and counted). Change stays at the Kallubi address (unchanged). WIF imports, single paths and change-chain paths stay fixed.
 *     "Kallubi address used" is stored as flag 1 under the Kallubi address itself (never a chain key).
 *  2. Shown index = max(saved cursor, highest USED receive index + 1, index of the wallet's own address) – the chain is the truth.
 *  3. Never more than GAP (20) past the highest used index, so a restore with gap 20 always finds every payment.
 *  4. The cursor only grows; stored in the encrypted counter store (changeStore) under the public address of <account>/0/0 – never the
 *     same key as a change chain (address of <account>/1/0).
 *  5. The wallet's original address always stays valid and is always counted, like every receive address 0..shown.
 *  6. Final round 1.0.5 (same as Desktop): every address 0..max(saved cursor, shown index) is ALWAYS counted (no gap cap), so a wrong
 *     "used" answer that once moved the cursor far ahead never hides a payment after a restart. A light check moves the cursor only
 *     to "highest used + 1" inside the range shown so far; a hit further ahead counts only after its history confirms it (txid).
 */
import { getDeriver, type WalletCtx } from './hdChange';
import { receivePath } from './hdPath';
import { accountBaseFromPath } from './scan';
import { GAP_LIMIT_RECEIVE, MAX_SCAN_ADDRESSES } from '../config/wallet';
import type { Net } from './network';

export const RECEIVE_GAP = GAP_LIMIT_RECEIVE;
export const MAX_RECEIVE_INDEX = MAX_SCAN_ADDRESSES;
export { receivePath };

/** { base, mainIdx } when the wallet path is <account>/0/<index>, else null. */
export function parseReceivePath(p: string): { base: string; mainIdx: number } | null {
  const m = /^(m(?:\/\d+'?)*)\/0\/(\d+)$/.exec(String(p ?? ''));
  if (!m || !accountBaseFromPath(String(p))) return null;
  const idx = Number(m[2]);
  if (!Number.isSafeInteger(idx) || idx >= MAX_RECEIVE_INDEX) return null;
  return { base: m[1]!, mainIdx: idx };
}

/** Pure: index to show. usedMax = -1 when nothing used. */
export function shownIndex(persisted: unknown, usedMax: unknown, mainIdx: unknown, gap: number = RECEIVE_GAP): number {
  const g = Number.isInteger(gap) && gap > 0 ? gap : RECEIVE_GAP;
  const p = Number.isSafeInteger(persisted) && (persisted as number) > 0 ? (persisted as number) : 0;
  const u = Number.isSafeInteger(usedMax) && (usedMax as number) >= 0 ? (usedMax as number) : -1;
  const m = Number.isSafeInteger(mainIdx) && (mainIdx as number) > 0 ? (mainIdx as number) : 0;
  let idx = Math.max(p, u + 1, m);
  const cap = Math.max(m, u + g);
  if (idx > cap) idx = cap;
  if (idx > MAX_RECEIVE_INDEX - 1) idx = MAX_RECEIVE_INDEX - 1;
  return idx;
}

/** Highest used index of the receive chain of base from paths. -1 = none. */
export function usedMaxFromPaths(paths: string[], base: string): number {
  let m = -1;
  const pre = base + '/0/';
  for (const p of paths) {
    if (typeof p !== 'string' || !p.startsWith(pre)) continue;
    const rest = p.slice(pre.length);
    if (!/^\d+$/.test(rest)) continue;
    const i = Number(rest);
    if (Number.isSafeInteger(i) && i > m) m = i;
  }
  return m;
}

export const BIP44_RECEIVE_BASE = "m/44'/0'/0'";
export type ReceiveView = { base: string; mainIdx: number; net: Net; addr: (i: number) => string; chainId: string; kallubi: boolean; kallubiAddr: string | null };

export function receiveView(ctx: WalletCtx): ReceiveView | null {
  if (!ctx || !ctx.mnemonic || !ctx.path || ctx.path === 'wif') return null;
  const rb = ctx.path === 'kallubi' ? { base: BIP44_RECEIVE_BASE, mainIdx: 0 } : parseReceivePath(ctx.path);
  if (!rb) return null;
  const d = getDeriver(ctx.mnemonic, ctx.passphrase ?? '', ctx.net);
  const addr = (i: number) => d.address(receivePath(rb.base, i));
  const kallubi = ctx.path === 'kallubi';
  return { base: rb.base, mainIdx: rb.mainIdx, net: ctx.net, addr, chainId: addr(0), kallubi, kallubiAddr: kallubi ? ctx.address : null };
}

/** Shared decision (same as Desktop wallet-receive.cjs decide): index -1 = Kallubi phase (show the Kallubi address). */
export function decideReceive(rv: ReceiveView, persisted: number, usedMax: number, kallubiUsed: boolean): ReceiveInfo {
  if (rv.kallubi && rv.kallubiAddr && !(persisted > 0) && usedMax < 0 && !kallubiUsed) return { address: rv.kallubiAddr, path: 'kallubi', index: -1, rotating: true };
  const idx = shownIndex(persisted, usedMax, rv.mainIdx);
  return { address: rv.addr(idx), path: receivePath(rv.base, idx), index: idx, rotating: true };
}

export type ReceiveInfo = { address: string; path: string; index: number | null; rotating: boolean };

/** Highest receive index ever handed out: max(saved cursor, shown index). Everything 0..this is always counted. */
export function seenTop(persisted: number, shown: number | null): number {
  const p = Number.isSafeInteger(persisted) && persisted > 0 ? persisted : 0;
  const s = Number.isSafeInteger(shown) && (shown as number) > 0 ? (shown as number) : 0;
  return Math.min(MAX_RECEIVE_INDEX - 1, Math.max(p, s));
}

/* Hits ahead of the shown range must be confirmed by a real history entry (txid); same as Desktop wallet-receive.cjs confirmAhead.
 * Tries the highest few; an address that did not confirm is not asked again for CONFIRM_RETRY_MS (memory only, cleared on lock). */
export const CONFIRM_TRIES = 3;
const CONFIRM_RETRY_MS = 5 * 60 * 1000;
const notConfirmed = new Map<string, number>();
export function clearConfirm(): void { notConfirmed.clear(); }
export async function confirmAhead(cands: { i: number; a: string }[], confirm: ((a: string) => Promise<boolean>) | null): Promise<number> {
  if (!confirm) return -1;
  const list = cands.slice().sort((x, y) => y.i - x.i);
  let tries = 0;
  for (const c of list) {
    if (tries >= CONFIRM_TRIES) break;
    const t = notConfirmed.get(c.a);
    if (t && Date.now() - t < CONFIRM_RETRY_MS) continue;
    tries++;
    let ok = false;
    try { ok = (await confirm(c.a)) === true; } catch { ok = false; }
    if (ok) return c.i;
    notConfirmed.set(c.a, Date.now());
  }
  return -1;
}
