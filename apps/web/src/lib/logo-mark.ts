/** Both files use the master's transparent 16:9 canvas, including room for the plane to fly in. */
export function logoMark(mode: 'reveal' | 'still') {
  const motion = mode === 'reveal';
  return `<picture class="tp-logo">
    ${motion ? '<source media="screen and (prefers-reduced-motion: no-preference)" type="image/webp" srcset="/brand/trypora-reveal.webp">' : ''}
    <img src="/brand/trypora-still.webp" width="384" height="216" alt="TryPora" decoding="async"
      ${motion ? 'onerror="this.previousElementSibling?.remove()"' : ''}>
  </picture>`;
}

/** Decorative only. The associated status message stays localised in the host page. */
export const loadingLogo = '<div class="tp-loading" aria-hidden="true">' + logoMark('reveal') + '</div>';
