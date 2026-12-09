// Real-browser end-to-end test (AC2 + AC4): build, serve, drive headless Microsoft Edge over CDP.
// Plain JS: see note in build.test.js (no @types/node for tsc). Skipped when Edge is not installed.
import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import { execSync, spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, extname, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const EDGE = [
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
].find((p) => existsSync(p));
const haveAssets = existsSync(join(root, 'public', 'models', 'original.cact'))
  && existsSync(join(root, 'public', 'models', 'best.cact'))
  && existsSync(join(root, 'public', 'cactus', 'cactus.wasm'));
const skipReason = !EDGE ? 'Microsoft Edge not found at the standard install paths'
  : !haveAssets ? 'public/models or public/cactus assets missing' : '';
if (skipReason) console.warn(`[e2e.slow] skipped: ${skipReason}`);

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript',
  '.css': 'text/css; charset=utf-8', '.wasm': 'application/wasm', '.json': 'application/json',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.svg': 'image/svg+xml',
  '.cact': 'application/octet-stream', '.h': 'text/plain',
};

// Records every Worker the page creates: init messages, run posts, results, in-flight peak.
const INSTRUMENT = `(() => {
  const W = window.Worker; window.__w = [];
  window.Worker = class extends W {
    constructor(u, o) {
      super(u, o);
      const rec = { url: String(u), init: 0, runs: 0, results: 0, inflight: 0, maxInflight: 0, runIds: [] };
      window.__w.push(rec); this.__rec = rec;
      this.addEventListener('message', (e) => {
        const d = e.data;
        if (d && (d.type === 'result' || d.type === 'error') && d.id != null) { rec.results++; rec.inflight--; }
      });
    }
    postMessage(m, t) {
      const rec = this.__rec;
      if (m && m.type === 'init') rec.init++;
      if (m && m.type === 'run') { rec.runs++; rec.inflight++; rec.maxInflight = Math.max(rec.maxInflight, rec.inflight); rec.runIds.push(m.id); }
      return super.postMessage(m, t);
    }
  };
  window.__mut = { original: 0, best: 0 };
  const watch = () => {
    for (const w of ['original', 'best']) {
      const el = document.querySelector('#panel-' + w + ' .time');
      if (el) new MutationObserver(() => { if (el.textContent) window.__mut[w]++; })
        .observe(el, { childList: true, characterData: true, subtree: true });
    }
  };
  document.addEventListener('DOMContentLoaded', watch);
})();`;

const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const freePort = () => new Promise((ok, fail) => {
  const s = createServer(); s.unref();
  s.on('error', fail);
  s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); });
});

class CDP {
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

describe.skipIf(!!skipReason)('real browser end-to-end (slow)', { timeout: 300_000 }, () => {
  let outDir, profile, server, edge, cdp, base;
  const exceptions = [];
  const consoleErrors = [];

  /** Evaluates an expression in the page and returns its value (awaits promises). */
  async function ev(expr) {
    const r = await cdp.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(`evaluate failed: ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}`);
    return r.result.value;
  }
  async function waitFor(expr, timeoutMs, label) {
    const end = Date.now() + timeoutMs;
    let last;
    while (Date.now() < end) {
      last = await ev(expr);
      if (last) return last;
      await sleep(250);
    }
    const state = await ev(`JSON.stringify({ pill: document.querySelector('#pill')?.textContent,
      msg: document.querySelector('#msg')?.textContent, w: window.__w, mut: window.__mut })`).catch(() => '?');
    throw new Error(`timeout after ${timeoutMs} ms waiting for ${label}; page state: ${state}; `
      + `exceptions: ${JSON.stringify(exceptions)}; console errors: ${JSON.stringify(consoleErrors.slice(0, 8))}`);
  }
  const workers = () => ev('JSON.parse(JSON.stringify(window.__w))');
  const pill = () => ev(`document.querySelector('#pill').textContent`);
  const setMode = (m) => ev(`(() => { const el = document.querySelector('input[name=mode][value=${m}]'); el.click(); return el.checked; })()`);

  beforeAll(async () => {
    // Build into a private dir so this test does not race build.test.js writing dist/.
    outDir = mkdtempSync(join(tmpdir(), 'sprite-e2e-dist-'));
    execSync(`npm run build -- --outDir "${outDir}" --emptyOutDir`, { cwd: root, stdio: 'pipe', env: { ...process.env } });

    server = createServer((req, res) => {
      const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
      let file = normalize(join(outDir, path));
      if (!file.startsWith(outDir + sep) && file !== outDir) { res.writeHead(403).end(); return; }
      if (existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html');
      if (!existsSync(file)) { res.writeHead(404).end(); return; }
      res.writeHead(200, { 'content-type': MIME[extname(file).toLowerCase()] ?? 'application/octet-stream' });
      res.end(readFileSync(file));
    });
    const port = await freePort();
    await new Promise((ok) => server.listen(port, '127.0.0.1', ok));
    base = `http://127.0.0.1:${port}/`;

    profile = mkdtempSync(join(tmpdir(), 'sprite-e2e-edge-'));
    const dbg = await freePort();
    edge = spawn(EDGE, [
      '--headless=new', `--remote-debugging-port=${dbg}`, '--use-fake-device-for-media-stream',
      '--use-fake-ui-for-media-stream', `--user-data-dir=${profile}`, '--no-first-run',
      '--no-default-browser-check', '--disable-extensions', '--autoplay-policy=no-user-gesture-required',
      '--window-size=1280,900', 'about:blank',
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
    cdp = await CDP.connect(target.webSocketDebuggerUrl);
    // Page and (via flat auto-attach) worker sessions report here; worker lines are prefixed.
    cdp.on('Runtime.exceptionThrown', (p, sid) => exceptions.push((sid ? '[worker] ' : '')
      + (p.exceptionDetails?.exception?.description ?? p.exceptionDetails?.text)));
    cdp.on('Runtime.consoleAPICalled', (p, sid) => {
      if (p.type === 'error') consoleErrors.push((sid ? '[worker] ' : '') + p.args.map((a) => a.value ?? a.description).join(' '));
    });
    cdp.on('Target.attachedToTarget', (p) => {
      const sid = p.sessionId;
      cdp.send('Runtime.enable', {}, sid).catch(() => undefined)
        .then(() => cdp.send('Runtime.runIfWaitingForDebugger', {}, sid)).catch(() => undefined);
    });
    await cdp.send('Runtime.enable');
    await cdp.send('Page.enable');
    await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: INSTRUMENT });
    await cdp.send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true });
    await cdp.send('Browser.grantPermissions', { origin: base.slice(0, -1), permissions: ['videoCapture'] }).catch(() => undefined);
  }, 240_000);

  afterAll(async () => {
    cdp?.close();
    if (edge?.pid) {
      try { execSync(`taskkill /PID ${edge.pid} /T /F`, { stdio: 'ignore' }); } catch { edge.kill('SIGKILL'); }
    }
    await new Promise((ok) => (server ? server.close(() => ok()) : ok()));
    await sleep(500);
    for (const d of [profile, outDir]) if (d) rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  });

  it('(a) page loads with no uncaught exceptions', async () => {
    await cdp.send('Page.navigate', { url: base });
    await waitFor(`document.readyState === 'complete' && document.querySelectorAll('#samples img').length === 6`, 30_000, 'page load');
    await sleep(1000);
    expect(exceptions).toEqual([]);
    expect(await pill()).toBe('Camera off');
    expect(await ev('window.__w.length')).toBe(0); // no model work before the user asks
  });

  it('(b) clicking a sample fills both panels with a description and JSON with objects (<=120 s)', async () => {
    expect(await setMode('both')).toBe(true);
    await ev(`document.querySelector('#samples img').click()`);
    const done = `(() => ['original', 'best'].every((w) => {
      const p = document.querySelector('#panel-' + w);
      if (p.hidden) return false;
      const d = p.querySelector('.desc').textContent, j = p.querySelector('.json').textContent;
      if (!d || d === 'Nothing recognised yet.' || !j) return false;
      try { const o = JSON.parse(j); return Array.isArray(o.objects) && o.objects.length > 0; } catch { return false; }
    }))()`;
    await waitFor(done, 120_000, 'both panels to show description + objects JSON');
    const json = await ev(`document.querySelector('#panel-best .json').textContent`);
    expect(json).not.toMatch(/"masks?"\s*:/); // stripMasks applied for display
    expect(exceptions).toEqual([]);
    const ws = await workers();
    expect(ws.length).toBe(2);
    for (const w of ws) { expect(w.init).toBe(1); expect(w.maxInflight).toBeLessThanOrEqual(1); }
  }, 150_000);

  it('(c) Both + Start camera: Live, >=2 results per model, overlay matches the video rect', async () => {
    expect(await setMode('both')).toBe(true);
    const before = await workers();
    const mut0 = await ev('({ ...window.__mut })');
    await ev(`document.querySelector('#cam').click()`);
    await waitFor(`document.querySelector('#pill').textContent.startsWith('Live')`, 120_000, 'pill Live');
    await waitFor(`(() => { const w = window.__w; return w.length === 2 && w.every((r, i) => r.results - ${JSON.stringify(before.map((b) => b.results))}[i] >= 2)
      && window.__mut.original - ${mut0.original} >= 2 && window.__mut.best - ${mut0.best} >= 2; })()`,
    120_000, '>=2 results per model from the fake camera');
    expect(await pill()).toMatch(/^Live/);

    const g = await ev(`(() => {
      const v = document.querySelector('#video').getBoundingClientRect();
      const o = document.querySelector('#overlay'); const r = o.getBoundingClientRect();
      return { v: [v.x, v.y, v.width, v.height], o: [r.x, r.y, r.width, r.height], cw: o.width, ch: o.height,
        dpr: devicePixelRatio, vw: document.querySelector('#video').videoWidth, hidden: document.querySelector('#video').hidden };
    })()`);
    expect(g.hidden).toBe(false);
    expect(g.vw).toBeGreaterThan(0);
    expect(g.cw).toBeGreaterThan(0); expect(g.ch).toBeGreaterThan(0);
    for (let i = 0; i < 4; i++) expect(Math.abs(g.o[i] - g.v[i]), `overlay rect[${i}] vs video`).toBeLessThan(1);
    expect(Math.abs(g.cw - Math.round(g.v[2] * g.dpr))).toBeLessThanOrEqual(1);
    expect(Math.abs(g.ch - Math.round(g.v[3] * g.dpr))).toBeLessThanOrEqual(1);
  }, 260_000);

  it('(AC2) at most one in-flight frame per worker; each worker loaded its model exactly once', async () => {
    const ws = await workers();
    expect(ws.length).toBe(2);
    for (const w of ws) {
      expect(w.init).toBe(1);
      expect(w.maxInflight).toBeLessThanOrEqual(1);
      expect(w.inflight).toBeGreaterThanOrEqual(0);
      expect(w.inflight).toBeLessThanOrEqual(1);
      expect(new Set(w.runIds).size).toBe(w.runIds.length); // ids unique
    }
  });

  it('(AC2) model toggle Both -> Original stops the Best loop and ignores its late result', async () => {
    const before = await workers();
    await setMode('original');
    await sleep(3000);
    const after = await workers();
    // Worker order follows active() = ['original', 'best'].
    expect(after[1].runs, 'no new frames posted to the Best worker after toggle').toBe(before[1].runs);
    expect(after[1].inflight).toBe(0);
    expect(await ev(`document.querySelector('#panel-best').hidden`)).toBe(true);
    expect(await ev(`document.querySelector('#panel-best .desc').textContent`), 'late Best result was not rendered').toBe('');
    expect(after[0].results, 'Original keeps running').toBeGreaterThan(before[0].results);
    expect(await pill()).toMatch(/^Live/);
  }, 30_000);

  it('(AC2) toggling back to Both resumes Best without reloading any model', async () => {
    const before = await workers();
    await setMode('both');
    await waitFor(`window.__w.length === 2 && window.__w[1].results >= ${before[1].results + 1}`, 60_000, 'Best resumes');
    const ws = await workers();
    expect(ws.length).toBe(2);
    for (const w of ws) { expect(w.init).toBe(1); expect(w.maxInflight).toBeLessThanOrEqual(1); }
  }, 70_000);

  it('(AC2) tab hidden pauses all loops; visible again resumes them', async () => {
    // Simulated: override document.hidden and fire visibilitychange (CDP has no direct "hide tab" command).
    await ev(`Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
      document.dispatchEvent(new Event('visibilitychange')); true`);
    expect(await pill()).toBe('Paused (tab hidden)');
    await sleep(1500); // let the one in-flight frame per worker drain
    const a = await workers();
    const m = await ev('({ ...window.__mut })');
    await sleep(3000);
    const b = await workers();
    for (let i = 0; i < 2; i++) expect(b[i].runs, `worker ${i} idle while hidden`).toBe(a[i].runs);
    expect(await ev('({ ...window.__mut })')).toEqual(m);
    await ev(`delete document.hidden; document.dispatchEvent(new Event('visibilitychange')); true`);
    await waitFor(`window.__w.every((r, i) => r.results > ${JSON.stringify(b.map((x) => x.results))}[i])`, 60_000, 'loops resume after visible');
    expect(await pill()).toMatch(/^Live/);
  }, 90_000);

  it('(c) Stop: status Camera off and no new results (rendered or posted) for 10 s', async () => {
    const snap = await ev(`(() => { document.querySelector('#cam').click();
      return { mut: { ...window.__mut }, runs: window.__w.map((r) => r.runs) }; })()`);
    expect(await pill()).toBe('Camera off');
    await sleep(10_000);
    expect(await ev('({ ...window.__mut })'), 'no panel updates after Stop (late results ignored)').toEqual(snap.mut);
    expect(await ev('window.__w.map((r) => r.runs)'), 'no frames posted after Stop').toEqual(snap.runs);
    expect(await pill()).toBe('Camera off');
    expect(await ev(`document.querySelector('#cam').textContent`)).toBe('Start camera');
    expect(await ev(`document.querySelector('#video').srcObject`)).toBe(null);
    for (const w of await workers()) expect(w.init).toBe(1);
  }, 30_000);

  it('(d) 360x740 mobile viewport has no horizontal overflow', async () => {
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 360, height: 740, deviceScaleFactor: 2, mobile: true });
    await sleep(800);
    const r = await ev(`(() => {
      const de = document.documentElement;
      const wide = [...document.querySelectorAll('body *')].filter((e) => e.getBoundingClientRect().right > de.clientWidth + 1)
        .slice(0, 5).map((e) => e.tagName + (e.id ? '#' + e.id : '') + (e.className ? '.' + e.className : ''));
      return { sw: de.scrollWidth, cw: de.clientWidth, wide };
    })()`);
    expect(r.sw, `overflowing: ${r.wide.join(', ')}`).toBeLessThanOrEqual(360);
    await cdp.send('Emulation.clearDeviceMetricsOverride');
  });

  it('no uncaught exceptions or console errors during the whole session', () => {
    expect(exceptions).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });
});
