// Fresh databases only. Preserve the deployed baseline and add new migrations in later releases.
import { DatabaseSync } from 'node:sqlite';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
const db = new DatabaseSync(':memory:');
const dir = 'apps/api/migrations';
for (const file of readdirSync(dir).filter(f=>/^00(0[1-9]|1[0-7])_.*\.sql$/.test(f)).sort()) db.exec(readFileSync(dir+'/'+file,'utf8'));
const ddl = db.prepare("SELECT sql FROM sqlite_schema WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' ORDER BY CASE type WHEN 'table' THEN 1 ELSE 2 END, rowid").all();
const statements = ddl.map(r=>r.sql.replace(/--[^\n]*/g,'').replace(/\s+$/gm,'').trim()+';');
if (statements.length!==87 || statements.some(sql=>!/^CREATE (TABLE|INDEX|UNIQUE INDEX) /.test(sql))) throw Error('Unexpected baseline');
const baseline = statements.join('\n--> statement-breakpoint\n')+'\n';
const check = new DatabaseSync(':memory:');
check.exec(baseline);
if (check.prepare('PRAGMA foreign_key_check').all().length) throw Error('Invalid foreign keys');
const accounts = db.prepare('SELECT code,name,type,system FROM accounts ORDER BY code').all();
if(accounts.length!==15)throw Error('Unexpected ledger');
for(const [file,body] of [['drizzle/0001_ota.sql',baseline],['accounts.json',JSON.stringify(accounts,null,2)+'\n']]){
 const path='deploy/managed/'+file;
 if(process.argv.includes('--init'))writeFileSync(path,body,{flag:'wx'});
 else if(readFileSync(path,'utf8')!==body)throw Error('Baseline changed: '+path);
}
console.log('Verified 41 OTA tables, 46 indexes and 15 starting ledger accounts.');
