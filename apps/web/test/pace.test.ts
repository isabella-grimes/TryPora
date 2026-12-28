import { describe, expect, it } from 'vitest';
import { fitting } from '../src/scripts/pace';

const LIMITS = { least: 350_000, first: 2_000_000, good: 13.5, most: 45 };
/** A device that takes `full` ms for two million pixels and `extra` for every picture; `hiccups`: what its first ones wait for. */
const device = (full: number, extra = 2, hiccups: number[] = []) => {
  const asked: number[] = [];
  const time = async (n: number) => { asked.push(n); return (full * n) / 2_000_000 + extra + (hiccups[asked.length - 1] ?? 0); };
  return { asked, time, start: () => fitting(time, LIMITS) };
};

describe('how sharp the sea starts', () => {
  it('is fully sharp at once where the graphics chip is quick', async () => {
    for (const full of [0.5, 4, 8]) expect(await device(full).start()).toBe(LIMITS.first);
  });
  it('is as sharp as the device can manage, without trying anything it cannot', async () => {
    for (const full of [15, 25, 40, 60]) {
      const d = device(full), n = await d.start(), ms = (full * n) / 2_000_000 + 2;
      expect(n).toBeGreaterThanOrEqual(LIMITS.least);
      expect(ms, `${full} ms`).toBeGreaterThan(9);
      expect(ms, `${full} ms`).toBeLessThanOrEqual(14);
      for (const a of d.asked) expect((full * a) / 2_000_000).toBeLessThan(15);
    }
  });
  it('starts with the fewest pixels on a slow one', async () => {
    const d = device(150);
    expect(await d.start()).toBe(LIMITS.least);
    expect(Math.max(...d.asked)).toBe(LIMITS.least);
  });
  it('does not start on one that is far too slow, and finds out with small pictures', async () => {
    const d = device(4000);
    expect(await d.start()).toBe(0);
    expect(d.asked).toEqual([LIMITS.least, LIMITS.least, LIMITS.least]);
  });
  it('does not take a program that is still being made ready, or a busy page, for a slow device', async () => {
    expect(await device(8, 2, [900]).start()).toBe(LIMITS.first);
    expect(await device(8, 2, [900, 120]).start()).toBe(LIMITS.first);
  });
});
