/** What the filters on the results page let through. (No page here, so that it can be tested by itself.) */
import type { NormalizedOffer } from '@gracelink/core/schema';

export interface Filters { stops: Set<number>; airlines: Set<string>; times: Set<string>; maxDuration?: number; maxPrice?: number; stars: Set<number>; minRating: number }
/** one filter that is on: a ticked box (`value`), or a slider that is not at its end */
export interface ActiveFilter { key: keyof Filters; value?: string | number }

export const noFilters = (): Filters => ({ stops: new Set(), airlines: new Set(), times: new Set(), stars: new Set(), minRating: 0 });

export function bucket(iso?: string): string {
  const h = Number(/T(\d\d)/.exec(iso ?? '')?.[1] ?? NaN);
  if (isNaN(h)) return '';
  return h < 6 ? 'night' : h < 12 ? 'morning' : h < 18 ? 'afternoon' : 'evening';
}

export function applyFilters(list: NormalizedOffer[], f: Filters): NormalizedOffer[] {
  return list.filter((o) => {
    const price = o.display_price ?? o.price;
    if (f.maxPrice !== undefined && price > f.maxPrice) return false;
    if (o.category === 'flights') {
      const st = Math.min(o.stops ?? 0, 2);
      if (f.stops.size && !f.stops.has(st)) return false;
      if (f.airlines.size && !f.airlines.has(o.airline || '')) return false;
      if (f.times.size && !f.times.has(bucket(o.depart_at))) return false;
      if (f.maxDuration !== undefined && o.duration && o.duration > f.maxDuration) return false;
    }
    if (o.category === 'hotels') {
      if (f.stars.size && !f.stars.has(Math.round(o.stars ?? 0))) return false;
      if (f.minRating && (o.rating ?? 0) < f.minRating) return false;
    }
    return true;
  });
}

/** The far end of a "no more than" slider: on one of its steps, or it would stop just below the highest value. */
export const sliderEnd = (highest: number, min: number, step: number) => min + Math.max(1, Math.ceil((highest - min) / step)) * step;
/** At its far end a slider is off, so that nothing dearer or longer that comes in later stays hidden. */
export const sliderLimit = (value: number, end: number) => (value >= end ? undefined : value);

export function activeFilters(f: Filters): ActiveFilter[] {
  return [
    ...(['stops', 'times', 'airlines', 'stars'] as const).flatMap((key) => [...f[key]].map((value) => ({ key, value }))),
    ...(['maxDuration', 'maxPrice'] as const).filter((key) => f[key] !== undefined).map((key) => ({ key })),
    ...(f.minRating ? [{ key: 'minRating' as const }] : []),
  ];
}

export function removeFilter(f: Filters, { key, value }: ActiveFilter) {
  if (key === 'minRating') f.minRating = 0;
  else if (key === 'maxDuration' || key === 'maxPrice') f[key] = undefined;
  else (f[key] as Set<string | number>).delete(value!);
}
