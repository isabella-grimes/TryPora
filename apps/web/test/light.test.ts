import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { firstPicture, LIGHT, lightOf } from '../src/lib/light';
import { getCurrency } from '../src/scripts/common';
import { airOf, type Air } from '../src/scripts/sky';

const clear: Air = { clouds: 0, rain: 0, snow: 0, fog: 0, storm: 0, wind: 1 };
const hex = (rgb: number[]) => rgb.map((x) => Math.round(x * 255).toString(16).padStart(2, '0')).join('');
const bright = (rgb: number[]) => 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
/** As the page gets it: its own text, with nothing around it. */
const alone = <F extends (...a: never[]) => unknown>(f: F): F => new Function(`return (${f})`)() as F;

describe('the light over the sea', () => {
  it('has the colours of the table at its heights, and blends between them', () => {
    for (const [height, colours] of LIGHT.sun) {
      const l = lightOf(LIGHT, height, clear);
      expect([l.haze, l.sky, l.deep, l.face, l.foam, ...l.heavens].map(hex)).toEqual(colours.split(' ').slice(0, 9));
    }
    const [a, x, b] = [3, 4.5, 6].map((h) => lightOf(LIGHT, h, clear).sky[2]);
    expect(x).toBeCloseTo((a + b) / 2, 5);
  });

  it('is a colour in every weather, at every height of the Sun', () => {
    const kinds = ['clear', 'cloudy', 'overcast', 'fog', 'rain', 'snow', 'storm'].flatMap((kind) => [0, 0.5, 1].map((x) => airOf({ kind, clouds: x, intensity: x, wind: x * 30 })));
    for (let h = -90; h <= 90; h += 1.5) for (const air of [airOf(null), ...kinds]) {
      const { gloom, heavens, ...sea } = lightOf(LIGHT, h, air);
      for (const x of [gloom, ...heavens.flat(), ...Object.values(sea).flat()]) { expect(x).toBeGreaterThanOrEqual(0); expect(x).toBeLessThanOrEqual(1); }
    }
  });

  it('gives the footer a light beach by day and a dark one from sunset, so that its text stays readable', () => {
    for (const h of [-0.8, 0, 5, 40]) expect(bright(lightOf(LIGHT, h, clear).sand)).toBeGreaterThan(0.6);
    for (const h of [-0.9, -5, -40]) expect(bright(lightOf(LIGHT, h, clear).sand)).toBeLessThan(0.25);
  });

  it('knows what the water is made of, from the horizon down to the beach', () => {
    const at = LIGHT.rows.map(([y]) => y);
    expect(at).toEqual([...at].sort((a, b) => a - b));
    expect([at[0], at[at.length - 1]]).toEqual([0, 120]);
    for (const [y, ...shares] of LIGHT.rows) { expect(shares).toHaveLength(5); expect(shares.reduce((a, b) => a + b), `at ${y}`).toBeGreaterThan(40); expect(shares.reduce((a, b) => a + b), `at ${y}`).toBeLessThan(115); }
    expect(LIGHT.rows[0][1]).toBeGreaterThan(60); // haze at the horizon
    expect(LIGHT.rows[LIGHT.rows.length - 1][5]).toBeGreaterThan(90); // sand at the end
  });
});

/** The page's head, with only what firstPicture may use. */
function open(sky: { height: number; weather: Parameters<typeof airOf>[0] }, phone = false) {
  const vars: Record<string, string> = {}, classes = new Set<string>(), heard: Array<() => void> = [], pictures: Array<{ src: string; onload(): void }> = [];
  const theme = { sky };
  vi.stubGlobal('document', { documentElement: { style: { setProperty: (k: string, v: string) => { vars[k] = v; } }, classList: { add: (c: string) => classes.add(c), contains: (c: string) => classes.has(c) } } });
  vi.stubGlobal('window', { GLTheme: theme });
  vi.stubGlobal('addEventListener', (name: string, f: () => void) => { if (name === 'gl:sky') heard.push(f); });
  vi.stubGlobal('matchMedia', () => ({ matches: phone }));
  vi.stubGlobal('Image', class { src = ''; onload = () => {}; constructor() { pictures.push(this); } });
  alone(firstPicture)(LIGHT, { wide: '/wide.avif', tall: '/tall.avif' }, alone(airOf), alone(lightOf));
  return { vars, classes, pictures, turn(next: typeof sky) { theme.sky = next; for (const f of heard) f(); } };
}

describe('the first picture of the home page', () => {
  const css = (rgb: number[]) => rgb.map((x) => Math.round(x * 255)).join(' ');

  it('is there before anything has loaded, in the light of now, by day and by night', () => {
    for (const height of [38, 2, -1.5, -48]) {
      const { vars, classes } = open({ height, weather: null }), l = lightOf(LIGHT, height, airOf(null));
      expect(vars).toMatchObject({ '--sky-0': css(l.heavens[0]), '--sky-3': css(l.heavens[3]), '--haze': css(l.haze), '--deep': css(l.deep), '--foam': css(l.foam), '--sand': css(l.sand), '--mist': 'none' });
      expect(vars['--water']).toMatch(/^linear-gradient\((rgb\(\d+ \d+ \d+\) [\d.]+%(, ?)?){23}\)$/);
      expect(classes.size).toBe(0);
    }
  });

  it('gets its waves when they have come: a tall picture on phones, a wide one elsewhere, each loaded once', () => {
    for (const [phone, file] of [[true, '/tall.avif'], [false, '/wide.avif']] as const) {
      const { vars, classes, pictures } = open({ height: 38, weather: null }, phone);
      expect(pictures.map((p) => p.src)).toEqual([file]);
      pictures[0].onload();
      expect(vars['--waves']).toBe(`url("${file}")`);
      expect(classes.has('sea-in')).toBe(true);
    }
  });

  it('turns softly when the weather becomes known, and leaves that to the live sea once it is there', () => {
    vi.useFakeTimers();
    const fog = { height: 38, weather: { kind: 'fog', clouds: 1, intensity: 0, wind: 2 } }, end = css(lightOf(LIGHT, 38, airOf(fog.weather)).haze);
    const page = open({ height: 38, weather: null }), seen = [page.vars['--haze']];
    page.turn(fog);
    for (let i = 0; i < 20; i++) { seen.push(page.vars['--haze']); vi.advanceTimersByTime(70); }
    const steps = [...new Set(seen)].map((c) => c.split(' ').map(Number));
    expect(steps.length).toBeGreaterThan(5);
    for (let i = 1; i < steps.length; i++) expect(Math.max(...steps[i].map((x, n) => Math.abs(x - steps[i - 1][n])))).toBeLessThan(12);
    expect(page.vars['--haze']).toBe(end);
    expect(page.vars['--mist']).toMatch(/^linear-gradient/);
    const live = open({ height: 38, weather: null });
    live.classes.add('coast-on');
    live.turn(fog);
    expect(live.vars['--haze']).toBe(end);
    expect(vi.getTimerCount()).toBe(0);
    vi.useRealTimers();
  });
});

describe('what the page itself decides before its scripts have come', () => {
  it('the currency: the one chosen before, else by language', () => {
    const choose = (stored: string | null, lang: string, browser: string) => {
      vi.stubGlobal('localStorage', { getItem: () => { if (stored === 'blocked') throw new Error('private'); return stored; } });
      vi.stubGlobal('document', { documentElement: { lang } });
      vi.stubGlobal('navigator', { language: browser });
      return alone(getCurrency)();
    };
    expect(choose(null, 'en', 'en-GB')).toBe('GBP');
    expect(choose(null, 'en', 'en-US')).toBe('USD');
    expect(choose(null, 'ar', 'en-US')).toBe('SAR');
    expect(choose('EUR', 'ar', 'ar-SA')).toBe('EUR');
    expect(choose('<b>', 'en', 'en-GB')).toBe('GBP');
    expect(choose('blocked', 'en', 'en-GB')).toBe('GBP');
  });

  // global.css hides the page until these are there; without them it would stay hidden
  it('the page goes on after the footer, and the menu bar after the currencies', () => {
    const layout = readFileSync(new URL('../src/layouts/Base.astro', import.meta.url), 'utf8'), css = readFileSync(new URL('../src/styles/global.css', import.meta.url), 'utf8');
    expect(css).toContain('.home:not(:has(> .site-footer ~ *))');
    expect(css).toContain('.nav select:not(:has(~ a))');
    expect(layout.slice(layout.indexOf('</footer>'), layout.indexOf('</body>'))).toMatch(/^\s*<script\b/m);
    expect(layout.slice(layout.indexOf('</select>'), layout.indexOf('</nav>'))).toMatch(/<script [^]*<a /);
  });
});
