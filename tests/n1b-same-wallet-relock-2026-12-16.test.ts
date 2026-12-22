/**
 * N1b (16.12.2026): A lädt, Nachlauf vorgemerkt → Sperren → dieselbe Wallet A sofort wieder entsperrt.
 * Der alte Nachlauf (alte Sitzung, Seed beim Sperren geleert) darf weder starten noch Saldo, Empfangsadresse,
 * Ladekreis oder Fehler der neuen Sitzung anfassen.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createLoadGate } from '../src/services/balanceLoad';
import { createLatestGuard } from '../src/services/balance';

const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'context', 'WalletContext.tsx'), 'utf8');

test('N1b: WalletContext zählt Sitzungen und prüft den Zähler vor guard.next() und in ok()', () => {
  assert.match(src, /const sessionSeqRef = useRef\(0\);/);
  assert.match(src, /if \(seqSessionRef\.current !== session\) \{ seqSessionRef\.current = session; sessionSeqRef\.current \+= 1; \}/);
  const start = src.indexOf('const loadMeta = async () => {');
  const body = src.slice(start, start + 1400);
  const seqCheck = body.indexOf('if (sessionSeq !== sessionSeqRef.current || sessionRef.current !== session) return;');
  assert.ok(seqCheck > 0, 'N1b-Prüfung fehlt');
  assert.ok(seqCheck < body.indexOf('guard.current.next()'), 'vor guard.next()');
  assert.ok(seqCheck < body.indexOf('setLoading(true)'), 'vor setLoading(true)');
  assert.ok(seqCheck < body.indexOf('setError(null)'), 'vor setError(null)');
  assert.match(src, /const ok = \(\) => mayCommit\(guard\.current\.isLatest\(id\), sessionIdRef\.current, loadWid\) && sessionSeq === sessionSeqRef\.current;/);
  const lock = src.slice(src.indexOf('const lock = useCallback'), src.indexOf('const lock = useCallback') + 900);
  assert.match(lock, /sessionSeqRef\.current \+= 1;/);
});

test('N1b: alter Nachlauf nach Sperren + Entsperren derselben Wallet startet nicht; neuer Ladevorgang bleibt gültig', async () => {
  const guard = createLatestGuard();
  let seq = 1;            // Sitzung 1: Wallet A offen
  let openId: string | null = 'A';
  const events: string[] = [];
  // Nachbau von loadMeta: Wallet-ID-Prüfung (N1) + Sitzungszähler (N1b), beide vor guard.next()
  const loadMeta = (wid: string, mySeq: number, tag: string) => async () => {
    if (openId !== wid) { events.push('skip ' + tag); return; }
    if (mySeq !== seq) { events.push('skip ' + tag); return; }
    const id = guard.next();
    events.push('start ' + tag);
    await Promise.resolve();
    if (guard.isLatest(id) && openId === wid && mySeq === seq) events.push('done ' + tag);
  };
  const oldGate = createLoadGate();
  let release!: () => void;
  const pA = oldGate.run(async () => { events.push('start A1'); await new Promise<void>((r) => { release = r; }); }, true);
  oldGate.run(loadMeta('A', 1, 'A1-nachlauf'), true); // vorgemerkter Nachlauf der alten Sitzung
  await Promise.resolve();
  // Sperren
  openId = null; seq += 1; guard.next();
  // dieselbe Wallet A sofort wieder entsperren: neue Sitzung, neues Gate
  openId = 'A'; seq += 1;
  const newGate = createLoadGate();
  const pB = newGate.run(loadMeta('A', seq, 'A2'), true);
  release(); await pA; await pB;
  assert.deepEqual(events, ['start A1', 'start A2', 'done A2', 'skip A1-nachlauf']);
});
