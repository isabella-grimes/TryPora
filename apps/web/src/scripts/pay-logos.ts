/** Footer: the page brings the payment logos of the day it was built (Base.astro). This puts them right if other payments are
 *  taken now. Nothing is shown while online booking is off. */
import { payLogo } from '../lib/pay-logos';
import { api } from './common';

export async function showPayLogos(): Promise<void> {
  const row = document.querySelector<HTMLElement>('[data-pay-logos]');
  if (!row) return;
  try {
    const r = await fetch(api('/pay-logos'), { credentials: 'omit' });
    if (!r.ok) return;
    const { logos } = await r.json() as { logos: string[] };
    if (logos.join(' ') === row.dataset.payLogos) return;
    row.dataset.payLogos = logos.join(' ');
    for (const old of row.querySelectorAll('svg')) old.remove();
    row.insertAdjacentHTML('beforeend', logos.map(payLogo).join(''));
    row.hidden = !row.querySelector('svg');
  } catch { /* the footer simply stays as it is */ }
}
