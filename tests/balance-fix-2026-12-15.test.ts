/**
 * 1.0.5 Saldo-Fix (15.12.2026): Wallet A nach Wiederherstellen zeigte 11660 statt 27540 (auch schon 1.0.4).
 * Gemockt (ohne Netz): 46 Adressen, Summe 27540, erste Adresse 11660.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { coversPaths, createLoadGate, mergePaths, shouldCommit, type BalState } from '../src/services/balanceLoad';

const PRIMARY = "m/44'/0'/0'/0/0";
const KNOWN: string[] = [];
for (const c of [0, 1]) for (let i = 0; i < 23; i++) if (!(c === 0 && i === 0)) KNOWN.push("m/44'/0'/0'/" + c + '/' + i);
const BAL = new Map<string, number>();
BAL.set(PRIMARY, 11660);
KNOWN.forEach((p, i) => BAL.set(p, i < 44 ? 360 : 0));
// 11660 + 44*360 = 27500 → die letzte Adresse bekommt den Rest
BAL.set(KNOWN[44], 40);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Modell der App: Gate + Laden mit gemerkten Pfaden + Speichern nur vollständig */
function makeApp(opts: { stored: string[]; sessionKnown?: string[]; scanMs: number }) {
  const gate = createLoadGate();
  let active = 0, maxActive = 0, loads = 0;
  let shown: BalState | null = null;
  const saved: number[] = [];
  const stored = { known: opts.stored.slice() };
  async function load() {
    active++; maxActive = Math.max(maxActive, active); loads++;
    const extra = mergePaths(opts.sessionKnown, stored.known).filter((p) => p !== PRIMARY);
    await sleep(opts.scanMs);
    const sats = [PRIMARY, ...extra].reduce((a, p) => a + (BAL.get(p) ?? 0), 0);
    const complete = coversPaths(extra, mergePaths(opts.sessionKnown, stored.known).filter((p) => p !== PRIMARY));
    active--;
    if (!complete) gate.run(load, true);
    if (shouldCommit(shown, { sats, complete })) { shown = { sats, complete }; if (complete) saved.push(sats); }
  }
  return { gate, load, stored, get shown() { return shown; }, saved, get maxActive() { return maxActive; }, get loads() { return loads; } };
}

test('Mock-Wallet A: 46 Adressen, Summe 27540, erste Adresse 11660', () => {
  assert.equal(KNOWN.length + 1, 46);
  assert.equal([...BAL.values()].reduce((a, b) => a + b, 0), 27540);
});

test('Wiederherstellen MIT knownPaths → 27540 und gespeichert', async () => {
  const app = makeApp({ stored: KNOWN, scanMs: 5 });
  await app.gate.run(app.load, true);
  assert.equal(app.shown?.sats, 27540);
  assert.deepEqual(app.saved, [27540]);
});

test('knownPaths nur im Speicher (Sitzung ohne) → trotzdem 27540', async () => {
  const app = makeApp({ stored: KNOWN, sessionKnown: [], scanMs: 5 });
  await app.gate.run(app.load);
  assert.equal(app.shown?.sats, 27540);
});

test('Wiederherstellen OHNE knownPaths → nur erste Adresse, kein Fehler', async () => {
  const app = makeApp({ stored: [], scanMs: 5 });
  await app.gate.run(app.load);
  assert.equal(app.shown?.sats, 11660);
});

test('knownPaths kommen WÄHREND des Ladens dazu → Teilstand nicht vollständig gespeichert, Nachladen ergibt 27540', async () => {
  const app = makeApp({ stored: [], scanMs: 30 });
  const p = app.gate.run(app.load);
  await sleep(5);
  app.stored.known = KNOWN.slice();
  await p;
  assert.equal(app.shown?.sats, 27540);
  assert.equal(app.shown?.complete, true);
  assert.ok(!app.saved.includes(11660), 'Teilstand 11660 darf nicht als vollständig gespeichert werden');
  assert.equal(app.loads, 2);
});

test('langsames Netz (Scan länger als der Takt): Takt überspringt, nie parallel, Ergebnis 27540', async () => {
  // Maßstab 1:100 – Scan 400 ms, Takt 300 ms (wie > 30 s Scan bei 30-s-Takt)
  const app = makeApp({ stored: KNOWN, scanMs: 400 });
  const first = app.gate.run(app.load, true);
  const t = setInterval(() => { app.gate.run(app.load).catch(() => {}); }, 300);
  await first;
  await sleep(950);
  clearInterval(t);
  while (app.gate.busy()) await sleep(20);
  assert.equal(app.maxActive, 1, 'nie zwei Ladevorgänge gleichzeitig');
  assert.equal(app.shown?.sats, 27540);
  assert.ok(app.saved.every((s) => s === 27540));
});

test('ausdrücklicher Auftrag während eines Ladens läuft genau einmal danach', async () => {
  const gate = createLoadGate();
  const order: string[] = [];
  const a = gate.run(async () => { order.push('a'); await sleep(20); });
  gate.run(async () => { order.push('skip'); });
  gate.run(async () => { order.push('f1'); }, true);
  gate.run(async () => { order.push('f2'); }, true);
  await a;
  assert.deepEqual(order, ['a', 'f2']);
  assert.equal(gate.busy(), false);
});

test('Fehler im Laden blockiert das Gate nicht', async () => {
  const gate = createLoadGate();
  await gate.run(async () => { throw new Error('x'); });
  let ran = false;
  await gate.run(async () => { ran = true; });
  assert.ok(ran);
});

test('shouldCommit: unvollständig nie über vollständig', () => {
  assert.equal(shouldCommit({ sats: 27540, complete: true }, { sats: 11660, complete: false }), false);
  assert.equal(shouldCommit(null, { sats: 11660, complete: false }), true);
  assert.equal(shouldCommit({ sats: 11660, complete: false }, { sats: 27540, complete: true }), true);
});

test('Quelltext: Takt verwirft nicht mehr, Speichern nur vollständig, Verlauf mit Gate, knownPaths aus Speicher', () => {
  const root = path.resolve(__dirname, '..');
  const wc = fs.readFileSync(path.join(root, 'src/context/WalletContext.tsx'), 'utf8');
  const hi = fs.readFileSync(path.join(root, 'src/app/(tabs)/history.tsx'), 'utf8');
  assert.match(wc, /balGate\.current\.run\(\(\) => loadMeta\(\), force\)/);
  assert.match(wc, /if \(complete\) saveLastBal/);
  assert.match(wc, /walletCtxOf\(session, walletsRef\.current\)/);
  assert.match(wc, /walletCtxOf\(session, allWallets\)/);
  assert.match(hi, /histGate\.current\.run/);
});
