import { useEffect, useState } from 'preact/hooks';
import { ArrowLeftRight, BellPlus, CalendarDays, CalendarRange, ChevronsLeft, ChevronsRight, Plane, BriefcaseBusiness, Luggage, SlidersHorizontal } from 'lucide';
import { airports, day, DAY, shift, type PartnerResult, type Plan, type Route, type Fare, type Snapshot } from '@trypora/core/studio';
import { api,Icon,l,city,pretty,locale,ar,money,duration,Modal,problem } from './ui';

export function Search({route,choose,now}:{route:Route;choose:(r:Route)=>void;now:number}) {
  const [r,set]=useState(route);
  useEffect(()=>set(route),[route]);
  const min=day(now),max=day(now+365*DAY);
  const change=(key:'from'|'to',v:string)=>{
    const other=key==='from'?'to':'from';
    set({...r,[key]:v,[other]:v===r[other]?r[key]:r[other]});
  };
  const place=(key:'from'|'to')=><label>{key==='from'?l('From','من'):l('To','إلى')}
    <select value={r[key]} onChange={e=>change(key,e.currentTarget.value)}>
    {airports.map(([code])=><option value={code}>{city(code)} ({code})</option>)}</select></label>;
  return <form class="tp-search tp-box" onSubmit={e=>{e.preventDefault();choose(r)}}>
    <div class="tp-places">{place('from')}<button type="button" aria-label={l('Swap airports','بدّل المطارين')} onClick={()=>set({...r,from:r.to,to:r.from})} class="tp-icon"><Icon icon={ArrowLeftRight}/></button>{place('to')}</div>
    <div class="tp-dates">
      <label>{l('Departure','المغادرة')}<input required type="date" value={r.date} min={min} max={max} onInput={e=>{const d=e.currentTarget.value;set({...r,date:d,back:r.back&&r.back>d?r.back:undefined})}}/></label>
      <label>{l('Return','العودة')}{r.back?<input type="date" required min={r.date?shift(r.date,1):min} max={max} value={r.back} onInput={e=>set({...r,back:e.currentTarget.value||undefined})}/>:
       <button class="tp-add" disabled={!r.date||r.date>=max} type="button" onClick={()=>set({...r,back:shift(r.date,7)>max?max:shift(r.date,7)})}>{l('+ Add return','+ أضف عودة')}</button>}
      </label>
    </div>
    <div class="tp-passengers"><label>{l('Travelers','المسافرون')}<select value={r.pax} onChange={e=>set({...r,pax:+e.currentTarget.value})}>
      {[1,2,3,4,5,6].map(n=><option value={n}>{n} {n===1?l('adult','بالغ'):l('adults','بالغين')}</option>)}
    </select></label>
    <label>{l('Cabin','المقصورة')}<select value={r.cabin} onChange={e=>set({...r,cabin:e.currentTarget.value as Route['cabin']})}>
      <option value="economy">{l('Economy','اقتصادية')}</option><option value="business">{l('Business','الأعمال')}</option>
    </select></label></div>
    <button class="tp-primary">{l('Search flights','بحث')}</button>
    {r.back&&<button type="button" class="tp-link tp-oneway" onClick={()=>set({...r,back:undefined})}>{l('Remove return','إلغاء العودة')}</button>}
  </form>
}
export function Calendar({plan,choose,now}:{plan:Plan;choose:(r:Route)=>void;now:number}) {
  const [full,setFull]=useState(false);
  const r=plan.route,index=plan.dates.findIndex(f=>f.date===r.date);
  const start=Math.max(0,Math.min(index-3,plan.dates.length-7));
  const dates=full?plan.dates:plan.dates.slice(start,start+7);
  const min=Math.min(...dates.map(d=>d.amount)),max=Math.max(...dates.map(d=>d.amount));
  const step=(n:number)=>{
    const date=shift(r.date,n), end=r.back||day(now+366*DAY);
    return <button class="tp-icon" disabled={date<day(now)||date>=end||date>day(now+365*DAY)}
      aria-label={n<0?l('Previous week','الأسبوع الماضي'):l('Next week','الأسبوع التالي')}
      onClick={()=>choose({...r,date})}><Icon icon={(n<0)!==ar?ChevronsLeft:ChevronsRight}/></button>;
  };
  return <section class="tp-box tp-cal">
    <div class="tp-head"><h2><Icon icon={CalendarRange}/>{l('Flexible dates','تواريخ مرنة')}</h2>
      <div class="tp-row">{step(-7)}<button class="tp-link" aria-expanded={full} onClick={()=>setFull(!full)}>{full?l('Show week','عرض الأسبوع'):l('More dates','تواريخ أكثر')}</button>{step(7)}</div></div>
    <div class={'tp-dategrid'+(full?' tp-all':'')}>
    {dates.map(({date,amount})=><button key={date} aria-pressed={r.date===date} class={amount===min?'tp-cheap':''} onClick={()=>choose({...r,date})}>
      <span>{pretty(date,true)}</span>
      <i style={{height:Math.round(6+24*(amount-min)/Math.max(1,max-min))+'px'}}/>
      <strong>{(amount/100).toLocaleString(locale)}</strong>
    </button>)}
    </div>
    <div class="tp-fine">{l('Lowest total in SAR per departure date','أقل سعر إجمالي بالريال لكل تاريخ مغادرة')}{r.back?' · '+l('Returning ','العودة ')+pretty(r.back):''}</div>
  </section>
}
export function Partners({plan,enabled}:{plan:Plan;enabled:boolean}) {
  const [entries,set]=useState<PartnerResult[]>(),[busy,setBusy]=useState(false),[error,fail]=useState('');
  async function request(){
    setBusy(true);fail('');
    try{set(await api<PartnerResult[]>('partners',plan.route));}catch(e){fail(problem(e))}finally{setBusy(false)}
  }
  return <section class="tp-box"><h3>{l('Partner test inventory','مخزون الشركاء التجريبي')}</h3>
    <p class="tp-muted">{enabled?l('Read-only supplier search. Prices stay in the supplier’s currency.','بحث الشركاء للعرض فقط. الأسعار بعملة المورد.'):
      l('Duffel and LiteAPI are disconnected. The three sample suppliers above work without keys.','خدمتا Duffel وLiteAPI غير متصلتين. الموردون التجريبيون يعملون دون مفاتيح.')}</p>
    {enabled&&<button class="tp-outline" onClick={request} disabled={busy}>{busy?l('Searching…','جارٍ البحث…'):l('Check test suppliers','تحقق من الموردين')}</button>}
    {entries?.map(p=><div><h4>{p.name} · {p.state}</h4>{p.offers.map(o=><div class="tp-head"><span>{o.name} · {o.depart?.replace('T',' ')}</span><b>{o.currency} {o.amount}</b></div>)}</div>)}
    {error&&<p role="alert">{error}</p>}
  </section>
}
function Time({fare,route,back=false}:{fare:Fare;route:Route;back?:boolean}) {
  const leg=back?fare.inbound!:fare;
  return <div class="tp-schedule" dir="ltr">
    <div><strong>{leg.dep}</strong><small>{back?route.to:route.from}</small></div>
    <div class="tp-flightline"><small>{duration(leg.duration)}</small><div><Icon icon={Plane} size={15}/></div>
      <small>{fare.stops?l('1 stop','توقف واحد'):l('Nonstop','مباشر')}</small></div>
    <div><strong>{leg.arr}{!!leg.nextDay&&<sup>{leg.nextDay>0?'+':''}{leg.nextDay}</sup>}</strong><small>{back?route.from:route.to}</small></div>
  </div>;
}
type Props={plan:Plan;snap:Snapshot;choose:(r:Route)=>void;openFare:(f:Fare,agent:boolean)=>void;watch:()=>void;agent:boolean;setAgent:(a:boolean)=>void};
export function Comparison({plan,snap,choose,openFare,watch,agent,setAgent}:Props) {
  const [direct,nonstop]=useState(false),[sort,order]=useState('price'),[bag,luggage]=useState(false);
  const [open,show]=useState(''),[compare,select]=useState<string[]>([]),[compareOpen,toggle]=useState(false);
  const fares=plan.fares.filter(f=>(!direct||!f.stops)&&(!bag||f.kg>=23)).sort((a,b)=>sort==='time'?a.duration-b.duration||a.amount-b.amount:a.amount-b.amount);
  const group=[...new Set(fares.map(f=>f.flight))];
  const selected=plan.fares.filter(f=>compare.includes(f.id));
  const action=(o:Fare)=><button class="tp-primary" onClick={()=>{toggle(false);openFare(o,agent)}}>{agent?l('Agent quote','عرض وكيل'):l('Choose','اختر')}</button>;
  return <>
    <Calendar plan={plan} now={snap.now} choose={choose}/>
    <div class="tp-head tp-break">
      <div><h2>{city(plan.route.from)} – {city(plan.route.to)}</h2>
      <small>{pretty(plan.route.date,true)} · {plan.route.pax} {l('traveling','مسافر')} · {fares.length} {l('sample fares','أسعار تجريبية')}</small></div>
      <button class="tp-outline" onClick={watch}><Icon icon={BellPlus}/>{l('Track price','تتبع السعر')}</button>
    </div>
    <div class="tp-row tp-controls">
      <button class="tp-pill" aria-pressed={direct} onClick={()=>nonstop(!direct)}>{l('Nonstop','مباشر')}</button>
      <button class="tp-pill" aria-pressed={bag} onClick={()=>luggage(!bag)}><Icon icon={Luggage}/>{l('Checked bag','حقيبة مشحونة')}</button>
      {snap.state.agency&&<button class="tp-pill" aria-pressed={agent} onClick={()=>setAgent(!agent)}><Icon icon={BriefcaseBusiness}/>{l('Agent pricing','أسعار الوكيل')}</button>}
      <label class="tp-sort"><Icon icon={SlidersHorizontal}/><select aria-label={l('Sort','ترتيب')} value={sort} onChange={e=>order(e.currentTarget.value)}><option value="price">{l('Lowest price','أقل سعر')}</option><option value="time">{l('Shortest flight','أقصر مدة')}</option></select></label>
    </div>
    {group.map((key,i)=>{
      const groupFares=fares.filter(f=>f.flight===key),f=groupFares[0],expanded=(open||group[0])===key;
      return <article class="tp-box tp-flight" key={key}>
        <div class="tp-topline"><div class="tp-company"><div class={'tp-bird tp-bird-'+f.id[1]}><Icon icon={Plane} size={25}/></div>
          <div><h3>{f.carrier}</h3><small>{f.flight}{f.inbound?' / '+f.inbound.flight:''}</small></div></div>
          <div><Time route={plan.route} fare={f}/>{f.inbound&&<Time route={plan.route} fare={f} back/>}</div>
          <div class="tp-low"><small>{agent?l('Net from','صافي من'):l('Total from','الإجمالي من')}</small><strong>{money(f.amount)}</strong>
          <button class="tp-link" aria-expanded={expanded} onClick={()=>show(expanded?'none':key)}>
            {expanded?l('Hide suppliers','إخفاء الموردين'):groupFares.length+l(' suppliers',' موردين')}</button></div>
        </div>
        {expanded&&<div class="tp-vendors">{groupFares.map(o=><div class="tp-vendor" key={o.id}>
          <label><input type="checkbox" checked={compare.includes(o.id)} disabled={compare.length>=3&&!compare.includes(o.id)}
            aria-label={l('Compare ','مقارنة ')+o.provider+' '+o.flight}
            onChange={()=>select(compare.includes(o.id)?compare.filter(id=>id!==o.id):[...compare,o.id])}/>
            <span><b>{o.provider}</b><small>{o.kg} kg · {o.flexible?l('Flexible','مرن'):l('Standard','عادي')}</small></span></label>
          <strong>{money(o.amount)}</strong>{action(o)}
        </div>)}<small>{l('Select 2 or 3 fares to compare side by side.','اختر عرضين أو ثلاثة للمقارنة.')}</small></div>}
      </article>;
    })}
    {compare.length>0&&<div class="tp-comparebar"><button class="tp-link" onClick={()=>select([])}>{l('Clear','مسح')}</button><button class="tp-primary" disabled={compare.length<2} onClick={()=>toggle(true)}>{l('Compare','قارن')} ({compare.length}/3)</button></div>}
    {compareOpen&&<Modal title={l('Compare fares','مقارنة الأسعار')} close={()=>toggle(false)} wide>
      <div class="tp-scroll"><table><thead><tr><th>{l('Supplier','المورد')}</th>{selected.map(o=><th>{o.provider}</th>)}</tr></thead>
        <tbody>{[l('Flight','الرحلة'),l('Departure','المغادرة'),l('Duration','المدة'),l('Baggage','الأمتعة'),l('Flexible','مرن'),l('Total','الإجمالي')].map((row,i)=>
          <tr><th>{row}</th>{selected.map(o=><td>{[o.flight,o.dep,duration(o.duration),o.kg+' kg',o.flexible?l('Yes','نعم'):l('No','لا'),money(o.amount)][i]}</td>)}</tr>)}
          <tr><td/>{selected.map(o=><td>{action(o)}</td>)}</tr></tbody></table></div></Modal>}
    <Partners plan={plan} enabled={snap.partners}/>
  </>;
}
