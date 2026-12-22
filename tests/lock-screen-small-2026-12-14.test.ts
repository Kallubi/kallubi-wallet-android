import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// 14.12.2026: Sperrbildschirm auf kleinem Bild (360×640 dp): Passwort-Feld und „Entsperren“ müssen ohne Suchen sichtbar sein.
test('Sperrbildschirm: nach dem Sperren beim Verlassen scrollt die Startseite zum Passwort-Feld und Entsperren', () => {
  const src = readFileSync('src/app/index.tsx', 'utf8');
  const m = src.match(/useEffect\(\(\) => \{\s*if \(!relockedId \|\| selected !== relockedId\) return;[\s\S]*?\}, \[relockedId, selected, hasPin, usePw\]\);/);
  assert.ok(m, 'Effekt für den Sperr-Hinweis fehlt');
  assert.match(m![0], /scrollToEnd/);
  assert.match(src, /testID="relocked-note"/);
  assert.match(src, /testID="unlock-password"/);
});
