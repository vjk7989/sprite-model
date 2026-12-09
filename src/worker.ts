// Classic worker: loads the Cactus Emscripten runtime and runs the Mirage models.
const ctx = self as any;
let M: any = null;
let loaded = '';
const models: Record<string, ArrayBuffer> = {};

async function init(base: string, bufs: Record<string, ArrayBuffer>) {
  Object.assign(models, bufs);
  ctx.importScripts(base + 'cactus.js');
  M = await ctx.createCactus({ locateFile: (f: string) => base + f });
}

function load(which: string) {
  if (loaded === which) return;
  const bytes = new Uint8Array(models[which]);
  const p = M._malloc(bytes.length);
  M.HEAPU8.set(bytes, p);
  const rc = M.ccall('cactus_load', 'number', ['number', 'bigint'], [p, BigInt(bytes.length)]);
  M._free(p);
  if (rc < 0) throw new Error(M.ccall('cactus_last_error', 'string', [], []));
  if (!(M.ccall('cactus_models', 'number', [], []) & 4)) throw new Error('model lacks vision head');
  loaded = which;
}

function describe(rgb: Uint8Array, w: number, h: number, opts: unknown): any {
  const ip = M._malloc(rgb.length);
  M.HEAPU8.set(rgb, ip);
  const cap = 1 << 20;
  const op = M._malloc(cap);
  try {
    const rc = M.ccall('cactus_describe', 'number',
      ['number', 'number', 'number', 'string', 'string', 'string', 'number', 'number'],
      [ip, w, h, JSON.stringify(opts), null, null, op, cap]);
    if (rc < 0) throw new Error(M.ccall('cactus_last_error', 'string', [], []));
    return JSON.parse(M.UTF8ToString(op));
  } finally {
    M._free(ip);
    M._free(op);
  }
}

ctx.onmessage = async (e: MessageEvent) => {
  const m = e.data;
  try {
    if (m.type === 'init') {
      await init(m.base, m.models);
      ctx.postMessage({ type: 'ready' });
    } else if (m.type === 'run') {
      const t0 = performance.now();
      load(m.which);
      const loadMs = performance.now() - t0;
      const t1 = performance.now();
      const det = describe(m.rgb, m.w, m.h, { conf: 0.3 });
      const detMs = performance.now() - t1;
      let form: unknown = null;
      let formMs = 0;
      if (m.form) {
        const t2 = performance.now();
        form = describe(m.rgb, m.w, m.h, m.form);
        formMs = performance.now() - t2;
      }
      ctx.postMessage({ type: 'result', which: m.which, det, form, loadMs, detMs, formMs });
    }
  } catch (err) {
    ctx.postMessage({ type: 'error', which: m.which, message: String((err as Error)?.message ?? err) });
  }
};
