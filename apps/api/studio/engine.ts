import { DAY,day,routeKey,studios,validFlight,type Operation,type EventKind,type Track,type Movement,type Workspace,type Quote } from '@trypora/core/studio';
import { checkRoute, fares, isDate, lowest, requireThat } from './inventory';

export const fresh=(now:number):Workspace=>({
  points:500,credit:2500000,alerts:[],tracks:[],notices:[],quotes:[],agency:false,saleUntil:0,
  ledger:[{at:now,points:500,credit:2500000,reason:'welcome',quote:''}]
});
const uuid=()=>crypto.randomUUID();
function notice(w:Workspace,kind:EventKind,title:string,value:string,at:number){
  w.notices.unshift({id:uuid(),kind,title,value,at,read:false}); w.notices.length=Math.min(60,w.notices.length);
}
function record(q:Quote,step:string,at:number){q.events.push({step,at});}
const progress:Partial<Movement>[]=[
  {status:'scheduled',terminal:'1',gate:'A12',belt:'',delay:0},
  {gate:'A19',delay:20,status:'delayed'},
  {status:'boarding'},
  {status:'airborne'},
  {status:'landed',belt:'7'}
];
export function updateMovement(w:Workspace,t:Track,m:Movement) {
  const old=t.movement; t.movement=m; delete t.problem;
  for(const k of ['gate','delay','status','belt'] as const) {
    if(old[k]!==m[k]&&m[k]!==null&&m[k]!=='')notice(w,k,m.flight,String(m[k]),m.observed);
  }
}
function simulate(w:Workspace,t:Track,now:number){
  requireThat(!t.movement.live&&t.step<progress.length-1,'finished',409);
  updateMovement(w,t,{...t.movement,...progress[++t.step],observed:now});
  t.next=t.step===progress.length-1?0:now+120000;
}
export function refresh(w:Workspace,now:number){
  for(const q of w.quotes)if(q.stage==='held'&&(q.expires<=now||q.route.date<day(now))) {
    q.stage='expired';record(q,'expired',now);
  }
  for(const t of w.tracks)while(!t.movement.live&&t.next&&t.next<=now)simulate(w,t,t.next);
  for(const a of w.alerts){
    if(a.route.date<day(now))continue;
    const amount=lowest(a.route,now,w.saleUntil);
    if(a.current!==amount){
      a.history.push({at:now,amount});a.history=a.history.slice(-24);
      a.current=amount;a.checked=now;
    }
    if(amount<=a.target&&!a.hit)notice(w,'target',a.route.from+' – '+a.route.to+' · '+a.route.date,String(amount),now);
    a.hit=amount<=a.target;
  }
}
const trackKey=(m:Movement)=>[m.live,m.flight,m.date,m.from,m.to].join('/');
export function sampleMovement(flight:string,date:string,now:number,from='JED',to='DXB'):Movement {
  return {flight,date,from,to,gate:'A12',belt:'',status:'scheduled',terminal:'1',delay:0,observed:now,live:false};
}
function addTrack(w:Workspace,m:Movement) {
  if(w.tracks.some(t=>trackKey(t.movement)===trackKey(m)))return;
  requireThat(w.tracks.length<studios.maxTracks,'track_limit',409);
  w.tracks.unshift({id:uuid(),movement:m,step:0,next:m.observed+(m.live?900000:120000)});
}
function transfer(w:Workspace,q:Quote,now:number,sign:1|-1) {
  const points=(q.earned-q.redeemed)*sign;
  const credit=q.agent?-q.fare.amount*sign:0;
  w.points+=points;w.credit+=credit;
  w.ledger.unshift({at:now,reason:sign===1?'booking':'refund',points,credit,quote:q.id});
}
export function operate(w:Workspace,op:Operation,now:number,live?:Movement) {
  refresh(w,now);
  switch(op.action) {
    case 'agency': w.agency=true;return;
    case 'read': for(const n of w.notices)n.read=true;return;
    case 'sale': w.saleUntil=now+15*60000;refresh(w,now);return;
    case 'watch': {
      const r=checkRoute(op.route,now);
      const found=w.alerts.find(a=>routeKey(a.route)===routeKey(r));
      if(found){found.target=op.target;found.hit=false;}
      else{
        requireThat(w.alerts.length<studios.maxWatches,'watch_limit',409);
        const current=lowest(r,now,w.saleUntil);
        w.alerts.unshift({id:uuid(),route:r,target:op.target,current,history:[{amount:current,at:now}],hit:false,checked:now});
      }
      refresh(w,now);return;
    }
    case 'remove-watch': w.alerts=w.alerts.filter(a=>a.id!==op.id);return;
    case 'untrack': w.tracks=w.tracks.filter(t=>t.id!==op.id);return;
    case 'track': {
      requireThat(isDate(op.date)&&Math.abs(Date.parse(op.date)-Date.parse(day(now)))<=365*DAY,'dates');
      if(op.live){requireThat(validFlight.test(op.flight)&&live?.live&&live.flight===op.flight&&live.date===op.date,'feed_off',409);addTrack(w,live);}
      else {requireThat(op.flight==='SIM102');addTrack(w,sampleMovement(op.flight,op.date,now));}
      return;
    }
    case 'advance': {
      const t=w.tracks.find(x=>x.id===op.id);
      requireThat(t,'missing',404); simulate(w,t,now);return;
    }
    case 'quote': {
      const r=checkRoute(op.route,now);
      const previous=w.quotes.find(q=>q.id===op.id);
      if(previous){
        requireThat(routeKey(previous.route)===routeKey(r)&&previous.agent===op.agent&&previous.markup===op.markup&&
          previous.redeemed===op.redeem&&previous.fare.id===op.fare&&previous.fare.amount===op.expected,'conflict',409);
        return;
      }
      requireThat(w.quotes.length<studios.maxOrders,'order_limit',409);
      const fare=fares(r,now,w.saleUntil).find(o=>o.id===op.fare);
      requireThat(fare&&fare.amount===op.expected,'reprice',409);
      requireThat(op.agent?(w.agency&&op.redeem===0):op.markup===0,'role',403);
      const discount=op.redeem*100/studios.pointsPerRiyal;
      requireThat(op.redeem<=Math.max(0,w.points)&&discount<=fare.amount/2,'points',409);
      const total=fare.amount+Math.round(fare.amount*op.markup/100)-discount;
      w.quotes.unshift({id:op.id,route:r,fare,agent:op.agent,created:now,expires:now+15*60000,markup:op.markup,
        total,redeemed:op.redeem,earned:0,stage:'held',events:[{step:'held',at:now}]});
      return;
    }
    case 'pay': {
      const q=w.quotes.find(x=>x.id===op.id);
      requireThat(q,'missing',404);
      if(q.scenario===op.scenario)return;
      requireThat(q.stage==='held'&&q.expires>now,'closed',409);
      requireThat(q.agent?(w.agency&&op.scenario==='credit'):op.scenario!=='credit','role',403);
      requireThat(!q.agent||w.credit>=q.fare.amount,'credit',409);
      requireThat(q.redeemed<=Math.max(0,w.points),'points',409);
      q.scenario=op.scenario;
      if(op.scenario==='decline'){q.stage='declined';record(q,'declined',now);return;}
      record(q,'authorized',now);
      if(op.scenario==='sold-out'){
        q.stage='released';record(q,'supplier_refused',now);record(q,'released',now);
        notice(w,'released',q.fare.flight,'',now);return;
      }
      q.reference='TEST-'+uuid().slice(0,8).toUpperCase();
      record(q,'reserved',now);record(q,q.agent?'credit_debited':'captured',now);
      q.stage='confirmed';q.earned=q.agent?0:Math.floor(q.total/100);
      transfer(w,q,now,1);notice(w,'booked',q.reference,q.fare.flight,now);
      if(w.tracks.length<studios.maxTracks)addTrack(w,sampleMovement(q.fare.flight,q.route.date,now,q.route.from,q.route.to));
      return;
    }
    case 'refund': {
      const q=w.quotes.find(x=>x.id===op.id);
      requireThat(q,'missing',404);if(q.stage==='refunded')return;
      requireThat(q.stage==='confirmed','closed',409);
      q.stage='refunded';record(q,'cancelled',now);record(q,'refunded',now);
      transfer(w,q,now,-1);notice(w,'refunded',q.reference!,q.fare.flight,now);return;
    }
  }
}
