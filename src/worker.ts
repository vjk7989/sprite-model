// Classic worker: loads the Cactus Emscripten runtime plus ONE model, once, and runs it per frame.
const ctx = self as any;
let M: any = null;

async function init(base: string, cact: ArrayBuffer) {
  ctx.importScripts(base + 'cactus.js');
  // This build ignores locateFile (it resolves next to the worker script), so hand it the wasm bytes.
  const url = base + 'cactus.wasm';
  const res = await fetch(url);
  if (!res.ok) throw new Error(`could not load ${url} (${res.status})`);
  M = await ctx.createCactus({ wasmBinary: await res.arrayBuffer(), locateFile: (f: string) => base + f });
  const bytes = new Uint8Array(cact);
  const p = M._malloc(bytes.length);
  M.HEAPU8.set(bytes, p);
  const rc = M.ccall('cactus_load', 'number', ['number', 'bigint'], [p, BigInt(bytes.length)]);
  M._free(p);
  if (rc < 0) throw new Error(M.ccall('cactus_last_error', 'string', [], []));
  if (!(M.ccall('cactus_models', 'number', [], []) & 4)) throw new Error('model lacks vision head');
}

function describe(rgb: Uint8Array, w: number, h: number, opts: unknown): string {
  const ip = M._malloc(rgb.length);
  M.HEAPU8.set(rgb, ip);
  const cap = 1 << 20;
  const op = M._malloc(cap);
  try {
    const rc = M.ccall('cactus_describe', 'number',
      ['number', 'number', 'number', 'string', 'string', 'string', 'number', 'number'],
      [ip, w, h, JSON.stringify(opts), null, null, op, cap]);
    if (rc < 0) throw new Error(M.ccall('cactus_last_error', 'string', [], []));
    return M.UTF8ToString(op);
  } finally {
    M._free(ip);
    M._free(op);
  }
}

ctx.onmessage = async (e: MessageEvent) => {
  const m = e.data;
  try {
    if (m.type === 'init') {
      await init(m.cactusBase, m.cact);
      ctx.postMessage({ type: 'ready' });
    } else if (m.type === 'run') {
      const t = performance.now();
      const json = describe(m.rgb, m.w, m.h, m.opts);
      ctx.postMessage({ type: 'result', id: m.id, json, ms: performance.now() - t });
    }
  } catch (err) {
    ctx.postMessage({ type: 'error', id: m.id, message: String((err as Error)?.message ?? err) });
  }
};
