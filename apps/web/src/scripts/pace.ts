/**
 * The home page's sky (space-scene.ts) and sea (coast.ts) are two pictures drawn by the same graphics chip.
 * What they need to know of each other so that everything on the page keeps moving smoothly.
 */

/** `flying`: something is flying past in the sky, which needs every frame of the screen: the sea draws in between the sky's
 *  frames then, and neither changes its sharpness. `aloft`: seconds since the camera took off (takeoff.ts), 0 on the
 *  ground: the sea sinks out of the picture as it is, so that the way up through the clouds has the graphics chip to itself. */
export const pace = { flying: false, aloft: 0 };

/** Runs `start` right after the page's first paint: it has a sky and a sea by then (lib/light.ts), so nothing waits for the live ones. */
export const painted = (start: () => void): void => { requestAnimationFrame(() => { setTimeout(start); }); };

/** Without a graphics chip the page keeps its first picture: the live ones, drawn by the processor, would only make it slow
 *  (for testing, ?takeoff= goes without one). */
export const needsChip = (): boolean => !/[?&]takeoff=/.test(location.search);

const PATIENCE = 1500; // ms
const missing = new Set(['sky', 'sea']);
let show!: () => void;
const shown = new Promise<void>((done) => { show = done; });
/** The live sky and the live sea come into sight together, as one change of the page: each waits here for the other, once
 *  its first picture is drawn (or it is clear that there will be none), but not for long. */
export function together(part: 'sky' | 'sea'): Promise<void> {
  missing.delete(part);
  if (missing.size) setTimeout(show, PATIENCE); else show();
  return shown;
}

/** Milliseconds between two pictures of the drifting sky and the rolling sea: about 30 a second. */
const BEAT = 28; // a little less than two frames of a 60 Hz screen
let asked = -1, struck = -1e9, on = false;
/** Whether this frame of the screen (the time its callbacks get) is one to draw in. The same answer for everyone who
 *  asks within a frame, so the page is put together again only half as often as if each kept its own time. */
export function beat(now: number): boolean {
  if (now !== asked) {
    asked = now;
    on = now - struck >= BEAT;
    if (on) struck = now;
  }
  return on;
}

export const middle = (list: number[]) => [...list].sort((a, b) => a - b)[list.length >> 1];

/**
 * How many pixels a picture can start with on this device, found out before anybody sees it. 0: even the `least` take
 * longer than `most` ms. `time` draws one of so many pixels and says how many ms the graphics chip took for it.
 */
export async function fitting(time: (pixels: number) => Promise<number>, { least, first, good, most }: { least: number; first: number; good: number; most: number }): Promise<number> {
  const fit = (n: number, ms: number) => Math.min(first, Math.max(least, (n * good) / Math.max(1, ms)));
  // a small one to begin with: a slow device must not be held up by finding out that it is one
  let ms = await time(least);
  // (one of them may have waited for its program, or for the page, busy with something else)
  for (let more = 2; more && ms > good; more--) ms = Math.min(ms, await time(least));
  if (ms > most) return 0;
  const n = fit(least, ms);
  return n > least ? fit(n, await time(n)) : n;
}

/** Times the graphics chip: how long until it has finished what it has just been asked for, `patience` ms at most. */
export function clockChip(gl: WebGL2RenderingContext, done: (ms: number) => void, patience = 200): void {
  const fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
  if (!fence) return;
  gl.flush();
  const from = performance.now();
  const look = () => {
    if (gl.isContextLost()) return;
    const ms = performance.now() - from;
    if (gl.getSyncParameter(fence, gl.SYNC_STATUS) === gl.SIGNALED || ms > patience) { gl.deleteSync(fence); done(ms); }
    else setTimeout(look, 2);
  };
  setTimeout(look, 2);
}
