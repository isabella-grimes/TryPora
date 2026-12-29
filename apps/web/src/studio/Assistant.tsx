import { useState } from 'preact/hooks';
import { MessagesSquare, Send } from 'lucide';
import { type Advice, type Route } from '@trypora/core/studio';
import { api,city,Icon,l,Modal,money,pretty,problem,type Page } from './ui';

export function Assistant({route,choose,go}:{route:Route;choose:(next:Route)=>void;go:(tab:Page)=>void}){
  const [open,setOpen]=useState(false),[text,setText]=useState(''),[pending,setPending]=useState(false);
  const [answer,setAnswer]=useState<Advice>(),[error,setError]=useState(''),[question,setQuestion]=useState('');
  async function ask(q:string) {
    if(!q.trim()||pending)return;
    setPending(true);setError('');setQuestion(q);
    try{setAnswer(await api<Advice>('assistant',{text:q,route:answer?.route||route}));setText('');}
    catch(e){setAnswer(undefined);setError(problem(e));}finally{setPending(false)}
  }
  const options=[l('Cheapest day to Dhaka','أرخص يوم إلى دكا'),l('Direct flights to London','رحلة مباشرة إلى لندن'),l('Dubai with 30 kg baggage','دبي مع 30 كيلو'),l('Track a flight','حالة الرحلة')];
  const target:Page=answer?.intent==='agent'?'agency':answer?.intent==='rewards'?'rewards':
    answer?.intent==='alerts'||answer?.intent==='status'?'alerts':'plan';
  const fare=answer?.pick;
  return <>
    <button class="tp-ask" onClick={()=>setOpen(true)}><Icon icon={MessagesSquare} size={20}/>{l('Ask the travel assistant','اسأل مساعد السفر')}</button>
    {open&&<Modal title={l('Travel assistant','مساعد السفر')} close={()=>setOpen(false)}>
      <p class="tp-muted">{l('A local AI model matches your question to flights, flexible dates and trip tools. Use airport codes or city names.','نموذج محلي يطابق سؤالك بالرحلات والتواريخ المرنة وأدوات السفر. استخدم اسم المدينة أو رمز المطار.')}</p>
      <div class="tp-row">{options.map(q=><button disabled={pending} class="tp-pill" onClick={()=>ask(q)}>{q}</button>)}</div>
      {question&&<p class="tp-question" dir="auto">{question}</p>}
      <div aria-live="polite">
        {pending?<p>{l('Checking options…','جارٍ البحث…')}</p>:error?<p>{error}</p>:answer&&<div class="tp-answer">
          <strong>{city(answer.route.from)} – {city(answer.route.to)} · {pretty(answer.route.date)}</strong>
          <p>{answer.intent==='help'?l('Ask for a cheaper date, a direct flight, baggage, alerts or your points.','اسأل عن أقل سعر أو رحلة مباشرة أو أمتعة أو تنبيهات أو نقاطك.'):
            answer.intent==='rewards'?l('You earn one point per riyal paid. Ten points take one riyal off your next test fare.','تكسب نقطة عن كل ريال. كل عشر نقاط تخصم ريالاً واحداً.'):
            answer.intent==='agent'?l('The agent desk can hold net fares, add a markup and issue a customer quote.','يمكن للوكيل تثبيت السعر وإضافة هامش وإصدار عرض.'):
            answer.intent==='alerts'?l('Set your target price under Alerts and follow changes.','حدد السعر المطلوب في التنبيهات وتابع التغييرات.'):
            answer.intent==='status'?l('Track a sample flight to receive gate, delay and baggage updates.','تتبّع رحلة تجريبية لتلقي تنبيهات البوابة والتأخير والأمتعة.'):
            fare?(answer.intent==='calendar'?l('Lowest day in the current date window. ','أرخص يوم ضمن التواريخ المتاحة. '):'')+fare.carrier+' · '+fare.provider+' · '+(fare.stops?l('1 stop','توقف واحد'):l('Nonstop','مباشر'))+' · '+fare.kg+' kg · '+money(fare.amount):
            l('No exact match. Try another date or a higher budget.','لا يوجد تطابق. جرب تاريخاً آخر أو ارفع الميزانية.')}</p>
          {answer.intent!=='help'&&<button class="tp-primary" onClick={()=>{choose(answer.route);go(target);setOpen(false)}}>
            {target==='plan'?l('View these fares','عرض الأسعار'):l('Open this tool','افتح الأداة')}</button>}
        </div>}
      </div>
      <form class="tp-entry" onSubmit={e=>{e.preventDefault();ask(text)}}>
        <input maxLength={300} dir="auto" required value={text} onInput={e=>setText(e.currentTarget.value)} placeholder={l('Flights to Dubai under SAR 800','رحلات إلى دبي بأقل من 800')} aria-label={l('Your question','سؤالك')}/>
        <button class="tp-primary" disabled={pending} aria-label={l('Send','إرسال')}><Icon icon={Send}/></button>
      </form>
      {answer&&<button class="tp-link" onClick={()=>{setAnswer(undefined);setQuestion('');setText('')}}>{l('Start over','ابدأ من جديد')}</button>}
    </Modal>}
  </>
}
