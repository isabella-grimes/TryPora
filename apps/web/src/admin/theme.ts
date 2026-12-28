/** Light, dark, or as the device is set. The page's head does the same before the first picture (pages/admin/index.astro). */
export type Theme = 'auto' | 'light' | 'dark';
const KEY = 'gl_admin_theme';
const dark = matchMedia('(prefers-color-scheme: dark)');

export function theme(): Theme {
  try { const t = localStorage.getItem(KEY); return t === 'light' || t === 'dark' ? t : 'auto'; } catch { return 'auto'; }
}
export function setTheme(t: Theme) {
  try { if (t === 'auto') localStorage.removeItem(KEY); else localStorage.setItem(KEY, t); } catch { /* only until the page is closed */ }
  show(t);
}
const show = (t: Theme) => { document.documentElement.dataset.theme = t === 'auto' ? (dark.matches ? 'dark' : 'light') : t; };
dark.addEventListener('change', () => show(theme()));
