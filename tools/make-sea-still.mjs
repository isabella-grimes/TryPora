#!/usr/bin/env node
/**
 * Makes the home page's first picture of the sea from the live one (apps/web/src/scripts/coast-shader.ts). Run it again
 * whenever the look of the sea changes:
 *
 *   npm run build:web && npx --yes serve -l 4321 apps/web/dist     (or any other way to serve the site)
 *   node tools/make-sea-still.mjs http://localhost:4321/
 *
 * The live sea's colours are six (LIGHT in apps/web/src/lib/light.ts), mixed in shares that differ from point to point
 * but not with the light. So the shares of one moment are read out of the live picture, and give:
 *   apps/web/src/assets/sea-rows.json   the water's shares row by row (without the foam): a gradient in the light of now
 *   apps/web/src/assets/sea-wide.avif   what the gradient leaves out, as two pictures below one another: where to put
 *   apps/web/src/assets/sea-tall.avif   the colour of foam, and where that of deep water (for wide screens, and phones)
 * All of it fits every time of day and every weather. Needs Playwright with Chromium (npm install --no-save playwright).
 */
import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';
import sharp from 'sharp';
import { LIGHT, lightOf } from '../apps/web/src/lib/light.ts';

const { chromium } = createRequire(import.meta.url)('playwright');
const OUT = new URL('../apps/web/src/assets/', import.meta.url), page = process.argv[2] ?? 'http://localhost:4321/';
/** What a picture shows: from the horizon to this far beyond it, 1 being the shoreline (global.css .sea i has the same). */
const DEEP = 1.2;
/** `half`: how far to each side of the middle; `size`: pixels from the horizon to the shoreline; `window`: where the live
 *  sea has that shape, about as large as on a computer and on a phone (how far the waves run up the beach depends on it). */
const SHAPES = {
  wide: { half: 3.4, size: 330, quality: 16, window: { width: 2300, height: 760 }, density: 1.4 },
  tall: { half: 0.95, size: 420, quality: 20, window: { width: 452, height: 570 }, density: 2 },
};
const AT = [0, 1, 2, 4, 7, 11, 16, 22, 30, 40, 50, 60, 70, 80, 88, 94, 98, 101, 104, 107, 111, 115, 120];

/** The live sea's first frame as shares of its six colours, for every pixel. */
async function shares({ window, density }) {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const tab = await (await browser.newContext({ viewport: window, deviceScaleFactor: density, reducedMotion: 'reduce' })).newPage();
  await tab.addInitScript(() => {
    // the sea down to the foot of the window, before anything is drawn
    const bare = document.createElement('style');
    bare.textContent = '.site-footer > * { display: none !important } .site-footer { padding: 0 !important; height: 30px !important; min-height: 0 !important }';
    new MutationObserver((_, watch) => { if (document.body) { watch.disconnect(); document.body.append(bare); } }).observe(document, { childList: true, subtree: true });
    const gl = WebGL2RenderingContext.prototype, find = gl.getUniformLocation, draw = gl.drawArrays, get = HTMLCanvasElement.prototype.getContext, at = {};
    HTMLCanvasElement.prototype.getContext = function (kind, options) { return this.closest('.coast') ? get.call(this, kind, { ...options, failIfMajorPerformanceCaveat: false }) : null; };
    gl.getUniformLocation = function (program, name) { return (at[name] = find.call(this, program, name)); };
    gl.drawArrays = function (...what) {
      if (globalThis.sea || !at.uHaze || this.getParameter(this.FRAMEBUFFER_BINDING)) return draw.apply(this, what);
      const { width, height } = this.canvas, now = (name) => this.getUniform(this.getParameter(this.CURRENT_PROGRAM), at[name]);
      const three = (...names) => { // half as bright as can be, so that nothing is cut off
        for (const name of ['uHaze', 'uSky', 'uDeep', 'uFace', 'uFoam', 'uSand']) this.uniform3fv(at[name], [0, 1, 2].map((i) => (names[i] === name ? 0.5 : 0)));
        draw.apply(this, what);
        const pixels = new Uint8Array(width * height * 4);
        this.readPixels(0, 0, width, height, this.RGBA, this.UNSIGNED_BYTE, pixels);
        let text = '';
        for (let i = 0; i < pixels.length; i += 32768) text += String.fromCharCode.apply(null, pixels.subarray(i, i + 32768));
        return btoa(text);
      };
      this.uniform4f(at.uGlint, 0, 0, 0, 0);
      globalThis.sea = { width, height, px: now('uPx'), horizon: now('uHorizon'), sea: now('uSea'), pictures: [three('uHaze', 'uSky', 'uDeep'), three('uFace', 'uFoam', 'uSand')] };
    };
  });
  await tab.goto(`${page}?theme=day&weather=cloudy`);
  const live = await (await tab.waitForFunction(() => globalThis.sea, null, { timeout: 60_000 })).jsonValue();
  await browser.close();
  const [one, two] = live.pictures.map((p) => Buffer.from(p, 'base64')), size = live.sea * live.px, top = live.horizon * live.px;
  // u and v as in the shader; the picture's rows come from below
  return { size, half: live.width / 2 / size, deep: (live.height - top) / size, at(u, v) {
    const x = Math.min(live.width - 1, Math.max(0, Math.floor(live.width / 2 + u * size))), y = live.height - 1 - Math.min(live.height - 1, Math.floor(top + v * size));
    const i = (y * live.width + x) * 4, share = (b) => (b / 255) ** 2 / 0.25;
    return [share(one[i]), share(one[i + 1]), share(one[i + 2]), share(two[i]), share(two[i + 1]), share(two[i + 2])]; // haze, sky, deep, face, foam, sand
  } };
}

const clear = { clouds: 0, rain: 0, snow: 0, fog: 0, storm: 0, wind: 1 };
const LIGHTS = [...[-30, -30, -12, -8, -5, -3, -1, 1, 3, 6, 12, 12, 38, 38].map((h) => [h, clear]), [12, { ...clear, clouds: 1 }], [-1, { ...clear, clouds: 1 }]]
  .map(([h, air]) => { const l = lightOf(LIGHT, h, air); return [l.haze, l.sky, l.deep, l.face, l.foam, l.sand]; });

const seas = Object.fromEntries(await Promise.all(Object.entries(SHAPES).map(async ([name, shape]) => [name, await shares(shape)])));

// ---- the rows of the wide one, without the foam ----
const rows = AT.map((at) => {
  const { wide } = seas, sum = [0, 0, 0, 0, 0, 0], v = at / 100;
  let n = 0;
  for (let dv = -0.008; dv <= 0.0081; dv += 0.004) for (let u = -3.2; u <= 3.2; u += 0.004) { wide.at(u, Math.max(0.0005, v + dv)).forEach((x, i) => { sum[i] += x; }); n++; }
  const rest = 1 - Math.min(0.9, sum[4] / n);
  return [at, ...[0, 1, 2, 3, 5].map((i) => +((sum[i] / n / rest) * 100).toFixed(1))];
});
writeFileSync(new URL('sea-rows.json', OUT), `[\n${rows.map((r) => `  ${JSON.stringify(r)}`).join(',\n')}\n]\n`);
/** The gradient's colour at v in a light, as the browser draws it. */
const gradient = (light) => {
  const stops = rows.map(([, ...s]) => [0, 1, 2].map((i) => Math.sqrt(s.reduce((sum, x, n) => sum + (x / 100) * light[n < 4 ? n : 5][i] ** 2, 0))));
  return (v) => { const j = Math.min(AT.length - 2, Math.max(0, AT.findIndex((a) => a >= v * 100) - 1)), k = Math.min(1, Math.max(0, (v * 100 - AT[j]) / (AT[j + 1] - AT[j]))); return stops[j].map((x, i) => x + (stops[j + 1][i] - x) * k); };
};
const lit = (s, light) => [0, 1, 2].map((i) => { const x = s.reduce((sum, w, n) => sum + w * light[n][i] ** 2, 0); return Math.sqrt(x > 0.72 ? 1 - 0.28 * Math.exp(-(x - 0.72) / 0.28) : x); });

// ---- the two pictures: how much foam, and how much deep water below it, comes closest to the live sea in all lights ----
await Promise.all(Object.entries(SHAPES).map(async ([name, { half, size, quality }]) => {
  const sea = seas[name], w = Math.round(half * 2 * size), h = Math.round(DEEP * size), foam = new Float32Array(w * h), deep = new Float32Array(w * h);
  if (sea.half < half || sea.deep < DEEP) throw new Error(`${name}: the window shows ±${sea.half.toFixed(2)} × ${sea.deep.toFixed(2)}, less than the picture`);
  let off = 0;
  const fine = Math.max(1, Math.round(sea.size / size)); // several of the live picture's pixels to one of this
  for (let y = 0; y < h; y++) {
    const v = (y + 0.5) / size, below = LIGHTS.map((l) => gradient(l)(v));
    for (let x = 0; x < w; x++) {
      const s = [0, 0, 0, 0, 0, 0];
      for (let a = 0; a < fine; a++) for (let b = 0; b < fine; b++) sea.at((x + (a + 0.5) / fine) / size - half, (y + (b + 0.5) / fine) / size).forEach((q, i) => { s[i] += q / fine / fine; });
      const real = LIGHTS.map((l) => lit(s, l));
      let f = 0, d = 0;
      for (let round = 0; round < 6; round++) {
        let up = 0, down = 1e-6;
        LIGHTS.forEach((l, n) => { for (let i = 0; i < 3; i++) { const under = below[n][i] + (l[2][i] - below[n][i]) * d, k = l[4][i] - under; up += (real[n][i] - under) * k; down += k * k; } });
        f = Math.min(1, Math.max(0, up / down)); up = 0; down = 1e-6;
        LIGHTS.forEach((l, n) => { for (let i = 0; i < 3; i++) { const k = (l[2][i] - below[n][i]) * (1 - f), rest = real[n][i] - below[n][i] * (1 - f) - l[4][i] * f; up += rest * k; down += k * k; } });
        d = Math.min(1, Math.max(0, up / down));
      }
      LIGHTS.forEach((l, n) => { for (let i = 0; i < 3; i++) off += Math.abs((below[n][i] + (l[2][i] - below[n][i]) * d) * (1 - f) + l[4][i] * f - real[n][i]); });
      foam[y * w + x] = f; deep[y * w + x] = d;
    }
  }
  const alpha = Buffer.alloc(w * h * 2);
  for (let i = 0; i < w * h; i++) { alpha[i] = Math.round(foam[i] * 255); alpha[w * h + i] = Math.round(deep[i] * 255); }
  // far out the ripples are finer than these pixels: softer there, which also makes the file much smaller
  const soft = await sharp(alpha, { raw: { width: w, height: h * 2, channels: 1 } }).blur(1).raw().toBuffer(), step = soft.length / alpha.length;
  const pixels = Buffer.alloc(w * h * 8, 255);
  for (let i = 0; i < w * h * 2; i++) { const v = (Math.floor(i / w) % h) / size, k = Math.min(1, Math.max(0, (0.42 - v) / 0.2)); pixels[i * 4 + 3] = Math.round(soft[i * step] * k + alpha[i] * (1 - k)); }
  const file = await sharp(pixels, { raw: { width: w, height: h * 2, channels: 4 } }).avif({ quality, effort: 7 }).toBuffer();
  writeFileSync(new URL(`sea-${name}.avif`, OUT), file);
  console.log(`sea-${name}.avif: ${w} × ${h * 2}, ${Math.round(file.length / 1024)} KB, on average ${((off / (w * h * LIGHTS.length * 3)) * 255).toFixed(1)} of 255 off the live sea`);
}));
