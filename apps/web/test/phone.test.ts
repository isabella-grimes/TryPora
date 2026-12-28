import { describe, expect, it } from 'vitest';
import { homeCountry, latinDigits, PHONE_PLANS, readPhone } from '../src/lib/phone';

const full = (typed: string, country = 'GB') => { const r = readPhone(typed, country); return `${r.country} ${r.full}`; };

describe('phone numbers as people type them', () => {
  it('takes a number the way it is dialled at home', () => {
    expect(full('07350 490078')).toBe('GB +447350490078');
    expect(full('7350490078')).toBe('GB +447350490078');
    expect(full('053 665 2276', 'SA')).toBe('SA +966536652276');
    expect(full('0301-2345678', 'PK')).toBe('PK +923012345678');
    expect(full('8 (912) 345-67-89', 'RU')).toBe('RU +79123456789');
    expect(full('06 20 123 4567', 'HU')).toBe('HU +36201234567');
    expect(full('1 (201) 555-0123', 'US')).toBe('US +12015550123');
  });
  it('takes an international number, whichever country was chosen', () => {
    expect(full('+966 53 665 2276')).toBe('SA +966536652276');
    expect(full('00966536652276')).toBe('SA +966536652276');
    expect(full('+44 (0)7350 490078', 'SA')).toBe('GB +447350490078');
    expect(full('966536652276', 'SA')).toBe('SA +966536652276');
    expect(full('447350490078')).toBe('GB +447350490078');
    expect(full('97466001234', 'QA')).toBe('QA +97466001234');
    // several countries share a code: the chosen one stays
    expect(full('+1 416 555 0123', 'CA')).toBe('CA +14165550123');
    expect(full('+7 701 234 5678', 'KZ')).toBe('KZ +77012345678');
  });
  it('keeps a first 0 where it belongs to the number', () => {
    expect(full('01 23 45 67 89', 'CI')).toBe('CI +2250123456789');
    expect(full('06 1234 5678', 'IT')).toBe('IT +390612345678');
    expect(full('312 345 6789', 'IT')).toBe('IT +393123456789');
  });
  it('reads Arabic digits', () => {
    expect(latinDigits('٠١٢٣٤٥٦٧٨٩ ۰۱۲۳۴۵۶۷۸۹')).toBe('0123456789 0123456789');
    expect(full('٠٥٣٦٦٥٢٢٧٦', 'SA')).toBe('SA +966536652276');
  });
  it('keeps the spaces, and says when a number has an unusual length', () => {
    expect(readPhone('07350 490078', 'GB')).toEqual({ country: 'GB', national: '7350 490078', full: '+447350490078', usual: true });
    expect(readPhone('07350 49007', 'GB').usual).toBe(false);
    expect(readPhone('', 'GB').full).toBe('');
    expect(readPhone('abc', 'GB').full).toBe('');
    expect(readPhone('+999 123 456', 'GB').full).toBe('');
    // read twice, a number stays as it is
    for (const [typed, c] of [['07350 490078', 'GB'], ['0123456789', 'CI'], ['+1 201 555 0123', 'GB']]) { const once = readPhone(typed, c); expect(readPhone(once.national, once.country)).toEqual(once); }
  });
  it('knows every country once', () => {
    expect(new Set(PHONE_PLANS.map((p) => p.country)).size).toBe(PHONE_PLANS.length);
    expect(PHONE_PLANS.every((p) => /^[1-9]\d{0,2}$/.test(p.dial) && p.lengths.every((n) => n >= 4 && n <= 13 && p.dial.length + n <= 15))).toBe(true);
  });
  it('guesses the country from the time zone, then the language', () => {
    expect(homeCountry('Asia/Riyadh', ['en-US'])).toBe('SA');
    expect(homeCountry('Asia/Calcutta', ['en-US'])).toBe('IN');
    expect(homeCountry('Europe/Paris', ['en-GB'])).toBe('FR');
    expect(homeCountry('UTC', ['ar-SA', 'en'])).toBe('SA');
    expect(homeCountry('UTC', ['en-US'])).toBe('GB');
  });
});
