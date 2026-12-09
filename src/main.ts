import { fitSize, parseAnswer, parseDescribe, scaleBox, sceneText, toRGB, yesNoOptions } from './lib';

const $ = <T extends HTMLElement>(s: string) => document.querySelector(s) as T;
const status = $('#status');
const runBtn = $<HTMLButtonElement>('#run');
const bar = $('#bar');
const fill = $('#barfill');
const qIn = $<HTMLInputElement>('#q');

const MODELS = { original: 'models/original.cact', best: 'models/best.cact' } as const;
const SAMPLES = [1, 2, 3, 4, 5, 6].map((i) => `samples/s${i}.jpg`);
type Which = keyof typeof MODELS;

let img: { rgb: Uint8Array; w: number; h: number; canvas: HTMLCanvasElement } | null = null;
let worker: Worker;
let ready = false;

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

async function boot() {
  bar.hidden = false;
  const totalGuess = 2 * 21.6e6;
  let got = 0;
  const progress = (n: number) => {
    got += n;
    fill.style.width = `${Math.min(100, (got / totalGuess) * 100)}%`;
    status.textContent = `Downloading models… ${(got / 1e6).toFixed(1)} MB`;
  };
  const bufs: Record<string, ArrayBuffer> = {};
  for (const k of Object.keys(MODELS) as Which[]) bufs[k] = await fetchModel(MODELS[k], progress);
  status.textContent = 'Starting engine…';
  worker = new Worker(new URL('./worker.ts', import.meta.url));
  worker.onmessage = (e) => { if (e.data.type === 'ready') onReady(); };
  worker.onerror = (e) => { status.textContent = `Engine error: ${e.message}`; };
  worker.postMessage(
    { type: 'init', base: new URL('cactus/', document.baseURI).href, models: bufs },
    Object.values(bufs),
  );
}

function onReady() {
  ready = true;
  bar.hidden = true;
  status.textContent = 'Ready. Pick a photo.';
  update();
}

function update() { runBtn.disabled = !(ready && img); }

async function setImage(src: Blob | string) {
  const url = typeof src === 'string' ? src : URL.createObjectURL(src);
  const im = new Image();
  im.src = url;
  await im.decode();
  const { w, h } = fitSize(im.naturalWidth, im.naturalHeight, 640);
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(im, 0, 0, w, h);
  img = { rgb: toRGB(g.getImageData(0, 0, w, h).data), w, h, canvas: c };
  if (typeof src !== 'string') URL.revokeObjectURL(url);
  for (const k of Object.keys(MODELS) as Which[]) {
    draw(k, []);
    const el = card(k);
    for (const s of ['.scene', '.answer', '.time']) el.querySelector(s)!.textContent = '';
    el.querySelector('.objs')!.innerHTML = '';
  }
  status.textContent = ready ? 'Ready.' : status.textContent;
  update();
}

function card(which: Which) { return $(`#card-${which}`); }

function draw(which: Which, objects: ReturnType<typeof parseDescribe>['objects']) {
  if (!img) return;
  const cv = card(which).querySelector('canvas')!;
  cv.width = img.w; cv.height = img.h;
  const g = cv.getContext('2d')!;
  g.drawImage(img.canvas, 0, 0);
  const fs = Math.max(12, Math.round(img.w / 40));
  g.lineWidth = Math.max(2, img.w / 250);
  g.font = `${fs}px system-ui, sans-serif`;
  g.textBaseline = 'top';
  for (const o of objects) {
    const [x, y, w, h] = scaleBox(o.bbox, img.w, img.h);
    g.strokeStyle = '#ff3b30';
    g.strokeRect(x, y, w, h);
    const label = `${o.name} ${o.score.toFixed(2)}`;
    g.fillStyle = '#ff3b30';
    g.fillRect(x, y, g.measureText(label).width + 6, fs + 4);
    g.fillStyle = '#fff';
    g.fillText(label, x + 3, y + 2);
  }
}

function run(which: Which, q: string): Promise<void> {
  return new Promise((resolve) => {
    status.textContent = `Running ${which}…`;
    const rgb = img!.rgb.slice();
    worker.onmessage = (e) => {
      const m = e.data;
      const el = card(which);
      if (m.type === 'error') {
        el.querySelector('.time')!.innerHTML = '';
        el.querySelector('.time')!.textContent = `Error: ${m.message}`;
        resolve();
      } else if (m.type === 'result') {
        const d = parseDescribe(m.det);
        draw(which, d.objects);
        el.querySelector('.scene')!.textContent = sceneText(d.scene) ? `Scene: ${sceneText(d.scene)}` : '';
        const ul = el.querySelector('.objs')!;
        ul.innerHTML = '';
        for (const o of d.objects) {
          const li = document.createElement('li');
          li.textContent = `${o.name} (${o.score.toFixed(2)})${o.position ? ' — ' + o.position : ''}`;
          ul.appendChild(li);
        }
        const a = q ? parseAnswer(m.form, q) : null;
        el.querySelector('.answer')!.textContent = a
          ? `Answer: ${a.value ?? 'unsure'} (yes ${a.p_yes.toFixed(2)}, no ${a.p_no.toFixed(2)})`
          : '';
        el.querySelector('.time')!.textContent =
          `${Math.round(m.detMs + m.formMs)} ms (model switch ${Math.round(m.loadMs)} ms)`;
        resolve();
      }
    };
    worker.postMessage(
      { type: 'run', which, rgb, w: img!.w, h: img!.h, form: q ? yesNoOptions(q) : null },
      [rgb.buffer],
    );
  });
}

runBtn.addEventListener('click', async () => {
  if (!img) return;
  runBtn.disabled = true;
  const q = qIn.value.trim();
  await run('original', q);
  await run('best', q);
  status.textContent = 'Done.';
  update();
});

$<HTMLInputElement>('#file').addEventListener('change', (e) => {
  const f = (e.target as HTMLInputElement).files?.[0];
  if (f) {
    document.querySelectorAll('.samples img').forEach((i) => i.classList.remove('sel'));
    void setImage(f);
  }
});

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

boot().catch((e) => { status.textContent = `Failed to load: ${e.message}`; });
