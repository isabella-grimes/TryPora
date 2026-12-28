/**
 * The sea on the home page (components/Coast.astro): its horizon lies behind the glass search box, the waves
 * roll in below it, and a narrow strip of dry sand is the footer's background. Same Sun, Moon and weather as the sky
 * above (scripts/sky.ts); how it is drawn is in coast-shader.ts.
 *
 * The page opens with a first picture of this sea (lib/light.ts, .sea in global.css), made of the same waves in the same
 * light: this one fades in over it and only then begins to move, so there is nothing to see of the change.
 *
 * Keeping it fast: it starts after the page's first paint, draws about 30 times a second and only while on
 * screen in a visible tab. Before anybody sees it, a small picture tells how many pixels this device can start with
 * (fitting() in pace.ts). Then it goes on measuring how long the graphics chip takes, and draws more pixels (up to the
 * screen's own) if there is time to spare, or fewer if there is not. Nothing is downloaded for it. With reduced motion
 * it is a still picture; without WebGL2, without a graphics chip, or with one far too slow, the page's first picture stays.
 */
import { LIGHT, lightOf } from '../lib/light';
import { VERTEX, NOISE, RIPPLES, SEA, WAVES } from './coast-shader';
import { beat, clockChip, fitting, middle, needsChip, pace, together } from './pace';
import { alignStill, placeNow } from './place';
import { programs } from './programs';
import { airOf, currentSky, type Sky } from './sky';

const FRAME = 33;                 // ms between two pictures (see beat() in pace.ts)
const START_PIXELS = 2_000_000;   // drawn at first, at most
const MAX_PIXELS = 8_300_000;     // about a 4K screen
const MIN_PIXELS = 350_000;
const FAST = 8, SLOW = 15;        // ms the graphics chip may take (with the sky's picture before it) before this one gets sharper, or coarser
const TOO_SLOW = { chip: 45, gap: 90 }; // ms for a picture with the fewest pixels, for the graphics chip and from one to the next: beyond that the sea stands still, and the page stays quick
const HAZE = 150;                 // px over which the sky picture turns into haze, at most (half of the sky there is)
const BREAKERS = 0.12;            // breakers coming in per second
const NOISE_SIZE = { mouse: 2048, touch: 1024 }, RIPPLE_SIZE = { mouse: 512, touch: 256 }; // px; a finger's screen is a smaller one
const STRIPS = 8;                 // the big tile is made in this many parts, one per frame, so that the page never stops for it
const WAKING = 1200;              // ms in which the still first picture comes to life
const PATIENCE = 1500;            // ms to wait for one of the very first pictures: its program may still be made ready

type RGB = [number, number, number];
const mix = (a: RGB, b: RGB, k: number) => a.map((x, i) => x + (b[i] - x) * k) as RGB;
const ramp = (a: number, b: number, x: number) => { const k = Math.min(1, Math.max(0, (x - a) / (b - a))); return k * k * (3 - 2 * k); };

/** Everything that follows the sky, as one list of numbers the picture can ease between. */
function lookOf(s: Sky): number[] {
  const air = airOf(s.weather), h = s.height, { haze, sky, deep, face, foam, sand, gloom } = lightOf(LIGHT, h, air);
  const low = 1 - ramp(6, 20, h);
  // light on the water: the Sun by day, the Moon at night, as strong as the Moon is full
  const moonlit = 1 - ramp(-10, -5, h);
  const glint = mix(mix([1, 0.97, 0.88], [1, 0.62, 0.32], low), [0.72, 0.8, 1], moonlit);
  const shine = (ramp(-3, 1, h) * (0.3 + 0.35 * low) + moonlit * 0.34 * s.moon.lit) * (1 - gloom);
  const wave = Math.min(1.5, 0.72 + 0.28 * air.wind) + 0.1 * air.storm;
  const height = (Math.min(48, Math.max(4, h)) * (1 - moonlit) + 24 * moonlit) * Math.PI / 180; // of the Sun or the Moon
  return [...haze, ...sky, ...deep, ...face, ...foam, ...sand, ...glint, shine, wave, air.rain, air.snow, air.fog, 0.05 * air.wind, moonlit, height];
}

export async function initCoast(root: HTMLElement): Promise<void> {
  const canvas = root.querySelector<HTMLCanvasElement>('.coast-canvas');
  const footer = document.querySelector<HTMLElement>('.site-footer');
  if (!canvas || !footer) return;
  const gl = canvas.getContext('webgl2', { antialias: false, depth: false, stencil: false, premultipliedAlpha: true, failIfMajorPerformanceCaveat: needsChip() });
  if (!gl) return;
  const progs = programs(gl, 'coast');
  const sea = progs.add(VERTEX, SEA), bake = progs.add(VERTEX, NOISE), ripples = progs.add(VERTEX, RIPPLES);
  if (!(await progs.ready())) return;
  gl.bindVertexArray(gl.createVertexArray());
  gl.disable(gl.DITHER);
  const cache = new Map<string, WebGLUniformLocation | null>();
  const U = (n: string) => { if (!cache.has(n)) cache.set(n, gl.getUniformLocation(sea, n)); return cache.get(n)!; };

  // the two tiles, in half floats where the device can draw those
  const fine = !!(gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float'));
  const aniso = gl.getExtension('EXT_texture_filter_anisotropic');
  const tile = (size: number, unit: number, half: boolean) => {
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    gl.texStorage2D(gl.TEXTURE_2D, Math.log2(size) + 1, half ? gl.RGBA16F : gl.RGBA8, size, size);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    if (aniso) gl.texParameterf(gl.TEXTURE_2D, aniso.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(8, gl.getParameter(aniso.MAX_TEXTURE_MAX_ANISOTROPY_EXT) as number));
    const fbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    const bound = gl.getParameter(gl.TEXTURE_BINDING_2D) as WebGLTexture;
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, bound, 0);
    return gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE ? fbo : null;
  };
  const make = (size: number, unit: number) => (fine && tile(size, unit, true)) || tile(size, unit, false);
  const pointer = matchMedia('(pointer: coarse)').matches ? 'touch' : 'mouse', noiseSize = NOISE_SIZE[pointer], rippleSize = RIPPLE_SIZE[pointer];
  const noiseFbo = make(noiseSize, 0), rippleFbo = make(rippleSize, 1);
  if (!noiseFbo || !rippleFbo) return;
  const paint = (prog: WebGLProgram, fbo: WebGLFramebuffer, unit: number, size: number, whole = true) => {
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.viewport(0, 0, size, size);
    gl.uniform1f(gl.getUniformLocation(prog, 'uTileSize'), size);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.activeTexture(gl.TEXTURE0 + unit);
    if (whole) gl.generateMipmap(gl.TEXTURE_2D);
  };
  gl.useProgram(bake);
  gl.enable(gl.SCISSOR_TEST);
  for (let i = 1; i <= STRIPS; i++) {
    gl.scissor(0, (noiseSize / STRIPS) * (i - 1), noiseSize, noiseSize / STRIPS);
    paint(bake, noiseFbo, 0, noiseSize, i === STRIPS);
    await new Promise(requestAnimationFrame);
    if (gl.isContextLost()) return;
  }
  gl.disable(gl.SCISSOR_TEST);
  gl.useProgram(sea);
  gl.uniform1i(U('uNoise'), 0);
  gl.uniform1i(U('uRipples'), 1);
  const waveAt = gl.getUniformLocation(ripples, 'uWaves');
  const waves = makeWaves(), waveData = new Float32Array(WAVES * 4);

  const still = matchMedia('(prefers-reduced-motion: reduce)');
  let target = lookOf(currentSky()), look = target;
  let pixels = START_PIXELS, limit = MAX_PIXELS, asleep = false, visible = true, lost = false, raf = 0, last = 0, begun = 0;
  let time = 40;                   // (it starts with the waves of the page's first picture, tools/make-sea-still.mjs)
  // for testing: ?tide=0..1 starts that far between two breakers
  let tide = 3 + Number(/[?&]tide=(0?\.\d+)/.exec(location.search)?.[1] ?? 0.62);
  let full = false;                // every pixel of the screen is drawn
  let geo = { w: 0, h: 0, horizon: 0, sea: 1, beach: 0, foot: 0, moon: 0 };
  const slow: number[] = [], busy: number[] = [];

  /** Place the picture: from a little above the horizon, behind the glass box, to the end of the page. */
  const layout = () => {
    const at = (el: Element) => { const r = el.getBoundingClientRect(); return { top: r.top + scrollY, bottom: r.bottom + scrollY }; };
    const home = placeNow();
    if (!home) return;
    alignStill(home);
    const own = at(root), foot = at(footer), level = home.place.horizon;
    const horizon = Math.min(HAZE, Math.max(48, (level - home.screen.header) / 2)), top = level - horizon;
    const w = root.clientWidth, h = Math.round(foot.bottom - top);
    const beach = parseFloat(getComputedStyle(root).getPropertyValue('--beach')) * parseFloat(getComputedStyle(document.documentElement).fontSize); // (it is in rem)
    geo = { w, h, horizon, beach, sea: Math.max(60, own.bottom - beach - level), foot: foot.top - top, moon: home.place.moon.x - w / 2 };
    canvas.style.top = `${(top - own.top).toFixed(1)}px`;
    canvas.style.height = `${h}px`;
    const px = Math.min(devicePixelRatio || 1, 2, Math.sqrt(pixels / (w * h)), 4096 / Math.max(w, h));
    full = px >= Math.min(devicePixelRatio || 1, 2) - 0.01;
    const cw = Math.max(1, Math.round(w * px)), ch = Math.max(1, Math.round(h * px));
    if (canvas.width !== cw || canvas.height !== ch) { canvas.width = cw; canvas.height = ch; }
  };

  const draw = () => {
    if (lost) return;
    waves.forEach((w, i) => waveData.set([w.x, w.z, w.steep, (w.phase + w.speed * time) % (2 * Math.PI)], i * 4));
    gl.useProgram(ripples);
    gl.uniform4fv(waveAt, waveData);
    paint(ripples, rippleFbo, 1, rippleSize);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.useProgram(sea);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.uniform2f(U('uSize'), geo.w, geo.h);
    gl.uniform1f(U('uPx'), canvas.height / geo.h);
    gl.uniform1f(U('uFade'), geo.horizon - 6);
    gl.uniform1f(U('uHorizon'), geo.horizon);
    gl.uniform1f(U('uSea'), geo.sea);
    gl.uniform1f(U('uBeach'), geo.beach);
    gl.uniform1f(U('uFoot'), geo.foot);
    gl.uniform1f(U('uTime'), time);
    gl.uniform1f(U('uTide'), tide);
    ['uHaze', 'uSky', 'uDeep', 'uFace', 'uFoam', 'uSand'].forEach((n, i) => gl.uniform3f(U(n), look[i * 3], look[i * 3 + 1], look[i * 3 + 2]));
    gl.uniform4f(U('uGlint'), look[18], look[19], look[20], look[21]);
    gl.uniform1f(U('uWave'), look[22]);
    gl.uniform3f(U('uFall'), look[23], look[24], look[25]);
    gl.uniform1f(U('uSlant'), look[26]);
    // ahead and to the left the Sun, to the right, under its picture in the sky, the Moon
    const side = (geo.moon * look[27] - Math.min(0.5 * geo.sea, 0.2 * geo.w) * (1 - look[27])) / geo.sea, up = Math.tan(look[28]);
    const far = Math.hypot(side, up, 1);
    gl.uniform3f(U('uLight'), side / far, up / far, 1 / far);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };

  const tick = (now: number) => {
    raf = 0;
    if (!visible || lost || asleep || still.matches) return;
    raf = requestAnimationFrame(tick);
    if (pace.aloft > 0.7 || (!beat(now) && last)) return; // not while it sinks away; otherwise in step with the sky
    const gap = last ? now - last : FRAME;
    const dt = Math.min(0.1, gap / 1000);
    last = now;
    slow.push(gap);
    // while something flies past in the sky, how fast this goes says nothing about the sea, and a change would be seen
    if (pace.flying || pace.aloft) slow.length = busy.length = 0;
    if (slow.length >= 20) {
      const late = middle(slow) > 48;
      const chip = busy.length >= 4 ? middle(busy) : NaN;
      if (late || chip > SLOW) {
        limit = pixels * 0.9; // and do not come back up to where it was too much
        if (pixels > MIN_PIXELS) { pixels = Math.max(MIN_PIXELS, Math.min(pixels, geo.w * geo.h * 4) * 0.65); layout(); }
        else if (middle(slow) > TOO_SLOW.gap) asleep = true;
      } else if (chip < FAST && !full && pixels * 1.4 <= limit) { pixels *= 1.4; layout(); }
      slow.length = busy.length = 0;
    }
    begun ||= now;
    const step = dt * ramp(0, WAKING, now - begun);
    time += step;
    tide = (tide + step * BREAKERS) % 5020; // a whole number of rounds of the shader's 251 wave shapes
    if (look !== target) {
      const k = 1 - Math.exp(-dt / 0.6);
      const next = look.map((x, i) => x + (target[i] - x) * k);
      look = next.every((x, i) => Math.abs(x - target[i]) < 0.002) ? target : next;
    }
    draw();
    if (slow.length % 3 === 1) clockChip(gl, (ms) => { if (!pace.flying && !pace.aloft) busy.push(ms); });
  };
  const kick = () => { last = 0; slow.length = 0; if (!raf && visible && !lost && !asleep && !still.matches) raf = requestAnimationFrame(tick); };
  const refresh = () => { if (!pace.aloft) { layout(); draw(); } };

  canvas.addEventListener('webglcontextlost', () => { lost = true; document.documentElement.classList.remove('coast-on'); });
  layout();
  if (needsChip() && !still.matches) {
    pixels = await fitting((n) => new Promise((done) => { pixels = n; refresh(); clockChip(gl, done, PATIENCE); }),
      { least: MIN_PIXELS, first: Math.min(START_PIXELS, geo.w * geo.h * Math.min(devicePixelRatio || 1, 2) ** 2), good: 0.9 * SLOW, most: TOO_SLOW.chip });
    if (!pixels || lost) return;
  }
  refresh();
  await together('sea');
  if (lost) return;
  look = target = lookOf(currentSky()); // (the weather may have become known meanwhile)
  refresh();
  document.documentElement.classList.add('coast-on');
  const ro = new ResizeObserver(refresh);
  for (const el of [root, footer, document.querySelector('.home-top')]) if (el) ro.observe(el);
  addEventListener('gl:landed', refresh); // what was put off while the camera was up in space
  addEventListener('gl:sky', () => {
    const next = lookOf(currentSky());
    if (next.every((x, i) => x === target[i])) return;
    target = next;
    if (still.matches || asleep) { look = target; draw(); }
  });
  still.addEventListener('change', kick);
  new IntersectionObserver((e) => { visible = e[e.length - 1].isIntersecting; if (visible) { draw(); kick(); } }).observe(canvas);
}

/** The small waves on the water: mostly towards the shore, long ones steeper, each at its true speed (deep water: √(g·k)). */
function makeWaves(): Array<{ x: number; z: number; steep: number; phase: number; speed: number }> {
  let seed = 7;
  const random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const out = [], used = new Set<string>();
  while (out.length < WAVES) {
    const k = 2 * Math.pow(14, out.length / WAVES) * (0.85 + 0.3 * random());
    const turn = (random() + random() + random() - 1.5) * 1.15; // from straight ahead
    const x = Math.round(k * Math.sin(turn)), z = Math.round(k * Math.cos(turn));
    if ((!x && !z) || used.has(`${x},${z}`)) { seed += 1; continue; }
    used.add(`${x},${z}`);
    out.push({ x, z, steep: 0.085 * Math.pow(Math.hypot(x, z) / 3, -0.28), phase: random() * 2 * Math.PI, speed: 1.15 * Math.sqrt(Math.hypot(x, z)) });
  }
  return out;
}
