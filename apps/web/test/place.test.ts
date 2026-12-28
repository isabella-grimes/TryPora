import { describe, expect, it } from 'vitest';
import { placeOf, type Box, type Screen } from '../src/scripts/place';

type Sides = [left: number, right: number, top: number, bottom: number];
// real measures of the home page: screen, header, search box, and the lines of text above it in English and in Arabic
// (the company's name, the heading, as wide as the widest of its titles, and the sentence below it; small screens leave
// out what has no room)
const SCREENS: Array<[name: string, w: number, h: number, header: number, box: Sides, en: Sides[], ar: Sides[]]> = [
  ['small phone', 360, 640, 56, [16, 344, 171, 469], [[16, 278, 76, 90], [16, 223, 98, 159]], [[177, 344, 73, 90], [158, 344, 98, 159]]],
  ['phone', 390, 844, 64, [16, 374, 273, 570], [[16, 278, 96, 110], [16, 229, 118, 182], [16, 351, 191, 254]], [[207, 374, 115, 132], [182, 374, 140, 204], [22, 374, 213, 254]]],
  ['phone in its browser', 390, 664, 56, [16, 374, 183, 480], [[16, 278, 86, 100], [16, 229, 108, 171]], [[207, 374, 83, 100], [182, 374, 108, 171]]],
  ['large phone', 430, 932, 64, [16, 414, 317, 614], [[16, 278, 160, 174], [16, 238, 182, 248], [16, 399, 257, 298]], [[247, 414, 157, 174], [215, 414, 182, 248], [43, 414, 257, 298]]],
  ['phone sideways', 844, 390, 46, [16, 828, 119, 271], [[16, 389, 84, 113]], [[498, 828, 84, 113]]],
  ['foldable', 673, 841, 64, [16, 657, 273, 567], [[16, 278, 96, 110], [16, 290, 118, 199], [16, 655, 209, 253]], [[490, 657, 117, 134], [411, 657, 142, 223], [59, 657, 233, 253]]],
  ['tablet', 768, 1024, 64, [16, 752, 419, 606], [[16, 278, 279, 293], [16, 597, 301, 346], [16, 655, 355, 399]], [[585, 752, 300, 317], [237, 752, 325, 370], [154, 752, 379, 399]]],
  ['laptop', 1280, 720, 64, [50, 1230, 265, 455], [[50, 312, 109, 123], [50, 848, 130, 191], [50, 689, 201, 245]], [[1063, 1230, 130, 147], [524, 1230, 155, 216], [632, 1230, 225, 245]]],
  ['low laptop', 1366, 650, 64, [93, 1273, 230, 420], [[93, 355, 128, 142], [93, 927, 149, 212]], [[1106, 1273, 124, 141], [534, 1273, 149, 212]]],
  ['full HD', 1920, 1080, 64, [370, 1550, 445, 635], [[370, 632, 286, 300], [370, 1210, 307, 371], [370, 1009, 381, 425]], [[1383, 1550, 307, 324], [806, 1550, 332, 395], [952, 1550, 405, 425]]],
  ['ultra-wide', 3440, 1440, 75, [1032, 2408, 609, 829], [[1032, 1338, 424, 440], [1032, 2011, 448, 523], [1032, 1777, 534, 586]], [[2213, 2408, 448, 468], [1541, 2408, 476, 551], [1710, 2408, 562, 586]]],
  ['4K', 3840, 2160, 96, [1036, 2804, 937, 1217], [[1036, 1428, 699, 720], [1036, 2294, 731, 827], [1036, 1993, 841, 907]], [[2554, 2804, 730, 756], [1690, 2804, 767, 863], [1907, 2804, 877, 907]]],
];
const box = ([left, right, top, bottom]: Sides): Box => ({ left, right, top, bottom });

describe('the picture on the home page', () => {
  for (const [name, width, height, header, card, en, ar] of SCREENS) for (const [lang, lines] of [['English', en], ['Arabic', ar]] as const) {
    const screen: Screen = { width, height, header, rtl: lang === 'Arabic' };
    const { horizon, moon } = placeOf(screen, box(card), lines.map(box));
    const [left, right, top, bottom] = card;

    it(`${name}, ${lang}: the horizon lies behind the upper half of the search box, which is in the middle of the screen`, () => {
      expect(Math.abs((top + bottom) / 2 - height / 2)).toBeLessThan(height * 0.01);
      expect(horizon).toBeGreaterThan(top);
      expect(horizon).toBeLessThan((top + bottom) / 2);
    });

    it(`${name}, ${lang}: the Moon stands in the sky, clear of the header, every line of text and the edges`, () => {
      const { x, y, r } = moon;
      expect(r).toBeGreaterThanOrEqual(18);
      expect(y - r).toBeGreaterThan(header);
      expect(y + r).toBeLessThan(horizon);
      expect(x - r).toBeGreaterThan(left);
      expect(x + r).toBeLessThan(right);
      // on the side where the lines of the heading end
      expect(x > (left + right) / 2).toBe(lang === 'English');
      for (const line of lines) expect(Math.hypot(Math.max(line[0] - x, 0, x - line[1]), Math.max(line[2] - y, 0, y - line[3]))).toBeGreaterThan(r + 4);
    });

    it(`${name}, ${lang}: it is not behind the edge of the box`, () => {
      expect(moon.y + moon.r < top || moon.y - moon.r > top || moon.r < 20).toBe(true);
    });
  }

  it('puts the Moon above a heading that is as wide as the box', () => {
    const { moon } = placeOf({ width: 1280, height: 720, header: 64, rtl: false }, box([50, 1230, 345, 535]), [box([50, 1228, 230, 320])]);
    expect(moon.y + moon.r).toBeLessThan(230);
    expect(moon.r).toBeGreaterThan(28);
  });

  it('shows it through the glass, low over the sea, where the sky above the box has no room', () => {
    const { horizon, moon } = placeOf({ width: 320, height: 420, header: 56, rtl: false }, box([16, 304, 120, 417]), [box([16, 300, 60, 116])]);
    expect(moon.y).toBeGreaterThan(100);
    expect(moon.y + moon.r).toBeLessThan(horizon);
    expect(moon.r).toBeGreaterThan(20);
  });
});
