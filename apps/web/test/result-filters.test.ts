import { describe, expect, it } from 'vitest';
import type { NormalizedOffer } from '@gracelink/core/schema';
import { activeFilters, applyFilters, bucket, noFilters, removeFilter, sliderEnd, sliderLimit } from '../src/scripts/result-filters';

const flight = (id: string, price: number, stops: number, duration: number, airline = 'GF') => ({ id, category: 'flights', provider_id: 'p', provider_name: 'P', price, currency: 'SAR', stops, duration, airline, depart_at: '2027-01-17T13:05:00' }) as NormalizedOffer;
// the numbers of a real search: one direct test flight, and the longest and dearest of the others just past a step of the sliders
const found = [flight('zz', 1880, 0, 453, 'ZZ'), flight('gf', 1200, 1, 700), flight('long', 1500, 1, 1735), flight('dear', 3218, 1, 800)];

describe('filters on the results page', () => {
  it('hides nothing until something is chosen', () => {
    expect(applyFilters(found, noFilters())).toHaveLength(4);
    expect(activeFilters(noFilters())).toEqual([]);
  });

  it('names every filter that is on, and lets each be taken off by itself', () => {
    const f = { ...noFilters(), stops: new Set([0]), airlines: new Set(['GF']), maxPrice: 1300, minRating: 7 };
    const on = activeFilters(f);
    expect(on).toEqual([{ key: 'stops', value: 0 }, { key: 'airlines', value: 'GF' }, { key: 'maxPrice' }, { key: 'minRating' }]);
    expect(applyFilters(found, f)).toEqual([]);
    removeFilter(f, on[0]);
    expect(applyFilters(found, f).map((o) => o.id)).toEqual(['gf']);
    on.slice(1).forEach((x) => removeFilter(f, x));
    expect(activeFilters(f)).toEqual([]);
    expect(applyFilters(found, f)).toHaveLength(4);
  });

  it('a slider moved back to its end hides nothing, whatever the step', () => {
    for (const [highest, min, step] of [[1735, 60, 15], [3218, 0, 32], [1880, 0, 19], [60, 60, 15], [1, 0, 1]]) {
      const end = sliderEnd(highest, min, step);
      expect(end).toBeGreaterThanOrEqual(highest);
      expect((end - min) % step).toBe(0); // a place the slider can stand on
      expect(sliderLimit(end, end)).toBeUndefined();
      expect(sliderLimit(end - step, end)).toBe(end - step);
    }
  });

  it('a price limit of 0 is a limit', () => {
    expect(applyFilters(found, { ...noFilters(), maxPrice: 0 })).toEqual([]);
  });

  it('knows the part of the day from the local time of departure', () => {
    expect(['T05:59', 'T06:00', 'T12:00', 'T18:00'].map((x) => bucket('2027-01-17' + x))).toEqual(['night', 'morning', 'afternoon', 'evening']);
    expect(bucket()).toBe('');
  });
});
