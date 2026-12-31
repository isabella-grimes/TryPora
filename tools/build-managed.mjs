import { build } from 'esbuild';
import { gzipSync } from 'node:zlib';
import { readFileSync, readdirSync, writeFileSync, mkdirSync, cpSync } from 'node:fs';
import { extname, resolve } from 'node:path';
import './managed-schema.mjs';

const input=resolve('apps/web/dist'),output=resolve('.trypora/managed');
const types={'.html':'text/html; charset=utf-8','.xml':'application/xml','.txt':'text/plain','.css':'text/css','.js':'application/javascript','.json':'application/json','.webmanifest':'application/manifest+json','.webp':'image/webp','.png':'image/png','.avif':'image/avif','.svg':'image/svg+xml','.woff2':'font/woff2','.bin':'application/octet-stream'};
const assets={},headers=[];
for(const text of readFileSync(input+'/_headers','utf8').split('\n')) {
 const s=text.trim();
 if(!s||s.startsWith('#'))continue;
 if(s.startsWith('/')) {
   // The Worker serves directory URLs through their index asset. Match exact page rules
   // against that asset so a rule for / cannot grant permissions on other pages.
   const prefix=s.endsWith('*')?s.slice(0,-1):s.endsWith('/')?s+'index.html':s;
   headers.push([prefix,[]]);continue;
 }
 const i=s.indexOf(':');
 headers.at(-1)[1].push(s.startsWith('! ')?[s.slice(2),null]:[s.slice(0,i),s.slice(i+1).trim()]);
}
for(const f of readdirSync(input,{recursive:true,withFileTypes:true})){
 if(!f.isFile())continue;
 const path=resolve(f.parentPath,f.name),key=path.slice(input.length).replaceAll('\\','/');
 if(/^\/(?:_headers$|design\/preview-api\.js$|(?:ar\/)?studio\/|studio-sw\.js|install-studio\.js|offline-studio\.html|trypora\.webmanifest)/.test(key))continue;
 const ext=extname(path),mime=types[ext];
 if(!mime)throw Error('Missing media type for '+key);
 const raw=readFileSync(path),zip=/\.(js|html|css|svg|xml|json|txt)$/.test(key);
 if(ext==='.html' && /preview-api\.js|data-studio-link|trypora\.example\.invalid/.test(raw.toString()))throw Error('Unexpected preview or placeholder in '+key);
 assets[key]=[mime,(zip?gzipSync(raw,{level:9}):raw).toString('base64'),zip];
}
if (!readFileSync(input+'/index.html','utf8').includes('https://trypora.com/'))throw Error('Wrong canonical domain');
const bundle=await build({entryPoints:['deploy/managed/worker.js'],bundle:true,platform:'browser',format:'esm',target:'es2022',write:false,minify:true,legalComments:'inline',treeShaking:true});
const js='const TP_ASSETS='+JSON.stringify(assets)+',TP_HEADERS='+JSON.stringify(headers)+';\n'+bundle.outputFiles[0].text;
mkdirSync(output+'/dist/server',{recursive:true});
writeFileSync(output+'/dist/server/index.js',js);
cpSync('deploy/managed/drizzle',output+'/drizzle',{recursive:true});
console.log(Object.keys(assets).length+' site assets. Compressed Worker '+(gzipSync(js).length/1048576).toFixed(2)+' MiB');
