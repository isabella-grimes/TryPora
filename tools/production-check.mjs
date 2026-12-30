// Offline Cloudflare release checks. No credential reads, API calls or deployments.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export function issues(api, pages, env) {
  const errors = [];
  const db = api.d1_databases?.find(entry => entry.binding === 'DB');
  const validOrigin = value => {
    try {
      const u = new URL(value);
      return u.protocol === 'https:' && u.origin === value.replace(/\/$/,'') &&
        u.hostname.includes('.') && !/(^|\.)(invalid|localhost|test|example|chatgpt\.site)$/i.test(u.hostname);
    } catch { return false; }
  };
  const vars = api.vars ?? {};
  if (api.name !== 'trypora-api' || vars.ENVIRONMENT !== 'production')
    errors.push('Verify the TryPora production Worker name and environment.');
  if (db?.database_name !== 'trypora' || !/^[a-f\d]{8}(-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(db?.database_id ?? '') ||
      /^0{8}(-0{4}){3}-0{12}$/.test(db?.database_id ?? ''))
    errors.push('Set the dedicated TryPora D1 database ID.');
  if (!validOrigin(vars.PUBLIC_SITE_URL)) errors.push('Set PUBLIC_SITE_URL to the TryPora HTTPS origin.');
  if (!validOrigin(env.SITE_URL) || env.SITE_URL.replace(/\/$/,'') !== vars.PUBLIC_SITE_URL?.replace(/\/$/,''))
    errors.push('Set SITE_URL to match the Worker public origin for the web build.');
  if (!/^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i.test(vars.EMAIL_FROM ?? '') || !validOrigin('https://'+vars.EMAIL_FROM.split('@')[1]))
    errors.push('Configure the TryPora sender address.');
  if (!/^name\s*=\s*"trypora-web"\s*$/m.test(pages) ||
    !/^binding\s*=\s*"API"\s*\nservice\s*=\s*"trypora-api"\s*$/m.test(pages))
    errors.push('Check the TryPora Pages project and API binding.');
  if (env.PUBLIC_TRYPORA_PREVIEW === '1' || env.PUBLIC_TRYPORA_STUDIO === '1' || env.PUBLIC_TRYPORA_DEMO === '1')
    errors.push('Remove sandbox build flags before releasing.');
  if (env.PUBLIC_API_BASE && env.PUBLIC_API_BASE !== '/api')
    errors.push('Use the same-origin /api service binding for production.');
  return errors;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const read = name => readFileSync(new URL('../apps/'+name,import.meta.url),'utf8');
  const api = JSON.parse(read('api/wrangler.jsonc').replace(/^\s*\/\/.*$/gm,''));
  const errors = issues(api,read('web/wrangler.toml'),process.env);
  if (errors.length) {
    console.error('TryPora Cloudflare configuration incomplete');
    errors.forEach(message => console.error('- '+message));
    process.exitCode = 1;
  } else console.log('Static configuration checks passed. Verify secrets, migrations and supplier contracts separately.');
}
