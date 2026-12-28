/**
 * Passport pictures at checkout. The browser turns each one into a smaller JPEG first: quick to send from a phone, and
 * without the place and time a camera writes into a photo. They are sent once the booking is saved.
 */
import { api, esc, t } from './common';

const MAX_BYTES = 1_150_000, LONG_SIDE = 2000;

async function decode(file: File): Promise<CanvasImageSource & { width: number; height: number }> {
  try { return await createImageBitmap(file, { imageOrientation: 'from-image' }); }
  catch {
    // some browsers open more kinds of photo in an <img>
    const img = new Image();
    img.src = await new Promise<string>((resolve, reject) => { const r = new FileReader(); r.onload = () => resolve(String(r.result)); r.onerror = () => reject(r.error); r.readAsDataURL(file); });
    await img.decode();
    return img;
  }
}

const jpeg = (c: HTMLCanvasElement, q: number) => new Promise<Blob | null>((r) => c.toBlob(r, 'image/jpeg', q));

async function prepare(file: File): Promise<{ blob: Blob; canvas: HTMLCanvasElement }> {
  const src = await decode(file);
  if (Math.min(src.width, src.height) < 200) throw new Error('too small');
  for (const [side, quality] of [[LONG_SIDE, 0.86], [LONG_SIDE, 0.7], [1500, 0.7], [1200, 0.6]]) {
    const scale = Math.min(1, side / Math.max(src.width, src.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(src.width * scale); canvas.height = Math.round(src.height * scale);
    const g = canvas.getContext('2d')!;
    g.fillStyle = '#fff'; g.fillRect(0, 0, canvas.width, canvas.height); // see-through parts would turn black
    g.drawImage(src, 0, 0, canvas.width, canvas.height);
    const blob = await jpeg(canvas, quality);
    if (blob?.type === 'image/jpeg' && blob.size <= MAX_BYTES) return { blob, canvas };
  }
  throw new Error('too large');
}

const CAMERA = '<svg class="size-6 flex-none fill-none stroke-current stroke-[1.8]" viewBox="0 0 24 24" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 8.5A1.5 1.5 0 0 1 5.5 7h2l1.4-2h6.2l1.4 2h2A1.5 1.5 0 0 1 20 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 17.5z"/><circle cx="12" cy="13" r="3.4"/></svg>';

export const pictureField = (i: number) => `<div class="group f-wide grid gap-1.5 aria-busy:opacity-60" data-pic="${i}">
    <input id="p${i}-pic" class="peer sr-only" type="file" accept="image/*" aria-describedby="p${i}-pic-hint p${i}-pic-err">
    <div class="flex min-h-14 flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border border-dashed border-muted px-3.5 py-2 peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-accent hover:border-ink">
      <span class="contents text-muted" data-pic-icon>${CAMERA}</span>
      <span class="[&>canvas]:block [&>canvas]:h-14 [&>canvas]:w-20 [&>canvas]:rounded-md [&>canvas]:object-cover" data-pic-thumb hidden></span>
      <label class="flex min-h-10 flex-1 cursor-pointer items-center font-semibold" for="p${i}-pic" data-pic-label>${esc(t('co.picture'))}</label>
      <button class="link-btn min-h-10" type="button" data-pic-remove hidden>${esc(t('co.pictureRemove'))}</button>
    </div>
    <small class="text-sm text-muted" id="p${i}-pic-hint">${esc(t('co.pictureHint'))}</small>
    <small class="f-err text-sm" id="p${i}-pic-err" role="alert" hidden></small>
  </div>`;

export function passportPictures(form: HTMLFormElement) {
  const pictures = new Map<number, Blob>();
  const latest = new Map<number, number>();

  const show = (box: HTMLElement, canvas?: HTMLCanvasElement) => {
    const thumb = box.querySelector<HTMLElement>('[data-pic-thumb]')!;
    thumb.replaceChildren(...(canvas ? [canvas] : []));
    thumb.hidden = !canvas;
    box.querySelector<HTMLElement>('[data-pic-icon]')!.hidden = !!canvas;
    box.querySelector<HTMLElement>('[data-pic-label]')!.textContent = t(canvas ? 'co.pictureChange' : 'co.picture');
    box.querySelector<HTMLElement>('[data-pic-remove]')!.hidden = !canvas;
  };
  const problem = (box: HTMLElement, text = '') => { const e = box.querySelector<HTMLElement>('.f-err')!; e.textContent = text; e.hidden = !text; };

  form.addEventListener('change', async (ev) => {
    const input = ev.target as HTMLInputElement, box = input.closest<HTMLElement>('[data-pic]');
    const file = input.files?.[0];
    if (!box || !file) return;
    const i = Number(box.dataset.pic), turn = (latest.get(i) ?? 0) + 1;
    latest.set(i, turn);
    input.value = ''; // the same photo can be chosen again after it was removed
    problem(box);
    box.setAttribute('aria-busy', 'true');
    try {
      const { blob, canvas } = await prepare(file);
      if (latest.get(i) !== turn) return;
      pictures.set(i, blob);
      show(box, canvas);
    } catch { if (latest.get(i) === turn) problem(box, t('co.err.picture')); }
    finally { if (latest.get(i) === turn) box.removeAttribute('aria-busy'); }
  });
  form.addEventListener('click', (ev) => {
    const box = (ev.target as HTMLElement).closest('[data-pic-remove]')?.closest<HTMLElement>('[data-pic]');
    if (!box) return;
    const i = Number(box.dataset.pic);
    latest.set(i, (latest.get(i) ?? 0) + 1);
    pictures.delete(i);
    box.removeAttribute('aria-busy');
    show(box); problem(box);
    box.querySelector<HTMLInputElement>('input')!.focus();
  });

  async function sendOne(ref: string, token: string, i: number, blob: Blob): Promise<boolean> {
    const f = new FormData();
    f.set('ref', ref); f.set('token', token); f.set('passenger', String(i)); f.set('picture', blob, 'passport.jpg');
    try { return (await fetch(api('/booking/passport'), { method: 'POST', body: f, signal: AbortSignal.timeout(60_000) })).ok; } catch { return false; }
  }

  return {
    count: () => pictures.size,
    /** Sends what has not arrived yet, two at a time. Returns how many are still missing. */
    async send(ref: string, token: string): Promise<number> {
      const waiting = [...pictures];
      const work = async () => { for (let next = waiting.shift(); next; next = waiting.shift()) if (await sendOne(ref, token, ...next)) pictures.delete(next[0]); };
      await Promise.all([work(), work()]);
      return pictures.size;
    },
  };
}
