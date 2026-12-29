import { useState } from 'preact/hooks';
import { Bell, BellPlus, Plane, Radio, Trash2, TrendingDown } from 'lucide';
import { day, DAY, type Snapshot, type Route, type Plan } from '@trypora/core/studio';
import { type Act, Icon, l, Modal, money, noteText, pretty, problem, routeText, stageName, stamp } from './ui';

export function Watch({plan,act,close,done}:{plan:Plan;act:Act;close:()=>void;done:()=>void}) {
  const price=plan.fares[0].amount;
  const [target,set]=useState(Math.round(price*.9/100)),[error,fail]=useState(''),[busy,wait]=useState(false);
  return <Modal title={l('Set a price alert','تعيين تنبيه سعر')} close={close}>
    <p>{routeText(plan.route)}</p><p>{l('Lowest total now','أقل سعر حالي')} · <b>{money(price)}</b></p>
    <form class="tp-stack" onSubmit={async e=>{e.preventDefault();wait(true);try{await act({action:'watch',route:plan.route,target:target*100});done()}catch(err){fail(problem(err))}finally{wait(false)}}}>
      <label>{l('Notify me at or below this total (SAR)','نبّهني عند هذا السعر أو أقل (ريال)')}<input type="number" min="1" max="1000000" step="1" required value={target} onInput={e=>set(+e.currentTarget.value)}/></label>
      <small>{l('This watches all sample fares for these dates and travelers, including flights with stops.','يراقب جميع أسعار التجربة لنفس التواريخ والمسافرين بما فيها رحلات التوقف.')}</small>
      {error&&<p role="alert">{error}</p>}
      <button class="tp-primary" disabled={busy}><Icon icon={BellPlus}/>{l('Save price alert','احفظ التنبيه')}</button>
    </form>
  </Modal>
}
type Props={snap:Snapshot;act:Act;choose:(r:Route)=>void; watch:()=>void;back:()=>void;busy:boolean};
export function Alerts({snap,act,choose,watch,back,busy}:Props){
  const {alerts,tracks,notices,saleUntil}=snap.state;
  const [flight,number]=useState(''),[date,setDate]=useState(day(snap.now)),[info,setInfo]=useState('');
  const run=(op:Parameters<Act>[0])=>act(op).catch(()=>{});
  async function enable(){
    try{
      if(!('Notification' in window)||!('serviceWorker' in navigator))throw Error();
      const permission=await Notification.requestPermission();
      setInfo(permission==='granted'?l('Device notifications enabled while the studio is open.','تم تفعيل التنبيهات أثناء فتح الصفحة.'):l('Device notifications are off. Updates still appear here.','التنبيهات متوقفة وستظهر التحديثات هنا.'));
    }catch{setInfo(l('Notifications are unavailable on this device. Updates appear here.','تنبيهات الجهاز غير متاحة. ستظهر التحديثات هنا.'));}
  }
  return <div class="tp-two"><div class="tp-stack">
    <section class="tp-box">
      <div class="tp-head"><h2><Icon icon={TrendingDown}/>{l('Price alerts','تنبيهات الأسعار')}</h2><button class="tp-outline" onClick={watch}>{l('New alert','تنبيه جديد')}</button></div>
      {alerts.length===0&&<p class="tp-muted">{l('Set a target for your selected trip to track price drops.','حدد سعراً مستهدفاً لمتابعة انخفاض الأسعار.')}</p>}
      {alerts.map(a=><article class="tp-item">
        <div class="tp-head"><strong>{routeText(a.route)}</strong>
          <button class="tp-icon" aria-label={l('Remove alert','حذف التنبيه')} disabled={busy} onClick={()=>run({action:'remove-watch',id:a.id})}><Icon icon={Trash2}/></button></div>
        <div class="tp-head"><b class="tp-amount">{money(a.current)}</b><span>{l('Target','الهدف')} · {money(a.target)}</span></div>
        <div class="tp-history" aria-label={l('Price history','سجل الأسعار')}>{a.history.slice(-9).map(h=><span title={stamp(h.at)}>{money(h.amount)}</span>)}</div>
        {a.route.date<day(snap.now)?<small>{l('Trip date passed','انتهى التاريخ')}</small>:<div class="tp-head">
          <span class="tp-tag">{a.hit?l('Target reached','بلغ السعر المستهدف'):l('Watching','تحت المتابعة')}</span>
          <button class="tp-link" onClick={()=>choose(a.route)}>{l('View fares','عرض الأسعار')}</button></div>}
      </article>)}
      {alerts.length>0&&<button class="tp-outline" disabled={busy||saleUntil>snap.now} onClick={()=>run({action:'sale'})}>
        {saleUntil>snap.now?l('Test sale ends ','ينتهي التخفيض في ')+stamp(saleUntil):l('Simulate a 22% price drop','محاكاة انخفاض 22٪')}</button>}
      <p class="tp-fine">{l('Sample prices refresh every 30 minutes. This page checks for updates every 30 seconds while visible.','تتغير الأسعار التجريبية كل 30 دقيقة. تتحقق الصفحة من التحديثات كل 30 ثانية أثناء العرض.')}</p>
    </section>
    <section class="tp-box"><div class="tp-head"><h2><Icon icon={Radio}/>{l('Flight tracker','متابعة الرحلات')}</h2>
      <button class="tp-outline" disabled={busy} onClick={()=>run({action:'track',live:false,date:day(snap.now),flight:'SIM102'})}>{l('Try sample flight','جرّب رحلة')}</button></div>
      {snap.live?<form class="tp-entry" onSubmit={e=>{e.preventDefault();run({action:'track',live:true,flight:flight.trim().toUpperCase(),date})}}>
        <label>{l('Flight number','رقم الرحلة')}<input value={flight} maxLength={6} onInput={e=>number(e.currentTarget.value)} required placeholder="SV123"/></label>
        <label>{l('Flight date','تاريخ الرحلة')}<input type="date" min={day(snap.now-DAY)} max={day(snap.now+DAY)} value={date} onInput={e=>setDate(e.currentTarget.value)} required/></label>
        <button disabled={busy} class="tp-primary">{l('Track','تتبّع')}</button>
      </form>:<p class="tp-muted">{l('Live provider disconnected. Sample flights advance every two minutes, or step through events manually.','المصدر المباشر غير متصل. تتقدم المحاكاة كل دقيقتين أو يدوياً.')}</p>}
      {tracks.map(({id,movement:m,step,problem:offline})=><article class="tp-item">
        <div class="tp-head"><h3><Icon icon={Plane}/>{m.flight} · {m.from} – {m.to}</h3>
          <button class="tp-icon" disabled={busy} aria-label={l('Stop tracking','إيقاف المتابعة')} onClick={()=>run({action:'untrack',id})}><Icon icon={Trash2}/></button>
        </div>
        <small>{pretty(m.date)} · {m.live?'Aviationstack':l('Simulation','محاكاة')} · {stamp(m.observed)}</small>
        <h3>{stageName(m.status)}</h3>
        <div class="tp-kpis">{[[l('Terminal','الصالة'),m.terminal],[l('Gate','البوابة'),m.gate],[l('Delay','تأخير'),m.delay===null?'':m.delay+l(' min',' د')],[l('Belt','السير'),m.belt]].map(([k,v])=><div><small>{k}</small><strong>{v||'—'}</strong></div>)}</div>
        {offline&&<p role="alert">{l('Update failed. Showing the last known data.','تعذّر التحديث. تظهر آخر البيانات المتاحة.')}</p>}
        {!m.live&&step<4&&<button class="tp-link" disabled={busy} onClick={()=>run({action:'advance',id})}>{l('Next flight event','الحدث التالي')}</button>}
      </article>)}
    </section>
  </div>
  <aside class="tp-box"><div class="tp-head"><h2><Icon icon={Bell}/>{l('Activity','النشاط')}</h2>
    {notices.some(n=>!n.read)&&<button class="tp-link" disabled={busy} onClick={()=>run({action:'read'})}>{l('Mark all read','قراءة الكل')}</button>}</div>
    <button class="tp-link" onClick={enable}>{l('Enable device notifications','تفعيل تنبيهات الجهاز')}</button>
    <small>{info||l('While the studio is open','أثناء فتح الصفحة')}</small>
    {!notices.length&&<p class="tp-muted">{l('Your fare, gate and baggage updates will appear here.','ستظهر هنا تحديثات السعر والبوابة والأمتعة.')}</p>}
    {notices.map(n=><div key={n.id} class={'tp-item'+(n.read?'':' tp-unread')}><strong>{n.title}</strong><p>{noteText(n)}</p><small>{stamp(n.at)}</small></div>)}
  </aside></div>
}
