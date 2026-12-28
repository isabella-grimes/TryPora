/**
 * The colours of the home page's sky and sea, for every height of the Sun and every kind of weather. The live sea
 * (scripts/coast.ts) is painted with them, and so is the page before anything live is there (firstPicture): the live
 * pictures then fade in over the same colours, and the page opens without a flash.
 *
 * airOf (scripts/sky.ts), lightOf and firstPicture also run in the head of the page, before the first paint:
 * components/HomePage.astro writes them there as they stand. So they may only use what they are given.
 * Tested in test/light.test.ts.
 */
import type { Air, Sky } from '../scripts/sky';
import ROWS from '../assets/sea-rows.json' with { type: 'json' };

export type RGB = [number, number, number];

export const LIGHT = {
  /** By the Sun's height in degrees; heights in between are blends. For the sea: haze at the horizon, the sky as the water
   *  mirrors it, deep water, wave faces, foam. For the sky, as the live one is (scripts/space-scene.ts): its colour low
   *  down, higher, still higher and at the top of a phone's screen; then all of it when overcast, and in fog. */
  sun: [
    [-12, '1b1d2d 0e1b36 050b16 0c222d 69748f 0a1830 03122c 031028 010e27 1b2134 020712'],
    [-8, '201a33 14203f 07101e 112a38 646c89 0f2048 081e43 081c40 05193d 2e333f 050b15'],
    [-5, '36223f 2a2f57 0c1a2c 1c3b4a 857f9c 393b6c 2c3d70 253769 1e3161 494e59 0b121c'],
    [-3, '623f52 5f5a7a 13283b 2b4b59 ab909e 706188 585683 484977 393c6a 525862 131924'],
    [-1, 'b26553 8c7488 1a3646 3a6165 dcae9f 887384 6b607d 574f71 454065 70757f 2c303a'],
    [1, 'd0955f 868097 1c3e4c 42746f f3cba6 898698 6a6d8b 555a7d 434a6f 80868f 484d57'],
    [3, 'cfad7e 7b88a0 194153 3c7f79 f8dfc1 7e8ba6 5f6f95 4a5c85 394b75 868c97 5d636e'],
    [6, 'c3b9a0 6d85ad 134158 338580 faecdb 6e88b0 516c9b 3c5789 2c4879 858b96 7a818e'],
    [12, 'c0c8c9 6b8bb8 0e3e5a 2b8987 fbf7f0 6587be 476aa5 325690 244880 858a95 919baa'],
    [38, 'b9c7db 628aba 0b3a58 289092 fdfdfd 587fbd 3962a4 275192 1d4784 7d828d 909aa9'],
  ] as Array<[height: number, colours: string]>,
  /** The sea's five colours by day under a covered sky. */
  grey: 'abb3bf 838a96 233a47 486b6d e6eaee',
  /** The sand follows the page's light or dark theme (it turns with it at sunrise and sunset), so the footer's text stays
   *  readable: by day, with a low Sun, by day without the Sun; at dusk, at night. */
  sand: 'c9b190 cba681 b9ab97 41333a 1f1c29',
  /** The water without its foam, from the horizon (0) to the shoreline (100) and a little up the beach: the share of the
   *  haze, the mirrored sky, deep water, wave faces and sand in its colour, in hundredths (made by tools/make-sea-still.mjs). */
  rows: ROWS as number[][],
};

/** The light with the Sun `height` degrees up, in this air. */
export function lightOf(table: typeof LIGHT, height: number, air: Air) {
  const colours = (list: string) => list.split(' ').map((c) => [0, 2, 4].map((i) => parseInt(c.slice(i, i + 2), 16) / 255) as RGB);
  const mix = (a: RGB, b: RGB, k: number) => a.map((x, i) => x + (b[i] - x) * k) as RGB, dimmed = (c: RGB, k: number) => mix([0, 0, 0], c, k);
  const ramp = (a: number, b: number, x: number) => { const k = Math.min(1, Math.max(0, (x - a) / (b - a))); return k * k * (3 - 2 * k); };
  let i = 0;
  while (i < table.sun.length - 2 && height > table.sun[i + 1][0]) i++;
  const [[low, a], [high, b]] = table.sun.slice(i, i + 2), next = colours(b), k = Math.min(1, Math.max(0, (height - low) / (high - low)));
  const now = colours(a).map((c, n) => mix(c, next[n], k)), grey = colours(table.grey), [light, warm, dull, dusk, night] = colours(table.sand);
  const covered = ramp(0.65, 1, air.clouds), gloom = Math.max(covered, air.fog), day = ramp(-6, 6, height), wet = Math.max(air.rain, air.storm);
  const [haze, sky, deep, face, foam] = grey.map((g, n) => mix(now[n], g, gloom * day * 0.92)).map((c, n) => (n < 4 ? dimmed(c, 1 - 0.16 * wet) : c));
  return {
    haze, sky, deep, face, foam, gloom,
    sand: height > -0.833 ? mix(mix(warm, light, ramp(0, 12, height)), dull, gloom) : mix(dusk, night, ramp(-4, -10, height)),
    /** the sky above the haze, from low to high */
    heavens: now.slice(5, 9).map((c) => dimmed(mix(mix(c, now[9], covered), now[10], air.fog), 1 - 0.27 * wet * day)),
  };
}

/**
 * Paints the page's first sky and sea (styles in global.css) in the light of now, before anything is shown. The sea gets
 * its waves from a small picture of where there is foam and where the water is dark, which fits every light: `waves`, one
 * for wide screens and one for phones. It stays under the live pictures, for browsers and moments without them.
 */
export function firstPicture(table: typeof LIGHT, waves: { wide: string; tall: string }, air: (w: Sky['weather']) => Air, light: typeof lightOf): void {
  const root = document.documentElement, theme = (window as unknown as { GLTheme: { sky: Pick<Sky, 'height' | 'weather'> } }).GLTheme;
  const css = (c: RGB) => c.map((x) => Math.round(x * 255)).join(' '), set = (name: string, value: string) => root.style.setProperty(`--${name}`, value);
  const now = (): Record<string, number> => ({ height: theme.sky.height, ...air(theme.sky.weather) });
  const paint = (s: Record<string, number>) => {
    const l = light(table, s.height, s as unknown as Air);
    l.heavens.forEach((c, i) => set(`sky-${i}`, css(c)));
    for (const name of ['haze', 'deep', 'foam', 'sand'] as const) set(name, css(l[name]));
    // (light adds up in squares of these values)
    const parts = [l.haze, l.sky, l.deep, l.face, l.sand], end = table.rows[table.rows.length - 1][0];
    set('water', `linear-gradient(${table.rows.map(([at, ...shares]) => `rgb(${css([0, 1, 2].map((i) => Math.sqrt(shares.reduce((sum, x, n) => sum + (x / 100) * parts[n][i] ** 2, 0))) as RGB)}) ${((at / end) * 100).toFixed(1)}%`)})`);
    // fog: the far sea melts into the haze
    set('mist', s.fog ? `linear-gradient(${table.rows.map(([at]) => `rgb(${css(l.haze)} / ${(s.fog * Math.min(0.96, 1 - Math.exp(-45 / Math.max(at, 1))) * Math.min(1, Math.max(0, (115 - at) / 20))).toFixed(2)}) ${((at / end) * 100).toFixed(1)}%`)})` : 'none');
  };
  let shown = now(), timer = 0;
  paint(shown);
  // The place or the weather becomes known, the Sun rises: within a second, unless the live pictures are there and do it.
  addEventListener('gl:sky', () => {
    const from = shown, to = now(), steps = root.classList.contains('coast-on') || Object.keys(to).every((k) => Math.abs(to[k] - from[k]) < 0.3) ? 1 : 14;
    let step = 0;
    clearInterval(timer);
    const next = () => {
      step++;
      shown = Object.fromEntries(Object.keys(to).map((k) => [k, from[k] + (to[k] - from[k]) * (step / steps)]));
      paint(shown);
      if (step === steps) clearInterval(timer);
    };
    if (steps > 1) timer = setInterval(next, 70) as unknown as number;
    next();
  });
  const picture = new Image();
  picture.onload = () => { set('waves', `url("${picture.src}")`); root.classList.add('sea-in'); };
  picture.crossOrigin = 'anonymous'; // (as CSS asks for the pictures it cuts shapes out with, so that it is loaded only once)
  picture.fetchPriority = 'high';    // before the scripts: they only bring it to life
  picture.src = matchMedia('(max-width: 559px)').matches ? waves.tall : waves.wide;
}
