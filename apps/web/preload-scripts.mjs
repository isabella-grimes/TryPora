/**
 * Two things for every built page, so that it opens sooner.
 *
 * It lets the browser fetch all scripts of a page at once. A page names its own scripts, but the files those import are
 * only discovered once the scripts have arrived: one more trip to the server for each level, which on a phone is most
 * of the wait for the first flight. So every built page gets a <link rel="modulepreload"> for each of them.
 *
 * And it shortens the scripts that stand in the page itself. A server sends about 14 KB before it waits for the visitor's
 * answer: a home page within that is there after one trip, whatever the distance.
 */
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { minifySync } from 'vite';

/** The files a built script needs before it can run ("import … from './x.js'"), without those it loads later on demand. */
export const staticImports = (code) => [...code.matchAll(/(?:^|[;}\n])\s*import\s*(?:[\w$*{][^"'()]*?\bfrom\s*)?["']\.\/([\w.-]+\.js)["']/g)].map((m) => m[1]);

/** The page with its links, right before its first style sheet or script file, so that they are found as early as possible. */
export function addPreloads(html, codeOf) {
  const own = [...html.matchAll(/<script type="module" src="\/_astro\/([\w.-]+\.js)"/g)].map((m) => m[1]);
  const need = new Set();
  const add = (file) => { for (const f of staticImports(codeOf(file) ?? '')) if (!need.has(f) && !own.includes(f)) { need.add(f); add(f); } };
  own.forEach(add);
  if (!need.size) return html;
  const links = [...need].map((f) => `<link rel="modulepreload" href="/_astro/${f}">`).join('');
  const at = html.search(/<link rel="stylesheet"|<script type="module" src=|<\/head>/);
  return html.slice(0, at) + links + html.slice(at);
}

/** The page with its own plain scripts as short as they can be (the build has already done that with all the others). */
export const shortenScripts = (html) => html.replace(/<script>([^]*?)<\/script>/g, (whole, code) => {
  const { code: short, errors } = minifySync('page.js', code, { module: false, compress: { target: 'es2020' } });
  return errors.length || /<\/?script|<!--/i.test(short) ? whole : `<script>${short}</script>`;
});

export default function preloadScripts() {
  return {
    name: 'preload-scripts',
    hooks: {
      'astro:build:done': async ({ dir, logger }) => {
        const root = fileURLToPath(dir);
        const files = await readdir(root, { recursive: true });
        const code = new Map(await Promise.all(files.filter((f) => /^_astro[\\/][^\\/]+\.js$/.test(f)).map(async (f) => [f.slice(7), await readFile(root + f, 'utf8')])));
        let n = 0;
        await Promise.all(files.filter((f) => f.endsWith('.html')).map(async (f) => {
          const html = await readFile(root + f, 'utf8'), out = shortenScripts(addPreloads(html, (name) => code.get(name)));
          if (out !== html) { n++; await writeFile(root + f, out); }
        }));
        logger.info(`${n} pages load their scripts in one go`);
      },
    },
  };
}
