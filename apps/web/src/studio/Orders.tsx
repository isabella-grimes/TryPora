import { useState } from 'preact/hooks';
import { BadgeCheck, BriefcaseBusiness, CreditCard, Gift, Printer, Tickets } from 'lucide';
import { type Quote, type Fare, type Route, type Snapshot, type Scenario } from '@trypora/core/studio';
import { l,Icon,money,routeText,stamp,stageName,problem,Modal,type Act,type ShowQuote } from './ui';

export interface Selection{fare:Fare;route:Route;agent:boolean}
type Common={act:Act;snap:Snapshot;showQuote:ShowQuote;plan:()=>void};
type DialogProps=Common&{selection?:Selection;quote?:Quote;close:()=>void;trips:()=>void};
export function Checkout({selection,quote:q,snap,act,showQuote,close,trips,plan}:DialogProps) {
  const [redeem,points]=useState(0),[markup,margin]=useState(8),[busy,wait]=useState(false);
  const [scenario,pick]=useState<Scenario>('approve'),[error,fail]=useState(''),[confirm,ask]=useState(false);
  const [id]=useState(()=>crypto.randomUUID());
  const item=q||selection!;
  const {agent,fare,route}=item;
  const maxPoints=Math.min(Math.max(0,snap.state.points),Math.floor(fare.amount/20));
  const gross=q?.total??(agent?Math.round(fare.amount*(100+markup)/100):fare.amount-redeem*10);
  async function submit(refund=false) {
    if(busy)return;
    wait(true);fail('');
    try{
      const updated=await act(q?refund?{action:'refund',id:q.id}:{action:'pay',id:q.id,scenario:agent?'credit':scenario}:
        {action:'quote',id,route,fare:fare.id,expected:fare.amount,agent,markup:agent?markup:0,redeem:agent?0:redeem});
      const found=updated.state.quotes.find(x=>x.id===(q?.id||id));
      if(found)showQuote(found);
    }catch(e){fail(problem(e))}finally{wait(false);ask(false)}
  }
  return <Modal title={agent?l('Agency quotation','عرض وكالة'):l('Sandbox checkout','الدفع التجريبي')} close={close}>
    <div class="tp-ticket">
      <div class="tp-head"><strong>TryPora</strong><span>{l('Sample · no travel value','تجريبي · غير صالح للسفر')}</span></div>
      <h2>{route.from} – {route.to}</h2><p>{routeText(route)}</p>
      <p>{fare.flight} · {fare.carrier} · {fare.dep} – {fare.arr} · {fare.kg} kg</p>
      {fare.inbound&&<p>{fare.inbound.flight} · {fare.inbound.dep} – {fare.inbound.arr}</p>}
      <p>{route.cabin==='business'?l('Business','الأعمال'):l('Economy','اقتصادية')} · {fare.provider}</p>
      {q&&<p><b>{q.reference||'Q-'+q.id.slice(0,8).toUpperCase()} · {stageName(q.stage)}</b></p>}
      {q?.stage==='held'&&<p>{l('Valid until ','صالح حتى ')}{stamp(q.expires)}</p>}
      <div class="tp-head"><strong>{l('Total','الإجمالي')}</strong><b class="tp-amount">{money(gross)}</b></div>
    </div>
    <div class="tp-noprint tp-stack">
      {!q&&agent&&<label>{l('Markup % · maximum 30','هامش الربح ٪ · الحد الأعلى 30')}<input type="number" min="0" max="30" step="1" value={markup} onInput={e=>margin(e.currentTarget.valueAsNumber)}/></label>}
      {agent?<div class="tp-head"><div>{l('Net','الصافي')} · <b>{money(fare.amount)}</b></div><div>{l('Margin','الهامش')} · <b>{money(gross-fare.amount)}</b></div></div>:
      !q?<div><label>{l('Redeem points','استبدال النقاط')} · {maxPoints} {l('available for this fare','متاح لهذا السعر')}
        <input type="range" min={0} max={maxPoints} step="1" value={redeem} onInput={e=>points(+e.currentTarget.value)}/></label>
        <div class="tp-head"><span>{redeem} {l('points','نقطة')}</span><b>− {money(redeem*10)}</b></div></div>:
      <p>{l('Points used','النقاط المستخدمة')} · {q.redeemed} / {l('Points earned','النقاط المكتسبة')} · {q.earned}</p>}
      {q&&<div class="tp-eventlist">{q.events.map(e=><span><Icon icon={BadgeCheck} size={16}/>{stageName(e.step)}</span>)}</div>}
      {q?.stage==='held'&&!agent&&<label>{l('Test payment outcome','نتيجة الدفع التجريبي')}
        <select value={scenario} onChange={e=>pick(e.currentTarget.value as Scenario)}>
          <option value="approve">{l('Approve payment and issue test ticket','نجاح الدفع وإصدار تذكرة تجريبية')}</option>
          <option value="decline">{l('Card declined','رفض البطاقة')}</option>
          <option value="sold-out">{l('Seat unavailable after authorization','نفاد المقاعد بعد التفويض')}</option>
        </select></label>}
      <small>{l('Simulation only. No passenger details, real charges or supplier orders.','محاكاة فقط. لا بيانات مسافرين أو مدفوعات حقيقية أو طلبات للموردين.')}</small>
      {error&&<p role="alert">{error}</p>}
      {!q?<button disabled={busy||(agent&&(!Number.isInteger(markup)||markup<0||markup>30))} class="tp-primary" onClick={()=>submit()}>{l('Hold price for 15 minutes','تثبيت السعر 15 دقيقة')}</button>:
        q.stage==='held'?<button class="tp-primary" onClick={()=>submit()} disabled={busy}><Icon icon={CreditCard}/>{agent?l('Issue with agency credit','إصدار برصيد الوكالة'):l('Run test payment','تجربة الدفع')}</button>:
        <button class="tp-primary" onClick={trips}>{l('View bookings','عرض الحجوزات')}</button>}
      {q?.stage==='confirmed'&&(confirm?<div class="tp-row"><button disabled={busy} class="tp-outline" onClick={()=>submit(true)}>{l('Confirm test refund','تأكيد الاسترداد التجريبي')}</button><button class="tp-link" onClick={()=>ask(false)}>{l('Keep booking','إبقاء الحجز')}</button></div>:
        <button class="tp-link" onClick={()=>ask(true)}>{l('Cancel and refund','الإلغاء والاسترداد')}</button>)}
      {q&&<div class="tp-head"><button class="tp-link" onClick={plan}>{l('Search again','بحث جديد')}</button>
        <button class="tp-link" onClick={()=>window.print()}><Icon icon={Printer}/>{agent?l('Print client quote','طباعة عرض العميل'):l('Print summary','طباعة الملخص')}</button></div>}
    </div>
  </Modal>
}

function OrderList({orders,showQuote}:{orders:Quote[];showQuote:ShowQuote}){
  return <div>{orders.map(q=><article key={q.id} class="tp-item tp-head">
    <div><strong>{routeText(q.route)}</strong><small>{q.fare.carrier} · {q.reference||'Q-'+q.id.slice(0,8).toUpperCase()}</small>
      <span class="tp-tag">{stageName(q.stage)}</span>{q.stage==='held'&&<small>{l('Ends ','ينتهي ')+stamp(q.expires)}</small>}</div>
    <div><b>{money(q.total)}</b><button class="tp-outline" onClick={()=>showQuote(q)}>{q.stage==='held'?l('Continue','متابعة'):l('Details','التفاصيل')}</button></div></article>)}</div>;
}
export function Trips({snap,showQuote,plan}:Pick<Common,'snap'|'showQuote'|'plan'>) {
  const orders=snap.state.quotes.filter(q=>!q.agent);
  return <section class="tp-box"><div class="tp-head"><h2><Icon icon={Tickets}/>{l('My test bookings','حجوزاتي التجريبية')}</h2>
    <button class="tp-primary" onClick={plan}>{l('Plan a trip','خطط لرحلة')}</button></div>
    {!orders.length&&<p class="tp-muted">{l('Choose a fare and hold it to start your first simulated booking.','اختر سعراً وثبته لبدء حجز تجريبي.')}</p>}
    <OrderList orders={orders} showQuote={showQuote}/></section>
}
export function Rewards({snap,plan}:Pick<Common,'snap'|'plan'>) {
  const {points,ledger}=snap.state;
  return <div class="tp-two">
    <section class="tp-box"><h2><Icon icon={Gift}/>{l('Your points','نقاطك')}</h2>
      <div class="tp-ticket"><p>TryPora Rewards</p><h2>{points.toLocaleString()} {l('points','نقطة')}</h2>
        {money(Math.max(0,points)*10)} {l('available for test flights','متاح للرحلات التجريبية')}</div>
      <p>{l('Earn one point per riyal paid. Redeem 10 points for SAR 1, up to half the fare. Refunds reverse earned and redeemed points.','اكسب نقطة لكل ريال. استبدل 10 نقاط بريال واحد حتى نصف السعر. الاسترداد يعكس النقاط المكتسبة والمستخدمة.')}</p>
      <button class="tp-primary" onClick={plan}>{l('Use points on a flight','استخدم النقاط لرحلة')}</button></section>
    <aside class="tp-box"><h2>{l('Points history','سجل النقاط')}</h2>
      {ledger.filter(x=>x.points!==0).map(x=><div class="tp-item tp-head"><div><strong>{x.reason==='welcome'?l('Welcome bonus','مكافأة ترحيبية'):x.reason==='booking'?l('Test flight','رحلة تجريبية'):l('Refund','استرداد')}</strong><small>{stamp(x.at)}</small></div><b>{x.points>0?'+':''}{x.points}</b></div>)}</aside></div>
}
export function Agency({snap,act,plan,showQuote}:Common) {
  const {agency,credit,quotes,ledger}=snap.state,orders=quotes.filter(x=>x.agent);
  const issued=orders.filter(x=>x.stage==='confirmed');
  const [error,fail]=useState('');
  if(!agency)return <section class="tp-box"><h2><Icon icon={BriefcaseBusiness}/>{l('Agency sandbox','وكالة تجريبية')}</h2>
    <p>{l('Create your own practice agency with SAR 25,000 in simulated credit. Quote a client, apply a markup and test issuing tickets.','أنشئ وكالة تجريبية برصيد افتراضي 25,000 ريال. قدّم عرض سعر وأضف هامشاً وجرّب إصدار التذاكر.')}</p>
    <button class="tp-primary" onClick={()=>act({action:'agency'}).catch(e=>fail(problem(e)))}>{l('Activate practice agency','تفعيل الوكالة التجريبية')}</button>{error&&<p role="alert">{error}</p>}</section>;
  return <div class="tp-stack">
    <div class="tp-box"><div class="tp-head"><h2><Icon icon={BriefcaseBusiness}/>{l('Agent desk','مكتب الوكيل')}</h2>
      <button class="tp-primary" onClick={plan}>{l('New client quote','عرض سعر جديد')}</button></div>
      <div class="tp-kpis">{[[l('Test credit','الرصيد التجريبي'),money(credit)],[l('Issued','الصادر'),issued.length],
        [l('Net sales','صافي المبيعات'),money(issued.reduce((n,q)=>n+q.fare.amount,0))],[l('Margin','الهامش'),money(issued.reduce((n,q)=>n+q.total-q.fare.amount,0))]].map(([title,value])=><div><small>{title}</small><strong>{value}</strong></div>)}</div>
      <small>{l('Agency credit is charged at net fare. Printed quotations only show the client total.','يُخصم صافي السعر من رصيد الوكالة. يظهر إجمالي العميل فقط في العرض المطبوع.')}</small>
    </div>
    <div class="tp-two"><section class="tp-box"><h2>{l('Client quotes','عروض العملاء')}</h2>
      {orders.length?<OrderList orders={orders} showQuote={showQuote}/>:<p>{l('Your held quotes and issued tickets will appear here.','ستظهر هنا العروض والتذاكر الصادرة.')}</p>}</section>
      <aside class="tp-box"><h2>{l('Credit history','سجل الرصيد')}</h2>{ledger.filter(x=>x.credit).map(x=><div class="tp-head tp-item"><div>{x.reason==='welcome'?l('Starting credit','رصيد البداية'):x.quote.slice(0,8)}<small>{stamp(x.at)}</small></div><b>{money(x.credit)}</b></div>)}</aside></div>
  </div>;
}
