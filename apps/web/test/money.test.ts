import { afterEach, describe, expect, it } from 'vitest';
import type { NormalizedOffer } from '@gracelink/core';
import { DICTS } from '../src/lib/i18n';
import { money } from '../src/scripts/common';
import { payAtHotel } from '../src/scripts/stay';
import { extrasText } from '../src/scripts/tour-view';
import { moneyExact } from '../src/scripts/trip';

const say = (locale: 'en' | 'ar') => { (globalThis as any).window = { GL: { dict: DICTS[locale], locale, apiBase: '' } }; };
afterEach(() => { delete (globalThis as any).window; });
const hotel = { pay_at_hotel: [{ description: 'Tourism fee', amount: 16.5, currency: 'AED' }] } as NormalizedOffer;
const extras = [{ name: 'Park fee', amount: 7, currency: 'GBP' }];

describe('prices', () => {
  it('in English', () => {
    say('en');
    expect(money(1755.4, 'GBP')).toBe('£1,755');
    expect(moneyExact(175500, 'GBP')).toBe('£1,755.00');
    expect(moneyExact(175550, 'USD')).toBe('$1,755.50');
    expect(payAtHotel(hotel)).toMatch(/AED\s16\.50 \(Tourism fee\)/);
    expect(extrasText(extras)).toContain('£7.00 (Park fee)');
  });

  it('in Arabic: the currency keeps its own order, "UK£" and never "£UK"', () => {
    say('ar');
    for (const price of [money(1755, 'GBP'), moneyExact(175500, 'GBP'), extrasText(extras)]) expect(price).toContain('\u2068UK£\u2069');
    expect(moneyExact(175550, 'GBP')).toContain('1,755.50');
    expect(moneyExact(100, 'USD')).toContain('\u2068US$\u2069');
    expect(payAtHotel(hotel)).toMatch(/16\.50\s\u2068[^\u2069]+\u2069\u200f? \(Tourism fee\)/);
  });
});
