import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { loadingLogo, logoMark } from '../src/lib/logo-mark';

describe('TryPora branding', () => {
  it('offers motion only when requested by the display and keeps a still fallback', () => {
    const reveal = logoMark('reveal');
    expect(reveal).toContain('media="screen and (prefers-reduced-motion: no-preference)"');
    expect(reveal).toContain('srcset="/brand/trypora-reveal.webp"');
    expect(reveal).toContain('src="/brand/trypora-still.webp"');
    expect(logoMark('still')).not.toContain('trypora-reveal.webp');
    expect(loadingLogo).toContain('aria-hidden="true"');
    expect(loadingLogo).toContain(reveal);
  });

  it.each(['reveal', 'still'])('keeps the %s background transparent and the final paper plane white', async (kind) => {
    const file = new URL(`../public/brand/trypora-${kind}.webp`, import.meta.url);
    const image = sharp(fileURLToPath(file), { animated: true });
    const meta = await image.metadata();
    expect(meta.hasAlpha).toBe(true);
    if (kind === 'reveal') {
      expect(meta.pages).toBeGreaterThan(1);
      expect(meta.loop).toBe(1);
      expect(meta.delay?.reduce((total, ms) => total + ms, 0)).toBe(5000);
    } else {
      expect(meta.pages ?? 1).toBe(1);
    }
    const { data, info } = await image.ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    const w = info.width, h = meta.pageHeight ?? info.height;
    const frameBytes = w * h * 4;
    for (let start = 0; start < data.length; start += frameBytes) {
      for (const corner of [0, w - 1, w * (h - 1), w * h - 1]) {
        expect(data[start + 4 * corner + 3]).toBe(0);
      }
    }
    // Both exports use the same canvas. Sample the centre of the paper plane's upper wing.
    const wing = data.length - frameBytes + 4 * (Math.floor(h * 0.28) * w + Math.floor(w * 0.59));
    expect(Math.min(...data.subarray(wing, wing + 3))).toBeGreaterThan(235);
    expect(data[wing + 3]).toBe(255);
  });
});
