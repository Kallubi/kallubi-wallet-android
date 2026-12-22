/** Kleines echtes HTTP-fetch über node:http (egal, ob andere Tests globalThis.fetch ersetzen). Nur für lokale Mock-Server-Tests. */
import http from 'node:http';
export function httpFetch(url: string, init: any = {}): Promise<any> {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const req = http.request({ hostname: u.hostname, port: u.port, path: u.pathname + u.search, method: init.method || 'GET', headers: init.headers || {} }, (res) => {
      const code = res.statusCode || 0;
      if (code >= 300 && code < 400 && init.redirect === 'error') { res.resume(); reject(new TypeError('redirect')); return; }
      const chunks: Buffer[] = [];
      res.on('data', (c) => chunks.push(c)); res.on('error', reject);
      res.on('end', () => { const b = Buffer.concat(chunks); resolve({ ok: code >= 200 && code < 300, status: code, headers: { get: (k: string) => (res.headers[k.toLowerCase()] as string) ?? null }, text: async () => b.toString('utf8'), arrayBuffer: async () => b.buffer.slice(b.byteOffset, b.byteOffset + b.length) }); });
    });
    req.on('error', reject);
    if (init.signal) { if (init.signal.aborted) req.destroy(Object.assign(new Error('aborted'), { name: 'AbortError' })); init.signal.addEventListener('abort', () => req.destroy(Object.assign(new Error('aborted'), { name: 'AbortError' }))); }
    if (init.body) req.write(init.body); req.end();
  });
}
