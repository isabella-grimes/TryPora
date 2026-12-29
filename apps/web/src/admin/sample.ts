/** Fictional, read-only records. This module is imported only in the sandbox build. */
import { DAY, dateKey, total, type Point, type CurrencySales } from './dashboard-data';
import type { Overview } from './Dashboard';

const guests=[
  'Sara Mansour','Zain Ahmed','Noor Faisal','Idris Khan','Layla Hassan','Omar Nazir',
  'Alicia Chen','Aisha Rahman','Aria Malik','Bilal Karim','Ryan Carter','Hana Ali',
];
const catalog = {
  flights:['Jeddah → Dubai','Riyadh → London','Doha → Istanbul','Jeddah → Cairo'],
  hotels:['Palm Court, Dubai','Olive Inn, Istanbul','Pearl Bay, Doha'],
  tours:['Old Jeddah walk','Desert safari, Dubai','AlUla day trip'],
};
const fares = [
  2140,2530,3520,3110,2180,2910,3900,3420,3100,3880,4930,4320,3600,3950,4550,
  3270,2720,3130,4090,4580,4420,3490,3800,4680,5530,4620,3910,4320,4860,5240,
  2900,3610,4150,3860,3120,4210,5320,5160,3930,4370,5610,6760,5930,4570,5200,
  5840,5100,4340,5210,6510,6880,5780,5430,6390,7510,7270,6040,6390,7420,8280,
];
const at=Date.now();
const trend:Point[]=fares.map((fare,i)=>{
  const count=Math.round(fare/610+1.6*Math.sin(i*.94)+1);
  const flights=Math.round(count*(.53+.07*Math.cos(i)));
  const hotels=Math.round(count*.3);
  return {count,flights,hotels,tours:count-flights-hotels,sales:fare*100,margin:Math.round(fare*(12+Math.sin(i*.8)*2+i*.035))};
});
const pair=(rows:Point[]):[number,number]=>[total(rows).count,total(rows).sales];
const sales:CurrencySales={
  currency:'SAR',trend,today:pair(trend.slice(-1)),yesterday:pair(trend.slice(-2,-1)),
  week:pair(trend.slice(-7)),weekBefore:pair(trend.slice(-14,-7)),month:pair(trend.slice(-30)),monthBefore:pair(trend.slice(-60,-30)),
  margin:total(trend.slice(-30)).margin,refunded:0,days:trend.slice(-30).map(p=>p.sales),counts:trend.slice(-30).map(p=>p.count)
};
const contacts=guests.map((name,i)=>({
  name,id:'guest'+i,email:'traveller'+(i+1)+'@example.invalid',city:['Jeddah','Dubai','Riyadh','Doha'][i%4],
  phone:null,source:'booking',language:'en',tags:[i%3?'Leisure':'Business'],open_deals:0,deals:0,marketing_consent:false,
  created_at:at-(i*5+1)*DAY,last_activity_at:at-i*120000
}));

/** All lists and charts use the same daily sums down to the last minor unit. */
export const bookings=trend.slice().reverse().flatMap((p,day)=>{
  const list=(['flights','hotels','tours'] as const).flatMap(k=>Array<typeof k>(p[k]).fill(k));
  const types=[...new Set(list)].map(k=>list.splice(list.indexOf(k),1)[0]).concat(list);
  if(!day) types.splice(2,0,'tours','flights','hotels');
  const start=Math.floor(at/DAY)*DAY-day*DAY;
  let left=p.count,remaining=p.sales,margin=p.margin;
  return types.map((category,i)=>{
    const guest=contacts[(day*3+i)%contacts.length];
    const id=8731-day*30-i;
    const status=day||![2,3,4].includes(i)?'confirmed':i===3?'awaiting_payment':'requested';
    const sell_minor=status!=='confirmed'? [31200,89200,74500][i-2]:left===1?remaining:Math.round(remaining/left/100*(1+.28*Math.cos(i+day)))*100;
    const gross=left===1?margin:Math.round(margin*sell_minor/remaining);
    if(status==='confirmed'){remaining-=sell_minor;margin-=gross;left--;}
    return {
      id:'sample'+id,ref:'TP-'+id,category,status,pay_mode:'card',test_mode:true,contact_id:guest.id,
      lead_name:guest.name,email:guest.email,summary:catalog[category][(day+Math.floor(i/3))%catalog[category].length],
      currency:'SAR',sell_minor,supplier_minor:sell_minor-gross,
      created_at:start+Math.floor((day?DAY:at-start)*(1-(i+1)/(types.length+1)))
    };
  });
});
const modes={live:0,test:bookings.length};
const todo:Overview['todo']=[{id:'requests',label:'Booking requests',n:2,href:'/bookings?mode=test&status=requested',level:'info'}];
const week=total(trend.slice(-7));
export function overview(now:number):Overview {
  return {
    at:now,mode:'test',modes,system:{state:'ok',parts:[
      {id:'preview',label:'TryPora sandbox',state:'ok',text:'Fictional data only'},
      {id:'stripe',label:'Payments',state:'off',text:'Disabled in preview'},
      {id:'suppliers',label:'Suppliers',state:'off',text:'External calls disabled'}
    ]},
    lights:{from:now-DAY,step:900000,states:'o'.repeat(96),day:1,month:1,since:now-30*DAY},
    sales:[sales],todo,bookings:bookings.slice(0,6),
    traffic:{visitors:[148,127],searches:[74,62],noResults:0,searchMs:740,
      hours:[0,1,0,2,1,5,8,12,14,20,28,32,20,18,15,11,15,12,11,10,7,5,3,2],firstHour:now-DAY,
      week:{visitors:920,searches:414,started:week.count+22,confirmed:week.count}},
    errors:{open:0,today:0,website:0,latest:[],hours:Array(24).fill(0)},
    suppliers:['Duffel','LiteAPI','Viator'].map((name,i)=>({
      id:name.toLowerCase(),name,category:['flights','hotels','tours'][i],href:'/suppliers',
      state:'off',message:'Disabled in preview',checked:null,calls:0,errors:0,ms:null,slow:0
    })),activity:[]
  };
}

export function sample(path:string) {
  const [endpoint,query]=path.split('?');
  const params=new URLSearchParams(query);
  const q=params.get('q')?.trim().toLowerCase()||'';
  const from=params.get('from')||dateKey(at-59*DAY),to=params.get('to')||dateKey(at);
  const within=(date:string)=>from<=date&&date<=to;
  const hits=contacts.filter(c=>[c.name,c.city,c.email].join(' ').toLowerCase().includes(q));
  const records=()=>bookings.filter(b=>within(dateKey(b.created_at))&&[b.lead_name,b.ref,b.email,b.summary].join(' ').toLowerCase().includes(q));
  const days=()=>trend.map((p,i)=>({...p,day:dateKey(at-(59-i)*DAY),currency:'SAR'})).filter(p=>within(p.day));
  switch(endpoint){
    case '/me': return {user:{id:'demo-viewer',name:'Demo Viewer',email:'preview@example.invalid',role:'viewer'},twoStep:{on:true,on_at:at,recovery_left:0,required:false},csrfToken:''};
    case '/overview': return overview(Date.now());
    case '/overview/light': return {state:'ok',parts:[],mode:'test',todo,errors:0};
    case '/find': return {bookings:records().slice(0,4),contacts:hits.slice(0,4)};
    case '/sales/modes': return modes;
    case '/bookings': {
      const all=records();
      const status=params.get('status');
      const counts:Record<string,number>={};
      for(const b of all) counts[b.status]=(counts[b.status]??0)+1;
      const rows=all.filter(b=>!status||b.status===status);
      const start=(Number(params.get('page')||1)-1)*25;
      return {bookings:rows.slice(start,start+25),counts,more:rows.length>start+25,other_requests:0};
    }
    case '/crm': return {contacts:contacts.length,newContacts:contacts.filter(c=>c.created_at>=at-30*DAY).length,
      stages:{new:0,contacted:0,quoted:0,won:0,lost:0},won30:[],owners:[],tasks:[],today:dateKey(at)};
    case '/crm/contacts': return {contacts:hits.filter(c=>!params.get('tag')||c.tags.includes(params.get('tag')!)),more:false,tags:['Business','Leisure']};
    case '/crm/deals': return {deals:[]};
    case '/sales/summary': {
      const daily=days(),sum=total(daily);
      const salesBy=(key:'flights'|'hotels')=>catalog[key].map(name=>{
        const group=records().filter(r=>r.status==='confirmed'&&r.summary===name);
        return {route:name,hotel:name,currency:'SAR',bookings:group.length,sales:group.reduce((n,r)=>n+r.sell_minor,0),margin:group.reduce((n,r)=>n+r.sell_minor-r.supplier_minor,0)};
      }).filter(g=>g.bookings).sort((a,b)=>b.bookings-a.bookings);
      const checkouts=records().length;
      return {totals:sum.count?[{currency:'SAR',sales:sum.sales,bookings:sum.count,passengers:sum.count,margin:sum.margin,vat:0,fees:null}]:[],
        refunds:[],range:{from,to},daily,routes:salesBy('flights'),hotels:salesBy('hotels'),airlines:[],suppliers:[],statuses:[],
        checkouts,conversion:checkouts?sum.count/checkouts:null};
    }
    case '/connectors': return {connectors:[]};
    case '/analytics': {
      const route=params.get('route');
      const list=days().map(p=>{
        const conversions=route?0:p.count;
        return {date:p.day,searches:conversions*6,clicks:conversions*2,conversions,commission:0};
      });
      const conversions=list.reduce((n,p)=>n+p.conversions,0);
      return {days:list,totals:{conversions,clicks:conversions*2,searches:conversions*6,ctr:conversions?1/3:0,commission:0,
        confirmedCommission:0,failedRedirects:0},connectors:[],routes:[],note:'Fictional traffic for the sandbox. Partner reporting is disconnected.'};
    }
    case '/invoices': return {invoices:[]};
    default: {
      if(endpoint.startsWith('/crm/contacts/')){
        const contact=contacts.find(c=>endpoint==='/crm/contacts/'+c.id);
        if(contact)return {contact,activities:[],deals:[],visits:[]};
      }
      return null;
    }
  }
}
