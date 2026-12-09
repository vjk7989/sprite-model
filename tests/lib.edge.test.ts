import { describe, expect, it } from 'vitest';
import { fitSize, parseAnswer, parseDescribe, scaleBox, sceneText, toRGB, yesNoOptions } from '../src/lib';

const arr = (u: Uint8Array) => Array.from(u);

describe('toRGB', () => {
  it('empty input -> empty output', () => {
    const out = toRGB(new Uint8ClampedArray(0));
    expect(out).toBeInstanceOf(Uint8Array);
    expect(out.length).toBe(0);
  });
  it('length not a multiple of 4: trailing partial pixel is ignored', () => {
    expect(arr(toRGB(new Uint8ClampedArray([1, 2, 3])))).toEqual([]);
    expect(arr(toRGB(new Uint8ClampedArray([1, 2, 3, 4, 5, 6, 7])))).toEqual([1, 2, 3]);
    expect(toRGB(new Uint8ClampedArray(4 * 10 + 3)).length).toBe(30);
  });
  it('alpha dropped whatever its value, RGB values kept (0 and 255 bounds)', () => {
    const px = new Uint8ClampedArray([0, 0, 0, 0, 255, 255, 255, 255, 10, 128, 254, 1]);
    expect(arr(toRGB(px))).toEqual([0, 0, 0, 255, 255, 255, 10, 128, 254]);
  });
  it('output length is 3/4 of input for a W*H image', () => {
    const w = 64, h = 48;
    const px = new Uint8ClampedArray(w * h * 4).fill(200);
    const out = toRGB(px);
    expect(out.length).toBe(w * h * 3);
    expect(out.every((v) => v === 200)).toBe(true);
  });
});

describe('fitSize', () => {
  const isPosInt = (n: number) => Number.isInteger(n) && n >= 1;

  it('small images unchanged (no upscaling), boundary 640 unchanged', () => {
    expect(fitSize(1, 1)).toEqual({ w: 1, h: 1 });
    expect(fitSize(64, 48)).toEqual({ w: 64, h: 48 });
    expect(fitSize(640, 640)).toEqual({ w: 640, h: 640 });
    expect(fitSize(640, 1)).toEqual({ w: 640, h: 1 });
  });
  it('641 is scaled down to 640', () => {
    expect(fitSize(641, 100).w).toBe(640);
    expect(fitSize(100, 641).h).toBe(640);
  });
  it('landscape: width becomes 640, aspect kept', () => {
    const r = fitSize(4000, 3000);
    expect(r).toEqual({ w: 640, h: 480 });
  });
  it('portrait: height becomes 640, aspect kept', () => {
    const r = fitSize(3000, 4000);
    expect(r).toEqual({ w: 480, h: 640 });
  });
  it('odd ratios give integers >= 1 and longest side <= 640 with aspect within rounding', () => {
    for (const [w, h] of [[1001, 333], [333, 1001], [1920, 1080], [1080, 1920], [12345, 6789], [7777, 7777]]) {
      const r = fitSize(w, h);
      expect(isPosInt(r.w) && isPosInt(r.h)).toBe(true);
      expect(Math.max(r.w, r.h)).toBe(640);
      expect(Math.abs(r.w / r.h - w / h) / (w / h)).toBeLessThan(0.01);
    }
  });
  it('extreme aspect: short side never drops below 1', () => {
    expect(fitSize(100000, 1)).toEqual({ w: 640, h: 1 });
    expect(fitSize(1, 100000)).toEqual({ w: 1, h: 640 });
  });
  it('huge input stays bounded and finite', () => {
    const r = fitSize(1e9, 5e8);
    expect(r).toEqual({ w: 640, h: 320 });
    const big = fitSize(Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER);
    expect(big).toEqual({ w: 640, h: 640 });
  });
  it('custom max respected', () => {
    expect(fitSize(1000, 500, 100)).toEqual({ w: 100, h: 50 });
  });
  it('0 / negative inputs do not throw and do not produce NaN', () => {
    for (const [w, h] of [[0, 0], [0, 480], [-10, 20], [-1000, -1000], [-5000, 100]]) {
      const r = fitSize(w, h);
      expect(Number.isNaN(r.w) || Number.isNaN(r.h)).toBe(false);
      expect(Math.max(r.w, r.h)).toBeLessThanOrEqual(640);
    }
  });
});

describe('scaleBox', () => {
  it('full grid maps to full image (non-square, both orientations)', () => {
    expect(scaleBox([0, 0, 1000, 1000], 640, 480)).toEqual([0, 0, 640, 480]);
    expect(scaleBox([0, 0, 1000, 1000], 480, 640)).toEqual([0, 0, 480, 640]);
  });
  it('x scales with width, y with height (non-square)', () => {
    expect(scaleBox([500, 500, 1000, 1000], 800, 200)).toEqual([400, 100, 400, 100]);
    expect(scaleBox([250, 0, 750, 1000], 100, 50)).toEqual([25, 0, 50, 50]);
  });
  it('zero-size box -> zero w/h', () => {
    expect(scaleBox([300, 300, 300, 300], 640, 480)).toEqual([192, 144, 0, 0]);
  });
  it('box at grid edges stays inside image', () => {
    const [x, y, w, h] = scaleBox([0, 0, 1000, 1000], 333, 777);
    expect(x + w).toBeCloseTo(333);
    expect(y + h).toBeCloseTo(777);
  });
  it('inverted box (x2<x1, y2<y1) is mapped linearly: negative width/height (no swap)', () => {
    const r = scaleBox([600, 700, 100, 200], 1000, 1000);
    expect(r).toEqual([600, 700, -500, -500]);
  });
  it('out-of-range grid values are mapped linearly, not clamped', () => {
    expect(scaleBox([-100, -100, 1100, 1100], 1000, 500)).toEqual([-100, -50, 1200, 600]);
  });
  it('zero-size image -> all zeros, no NaN', () => {
    expect(scaleBox([100, 100, 200, 200], 0, 0).every((v) => v === 0)).toBe(true);
  });
});

describe('parseDescribe', () => {
  it('drops mask and any unknown fields, keeps the 5 known ones', () => {
    const d = parseDescribe({
      scene: { setting: 'park' },
      objects: [{ name: 'dog', bbox: [1, 2, 3, 4], score: 0.5, position: 'left', description: 'brown', mask: 'rle', extra: 1 }],
    });
    expect(d.objects[0]).toEqual({ name: 'dog', bbox: [1, 2, 3, 4], score: 0.5, position: 'left', description: 'brown' });
    expect(Object.keys(d.objects[0]).sort()).toEqual(['bbox', 'description', 'name', 'position', 'score']);
  });
  it('missing scene -> {}; missing objects -> []', () => {
    expect(parseDescribe({ objects: [] }).scene).toEqual({});
    expect(parseDescribe({ scene: { a: 'b' } })).toEqual({ scene: { a: 'b' }, objects: [] });
  });
  it('non-object input never throws', () => {
    for (const v of [null, undefined, 42, 'str', true, [], [1, 2]]) {
      expect(parseDescribe(v)).toEqual({ scene: {}, objects: [] });
    }
  });
  it('scene that is not an object (string/number/null) -> {}', () => {
    for (const s of ['outdoor', 3, null, false]) expect(parseDescribe({ scene: s }).scene).toEqual({});
  });
  it('objects that is not an array -> []', () => {
    for (const o of [{}, 'x', 5, null]) expect(parseDescribe({ objects: o }).objects).toEqual([]);
  });
  it('missing object fields get defaults', () => {
    expect(parseDescribe({ objects: [{}] }).objects[0]).toEqual({ name: '?', bbox: [0, 0, 0, 0], score: 0, position: '', description: '' });
  });
  it('null/primitive object entries get defaults instead of throwing', () => {
    const d = parseDescribe({ objects: [null, 7, 'x'] });
    expect(d.objects).toHaveLength(3);
    for (const o of d.objects) expect(o.name).toBe('?');
  });
  it('bbox of wrong length or type -> [0,0,0,0]', () => {
    for (const b of [[1, 2, 3], [1, 2, 3, 4, 5], [], 'box', null]) {
      expect(parseDescribe({ objects: [{ bbox: b }] }).objects[0].bbox).toEqual([0, 0, 0, 0]);
    }
  });
  it('fields are coerced to string/number types', () => {
    const o = parseDescribe({ objects: [{ name: 5, score: '0.7', position: 1, description: false }] }).objects[0];
    expect(o.name).toBe('5');
    expect(o.score).toBe(0.7);
    expect(o.position).toBe('1');
    expect(o.description).toBe('false');
  });
});

describe('parseAnswer', () => {
  const Q = 'Is there a dog?';
  it('value null in engine output -> value null, probabilities kept', () => {
    expect(parseAnswer({ form: { [Q]: { value: null, probabilities: { yes: 0.4, no: 0.45 } } } }, Q))
      .toEqual({ value: null, p_yes: 0.4, p_no: 0.45 });
  });
  it('value outside yes/no (e.g. "Yes", "maybe") -> null', () => {
    for (const v of ['Yes', 'maybe', '', 1, true]) {
      expect(parseAnswer({ form: { [Q]: { value: v } } }, Q)?.value).toBeNull();
    }
  });
  it('no value accepted for "no"', () => {
    expect(parseAnswer({ form: { [Q]: { value: 'no', probabilities: { yes: 0.1, no: 0.9 } } } }, Q))
      .toEqual({ value: 'no', p_yes: 0.1, p_no: 0.9 });
  });
  it('missing probabilities -> 0/0', () => {
    expect(parseAnswer({ form: { [Q]: { value: 'yes' } } }, Q)).toEqual({ value: 'yes', p_yes: 0, p_no: 0 });
    expect(parseAnswer({ form: { [Q]: { value: 'yes', probabilities: {} } } }, Q)).toEqual({ value: 'yes', p_yes: 0, p_no: 0 });
  });
  it('wrong question key -> null (case/whitespace sensitive)', () => {
    const j = { form: { [Q]: { value: 'yes' } } };
    expect(parseAnswer(j, 'is there a dog?')).toBeNull();
    expect(parseAnswer(j, Q + ' ')).toBeNull();
    expect(parseAnswer(j, '')).toBeNull();
  });
  it('malformed / non-object JSON -> null, never throws', () => {
    for (const v of [null, undefined, 'garbage', 0, [], {}, { form: null }, { form: 'x' }, { form: [] }]) {
      expect(parseAnswer(v, Q)).toBeNull();
    }
  });
});

describe('yesNoOptions', () => {
  it('shape is exactly {form:{[q]:{enum:["yes","no"]}}}', () => {
    const Q = 'Is there a person in the image?';
    expect(yesNoOptions(Q)).toStrictEqual({ form: { [Q]: { enum: ['yes', 'no'] } } });
    expect(Object.keys(yesNoOptions(Q))).toEqual(['form']);
    expect(Object.keys(yesNoOptions(Q).form)).toEqual([Q]);
    expect(Object.keys(yesNoOptions(Q).form[Q])).toEqual(['enum']);
  });
  it('survives JSON round-trip (what the worker sends) and handles special chars', () => {
    const Q = 'Is "it" a cat?\n<ok>';
    expect(JSON.parse(JSON.stringify(yesNoOptions(Q)))).toEqual({ form: { [Q]: { enum: ['yes', 'no'] } } });
  });
  it('round-trips with parseAnswer on the same key', () => {
    const Q = 'q?';
    const opts = yesNoOptions(Q);
    const key = Object.keys(opts.form)[0];
    expect(parseAnswer({ form: { [key]: { value: 'yes', probabilities: { yes: 1, no: 0 } } } }, Q)?.value).toBe('yes');
  });
});

describe('sceneText', () => {
  it('empty scene -> empty string', () => {
    expect(sceneText({})).toBe('');
  });
  it('joins string values with " · " in insertion order', () => {
    expect(sceneText({ setting: 'park', time: 'day', mood: 'calm' })).toBe('park · day · calm');
  });
  it('skips empty strings and non-string values', () => {
    expect(sceneText({ a: 'one', b: '', c: 3, d: null, e: { x: 'y' }, f: ['z'], g: true, h: 'two' })).toBe('one · two');
  });
  it('single value has no separator', () => {
    expect(sceneText({ a: 'only' })).toBe('only');
  });
});
