import { airports, day, DAY, type Intent, type Route, type Advice } from '@trypora/core/studio';
import { checkRoute, fares, plan, requireThat } from './inventory';

// A small, local nearest-neighbour intent model. TF-IDF on character trigrams handles
// unseen phrasings in both languages. Consequential actions are never model tools.
const corpus:Record<Exclude<Intent,'help'>,string[]> = {
  cheap:['cheap flights','cheapest fare','tickets under a budget','save money','lowest price','best deal','fly to','find flights','أرخص رحلة','سعر التذكرة','رحلة إلى','تذكرة بأقل من','اقتصادية'],
  fast:['quickest flight','fastest option','nonstop flights only','direct flight','no connections','shortest duration','أسرع رحلة','مباشر','بدون توقف','بدون ترانزيت'],
  baggage:['with checked baggage','two suitcases','more luggage','bigger bag','30 kg','checked bags included','with bags','وزن الأمتعة','حقائب','حقيبة','شنط','كيلو'],
  calendar:['when is the cheapest day','flexible dates','fare calendar','which date should I fly','compare days','cheapest date','متى أسافر','أرخص يوم','تواريخ مرنة','تقويم'],
  alerts:['watch price','tell me when price drops','notify me','track fare','price alerts','تنبيه الأسعار','راقب السعر','أخبرني عند انخفاض السعر'],
  status:['flight status','track flight','what gate','is my flight delayed','baggage belt','baggage claim','arrival time','حالة الرحلة','بوابة','تأخير','سير الأمتعة'],
  rewards:['my points balance','redeem rewards','loyalty points','earn miles','نقاطي','المكافآت','استبدال النقاط'],
  agent:['agent credit','agency markup','wholesale fares','quote for client','business portal','رصيد الوكيل','عرض سعر للعميل','وكالة السفر']
};
const normalize=(s:string)=>s.toLowerCase().normalize('NFKD').replace(/\p{Mark}/gu,'').replace(/[٠-٩]/g,c=>String(c.charCodeAt(0)-1632)).trim();
const features=(s:string)=>normalize(s).split(/[^\p{L}\p{N}]+/u).filter(Boolean).flatMap(t=>{
  const w=' '+t+' '; return [t,...Array.from({length:w.length-2},(_,i)=>w.slice(i,i+3))];
});
const training=Object.entries(corpus).flatMap(([label,examples])=>examples.map(example=>({intent:label as Intent,tokens:features(example)})));
const df=new Map<string,number>();
for(const row of training)for(const t of new Set(row.tokens))df.set(t,(df.get(t)||0)+1);
function vector(tokens:string[]) {
  const v=new Map<string,number>();
  for(const t of tokens)v.set(t,(v.get(t)||0)+Math.log(1+training.length/(df.get(t)||1)));
  const norm=Math.hypot(...v.values())||1;
  return new Map(Array.from(v,([k,x])=>[k,x/norm] as const));
}
const index=training.map(row=>({intent:row.intent,v:vector(row.tokens)}));
export function infer(text:string) {
  const query=vector(features(text));
  const ranked=index.map(({intent,v})=>({intent,score:[...v].reduce((n,[k,x])=>n+x*(query.get(k)||0),0)}))
    .sort((a,b)=>b.score-a.score);
  return ranked[0].score>=.31?ranked[0].intent:'help';
}
export function advise(input:string,current:Route,now:number,sale:number):Advice {
  let text=normalize(input);
  const stops=airports.flatMap(([code,en,ar])=>{
    const variants=[code,en,ar,...(code==='MED'?['medina']:code==='DAC'?['داكا']:[])];
    const positions=variants.map(name=>text.search(new RegExp('(?:^|[^\\p{L}])'+normalize(name)+'(?=$|[^\\p{L}])','u'))).filter(n=>n>=0);
    return positions.length?[{code,at:Math.min(...positions)}]:[];
  }).sort((a,b)=>a.at-b.at);
  const route={...current};
  if(stops.length>1){route.from=stops[0].code;route.to=stops[1].code}
  else if(stops.length) { if(/\bfrom\b|من /.test(text)&&!(/\bto\b|الى /.test(text)))route.from=stops[0].code;else route.to=stops[0].code; }
  const dates=text.match(/\d{4}-\d{2}-\d{2}/g);
  if(dates) {route.date=dates[0];route.back=dates[1];}
  else if(/tomorrow|غدا/.test(text))route.date=day(now+DAY);
  else if(/next week|الاسبوع القادم/.test(text))route.date=day(now+7*DAY);
  if(/one[ -]way|ذهاب فقط/.test(text))delete route.back;
  if(/business class|درجة الاعمال/.test(text))route.cabin='business';
  if(/economy|اقتصادي/.test(text))route.cabin='economy';
  const count=text.match(/(?:for |لـ?\s*)?(\d+)\s*(?:travel+ers?|adults?|people|passengers?|مسافر|اشخاص|بالغ)/);
  if(count)route.pax=Number(count[1]);
  checkRoute(route,now);
  const limit=text.match(/(?:under|below|less than|max|budget|اقل من|تحت|حدود)\s*(?:sar|ر.س)?\s*(\d{1,7})/i);
  const budget=limit?Number(limit[1])*100:undefined;
  let intent:Intent=infer(text);
  if(intent==='help'&&(stops.length||budget))intent='cheap';
  if(intent==='calendar'){
    const best=plan(route,now,sale).dates.sort((a,b)=>a.amount-b.amount)[0];
    requireThat(best);route.date=best.date;
  }
  const result:Advice={route,intent,budget};
  if(['cheap','calendar','fast','baggage'].includes(intent)){
    const fareList=fares(route,now,sale).filter(o=>budget===undefined||o.amount<=budget);
    const needBags=intent==='baggage'||/checked bag|luggage|حقائب/.test(text);
    const direct=intent==='fast'||/nonstop|direct flight|بدون توقف/.test(text);
    const minKg=Number(text.match(/(\d+)\s*(?:kg|كيلو)/)?.[1]||23);
    result.pick=fareList.filter(o=>(!direct||!o.stops)&&(!needBags||o.kg>=minKg))
      .sort((a,b)=>intent==='fast'?a.duration-b.duration||a.amount-b.amount:a.amount-b.amount)[0];
    result.noMatch=!result.pick;
  }
  return result;
}
