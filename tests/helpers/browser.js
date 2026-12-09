// Shared real-browser helpers (same pattern as tests/e2e.slow.test.js): private build, static
// server, headless Microsoft Edge over CDP. Plain JS: see note in build.test.js (no @types/node for tsc).
import { execSync, spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, extname, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

export const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const EDGE = [
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
].find((p) => existsSync(p));

export const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript',
  '.css': 'text/css; charset=utf-8', '.wasm': 'application/wasm', '.json': 'application/json',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.svg': 'image/svg+xml',
  '.cact': 'application/octet-stream', '.h': 'text/plain', '.txt': 'text/plain; charset=utf-8',
};

export const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
export const freePort = () => new Promise((ok, fail) => {
  const s = createServer(); s.unref();
  s.on('error', fail);
  s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); });
});

/** Builds into a fresh private temp dir (so it does not race build.test.js writing dist/). */
export function buildPrivate(prefix) {
  const outDir = mkdtempSync(join(tmpdir(), prefix));
  execSync(`npm run build -- --outDir "${outDir}" --emptyOutDir`, { cwd: root, stdio: 'pipe', env: { ...process.env } });
  return outDir;
}

/** Serves dir on 127.0.0.1; resolves { server, base }. Rejects paths escaping dir. */
export async function serveDir(dir) {
  const server = createServer((req, res) => {
    const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    let file = normalize(join(dir, path));
    if (!file.startsWith(dir + sep) && file !== dir) { res.writeHead(403).end(); return; }
    if (existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html');
    if (!existsSync(file)) { res.writeHead(404).end(); return; }
    res.writeHead(200, { 'content-type': MIME[extname(file).toLowerCase()] ?? 'application/octet-stream' });
    res.end(readFileSync(file));
  });
  const port = await freePort();
  await new Promise((ok) => server.listen(port, '127.0.0.1', ok));
  return { server, base: `http://127.0.0.1:${port}/` };
}

export class CDP {
  constructor(ws) {
    this.ws = ws; this.id = 0; this.pending = new Map(); this.handlers = new Map();
    ws.addEventListener('message', (ev) => {
      const m = JSON.parse(typeof ev.data === 'string' ? ev.data : Buffer.from(ev.data).toString());
      if (m.id && this.pending.has(m.id)) {
        const p = this.pending.get(m.id); this.pending.delete(m.id);
        if (m.error) p.fail(new Error(`${p.method}: ${m.error.message}`)); else p.ok(m.result);
      } else if (m.method) for (const h of this.handlers.get(m.method) ?? []) h(m.params, m.sessionId);
    });
  }
  static connect(url) {
    return new Promise((ok, fail) => {
      const ws = new WebSocket(url);
      ws.addEventListener('open', () => ok(new CDP(ws)));
      ws.addEventListener('error', () => fail(new Error('CDP websocket failed')));
    });
  }
  send(method, params = {}, sessionId) {
    const id = ++this.id;
    return new Promise((ok, fail) => {
      this.pending.set(id, { ok, fail, method });
      this.ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  }
  on(method, h) { this.handlers.set(method, [...(this.handlers.get(method) ?? []), h]); }
  close() { try { this.ws.close(); } catch { /* ignore */ } }
}

/** Starts headless Edge with a private profile; resolves { edge, cdp, profile, ev }. */
export async function launchEdge(extraArgs = []) {
  const profile = mkdtempSync(join(tmpdir(), 'sprite-edge-'));
  const dbg = await freePort();
  const edge = spawn(EDGE, [
    '--headless=new', `--remote-debugging-port=${dbg}`, `--user-data-dir=${profile}`, '--no-first-run',
    '--no-default-browser-check', '--disable-extensions', '--hide-scrollbars', ...extraArgs, 'about:blank',
  ], { stdio: 'ignore' });
  let target;
  for (let i = 0; i < 100 && !target; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${dbg}/json/list`)).json();
      target = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
    } catch { /* not up yet */ }
    if (!target) await sleep(200);
  }
  if (!target) throw new Error('Edge did not expose a CDP page target within 20 s');
  const cdp = await CDP.connect(target.webSocketDebuggerUrl);
  /** Evaluates an expression in the page and returns its value (awaits promises). */
  const ev = async (expr) => {
    const r = await cdp.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(`evaluate failed: ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}`);
    return r.result.value;
  };
  return { edge, cdp, profile, ev };
}

export async function stopAll({ cdp, edge, server, dirs = [] }) {
  cdp?.close();
  if (edge?.pid) {
    try { execSync(`taskkill /PID ${edge.pid} /T /F`, { stdio: 'ignore' }); } catch { edge.kill('SIGKILL'); }
  }
  await new Promise((ok) => (server ? server.close(() => ok()) : ok()));
  await sleep(500);
  for (const d of dirs) if (d) rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
}
