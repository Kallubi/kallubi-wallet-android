/**
 * 1.0.5: paired Offline Signer (watch-only) – rotate the shown receive address inside the pairing set's fixed receive list.
 * Same rules as seed wallets and as Desktop wallet-receive.cjs offlineCheck: forward-only cursor (encrypted counter store), max gap 20,
 * ONE bulk "used" request for the shown address + the next 19, the chain decides, a missing answer moves nothing.
 * The signer balance (vendor fundsOf) always counts every address of the set. Set exhausted (last address used) → show the last one
 * with a re-pair hint.
 * Final round 1.0.5 (same as Desktop): a hit ahead of the shown range counts only after a history confirmation; account pairings report
 * every shown index to the signer store (opts.noteShown) so the signer balance always counts 0..shown; opts.shown = the stored value.
 */
import { fetchAddressesUsed, fetchHistoryIdsBulk } from '../chain';
import { withRetry } from '../restore';
import { bumpChange, loadChange } from '../changeStore';
import { confirmAhead, RECEIVE_GAP, shownIndex } from '../hdReceive';

/** 1.0.5 final round: a receive hit ahead of the shown range counts only with a real history entry (txid). */
export async function hasHistory(a: string): Promise<boolean> {
  const l = await fetchHistoryIdsBulk([a]);
  return Array.isArray(l) && l.some((x) => /^[0-9a-f]{64}$/i.test(String(x?.txid ?? '')));
}

export type OfflineReceive = { advanced: boolean; address: string; index: number; count: number; exhausted: boolean };

export function offlinePick(count: number, persisted: unknown, usedMax: unknown): { index: number; exhausted: boolean } | null {
  const n = Number.isSafeInteger(count) && count > 0 ? count : 0;
  if (!n) return null;
  const u = Number.isSafeInteger(usedMax) ? (usedMax as number) : -1;
  return { index: Math.min(shownIndex(persisted, u, 0), n - 1), exhausted: u >= n - 1 };
}

const mem = new Map<string, number>(); // first set address → highest used index seen (cleared on lock)
export function clearOfflineReceive(): void { mem.clear(); }

async function offlineHistoryOk(a: string): Promise<boolean> {
  try { return (await hasHistory(a)) === true; } catch { return false; }
}

export async function checkOfflineReceive(list: string[], more?: (from: number) => Promise<string[]>, opts: { shown?: number; noteShown?: (i: number) => Promise<unknown> } = {}): Promise<OfflineReceive> {
  if (!Array.isArray(list) || !list.length) throw new Error('OTHER');
  let addrs = list.slice();
  const first = addrs[0]!;
  let persisted = 0;
  try { persisted = (await loadChange())[first] ?? 0; } catch { persisted = 0; }
  if (Number.isSafeInteger(opts.shown) && (opts.shown as number) > persisted) persisted = opts.shown as number;
  let usedMax = mem.get(first) ?? -1;
  // Account pairing (public account key): addresses are derived on demand, so the list never runs out.
  const ensure = async () => {
    if (!more) return;
    const need = Math.max(persisted, usedMax + 1) + RECEIVE_GAP + 1;
    for (let k = 0; addrs.length < need && k < 10; k++) {
      const add = await more(addrs.length);
      if (!Array.isArray(add) || !add.length) throw new Error('Verlauf unbekannt (Antwort unvollständig)');
      addrs = addrs.concat(add);
    }
  };
  await ensure();
  const before = offlinePick(addrs.length, persisted, usedMax)!;
  if (!before.exhausted) {
    const start = before.index;
    const win = addrs.slice(start, start + RECEIVE_GAP);
    const m = await withRetry(() => fetchAddressesUsed(win));
    const hits: { i: number; a: string }[] = [];
    win.forEach((a, k) => {
      const c = m.get(a);
      if (c == null) throw new Error('Verlauf unbekannt (Antwort unvollständig)');
      if (!(c > 0)) return;
      hits.push({ i: start + k, a });
    });
    hits.sort((x, y) => x.i - y.i);
    for (const h of hits) {
      if (!(h.i > usedMax)) continue;
      const shownBefore = offlinePick(addrs.length, persisted, usedMax)!.index;
      const shownAfter = offlinePick(addrs.length, persisted, h.i)!.index;
      if (shownAfter > shownBefore) {
        if (!(await offlineHistoryOk(h.a))) continue;
        usedMax = h.i;
      } else {
        usedMax = h.i;
      }
    }
  }
  mem.set(first, Math.max(usedMax, mem.get(first) ?? -1));
  await ensure();
  const after = offlinePick(addrs.length, persisted, usedMax)!;
  if (after.index > persisted) bumpChange(first, after.index).catch(() => {});
  if (opts.noteShown) { try { await opts.noteShown(Math.max(after.index, persisted)); } catch { /* the counter store still has it */ } }
  return { advanced: after.index !== before.index, address: addrs[after.index]!, index: after.index, count: addrs.length, exhausted: more ? false : after.exhausted };
}
