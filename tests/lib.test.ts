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
