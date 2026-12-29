import { airport, airports, day, DAY, shift, type Route, type Plan, type Fare } from '@trypora/core/studio';

export class Problem extends Error {
  constructor(public code: string, public status=400){ super(code); }
}
export function requireThat(value:unknown, code='invalid', status=400):asserts value {
  if (!value) throw new Problem(code,status);
}
export function isDate(s:unknown):s is string {
  return typeof s==='string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && Number.isFinite(Date.parse(s)) && day(Date.parse(s))===s;
}
export function checkRoute(r:Route,now:number) {
  requireThat(r && airport(r.from) && airport(r.to) && r.from!==r.to, 'route');
  const today=day(now), end=shift(today,365);
  requireThat(isDate(r.date) && r.date>=today && r.date<=end &&
    (r.back===undefined || (isDate(r.back) && r.back>r.date && r.back<=end)), 'dates');
  requireThat(['business','economy'].includes(r.cabin) && Number.isInteger(r.pax) && r.pax>=1 && r.pax<=6);
  return r;
}
function km(r:Route) {
  const a=airport(r.from)!,b=airport(r.to)!,rad=Math.PI/180;
  const h=Math.sin((b[3]-a[3])*rad/2)**2+Math.cos(a[3]*rad)*Math.cos(b[3]*rad)*Math.sin((b[4]-a[4])*rad/2)**2;
  return Math.round(12742*Math.asin(Math.min(1,Math.sqrt(h))));
}
// Three independent test feeds selling overlapping services. Reprice in whole SAR, store halalas.
const sellers=[
  {name:'Atlas Direct',kg:7,flexible:false,base:0},
  {name:'Dune Travel',kg:23,flexible:false,base:24},
  {name:'Orbit Flex',kg:30,flexible:true,base:55}
];
const carriers=['Gulf Horizon','Aster Air','Coastline'];
const period=30*60000;
function market(r:Route,now:number,saleUntil:number) {
  const distance=km(r), seed=airports.indexOf(airport(r.from)!)*37+airports.indexOf(airport(r.to)!)*113;
  const wave=Math.floor(now/period);
  const part=(d:string)=> {
    const n=Date.parse(d)/DAY;
    return (185+distance*.161+(n*73+seed*19)%161+((n+seed+wave)*29)%67);
  };
  const baseline=(part(r.date)+(r.back?part(r.back)*.87:0))*(r.cabin==='business'?2.45:1);
  return {distance,seed, wave, base:baseline, sale:now < saleUntil ? .78 : 1};
}
function rows(r:Route,now:number,saleUntil:number) {
  const m=market(r,now,saleUntil);
  return carriers.flatMap((carrier,i)=>sellers.map((seller,j)=>{
    const index=Date.parse(r.date)/DAY+m.seed+m.wave+i;
    const unit=m.base*[1,.81,1.07][i]+seller.base+((index*13+j*31)%51);
    const amount=Math.round(unit*m.sale)*100*r.pax;
    return {i,j,carrier,provider:seller.name,kg:seller.kg,flexible:seller.flexible,amount,stops:i===1?1:0,
      duration:Math.round((m.distance/790*60+34+[0,97,15][i])/5)*5,
      flight:'SIM'+(100+(m.seed*7+i*37)%890),id:'S'+i+j};
  })).sort((a,b)=>a.amount-b.amount);
}
export const lowest=(r:Route,now:number,saleUntil:number)=>rows(r,now,saleUntil)[0].amount;
const fmt=new Map<string,Intl.DateTimeFormat>();
function at(ms:number,tz:string) {
  if(!fmt.has(tz))fmt.set(tz,new Intl.DateTimeFormat('sv-SE',{timeZone:tz,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}));
  return fmt.get(tz)!.format(ms);
}
function leg(from:string,to:string,date:string,hour:number,minutes:number,flight:string) {
  const local=Date.parse(date)+hour*3600000+15*60000;
  const offset=Date.parse(at(local,airport(from)![5]).replace(' ','T')+':00Z')-local;
  const arrival=at(local-offset+minutes*60000,airport(to)![5]);
  return {dep:hour.toString().padStart(2,'0')+':15',arr:arrival.slice(-5),nextDay:(Date.parse(arrival.slice(0,10))-Date.parse(date))/DAY,duration:minutes,flight};
}
export function fares(r:Route,now:number,saleUntil:number):Fare[]{
  return rows(r,now,saleUntil).map(({i,j,...o})=>({...o,...leg(r.from,r.to,r.date,[8,13,19][i],o.duration,o.flight),
    ...(r.back?{inbound:leg(r.to,r.from,r.back,[11,15,20][i],o.duration+10,'SIM'+(Number(o.flight.slice(3))+1))}:{})}));
}
export function plan(r:Route,now:number,saleUntil:number):Plan{
  checkRoute(r,now);
  const start=shift(r.date,-14)>day(now)?shift(r.date,-14):day(now);
  const dates=Array.from({length:31},(_,i)=>shift(start,i)).filter(d=>d<=day(now+365*DAY)&&(!r.back||d<r.back))
    .map(date=>({date,amount:lowest({...r,date},now,saleUntil)}));
  const map=airports.filter(a=>a[0]!==r.from).map(([code])=>({code,amount:lowest({...r,to:code},now,saleUntil)}));
  return {route:r,dates,map,distance:km(r),fares:fares(r,now,saleUntil),
    validUntil:Math.min((Math.floor(now/period)+1)*period,saleUntil>now?saleUntil:Infinity)};
}

