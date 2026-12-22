/**
 * F2 (16.12.2026): Wallet A gesperrt, Wallet B geöffnet, während A noch lädt → A darf Saldo/Empfangsadresse nicht in B schreiben.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createLoadGate, mayCommit } from '../src/services/balanceLoad';
import { createLatestGuard } from '../src/services/balance';

test('F2: mayCommit only for the newest load of the open wallet', () => {
  assert.equal(mayCommit(true, 'B', 'B'), true);
  assert.equal(mayCommit(true, 'B', 'A'), false);
  assert.equal(mayCommit(true, null, 'A'), false);
  assert.equal(mayCommit(false, 'A', 'A'), false);
});

test('F2: slow load of A after switching to B does not reach B; B does not wait for A', async () => {
  const guard = createLatestGuard();
  let open: string | null = 'A';
  let gate = createLoadGate();
  const shown: string[] = [];
  let releaseA!: () => void;
  const load = (wid: string, wait: Promise<void>) => async () => {
    const id = guard.next();
    await wait;
    if (mayCommit(guard.isLatest(id), open, wid)) shown.push(wid);
  };
  const pA = gate.run(load('A', new Promise<void>((r) => { releaseA = r; })), true);
  // lock A + open B (what lock() and the session effect do)
  guard.next(); open = null;
  open = 'B'; guard.next(); gate = createLoadGate();
  const pB = gate.run(load('B', Promise.resolve()), true);
  await pB;
  assert.deepEqual(shown, ['B']); // B shown at once, not after A
  releaseA(); await pA;
  assert.deepEqual(shown, ['B']); // A's late result is dropped
});

test('F2: WalletContext checks the session before showing a load result', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'context', 'WalletContext.tsx'), 'utf8');
  assert.match(src, /mayCommit\(guard\.current\.isLatest\(id\), sessionIdRef\.current, loadWid\)/);
  assert.match(src, /balGate\.current = createLoadGate\(\);/);
  const lock = src.slice(src.indexOf('const lock = useCallback'), src.indexOf('const lock = useCallback') + 800);
  assert.match(lock, /guard\.current\.next\(\)/);
  assert.match(lock, /sessionIdRef\.current = null/);
  assert.ok(!/if \(guard\.current\.isLatest\(id\)\)/.test(src), 'no commit path without the session check');
});

test('N1: loadMeta bricht vor guard.next() und vor setLoading/setError ab, wenn die Wallet nicht mehr offen ist', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'context', 'WalletContext.tsx'), 'utf8');
  const start = src.indexOf('const loadMeta = async () => {');
  const body = src.slice(start, start + 900);
  const guardCheck = body.indexOf('if (sessionIdRef.current !== session.wallet.id) return;');
  assert.ok(guardCheck > 0, 'N1-Prüfung fehlt');
  assert.ok(guardCheck < body.indexOf('guard.current.next()'), 'Prüfung muss vor guard.next() stehen');
  assert.ok(guardCheck < body.indexOf('setLoading(true)'), 'Prüfung muss vor setLoading(true) stehen');
  assert.ok(guardCheck < body.indexOf('setError(null)'), 'Prüfung muss vor setError(null) stehen');
});

test('N1: alter Nachlauf nach Wechsel startet nicht und verwirft den Ladevorgang von B nicht', async () => {
  const guard = createLatestGuard();
  let open: string | null = 'A';
  const events: string[] = [];
  // Nachbau von loadMeta: Prüfung vor guard.next()
  const loadMeta = (wid: string) => async () => {
    if (open !== wid) { events.push('skip ' + wid); return; }
    const id = guard.next();
    events.push('start ' + wid);
    await Promise.resolve();
    if (guard.isLatest(id) && open === wid) events.push('done ' + wid);
  };
  const oldGate = createLoadGate();
  let release!: () => void;
  const pA = oldGate.run(async () => { await new Promise<void>((r) => { release = r; }); }, true);
  oldGate.run(loadMeta('A'), true); // vorgemerkter Nachlauf von A
  // Wechsel auf B: neues Gate
  open = 'B'; guard.next();
  const newGate = createLoadGate();
  const pB = newGate.run(loadMeta('B'), true);
  release(); await pA; await pB;
  assert.deepEqual(events, ['start B', 'done B', 'skip A']);
});

