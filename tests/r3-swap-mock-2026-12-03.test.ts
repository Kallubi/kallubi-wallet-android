/** R3 Ersatz-Test (Karl 3.12.): Tausch-Ablauf gegen einen LOKALEN Mock des Swap-Proxys (ChangeNOW-Antworten), echtes HTTP auf 127.0.0.1.
 *  Kein echter Tausch, kein Geld. Fälle: Fähigkeiten/Coins, Angebot, Mindestbetrag, Anlegen ok, manipulierte Antwort, Status, Fehler. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { buildCreate, checkCreated, createSwapClient } from '../src/services/swap';
import { httpFetch } from './helpers-httpfetch';

const OWN = '1BoatSLRHtKNngkdXEeobR76b53LETtpyT';
const REFUND = 'bc1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh';
const PAYIN = 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq';
let mode = 'ok'; const seen: string[] = [];
const srv = http.createServer((req, res) => {
  const u = new URL(req.url || '/', 'http://x'); seen.push(req.method + ' ' + u.pathname + ' ' + (req.headers['x-kallubi-client'] || ''));
  const j = (o: unknown, c = 200) => { res.statusCode = c; res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(o)); };
  if (mode === 'down') { res.statusCode = 503; return res.end('<html>down</html>'); }
  if (u.pathname === '/v1/capabilities') return j({ ok: true, buy: { configured: true }, sell: { enabled: false } });
  if (u.pathname === '/v1/currencies') return j({ ok: true, coins: [{ id: 'btc', listed: true }, { id: 'xmr', listed: false }, { id: 'eth', listed: true, buy: false }] });
  if (u.pathname === '/v1/estimate') {
    if (Number(u.searchParams.get('amount')) < 0.0005) return j({ ok: false, error: 'amount_too_low', message: 'Minimum 0.0005 BTC' }, 400);
    return j({ ok: true, from: u.searchParams.get('from'), to: u.searchParams.get('to'), amount: u.searchParams.get('amount'), estimated: '12.3', minAmount: '0.0005' });
  }
  if (u.pathname === '/v1/exchange' && req.method === 'POST') {
    let b = ''; req.on('data', (d) => (b += d)); req.on('end', () => {
      const q = JSON.parse(b);
      const r: any = { ok: true, id: 'abc12345def', from: q.from, to: q.to, payoutAddress: q.address, payinAddress: PAYIN, refundAddress: q.refundAddress };
      if (mode === 'evil-payout') r.payoutAddress = '1KFHE7w8BhaENAswwryaoccDb6qcT6DbYY';
      if (mode === 'evil-refund') r.refundAddress = 'bc1qm34lsc65zpw79lxes69zkqmk6ee3ewf0j77s3h';
      if (mode === 'evil-payin') r.payinAddress = '0x52908400098527886E0F7030069857D2E4169EE7'; // ETH-Adresse bei BTC-Einzahlung
      j(r);
    }); return;
  }
  if (u.pathname === '/v1/exchange/status') return j({ ok: true, id: u.searchParams.get('id'), status: 'waiting', payinAddress: PAYIN });
  j({ ok: false, error: 'not_found' }, 404);
});
let base = '';
test.before(async () => { await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r())); base = `http://127.0.0.1:${(srv.address() as any).port}/v1`; });
test.after(() => { srv.closeAllConnections?.(); srv.close(); });
const c = () => createSwapClient((u: string, i: any) => httpFetch(u, i), base);
const err = async (p: Promise<unknown>) => { try { await p; return 'OK'; } catch (e: any) { return String(e.message); } };

test('Swap-Mock: Fähigkeiten + Coin-Liste (nur gelistete Kauf-Coins), Client-Kennung gesendet', async () => {
  mode = 'ok'; const cfg = await c().config();
  assert.equal(cfg.configured, true); assert.equal(cfg.sellEnabled, false); assert.deepEqual(cfg.coins?.map((x) => x.id), ['btc']);
  assert.ok(seen.some((s) => s.startsWith('GET /v1/capabilities wallet')));
});
test('Swap-Mock: Angebot ok; unter Mindestbetrag → klare Fehlermeldung mit Code', async () => {
  mode = 'ok'; const q: any = await c().quote('btc', 'bsv', '0.002'); assert.equal(q.estimated, '12.3');
  const m = await err(c().quote('btc', 'bsv', '0.0001')); assert.match(m, /amount_too_low/); assert.match(m, /Minimum 0\.0005 BTC/);
});
test('Swap-Mock: Anlegen (Kauf BTC→BSV) ok und Antwort geprüft', async () => {
  mode = 'ok'; const rq = buildCreate({ from: 'btc', to: 'bsv', amount: '0.002', refundAddress: REFUND }, OWN, 'main');
  const r: any = await c().create(rq); assert.equal(checkCreated(r, rq), true);
});
test('Swap-Mock: manipulierte Antworten (Auszahlung, Rückerstattung, Einzahlung) → abgebrochen', async () => {
  const rq = buildCreate({ from: 'btc', to: 'bsv', amount: '0.002', refundAddress: REFUND }, OWN, 'main');
  for (const [m, re] of [['evil-payout', /Auszahlungsadresse/], ['evil-refund', /Rückerstattungsadresse/], ['evil-payin', /Einzahlungsadresse/]] as const) {
    mode = m; const r: any = await c().create(rq); assert.throws(() => checkCreated(r, rq), re);
  }
});
test('Swap-Mock: Status ok; ungültige ID wird gar nicht gesendet', async () => {
  mode = 'ok'; const s: any = await c().status('abc12345def'); assert.equal(s.status, 'waiting');
  const n = seen.length; assert.match(await err(c().status('../x')), /Ungültige Swap-ID/); assert.equal(seen.length, n);
});
test('Swap-Mock: Dienst down (503 HTML) und Server aus → verständliche Fehler, kein Absturz', async () => {
  mode = 'down'; assert.match(await err(c().quote('btc', 'bsv', '0.002')), /Swap: HTTP 503/);
  assert.match(await err(createSwapClient((u: string, i: any) => httpFetch(u, i), 'http://127.0.0.1:9/v1').quote('btc', 'bsv', '0.002')), /nicht erreichbar/);
});
test('Swap-Mock: eigene BSV-Adresse als Rückerstattung / Testnet → schon vor dem Senden abgelehnt', () => {
  assert.throws(() => buildCreate({ from: 'btc', to: 'bsv', amount: '0.002', refundAddress: REFUND }, OWN, 'test'), /Mainnet/);
  assert.throws(() => buildCreate({ from: 'btc', to: 'bsv', amount: '0.002', refundAddress: '' }, OWN, 'main'), /fehlt/);
});
