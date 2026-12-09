// Slow integration test of the Cactus WASM engine contract (skipped if public/ assets are missing).
// Plain JS: see note in build.test.js (no @types/node for tsc).
import { describe, expect, it, beforeAll } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import { parseAnswer, parseDescribe, yesNoOptions } from '../src/lib';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', 'public');
const cactusDir = join(root, 'cactus');
const NAMES = ['original', 'best'];
const have = existsSync(join(cactusDir, 'cactus.js')) && existsSync(join(cactusDir, 'cactus.wasm'))
  && NAMES.every((n) => existsSync(join(root, 'models', n + '.cact')));
const Q = 'Is there a person in the image?';
const W = 64, H = 48;

function loadCreate() {
  // package.json is type=module, so evaluate the Emscripten script like scripts/smoke.cjs does
  const mod = { exports: {} };
  const src = readFileSync(join(cactusDir, 'cactus.js'), 'utf8');
  new Function('module', 'exports', 'require', '__dirname', '__filename', src)(
    mod, mod.exports, createRequire(import.meta.url), cactusDir, join(cactusDir, 'cactus.js'));
  return mod.exports;
}

function load(M, bytes) {
  const p = M._malloc(bytes.length);
  M.HEAPU8.set(bytes, p);
  try {
    return M.ccall('cactus_load', 'number', ['number', 'bigint'], [p, BigInt(bytes.length)]);
  } finally {
    M._free(p);
  }
}

function describeImg(M, rgb, w, h, opts) {
  const ip = M._malloc(rgb.length);
  M.HEAPU8.set(rgb, ip);
  const cap = 1 << 20;
  const op = M._malloc(cap);
  try {
    const rc = M.ccall('cactus_describe', 'number',
      ['number', 'number', 'number', 'string', 'string', 'string', 'number', 'number'],
      [ip, w, h, JSON.stringify(opts), null, null, op, cap]);
    return { rc, text: rc >= 0 ? M.UTF8ToString(op) : M.ccall('cactus_last_error', 'string', [], []) };
  } finally {
    M._free(ip);
    M._free(op);
  }
}

describe.skipIf(!have)('engine contract (slow)', { timeout: 60_000 }, () => {
  let M;
  const rgb = new Uint8Array(W * H * 3);
  for (let i = 0; i < W * H; i++) { rgb[i * 3] = 30; rgb[i * 3 + 1] = 160; rgb[i * 3 + 2] = 220; }

  beforeAll(async () => {
    const create = loadCreate();
    expect(typeof create).toBe('function');
    M = await create({ locateFile: (f) => join(cactusDir, f) });
  }, 60_000);

  it.each(NAMES)('%s.cact loads (rc 0, vision head) and describe/yes-no outputs parse', (name) => {
    const bytes = readFileSync(join(root, 'models', name + '.cact'));
    expect(load(M, bytes)).toBe(0);
    expect(M.ccall('cactus_models', 'number', [], []) & 4).toBe(4);

    const det = describeImg(M, rgb, W, H, { conf: 0.3 });
    expect(det.rc, det.text).toBeGreaterThanOrEqual(0);
    const dj = JSON.parse(det.text);
    expect(Array.isArray(dj.objects)).toBe(true);
    const d = parseDescribe(dj);
    expect(Array.isArray(d.objects)).toBe(true);
    for (const o of d.objects) {
      expect(o.bbox).toHaveLength(4);
      expect(o).not.toHaveProperty('mask');
      expect(Number.isFinite(o.score)).toBe(true);
    }

    const yn = describeImg(M, rgb, W, H, yesNoOptions(Q));
    expect(yn.rc, yn.text).toBeGreaterThanOrEqual(0);
    const a = parseAnswer(JSON.parse(yn.text), Q);
    expect(a, yn.text.slice(0, 300)).not.toBeNull();
    expect([null, 'yes', 'no']).toContain(a.value);
    expect(Number.isFinite(a.p_yes) && Number.isFinite(a.p_no)).toBe(true);
  });

  it('bad .cact (random 1 KB) -> rc < 0 with an error string, no crash', () => {
    const rc = load(M, randomBytes(1024));
    expect(rc).toBeLessThan(0);
    const err = M.ccall('cactus_last_error', 'string', [], []);
    expect(typeof err).toBe('string');
    expect(err.length).toBeGreaterThan(0);
  });

  it('empty .cact (0 bytes) -> rc < 0, no crash', () => {
    const p = M._malloc(1);
    let rc;
    try {
      rc = M.ccall('cactus_load', 'number', ['number', 'bigint'], [p, 0n]);
    } finally {
      M._free(p);
    }
    expect(rc).toBeLessThan(0);
  });

  it('engine still usable after a failed load (reload good model, describe ok)', () => {
    expect(load(M, readFileSync(join(root, 'models', 'best.cact')))).toBe(0);
    const det = describeImg(M, rgb, W, H, { conf: 0.3 });
    expect(det.rc, det.text).toBeGreaterThanOrEqual(0);
  });
});
