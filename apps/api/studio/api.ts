import { z } from 'zod';
import { day } from '@trypora/core/studio';
import { validFlight, type Workspace, type Operation, type Snapshot } from '@trypora/core/studio';
import type { Db } from '../src/platform';
import { fresh, operate, refresh, updateMovement } from './engine';
import { advise } from './assistant';
import { flightMovement, partnerReady, suppliers, type Keys } from './feeds';
import { plan, Problem, requireThat, checkRoute, isDate } from './inventory';

const route=z.object({from:z.string().length(3),to:z.string().length(3),date:z.string().length(10),
  back:z.string().length(10).optional(),pax:z.number().int().min(1).max(6),cabin:z.enum(['business','economy'])}).strict();
const id=z.string().uuid();
const action=z.discriminatedUnion('action',[
  z.object({action:z.literal('watch'),route,target:z.number().int().min(100).max(100000000)}).strict(),
  ...(['remove-watch','untrack','advance','refund'] as const).map(k=>z.object({action:z.literal(k),id}).strict()),
  ...(['sale','read','agency'] as const).map(k=>z.object({action:z.literal(k)}).strict()),
  z.object({action:z.literal('track'),flight:z.string().max(8),date:z.string().length(10),live:z.boolean()}).strict(),
  z.object({action:z.literal('quote'),id,route,fare:z.string().regex(/^S[0-2][0-2]$/),expected:z.number().int().positive(),
    agent:z.boolean(),markup:z.number().int().min(0).max(30),redeem:z.number().int().min(0).max(10000000)}).strict(),
  z.object({action:z.literal('pay'),id,scenario:z.enum(['approve','decline','sold-out','credit'])}).strict()
]);
interface Stored {version:number;data:string}
async function read(db:Db,owner:string,at:number){
  const saved=await db.first<Stored>('SELECT version,data FROM tp_workspaces WHERE owner=?',owner);
  const state:Workspace=saved?JSON.parse(saved.data):fresh(at);
  return {revision:saved?.version||0,previous:saved?.data,state};
}
// Optimistic concurrency keeps a payment, its simulated ticket, notices and ledger in the
// same atomic write. Network operations never run inside this retry loop.
export async function change(db:Db,owner:string,at:number,fn:(w:Workspace)=>void){
  for(let retry=0;retry<6;retry++){
    const {state,revision,previous}=await read(db,owner,at);
    fn(state);
    const data=JSON.stringify(state);
    if(data===previous)return {state,revision};
    const result=revision?
      await db.run('UPDATE tp_workspaces SET data=?,updated=?,version=version+1 WHERE owner=? AND version=?',data,at,owner,revision):
      await db.run('INSERT INTO tp_workspaces(owner,version,data,updated) VALUES(?,1,?,?) ON CONFLICT(owner) DO NOTHING',owner,data,at);
    if(result.changes===1)return {state,revision:revision+1};
  }
  throw new Problem('busy',409);
}
export async function sync(db:Db,owner:string,now:number,keys:Keys){
  let due:string[]=[];
  const result=await change(db,owner,now,w=>{
    refresh(w,now);
    due=[];
    for(const t of w.tracks)if(t.movement.live&&t.next&&t.next<=now&&due.length<2){
      due.push(t.id); t.next=now+900000;
    }
  });
  if(!due.length)return result;
  const updates=await Promise.all(due.map(async id=>{
    const m=result.state.tracks.find(t=>t.id===id)!.movement;
    const next=await flightMovement(m.flight,m.date,now,keys.TRYPORA_AVIATIONSTACK_KEY).catch(()=>null);
    return {id,next};
  }));
  return change(db,owner,now,w=>{
    for(const u of updates){
      const t=w.tracks.find(x=>x.id===u.id);
      if(!t||t.movement.observed>now)continue;
      if(!u.next){t.problem=true; continue;}
      updateMovement(w,t,u.next);
      if(['cancelled','diverted'].includes(u.next.status)||(u.next.status==='landed'&&u.next.belt))t.next=0;
    }
  });
}
async function body(req:Request) {
  requireThat(req.headers.get('content-type')?.split(';')[0]==='application/json','format',415);
  const stream=req.body?.getReader();requireThat(stream);
  const decoder=new TextDecoder();let data='',size=0;
  for(;;){
    const {done,value}=await stream.read();if(done)break;
    size+=value.length;if(size>4096){await stream.cancel();throw new Problem('size',413);}
    data+=decoder.decode(value,{stream:true});
  }
  try{return JSON.parse(data+decoder.decode());}catch{throw new Problem('invalid');}
}
function json(data:unknown,status=200){
  return Response.json(data,{status,headers:{'cache-control':'private, no-store','x-content-type-options':'nosniff','referrer-policy':'no-referrer'}});
}
export async function studioApi(req:Request,db:Db,owner:string|null,keys:Keys={},now=Date.now()){
  try{
    requireThat(owner&&owner.length<=256,'sign_in',401);
    const url=new URL(req.url);
    requireThat(req.method==='POST','method',405);
    requireThat(req.headers.get('x-trypora')==='studio-v1'&&req.headers.get('origin')===url.origin,'origin',403);
    const raw=await body(req);
    const info=({state,revision}:{state:Workspace;revision:number}):Snapshot=>({state,revision,now,
      live:!!keys.TRYPORA_AVIATIONSTACK_KEY,partners:partnerReady(keys)});
    switch(url.pathname){
      case '/api/studio/sync':return json(info(await sync(db,owner,now,keys)));
      case '/api/studio/plan':{
        const r=route.parse(raw);return json(plan(r,now,(await read(db,owner,now)).state.saleUntil));
      }
      case '/api/studio/assistant':{
        const q=z.object({route,text:z.string().trim().min(1).max(300)}).strict().parse(raw);
        return json(advise(q.text,q.route,now,(await read(db,owner,now)).state.saleUntil));
      }
      case '/api/studio/partners':return json(await suppliers(checkRoute(route.parse(raw),now),keys));
      case '/api/studio/action':{
        const op=action.parse(raw) as Operation;
        if(op.action==='track'&&op.live) {
          requireThat(validFlight.test(op.flight)&&isDate(op.date)&&Math.abs(Date.parse(op.date)-Date.parse(day(now)))<=86400000,'dates');
          requireThat(keys.TRYPORA_AVIATIONSTACK_KEY,'feed_off',409);
          const state=(await read(db,owner,now)).state;
          requireThat(state.tracks.length<12&&!state.tracks.some(t=>t.movement.flight===op.flight&&t.movement.date===op.date),'track_limit',409);
          const move=await flightMovement(op.flight,op.date,now,keys.TRYPORA_AVIATIONSTACK_KEY);
          return json(info(await change(db,owner,now,w=>operate(w,op,now,move))));
        }
        return json(info(await change(db,owner,now,w=>operate(w,op,now))));
      }
      default:return json({error:'missing'},404);
    }
  }catch(e){
    if(e instanceof z.ZodError)return json({error:'invalid'},400);
    if(e instanceof Problem)return json({error:e.code},e.status);
    return json({error:'storage'},503);
  }
}
