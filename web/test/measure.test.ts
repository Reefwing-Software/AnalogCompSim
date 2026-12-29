import { describe, expect, it } from 'vitest';
import { measure } from '../src/measure';

const times = Array.from({ length: 2000 }, (_, i) => i * 5e-5); // 100 ms
const of = (f: (t: number) => number) => measure(times, times.map(f))!;

describe('measure', () => {
  it('reads a sine wave with an offset', () => {
    const m = of((t) => 1 + 3 * Math.sin(2 * Math.PI * 200 * t));
    expect(m.swing).toBeCloseTo(6, 2);
    expect(m.mean).toBeCloseTo(1, 2);
    expect(m.hertz).toBeCloseTo(200, 1);
    expect(m.rises).toBe(19); // the first of the 20 starts at the middle
  });
  it('times a signal that dies away at the level it ends at', () => {
    const f = (t: number) => 5 * Math.exp(-50 * t) * Math.cos(2 * Math.PI * 80 * t);
    expect(measure(times, times.map(f), 0)!.hertz).toBeCloseTo(80, 1);
  });
  it('is not fooled by small noise', () => {
    expect(of((t) => 5 * Math.sin(2 * Math.PI * 100 * t) + 0.1 * Math.sin(2 * Math.PI * 7919 * t)).hertz).toBeCloseTo(100, 0);
  });
  it('gives no frequency to a level or an uneven signal', () => {
    expect(of(() => 2)).toEqual({ swing: 0, mean: expect.closeTo(2), hertz: null, rises: 0 });
    expect(of((t) => Math.sin(2 * Math.PI * (50 * t + 2000 * t * t))).hertz).toBeNull();
  });
  it('passes over gaps', () => {
    expect(measure([0, 1, 2], [NaN, 1, 3])).toEqual({ swing: 2, mean: 2, hertz: null, rises: 1 });
    expect(measure([0], [NaN])).toBeNull();
  });
});
