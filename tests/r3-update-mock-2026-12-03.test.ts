/** R3 Ersatz-Test (Karl 3.12.): Update-Prüfung gegen einen LOKALEN Mock-Server (127.0.0.1) – echtes HTTP.
 *  Benutzt den echten Code: getBytes() wird aus updateRuntime.ts gelesen und übersetzt, checkForUpdate() aus services/update.
 *  Fälle: gültiges latest.json (neuer/gleich), 404, falsche Signatur, Zeitüberschreitung, 500, zu groß, Weiterleitung. Wegwerf-Testschlüssel. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import ts from 'typescript';
import { ed25519 } from '@noble/curves/ed25519.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import * as U from '../src/services/update';
import { UPDATE_HOST } from '../src/config/update';
import { httpFetch } from './helpers-httpfetch';

const src = fs.readFileSync(path.join(__dirname, '../src/features/update/updateRuntime.ts'), 'utf8');
const fnSrc = src.slice(src.indexOf('async function getBytes'), src.indexOf('export type CheckResult') >= 0 ? src.indexOf('export type CheckResult') : src.indexOf('export async function checkNow'));
const js = ts.transpileModule(fnSrc + '\nreturn getBytes;', { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
function mkGetBytes(timeoutMs: number) {
  // gleiche Funktion, nur das 20-s-Zeitlimit für den Test verkürzt (sonst identischer Text)
  return new Function('UpdateError', 'setTimeout', 'clearTimeout', 'fetch', 'AbortController', js.replace('20000', String(timeoutMs)))(U.UpdateError, setTimeout, clearTimeout, httpFetch, AbortController) as (u: string, m: number) => Promise<Uint8Array>;
}
const sk = ed25519.utils.randomSecretKey(); const pk = bytesToHex(ed25519.getPublicKey(sk));
const sk2 = ed25519.utils.randomSecretKey();
const enc = (s: string) => new TextEncoder().encode(s);
const man = (vc: number) => enc(JSON.stringify({ package: 'de.kallubi.wallet', versionCode: vc, versionName: '1.0.5', apkUrl: `https://${UPDATE_HOST}/update/android/x/kallubi.apk`, sha256: 'a'.repeat(64), size: 57_000_000, issuedAt: new Date(Date.now() - 3600e3).toISOString(), notes: { de: 'Neu', en: 'New' } }));
const b64 = (u: Uint8Array) => Buffer.from(u).toString('base64');

async function withServer(routes: Record<string, (res: http.ServerResponse) => void>, fn: (base: string) => Promise<void>) {
  const sockets = new Set<any>();
  const srv = http.createServer((req, res) => { const h = routes[req.url ?? '']; if (h) h(res); else { res.statusCode = 404; res.end('nf'); } });
  srv.on('connection', (s) => { sockets.add(s); s.on('close', () => sockets.delete(s)); });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
  const base = `http://127.0.0.1:${(srv.address() as any).port}`;
  try { await fn(base); } finally { sockets.forEach((s) => s.destroy()); await new Promise((r) => srv.close(r)); }
}
const send = (body: Uint8Array | string, code = 200) => (res: http.ServerResponse) => { res.statusCode = code; res.end(body); };
async function run(base: string, gb: (u: string, m: number) => Promise<Uint8Array>, installed = 10506) {
  return U.checkForUpdate({ fetchManifest: () => gb(base + '/update/android/latest.json', 64 * 1024), fetchSignature: async () => new TextDecoder().decode(await gb(base + '/update/android/latest.json.sig', 256)), installedVersionCode: installed, pubkeyHex: pk });
}
const code = async (p: Promise<unknown>) => { try { await p; return 'OK'; } catch (e: any) { return e?.code ?? e?.message ?? String(e); } };

test('Mock-Server: getBytes ist wirklich aus updateRuntime.ts (404-Zweig vorhanden)', () => {
  assert.match(fnSrc, /status === 404\) throw new UpdateError\('UPDATE_NONE'\)/); assert.match(js, /20000/);
});
test('Mock-Server: gültiges latest.json mit neuerer Build-Nummer → Update verfügbar; gleiche Nummer → aktuell', async () => {
  const gb = mkGetBytes(3000);
  const m = man(10507);
  await withServer({ '/update/android/latest.json': send(m), '/update/android/latest.json.sig': send(b64(ed25519.sign(m, sk))) }, async (b) => {
    const r = await run(b, gb); assert.equal(r.status, 'available');
    assert.equal((await run(b, gb, 10507)).status, 'uptodate');
  });
});
test('Mock-Server: 404 → UPDATE_NONE (ehrliche Meldung „noch kein Update“)', async () => {
  await withServer({}, async (b) => { assert.equal(await code(run(b, mkGetBytes(3000))), 'UPDATE_NONE'); });
});
test('Mock-Server: falsche Signatur (anderer Schlüssel) und kaputte Signatur → abgelehnt', async () => {
  const m = man(10507);
  for (const sig of [b64(ed25519.sign(m, sk2)), 'AAAA', b64(ed25519.sign(man(10508), sk))]) {
    await withServer({ '/update/android/latest.json': send(m), '/update/android/latest.json.sig': send(sig) }, async (b) => {
      const c = await code(run(b, mkGetBytes(3000))); assert.notEqual(c, 'OK'); assert.match(String(c), /^UPDATE_/);
    });
  }
});
test('Mock-Server: Zeitüberschreitung (Server antwortet nie) → UPDATE_NETWORK nach dem Zeitlimit', async () => {
  await withServer({ '/update/android/latest.json': () => { /* hängt */ } }, async (b) => {
    const t0 = Date.now(); assert.equal(await code(run(b, mkGetBytes(800))), 'UPDATE_NETWORK'); assert.ok(Date.now() - t0 < 5000);
  });
});
test('Mock-Server: 500, zu große Antwort und Server aus → passende Fehler', async () => {
  await withServer({ '/update/android/latest.json': send('x', 500) }, async (b) => { assert.equal(await code(run(b, mkGetBytes(3000))), 'UPDATE_NETWORK'); });
  await withServer({ '/update/android/latest.json': send(new Uint8Array(70 * 1024)) }, async (b) => { assert.equal(await code(run(b, mkGetBytes(3000))), 'UPDATE_MANIFEST_SIZE'); });
  assert.equal(await code(run('http://127.0.0.1:9', mkGetBytes(3000))), 'UPDATE_NETWORK');
});
test('Mock-Server: Weiterleitung wird nicht gefolgt (redirect: error)', async () => {
  await withServer({ '/update/android/latest.json': (res) => { res.statusCode = 302; res.setHeader('location', 'http://127.0.0.1:9/x'); res.end(); } }, async (b) => {
    assert.equal(await code(run(b, mkGetBytes(3000))), 'UPDATE_NETWORK');
  });
});
