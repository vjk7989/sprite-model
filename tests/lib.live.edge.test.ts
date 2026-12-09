// Edge cases for the live-mode helpers added in T10.1 (AC1).
import { describe, expect, it } from 'vitest';
import { containRect, countNames, defaultMode, describeSentence, fitSize, smooth, stripMasks } from '../src/lib';

const n = (...names: string[]) => names.map((name) => ({ name }));
const finite = (r: { x: number; y: number; w: number; h: number }) =>
  [r.x, r.y, r.w, r.h].every((v) => Number.isFinite(v));

describe('countNames', () => {
  it('empty list -> []', () => {
    expect(countNames([])).toEqual([]);
  });
  it('single item -> count 1', () => {
    expect(countNames(n('cat'))).toEqual([['cat', 1]]);
  });
  it('keeps first-seen order even when a later name is more frequent', () => {
    expect(countNames(n('b', 'a', 'a', 'a', 'b', 'c'))).toEqual([['b', 2], ['a', 3], ['c', 1]]);
  });
  it('is case- and whitespace-sensitive (no normalisation)', () => {
    expect(countNames(n('Car', 'car', 'car '))).toEqual([['Car', 1], ['car', 1], ['car ', 1]]);
  });
  it('counts sum to input length', () => {
    const list = n(...Array.from({ length: 50 }, (_, i) => `o${i % 7}`));
    expect(countNames(list).reduce((s, [, k]) => s + k, 0)).toBe(50);
  });
});

describe('describeSentence', () => {
  it('empty scene and no objects -> fallback text', () => {
    expect(describeSentence({}, [])).toBe('Nothing recognised yet.');
  });
  it('scene with only blank / non-string values counts as empty', () => {
    expect(describeSentence({ a: '', b: '   ', c: 3, d: null, e: { x: 1 } } as Record<string, unknown>, []))
      .toBe('Nothing recognised yet.');
  });
  it('scene only (no objects): capitalised, trimmed, comma-joined, one trailing period', () => {
    expect(describeSentence({ setting: '  indoor kitchen ', light: 'dim' }, [])).toBe('Indoor kitchen, dim.');
  });
  it('objects only (no scene) -> just the "Sees:" part', () => {
    expect(describeSentence({}, n('dog'))).toBe('Sees: a dog.');
  });
  it('only the first letter is capitalised, the rest is kept as-is', () => {
    expect(describeSentence({ s: 'tV room' }, [])).toBe('TV room.');
  });
  it('a/an by leading vowel, case-insensitive', () => {
    expect(describeSentence({}, n('apple', 'Umbrella', 'egg', 'car'))).toBe('Sees: an apple, an Umbrella, an egg, a car.');
  });
  it('plural rules: -s/-x/-ch/-sh -> es, consonant+y -> ies, vowel+y -> s', () => {
    const o = n('bus', 'bus', 'fox', 'fox', 'watch', 'watch', 'dish', 'dish', 'puppy', 'puppy', 'toy', 'toy', 'cup', 'cup');
    expect(describeSentence({}, o))
      .toBe('Sees: 2 buses, 2 foxes, 2 watches, 2 dishes, 2 puppies, 2 toys, 2 cups.');
  });
  it('large counts use the number', () => {
    expect(describeSentence({}, n(...Array(12).fill('bird')))).toBe('Sees: 12 birds.');
  });
  it('scene value already ending with a period does not produce ".."', () => {
    // engine scene strings may be full sentences; the helper always appends "."
    expect(describeSentence({ s: 'A park with trees.' }, [])).not.toMatch(/\.\.$/);
  });
});

describe('containRect', () => {
  it('same aspect: fills the box exactly (both fits)', () => {
    expect(containRect(640, 480, 320, 240)).toEqual({ x: 0, y: 0, w: 320, h: 240 });
    expect(containRect(640, 480, 320, 240, 'cover')).toEqual({ x: 0, y: 0, w: 320, h: 240 });
  });
  it('contain, wide video in tall box -> letterbox (bars top/bottom, x=0)', () => {
    const r = containRect(1920, 1080, 360, 640);
    expect(r.x).toBe(0); expect(r.w).toBe(360);
    expect(r.h).toBeCloseTo(202.5, 6); expect(r.y).toBeCloseTo((640 - 202.5) / 2, 6);
  });
  it('contain, tall video in wide box -> pillarbox (bars left/right, y=0)', () => {
    const r = containRect(480, 640, 400, 300);
    expect(r.y).toBe(0); expect(r.h).toBe(300);
    expect(r.w).toBeCloseTo(225, 6); expect(r.x).toBeCloseTo(87.5, 6);
  });
  it('contain never exceeds the box; cover always covers it; both centred', () => {
    for (const [vw, vh, bw, bh] of [[640, 480, 300, 500], [100, 1000, 800, 200], [7, 3, 11, 13]]) {
      const c = containRect(vw, vh, bw, bh, 'contain');
      expect(c.w).toBeLessThanOrEqual(bw + 1e-9); expect(c.h).toBeLessThanOrEqual(bh + 1e-9);
      expect(c.x).toBeGreaterThanOrEqual(-1e-9); expect(c.y).toBeGreaterThanOrEqual(-1e-9);
      const v = containRect(vw, vh, bw, bh, 'cover');
      expect(v.w).toBeGreaterThanOrEqual(bw - 1e-9); expect(v.h).toBeGreaterThanOrEqual(bh - 1e-9);
      expect(v.x).toBeLessThanOrEqual(1e-9); expect(v.y).toBeLessThanOrEqual(1e-9);
      for (const r of [c, v]) {
        expect(r.x * 2 + r.w).toBeCloseTo(bw, 6); expect(r.y * 2 + r.h).toBeCloseTo(bh, 6);
        expect(r.w / r.h).toBeCloseTo(vw / vh, 6);
      }
    }
  });
  it('cover on a pillarbox case crops top/bottom (negative y)', () => {
    const r = containRect(480, 640, 400, 300, 'cover');
    expect(r.x).toBe(0); expect(r.w).toBe(400);
    expect(r.h).toBeCloseTo(533.333, 2); expect(r.y).toBeCloseTo(-116.667, 2);
  });
  it('zero / negative video size (metadata not loaded yet) -> whole box', () => {
    expect(containRect(0, 480, 10, 20)).toEqual({ x: 0, y: 0, w: 10, h: 20 });
    expect(containRect(640, 0, 10, 20)).toEqual({ x: 0, y: 0, w: 10, h: 20 });
    expect(containRect(-1, -1, 10, 20, 'cover')).toEqual({ x: 0, y: 0, w: 10, h: 20 });
  });
  it('zero-size box (hidden stage) -> finite results, no NaN', () => {
    expect(containRect(640, 480, 0, 0)).toEqual({ x: 0, y: 0, w: 0, h: 0 });
    expect(containRect(640, 480, 0, 0, 'cover')).toEqual({ x: 0, y: 0, w: 0, h: 0 });
    const a = containRect(640, 480, 0, 100);
    expect(finite(a)).toBe(true); expect(a.w).toBe(0); expect(a.h).toBe(0);
    const b = containRect(640, 480, 100, 0, 'cover');
    expect(finite(b)).toBe(true); expect(b.w).toBe(100);
  });
  it('everything zero -> zero rect', () => {
    expect(containRect(0, 0, 0, 0)).toEqual({ x: 0, y: 0, w: 0, h: 0 });
  });
});

describe('smooth', () => {
  it('first sample (prev null) passes through, including 0', () => {
    expect(smooth(null, 0)).toBe(0);
    expect(smooth(null, 7.5)).toBe(7.5);
  });
  it('prev 0 is a real sample, not "first"', () => {
    expect(smooth(0, 10)).toBeCloseTo(3, 10);
  });
  it('alpha bounds: 0 keeps prev, 1 jumps to next', () => {
    expect(smooth(5, 9, 0)).toBe(5);
    expect(smooth(5, 9, 1)).toBe(9);
  });
  it('default alpha is 0.3 and the value moves toward the sample from either side', () => {
    expect(smooth(10, 0)).toBeCloseTo(7, 10);
    expect(smooth(0, 10)).toBeCloseTo(3, 10);
  });
  it('converges to a constant input', () => {
    let v: number | null = null;
    for (let i = 0; i < 100; i++) v = smooth(i === 0 ? null : v, i === 0 ? 100 : 4);
    expect(v!).toBeCloseTo(4, 6);
  });
});

describe('defaultMode', () => {
  it('core boundary: 4 -> original, 5 -> both', () => {
    expect(defaultMode(4, false)).toBe('original');
    expect(defaultMode(5, false)).toBe('both');
  });
  it('unknown cores (undefined) treated as capable -> both', () => {
    expect(defaultMode(undefined, false)).toBe('both');
  });
  it('0 / 1 cores -> original', () => {
    expect(defaultMode(0, false)).toBe('original');
    expect(defaultMode(1, false)).toBe('original');
  });
  it('coarse pointer always -> original, even with unknown or many cores', () => {
    expect(defaultMode(undefined, true)).toBe('original');
    expect(defaultMode(64, true)).toBe('original');
  });
});

describe('stripMasks', () => {
  it('primitives and null pass through', () => {
    expect(stripMasks(null)).toBe(null);
    expect(stripMasks(undefined)).toBe(undefined);
    expect(stripMasks(3)).toBe(3);
    expect(stripMasks('mask')).toBe('mask');
    expect(stripMasks(false)).toBe(false);
  });
  it('empty object / array stay empty', () => {
    expect(stripMasks({})).toEqual({});
    expect(stripMasks([])).toEqual([]);
  });
  it('removes "mask" and "masks" at any depth, including top level and inside arrays', () => {
    const input = {
      mask: 'top', masks: [1, 2],
      objects: [{ name: 'a', mask: { rle: 'xx' }, parts: [{ mask: 1, k: 2 }] }],
      nested: { deeper: { masks: 'x', keep: true } },
    };
    expect(stripMasks(input)).toEqual({
      objects: [{ name: 'a', parts: [{ k: 2 }] }],
      nested: { deeper: { keep: true } },
    });
  });
  it('keeps keys that only resemble mask (exact match only)', () => {
    expect(stripMasks({ Mask: 1, mask_score: 2, masked: 3 })).toEqual({ Mask: 1, mask_score: 2, masked: 3 });
  });
  it('top-level array of results', () => {
    expect(stripMasks([{ mask: 1, a: 1 }, null, 'x'])).toEqual([{ a: 1 }, null, 'x']);
  });
  it('does not mutate the input', () => {
    const input = { objects: [{ name: 'a', mask: 'm' }] };
    const copy = JSON.parse(JSON.stringify(input));
    stripMasks(input);
    expect(input).toEqual(copy);
  });
});

describe('fitSize with the live maxSide (384)', () => {
  it('640x480 -> 384x288; 480x640 -> 288x384', () => {
    expect(fitSize(640, 480, 384)).toEqual({ w: 384, h: 288 });
    expect(fitSize(480, 640, 384)).toEqual({ w: 288, h: 384 });
  });
  it('boundary: 384 unchanged, 385 scaled to 384', () => {
    expect(fitSize(384, 200, 384)).toEqual({ w: 384, h: 200 });
    expect(fitSize(385, 200, 384).w).toBe(384);
    expect(fitSize(200, 385, 384).h).toBe(384);
  });
  it('maxSide 1 -> 1x1 for any non-degenerate input', () => {
    expect(fitSize(1920, 1080, 1)).toEqual({ w: 1, h: 1 });
  });
  it('1280x720 at 384 keeps 16:9 within rounding', () => {
    const r = fitSize(1280, 720, 384);
    expect(r).toEqual({ w: 384, h: 216 });
  });
});
