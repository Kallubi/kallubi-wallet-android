/** 1.0.5 Kurs-Fix: Zeitlimit wertet einen blockierten JS-Thread nicht als Netz-Zeitüberschreitung. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { armTimeout } from '../src/services/fiat';

function fakeClock() {
  let t = 0;
  const timers: { at: number; fn: () => void; id: number }[] = [];
  let id = 0;
  return {
    now: () => t,
    set: (fn: () => void, ms: number) => { timers.push({ at: t + ms, fn, id: ++id }); return id; },
    clear: (h: number) => { const i = timers.findIndex((x) => x.id === h); if (i >= 0) timers.splice(i, 1); },
    /** Zeit springt (JS blockiert oder Leerlauf), danach laufen fällige Zeitgeber */
    advance(ms: number) { t += ms; for (;;) { const due = timers.filter((x) => x.at <= t).sort((a, b) => a.at - b.at)[0]; if (!due) break; timers.splice(timers.indexOf(due), 1); due.fn(); } },
    pending: () => timers.length,
  };
}

test('Kurs-Zeitlimit: pünktlich abgelaufen = Abbruch nach 10 s', () => {
  const c = fakeClock();
  let fired = 0;
  armTimeout(() => fired++, 10_000, c);
  c.advance(9_999); assert.equal(fired, 0);
  c.advance(1); assert.equal(fired, 1);
});

test('Kurs-Zeitlimit: JS 12 s blockiert = Nachfrist statt sofortigem Abbruch', () => {
  const c = fakeClock();
  let fired = 0;
  armTimeout(() => fired++, 10_000, c);
  c.advance(22_000); // Zeitgeber feuert 12 s zu spät
  assert.equal(fired, 0, 'kein Abbruch im ersten verspäteten Lauf');
  assert.equal(c.pending(), 1, 'Nachfrist läuft');
  c.advance(3_000); assert.equal(fired, 1, 'nach der Nachfrist doch Abbruch');
});

test('Kurs-Zeitlimit: Antwort in der Nachfrist = kein Abbruch', () => {
  const c = fakeClock();
  let fired = 0;
  const cancel = armTimeout(() => fired++, 10_000, c);
  c.advance(15_000);
  cancel(); // Antwort verarbeitet
  c.advance(10_000); assert.equal(fired, 0); assert.equal(c.pending(), 0);
});

test('Kurs-Zeitlimit: Nachfrist nur einmal', () => {
  const c = fakeClock();
  let fired = 0;
  armTimeout(() => fired++, 10_000, c);
  c.advance(20_000); c.advance(20_000);
  assert.equal(fired, 1);
});
