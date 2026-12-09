import { describe, expect, it } from 'vitest';
import { fitSize, parseAnswer, parseDescribe, scaleBox, toRGB, yesNoOptions } from '../src/lib';

describe('lib', () => {
  it('toRGB strips alpha', () => {
    expect(Array.from(toRGB(new Uint8ClampedArray([1, 2, 3, 255, 4, 5, 6, 0])))).toEqual([1, 2, 3, 4, 5, 6]);
  });
  it('fitSize', () => {
    expect(fitSize(1280, 640)).toEqual({ w: 640, h: 320 });
    expect(fitSize(300, 200)).toEqual({ w: 300, h: 200 });
  });
  it('scaleBox', () => {
    expect(scaleBox([100, 200, 600, 700], 640, 480)).toEqual([64, 96, 320, 240]);
  });
  it('parseDescribe drops mask, tolerates gaps', () => {
    const d = parseDescribe({ objects: [{ name: 'cat', bbox: [0, 0, 10, 10], score: 0.9, mask: 'x' }] });
    expect(d.objects[0]).not.toHaveProperty('mask');
    expect(parseDescribe({}).objects).toEqual([]);
  });
  it('parseAnswer', () => {
    const j = { form: { q: { value: 'yes', probabilities: { yes: 0.8, no: 0.1 } } } };
    expect(parseAnswer(j, 'q')).toEqual({ value: 'yes', p_yes: 0.8, p_no: 0.1 });
    expect(parseAnswer(j, 'z')).toBeNull();
    expect(yesNoOptions('q').form.q.enum).toEqual(['yes', 'no']);
  });
});

import { containRect, countNames, defaultMode, describeSentence, smooth, stripMasks } from '../src/lib';
describe('live helpers', () => {
  it('describeSentence', () => {
    const o = ['tree', 'tree', 'tree', 'girl', 'girl', 'boy', 'ball', 'box'].map((name) => ({ name }));
    expect(describeSentence({ setting: 'outdoor park', light: 'daylight' }, o)).toBe(
      'Outdoor park, daylight. Sees: 3 trees, 2 girls, a boy, a ball, a box.');
    expect(describeSentence({}, [])).toBe('Nothing recognised yet.');
    expect(describeSentence({}, [{ name: 'box' }, { name: 'box' }])).toBe('Sees: 2 boxes.');
  });
  it('countNames keeps order', () => {
    expect(countNames([{ name: 'a' }, { name: 'b' }, { name: 'a' }])).toEqual([['a', 2], ['b', 1]]);
  });
  it('containRect contain/cover', () => {
    expect(containRect(640, 480, 400, 400)).toEqual({ x: 0, y: 50, w: 400, h: 300 });
    const c = containRect(640, 480, 400, 400, 'cover');
    expect(c.x).toBeCloseTo(-66.667, 2); expect(c.w).toBeCloseTo(533.333, 2); expect(c.h).toBe(400);
    expect(containRect(0, 0, 10, 20)).toEqual({ x: 0, y: 0, w: 10, h: 20 });
  });
  it('smooth, defaultMode, stripMasks', () => {
    expect(smooth(null, 2)).toBe(2);
    expect(smooth(2, 4, 0.5)).toBe(3);
    expect(defaultMode(8, false)).toBe('both');
    expect(defaultMode(4, false)).toBe('original');
    expect(defaultMode(16, true)).toBe('original');
    expect(stripMasks({ objects: [{ name: 'a', mask: 'xx' }] })).toEqual({ objects: [{ name: 'a' }] });
  });
});
