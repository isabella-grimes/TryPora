import { build } from 'esbuild';
import { gzipSync } from 'node:zlib';
import { readFileSync,readdirSync,writeFileSync,mkdirSync,rmSync,cpSync } from 'node:fs';
import { extname,resolve } from 'node:path';
const input=resolve('apps/web/dist');
const output=resolve('.trypora/build');
const types={'.html':'text/html; charset=utf-8','.xml':'application/xml','.txt':'text/plain','.css':'text/css',
 '.js':'application/javascript','.json':'application/json','.webmanifest':'application/manifest+json','.webp':'image/webp',
 '.png':'image/png','.avif':'image/avif','.svg':'image/svg+xml','.woff2':'font/woff2','.bin':'application/octet-stream'};
const assets={};
if(!readFileSync(input+'/studio/index.html','utf8').includes('/design/preview-api.js')||
   !readFileSync(input+'/index.html','utf8').includes('data-studio-link'))throw Error('Build exclusively with npm run build:sandbox');
for(const f of readdirSync(input,{recursive:true,withFileTypes:true})){
 if(!f.isFile()||f.name.startsWith('_headers'))continue;
 const path=resolve(f.parentPath,f.name),key=path.slice(input.length).replaceAll('\\','/');
 const ext=extname(path),mime=types[ext];
 if(!mime)throw Error('Unrecognized build asset '+key);
 const raw=readFileSync(path), zip=/\.(js|html|css|svg|xml|json|txt)$/.test(key);
 assets[key]=[mime,(zip?gzipSync(raw,{level:9}):raw).toString('base64'),zip];
}
rmSync(output,{recursive:true,force:true});mkdirSync(output+'/dist/server',{recursive:true});
const bundle=await build({entryPoints:['apps/api/studio/worker.ts'],bundle:true,platform:'browser',format:'esm',
 target:'es2022',write:false,minify:true,legalComments:'inline',treeShaking:true});
const js='const TRYPORA_ASSETS='+JSON.stringify(assets)+';\n'+bundle.outputFiles[0].text;
writeFileSync(output+'/dist/server/index.js',js);
cpSync('apps/api/studio/migrations',output+'/drizzle',{recursive:true});
console.log('TryPora sandbox built with '+Object.keys(assets).length+' assets. Worker gzip '+Math.round(gzipSync(js).length/1024)+' KiB');
