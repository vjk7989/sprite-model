import {
  containRect, defaultMode, describeSentence, fitSize, parseAnswer, parseDescribe, scaleBox, smooth, stripMasks,
  toRGB, yesNoOptions,
} from './lib';

const $ = <T extends HTMLElement>(s: string) => document.querySelector(s) as T;
const pill = $('#pill');
const msg = $('#msg');
const bar = $('#bar');
const fill = $('#barfill');
const qIn = $<HTMLInputElement>('#q');
const camBtn = $<HTMLButtonElement>('#cam');
const flipBtn = $<HTMLButtonElement>('#flip');
const video = $<HTMLVideoElement>('#video');
const still = $<HTMLImageElement>('#still');
const overlay = $<HTMLCanvasElement>('#overlay');
const stage = $('#stage');
const hint = $('#hint');

const MODELS = { original: 'models/original.cact', best: 'models/best.cact' } as const;
const COLORS = { original: '#e8590c', best: '#1c7ed6' } as const;
const SAMPLES = [1, 2, 3, 4, 5, 6].map((i) => `samples/s${i}.jpg`);
const LIVE_MAX_SIDE = 384;
const MODEL_BYTES = 21.6e6;
type Which = keyof typeof MODELS;
type Mode = Which | 'both';
type Obj = ReturnType<typeof parseDescribe>['objects'][number];

interface Runner {
  which: Which;
  worker: Worker;
  ready: Promise<void>;
  inflight: Promise<unknown>; // previous frame still being processed (never more than one)
  pending: Map<number, { ok: (m: any) => void; fail: (e: Error) => void }>;
  loopP: Promise<unknown>; // tail of the runner's loop chain
  epoch: number; // bumped on stop; loops started under an older epoch exit
  nextId: number;
  frame: number;
  scene: Record<string, unknown>;
  objects: Obj[];
  json: unknown;
  answer: string;
  fps: number | null;
  lastAt: number;
  ms: number;
  canvas: HTMLCanvasElement;
}

const runners: Partial<Record<Which, Runner>> = {};
let mode: Mode = defaultMode(navigator.hardwareConcurrency, matchMedia('(pointer: coarse)').matches);
let stream: MediaStream | null = null;
let facing: 'user' | 'environment' = 'user';
let source: 'camera' | 'image' | null = null;
let stillSize = { w: 0, h: 0 };

const active = (): Which[] => (mode === 'both' ? ['original', 'best'] : [mode]);
const panel = (w: Which) => $(`#panel-${w}`);

function setPill(t: string) { pill.textContent = t; }
function showMsg(t: string) { msg.textContent = t; msg.hidden = !t; }

/* ---------- model download + workers ---------- */

async function fetchModel(url: string, onBytes: (n: number) => void): Promise<ArrayBuffer> {
  let cache: Cache | null = null;
  try {
    cache = await caches.open('sprite-model-v1');
    const hit = await cache.match(url);
    if (hit) {
      const b = await hit.arrayBuffer();
      onBytes(b.byteLength);
      return b;
    }
  } catch { cache = null; }
  const res = await fetch(url);
  if (!res.ok || !res.body) throw new Error(`download failed: ${url} (${res.status})`);
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    got += value.length;
    onBytes(value.length);
  }
  const out = new Uint8Array(got);
  let o = 0;
  for (const c of chunks) { out.set(c, o); o += c.length; }
  try { await cache?.put(url, new Response(out.slice())); } catch { /* ignore quota errors */ }
  return out.buffer;
}

let loadedBytes = 0;
function startRunner(which: Which, total: number): Runner {
  const worker = new Worker(new URL('./worker.ts', import.meta.url));
  const r: Runner = {
    which, worker, ready: Promise.resolve(), inflight: Promise.resolve(), loopP: Promise.resolve(), pending: new Map(), epoch: 0, nextId: 1,
    frame: 0, scene: {}, objects: [], json: null, answer: '', fps: null, lastAt: 0, ms: 0,
    canvas: document.createElement('canvas'),
  };
  worker.onmessage = (e) => {
    const m = e.data;
    if (m.type === 'ready') return;
    const p = r.pending.get(m.id);
    if (!p) return;
    r.pending.delete(m.id);
    if (m.type === 'error') p.fail(new Error(m.message)); else p.ok(m);
  };
  r.ready = (async () => {
    bar.hidden = false;
    const cact = await fetchModel(MODELS[which], (n) => {
      loadedBytes += n;
      const pct = Math.min(100, Math.round((loadedBytes / total) * 100));
      fill.style.width = `${pct}%`;
      setPill(`Loading models ${pct}%`);
    });
    setPill('Starting engine…');
    await new Promise<void>((ok, fail) => {
      worker.onerror = (e) => fail(new Error(e.message || 'worker failed'));
      const prev = worker.onmessage!;
      worker.onmessage = (e) => {
        if (e.data.type === 'ready') { worker.onmessage = prev; ok(); }
        else if (e.data.type === 'error') fail(new Error(e.data.message));
      };
      worker.postMessage({ type: 'init', cactusBase: new URL('cactus/', document.baseURI).href, cact }, [cact]);
    });
    worker.onerror = (e) => showMsg(`Engine error: ${e.message}`);
  })();
  return r;
}

/** Starts (once) the worker for each active model; resolves when all have loaded their .cact. */
async function ensureRunners(): Promise<void> {
  const need = active().filter((w) => !runners[w]);
  const total = (need.length || 1) * MODEL_BYTES;
  loadedBytes = 0;
  for (const w of need) runners[w] = startRunner(w, total);
  try {
    await Promise.all(active().map((w) => runners[w]!.ready));
  } catch (e) {
    for (const w of need) { runners[w]?.worker.terminate(); delete runners[w]; }
    bar.hidden = true;
    throw e;
  }
  bar.hidden = true;
}

/** Sends one frame; waits for the previous one first, so a worker never has two in flight. */
function submit(r: Runner, rgb: Uint8Array, w: number, h: number, opts: unknown): Promise<{ json: string; ms: number }> {
  const run = r.inflight.catch(() => undefined).then(() => new Promise<{ json: string; ms: number }>((ok, fail) => {
    const id = r.nextId++;
    r.pending.set(id, { ok, fail });
    r.worker.postMessage({ type: 'run', id, rgb, w, h, opts }, [rgb.buffer]);
  }));
  r.inflight = run;
  return run;
}

/* ---------- frame source ---------- */

function sourceSize(): { w: number; h: number } {
  return source === 'camera' ? { w: video.videoWidth, h: video.videoHeight } : stillSize;
}

function grab(r: Runner, maxSide: number): { rgb: Uint8Array; w: number; h: number } | null {
  const el = source === 'camera' ? video : source === 'image' ? still : null;
  const s = sourceSize();
  if (!el || !s.w || !s.h || (source === 'camera' && video.readyState < 2)) return null;
  const { w, h } = fitSize(s.w, s.h, maxSide);
  r.canvas.width = w; r.canvas.height = h;
  const g = r.canvas.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(el as CanvasImageSource, 0, 0, w, h);
  return { rgb: toRGB(g.getImageData(0, 0, w, h).data), w, h };
}

/* ---------- results ---------- */

function applyResult(r: Runner, kind: 'objects' | 'full' | 'form', res: { json: string; ms: number }, q: string) {
  const json = JSON.parse(res.json);
  if (kind === 'form') {
    const a = parseAnswer(json, q);
    r.answer = a ? `Answer: ${a.value ?? 'unsure'} (yes ${a.p_yes.toFixed(2)}, no ${a.p_no.toFixed(2)})` : '';
  } else {
    const d = parseDescribe(json);
    if (kind === 'full') r.scene = d.scene;
    r.objects = d.objects;
    r.json = json;
  }
  const now = performance.now();
  if (r.lastAt) r.fps = smooth(r.fps, 1000 / (now - r.lastAt));
  r.lastAt = now;
  r.ms = res.ms;
  renderPanel(r);
  drawOverlay();
  const f = active().map((w) => runners[w]?.fps).filter((x): x is number => x != null);
  if (source === 'camera' && f.length) setPill(`Live · ${Math.min(...f).toFixed(1)} fps`);
}

function renderPanel(r: Runner) {
  const el = panel(r.which);
  el.querySelector('.desc')!.textContent = describeSentence(r.scene, r.objects);
  el.querySelector('.answer')!.textContent = r.answer;
  el.querySelector('.time')!.textContent =
    `${Math.round(r.ms)} ms${r.fps != null ? ` · ${r.fps.toFixed(2)} fps` : ''}`;
  el.querySelector('.json')!.textContent = r.json ? JSON.stringify(stripMasks(r.json), null, 2) : '';
}

function clearResults() {
  stillTok++;
  for (const w of Object.keys(MODELS) as Which[]) {
    const r = runners[w];
    if (r) { r.scene = {}; r.objects = []; r.json = null; r.answer = ''; r.fps = null; r.lastAt = 0; r.ms = 0; }
    const el = panel(w);
    for (const s of ['.desc', '.answer', '.time', '.json']) el.querySelector(s)!.textContent = '';
  }
  drawOverlay();
}

/* ---------- overlay ---------- */

function drawOverlay() {
  const dpr = window.devicePixelRatio || 1;
  const bw = stage.clientWidth, bh = stage.clientHeight;
  if (overlay.width !== Math.round(bw * dpr) || overlay.height !== Math.round(bh * dpr)) {
    overlay.width = Math.round(bw * dpr); overlay.height = Math.round(bh * dpr);
  }
  const g = overlay.getContext('2d')!;
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, bw, bh);
  const s = sourceSize();
  if (!source || !s.w) return;
  const rect = containRect(s.w, s.h, bw, bh, 'contain');
  g.lineWidth = 2;
  g.font = '600 12px system-ui, sans-serif';
  g.textBaseline = 'top';
  for (const w of active()) {
    const r = runners[w];
    if (!r) continue;
    g.strokeStyle = g.fillStyle = COLORS[w];
    for (const o of r.objects) {
      const [x, y, bwid, bhei] = scaleBox(o.bbox, rect.w, rect.h);
      const px = rect.x + x, py = rect.y + y;
      g.strokeRect(px, py, bwid, bhei);
      const label = `${o.name} ${Math.round(o.score * 100)}%`;
      const ly = w === 'best' && mode === 'both' ? py + bhei - 16 : py;
      g.fillStyle = COLORS[w];
      g.fillRect(px, ly, g.measureText(label).width + 6, 16);
      g.fillStyle = '#fff';
      g.fillText(label, px + 3, ly + 2);
    }
  }
}
new ResizeObserver(drawOverlay).observe(stage);

/* ---------- live loop ---------- */

function frameOpts(r: Runner, q: string): { kind: 'objects' | 'full' | 'form'; opts: unknown } {
  const n = r.frame++;
  if (n % 3 === 0) return { kind: 'full', opts: { conf: 0.3 } };
  if (q && n % 3 === 2) return { kind: 'form', opts: yesNoOptions(q) };
  return { kind: 'objects', opts: { conf: 0.3, sections: ['objects'] } };
}

async function loop(r: Runner, epoch: number) {
  while (r.epoch === epoch) {
    const f = grab(r, LIVE_MAX_SIDE);
    if (!f) { await new Promise((ok) => setTimeout(ok, 100)); continue; }
    const q = qIn.value.trim();
    const { kind, opts } = frameOpts(r, q);
    try {
      const res = await submit(r, f.rgb, f.w, f.h, opts);
      if (r.epoch !== epoch) return;
      applyResult(r, kind, res, q);
    } catch (e) {
      if (r.epoch === epoch) { r.epoch++; showMsg(`${r.which}: ${(e as Error).message}`); }
      return;
    }
  }
}

let gen = 0; // bumped on every stop; invalidates a startLoops that is still loading
function stopLoops() { gen++; for (const r of Object.values(runners)) if (r) r.epoch++; }

async function startLoops() {
  stopLoops();
  const my = gen;
  if (source !== 'camera' || document.hidden) return;
  try { await ensureRunners(); } catch (e) { showMsg(`Failed to load: ${(e as Error).message}`); return; }
  if (my !== gen || source !== 'camera' || document.hidden) return;
  setPill('Live · …');
  for (const w of active()) {
    const r = runners[w]!;
    const e = r.epoch;
    // chain behind any previous loop so at most one loop runs per runner
    r.loopP = r.loopP.then(() => (r.epoch === e ? loop(r, e) : undefined));
  }
}

/* ---------- camera ---------- */

async function openStream() {
  stream?.getTracks().forEach((t) => t.stop());
  stream = await navigator.mediaDevices.getUserMedia({
    video: { facingMode: facing, width: { ideal: 640 } }, audio: false,
  });
  video.srcObject = stream;
  await video.play().catch(() => undefined);
  const cams = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput');
  flipBtn.hidden = cams.length < 2;
}

function showSource(s: 'camera' | 'image' | null) {
  source = s;
  video.hidden = s !== 'camera';
  still.hidden = s !== 'image';
  hint.hidden = s !== null;
}

async function startCamera() {
  showMsg('');
  if (!navigator.mediaDevices?.getUserMedia) {
    showMsg('This browser cannot access a camera (it needs HTTPS and getUserMedia support). You can still upload an image.');
    return;
  }
  try {
    await openStream();
  } catch (e) {
    const name = (e as DOMException).name;
    showMsg(name === 'NotAllowedError' || name === 'SecurityError'
      ? 'Camera permission was denied. Allow camera access in the browser settings, or upload an image instead.'
      : name === 'NotFoundError' ? 'No camera was found on this device. You can upload an image instead.'
      : `Could not start the camera: ${(e as Error).message}`);
    return;
  }
  clearResults();
  showSource('camera');
  camBtn.textContent = 'Stop camera';
  void startLoops();
}

function stopCamera() {
  stopLoops();
  stream?.getTracks().forEach((t) => t.stop());
  stream = null;
  video.srcObject = null;
  showSource(null);
  camBtn.textContent = 'Start camera';
  flipBtn.hidden = true;
  setPill('Camera off');
  drawOverlay();
}

camBtn.addEventListener('click', () => { if (stream) stopCamera(); else void startCamera(); });
flipBtn.addEventListener('click', async () => {
  facing = facing === 'user' ? 'environment' : 'user';
  stopLoops();
  try { await openStream(); } catch (e) { showMsg(`Could not switch camera: ${(e as Error).message}`); }
  clearResults();
  void startLoops();
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden) { stopLoops(); if (stream) setPill('Paused (tab hidden)'); }
  else if (stream) void startLoops();
});

for (const el of document.querySelectorAll<HTMLInputElement>('input[name=mode]')) {
  el.checked = el.value === mode;
  el.addEventListener('change', () => {
    stopLoops();
    mode = el.value as Mode;
    applyMode();
    clearResults();
    if (stream) void startLoops(); else if (source === 'image') void runStill();
  });
}

function applyMode() {
  for (const w of Object.keys(MODELS) as Which[]) panel(w).hidden = !active().includes(w);
  document.querySelector('.panels')!.classList.toggle('two', mode === 'both');
}

/* ---------- upload (one full pass + question) ---------- */

let stillTok = 0;
async function runStill() {
  const tok = ++stillTok;
  showMsg('');
  try { await ensureRunners(); } catch (e) { showMsg(`Failed to load: ${(e as Error).message}`); return; }
  if (tok !== stillTok) return;
  const q = qIn.value.trim();
  setPill('Running…');
  const ws = active();
  await Promise.all(ws.map(async (w) => {
    const r = runners[w]!;
    const f = grab(r, 640);
    if (!f) return;
    try {
      const full = await submit(r, f.rgb, f.w, f.h, { conf: 0.3 });
      if (tok !== stillTok) return;
      applyResult(r, 'full', full, q);
      if (q) {
        const g = grab(r, 640)!;
        const form = await submit(r, g.rgb, g.w, g.h, yesNoOptions(q));
        if (tok !== stillTok) return;
        applyResult(r, 'form', form, q);
      }
    } catch (e) { showMsg(`${w}: ${(e as Error).message}`); }
  }));
  if (tok === stillTok) setPill('Done');
}

async function setImage(src: Blob | string) {
  if (stream) stopCamera();
  stopLoops();
  const url = typeof src === 'string' ? src : URL.createObjectURL(src);
  still.src = url;
  try { await still.decode(); } catch { showMsg('Could not read that image.'); return; }
  stillSize = { w: still.naturalWidth, h: still.naturalHeight };
  showSource('image');
  clearResults();
  await runStill();
}

$<HTMLInputElement>('#file').addEventListener('change', (e) => {
  const f = (e.target as HTMLInputElement).files?.[0];
  if (f) {
    document.querySelectorAll('.samples img').forEach((i) => i.classList.remove('sel'));
    void setImage(f);
  }
});
qIn.addEventListener('change', () => { if (source === 'image') void runStill(); });

const box = $('#samples');
for (const s of SAMPLES) {
  const im = document.createElement('img');
  im.src = s; im.alt = 'sample photo'; im.loading = 'lazy';
  im.addEventListener('click', () => {
    box.querySelectorAll('img').forEach((i) => i.classList.remove('sel'));
    im.classList.add('sel');
    void setImage(s);
  });
  box.appendChild(im);
}

/* ---------- page extras ---------- */

for (const pre of document.querySelectorAll('pre')) {
  if (pre.closest('.panel')) continue;
  const wrap = document.createElement('div');
  wrap.className = 'codewrap';
  pre.replaceWith(wrap);
  wrap.appendChild(pre);
  const b = document.createElement('button');
  b.type = 'button'; b.className = 'copy'; b.textContent = 'Copy';
  b.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(pre.textContent ?? ''); b.textContent = 'Copied'; }
    catch { b.textContent = 'Press Ctrl+C'; }
    setTimeout(() => { b.textContent = 'Copy'; }, 1500);
  });
  wrap.appendChild(b);
}

applyMode();
setPill('Camera off');
