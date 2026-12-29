import { beforeEach,describe,expect,it } from 'vitest';
import { join } from 'node:path';
import { NodeDb } from '../dev/node-db';
import { studioApi } from '../studio/api';
import { plan } from '../studio/inventory';
import { advise } from '../studio/assistant';
import { partnerReady } from '../studio/feeds';
import { day,shift,type Route,type Snapshot } from '@trypora/core/studio';
const now=Date.parse('2026-12-29T12:00:00Z');
const route:Route={from:'JED',to:'DXB',date:shift(day(now),14),pax:1,cabin:'economy'};
let db:NodeDb;
const call=(path:string,data:unknown={},owner:string|null='alice',at=now,origin='https://example.test')=>studioApi(new Request('https://example.test/api/studio/'+path,{method:'POST',headers:{origin,'content-type':'application/json','x-trypora':'studio-v1'},body:JSON.stringify(data)}),db,owner,{},at);
async function action(op:unknown,owner='alice',time=now):Promise<Snapshot>{const r=await call('action',op,owner,time);expect(r.status).toBe(200);return r.json()}
const hold=(id=crypto.randomUUID(),extra={})=>{const f=plan(route,now,0).fares[0];return {action:'quote',id,route,fare:f.id,expected:f.amount,agent:false,markup:0,redeem:100,...extra}};
beforeEach(()=>{db=new NodeDb(':memory:',join(import.meta.dirname,'../studio/migrations'))});
describe('TryPora isolated studio',()=>{
 it('returns calendar, connected destination prices and overlapping independent sellers',()=>{
   const p=plan(route,now,0);
   expect(p.dates).toHaveLength(31);expect(p.fares).toHaveLength(9);
   expect(new Set(p.fares.map(f=>f.provider)).size).toBe(3);
   expect(p.map).toHaveLength(20);expect(p.distance).toBeGreaterThan(1000);
   expect(p.dates.find(d=>d.date===route.date)?.amount).toEqual(p.fares[0].amount);
   expect(plan({...route,back:shift(route.date,6)},now,0).fares.every(f=>f.inbound)).toBe(true)
 });
 it('uses an English and Arabic intent classifier with route extraction',()=>{
   expect(advise('Cheapest day to Dhaka',route,now,0).route.to).toBe('DAC');
   expect(advise('أرخص يوم إلى دكا',route,now,0).route.to).toBe('DAC');
   expect(advise('Track a flight',route,now,0).intent).toBe('status');
 });
 it('separates user state, rejects missing identity, origins and invalid route',async()=>{
   expect((await call('sync',{},null)).status).toBe(401);
   expect((await call('sync',{},'alice',now,'https://evil.test')).status).toBe(403);
   expect((await call('plan',{...route,to:'JED'})).status).toBe(400);
   const op=hold();await action(op);
   expect((await call('action',{action:'pay',id:op.id,scenario:'approve'},'bob')).status).toBe(404);
   expect(((await (await call('sync',{},'bob')).json()) as Snapshot).state.quotes).toHaveLength(0);
 });
 it('tracks price and alerts once on crossing the target',async()=>{
   const current=plan(route,now,0).fares[0].amount;
   await action({action:'watch',route,target:Math.floor(current*.9)});
   const a=await action({action:'sale'});
   expect(a.state.alerts[0].hit).toBe(true);
   const b=await (await call('sync')).json() as Snapshot;
   expect(b.state.notices.filter((n:any)=>n.kind==='target')).toHaveLength(1);
 });
 it('expires hold and rejects amount tampering',async()=>{
   const op=hold();
   expect((await call('action',{...op,expected:1})).status).toBe(409);
   await action(op);
   expect((await call('action',{action:'pay',id:op.id,scenario:'approve'},'alice',now+16*60000)).status).toBe(409)
 });
 it('issues a simulated booking exactly once and reverses loyalty on refund',async()=>{
   const op=hold();await action(op);
   const pay={action:'pay',id:op.id,scenario:'approve'};
   const results=await Promise.all([action(pay),action(pay)]);
   const s=results[1].state;expect(s.quotes[0].stage).toBe('confirmed');expect(s.quotes[0].reference).toMatch(/^TEST-/);
   expect(s.points).toBe(400+Math.floor(s.quotes[0].total/100));expect(s.ledger.filter(x=>x.reason==='booking')).toHaveLength(1);
   const refund=await action({action:'refund',id:op.id});expect(refund.state.points).toBe(500);
   const second=await action({action:'refund',id:op.id});expect(second.state.ledger.filter(e=>e.reason==='refund')).toHaveLength(1)
 });
 it.each([['decline','declined'],['sold-out','released']])('handles %s without deducting points',async(scenario,stage)=>{
   const op=hold();await action(op);const s=await action({action:'pay',id:op.id,scenario});
   expect(s.state.quotes[0].stage).toBe(stage);expect(s.state.points).toBe(500)
 });
 it('enables credit-only agency quotes and refunds',async()=>{
   const op=hold(crypto.randomUUID(),{agent:true,markup:10,redeem:0});
   expect((await call('action',op)).status).toBe(403);
   const start=await action({action:'agency'});await action(op);
   const paid=await action({action:'pay',id:op.id,scenario:'credit'});
   expect(paid.state.credit).toBe(start.state.credit-paid.state.quotes[0].fare.amount);
   const refund=await action({action:'refund',id:op.id});expect(refund.state.credit).toBe(start.state.credit)
 });
 it('replays gate and baggage changes and blocks unconfigured live feeds',async()=>{
   let s=await action({action:'track',flight:'SIM102',date:day(now),live:false});
   const id=s.state.tracks[0].id;
   for(let i=0;i<4;i++)s=await action({action:'advance',id},'alice',now+i*1000);
   expect(s.state.notices.some(n=>n.kind==='gate')).toBe(true);
   expect(s.state.notices.some(n=>n.kind==='belt')).toBe(true);
   expect((await call('action',{action:'track',flight:'SV102',date:day(now),live:true})).status).toBe(409);
   expect(partnerReady({TRYPORA_DUFFEL_TEST_TOKEN:'duffel_live_sample',TRYPORA_LITEAPI_SANDBOX_KEY:'live_sample'})).toBe(false)
 });
});
