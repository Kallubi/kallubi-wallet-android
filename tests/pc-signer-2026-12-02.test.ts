/**
 * 2.12.2026: Offline senden auf Mainnet mit dem PC-Signer – Android gleich wie Desktop:
 * Anfrage als Textdatei (gleiches Format wie Desktop main.js), Speichern mit Rücklesen, Texte, Knopf im Bildschirm.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { requestFileBase, requestFileBody } from '../src/services/offline/requestFile';
import { nameFromUri, saveBackupToFolder } from '../src/services/saveBackup';
import { OFFLINE_STRINGS } from '../src/features/offline/strings';
import { MAINNET_ENABLED, splitIntoFrames } from '../src/vendor/kallubi-offline/kallubi-offline';

const root = path.join(__dirname, '..');
const RID = '0123456789abcdef0123456789abcdef';

test('PC-Signer: Anfrage-Datei – Name, Inhalt, nur Protokoll-Teile; gleiches Format wie Desktop', () => {
  assert.equal(MAINNET_ENABLED, true);
  const frames = splitIntoFrames(new Uint8Array(400).map((_, i) => i & 0xff));
  assert.equal(requestFileBase(RID), 'kallubi-anfrage-01234567');
  const body = requestFileBody(frames, RID);
  const lines = body.split('\n');
  assert.match(lines[0] as string, /^# Kallubi Wallet – Anfrage für den PC-Signer \(nur öffentliche Daten\)\. Öffnen mit: kallubi-sign offline sign kallubi-anfrage-01234567\.txt$/);
  assert.deepEqual(lines.slice(1, -1), frames);
  assert.throws(() => requestFileBody(['abandon abandon abandon abandon'], RID));
  assert.throws(() => requestFileBody([], RID));
  assert.throws(() => requestFileBase('../x'));
  // Desktop schreibt dieselbe Kopfzeile (Parität)
  const desk = [process.env.KALLUBI_DESKTOP, path.join(root, '..', 'desktop')].filter(Boolean).map((d) => path.join(d as string, 'main.js')).find((f) => fs.existsSync(f));
  if (desk) assert.ok(fs.readFileSync(desk, 'utf8').includes("'# Kallubi Wallet – Anfrage für den PC-Signer (nur öffentliche Daten). Öffnen mit: kallubi-sign offline sign ' + base + '.txt\\n' + r.frames.join('\\n') + '\\n'"));
});

test('PC-Signer: Speichern als Text mit Rücklesen; abgeschnittene Datei gilt nie als gespeichert', async () => {
  const files = new Map<string, string>();
  const saf = {
    requestDirectoryPermissionsAsync: async () => ({ granted: true, directoryUri: 'content://dir' }),
    createFileAsync: async (_p: string, name: string) => `content://dir/${name}`,
    writeAsStringAsync: async (u: string, c: string) => void files.set(u, c),
    readAsStringAsync: async (u: string) => files.get(u) ?? '',
    deleteAsync: async (u: string) => void files.delete(u),
  };
  const body = requestFileBody(splitIntoFrames(new Uint8Array(200)), RID);
  const r = await saveBackupToFolder(saf, body, 'kallubi-anfrage-01234567.txt', 'utf8', 'text/plain');
  assert.equal(r.status, 'saved');
  assert.equal(nameFromUri('content://dir/kallubi-anfrage-01234567.txt', 'x'), 'kallubi-anfrage-01234567.txt');
  const bad = { ...saf, writeAsStringAsync: async (u: string, c: string) => void files.set(u, c.slice(0, 10)) };
  await assert.rejects(saveBackupToFolder(bad, body, 'b.txt', 'utf8', 'text/plain'), /SAVE_VERIFY_FAILED/);
  assert.equal(files.has('content://dir/b.txt'), false);
});

test('PC-Signer: Texte (DE+EN) und Knopf „Anfrage als Datei speichern“ im Offline-Bildschirm', () => {
  for (const k of ['introMain', 'pairBodyMain', 'showBodyMain', 'answerBodyMain', 'namePhMain', 'saveRequest', 'saveRequestDone', 'saveRequestFail'] as const) {
    const v = (OFFLINE_STRINGS as Record<string, readonly string[]>)[k];
    assert.ok(v && v[0] && v[1], k);
  }
  assert.match(OFFLINE_STRINGS.disclaimerBodyMain[0], /Passwort des PC-Signers/);
  const scr = fs.readFileSync(path.join(root, 'src/features/offline/OfflineScreen.tsx'), 'utf8');
  assert.match(scr, /testID="offline-save-request"/);
  assert.match(scr, /'text\/plain'/);
});
