import { h, type ComponentChildren } from 'preact';
import { useEffect, useRef } from 'preact/hooks';
import { X, type IconNode } from 'lucide';
import { airport,day,DAY,type Route,type Notice,type Quote,type Snapshot,type Operation } from '@trypora/core/studio';

export const ar=typeof document!=='undefined'&&document.documentElement.lang==='ar';
export const l=(en:string,arabic:string)=>ar?arabic:en;
export const city=(code:string)=>airport(code)?.[ar?2:1]||code;
export const locale=ar?'ar-SA-u-ca-gregory-nu-latn':'en-GB';
export const money=(minor:number)=>l('SAR ','ر.س ')+(minor/100).toLocaleString(locale,{maximumFractionDigits:2});
export const pretty=(date:string,withDay=false)=>new Date(date+'T12:00:00Z').toLocaleDateString(locale,{timeZone:'UTC',day:'numeric',month:'short',...(withDay?{weekday:'short'}:{})});
export const stamp=(ms:number)=>new Date(ms).toLocaleString(locale,{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'});
export const duration=(m:number)=>Math.floor(m/60)+l('h ','س ')+(m%60)+l('m','د');
export const routeText=(r:Route)=>r.from+' – '+r.to+' · '+pretty(r.date)+(r.back?' – '+pretty(r.back):'')+' · '+r.pax+l(' pax',' مسافر');
export function initialRoute(now:number,params:URLSearchParams):Route{
  const from=params.get('from')?.toUpperCase()||'', to=params.get('to')?.toUpperCase()||'';
  const dep=params.get('depart')||'',back=params.get('return')||'',pax=Number(params.get('adults'));
  const ok=(d:string)=>/^\d{4}-\d{2}-\d{2}$/.test(d)&&d>=day(now)&&d<=day(now+365*DAY)&&
    Number.isFinite(Date.parse(d))&&day(Date.parse(d))===d;
  const a=airport(from)?from:'JED';
  const date=ok(dep)?dep:day(now+14*DAY);
  return {from:a,to:airport(to)&&to!==a?to:a==='DXB'?'JED':'DXB',date,
    back:ok(back)&&back>date?back:undefined,pax:Number.isInteger(pax)&&pax>=1&&pax<=6?pax:1,
    cabin:params.get('cabin')==='business'?'business':'economy'};
}
export function Icon({icon,size=18}:{icon:IconNode;size?:number}){
  return <svg xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{icon.map(([tag,attrs])=>h(tag,attrs))}</svg>;
}
export function Modal({title,close,children,wide=false}:{title:string;close:()=>void;children:ComponentChildren;wide?:boolean}){
  const el=useRef<HTMLDialogElement>(null);
  useEffect(()=>{const d=el.current!;d.showModal();return ()=>d.close();},[]);
  return <dialog ref={el} class={'tp-modal'+(wide?' tp-wide':'')} aria-label={title} onCancel={e=>{e.preventDefault();close();}}>
    <div class="tp-head"><h2>{title}</h2><button class="tp-icon" aria-label={l('Close','إغلاق')} onClick={close}><Icon icon={X}/></button></div>
    {children}</dialog>
}
export const messages:Record<string,string>={
  route:l('Choose two different airports.','اختر مطارين مختلفين.'),dates:l('Choose valid travel dates within the next year. Return must follow departure.','اختر تواريخ صحيحة خلال عام، على أن تكون العودة بعد المغادرة.'),
  missing:l('This item was removed. Refresh your trips.','لم يعد هذا العنصر متاحاً. حدّث رحلاتك.'),reprice:l('This fare changed. Refresh prices before trying again.','تغيّر السعر. حدّث الأسعار قبل المحاولة.'),
  role:l('Activate your sandbox agency first.','فعّل وكالة الاختبار أولاً.'),credit:l('This quote exceeds your agency credit.','يتجاوز السعر رصيد الوكالة.'),
  points:l('Check your point balance. The redemption limit is half the fare.','تحقق من رصيدك. الحد الأعلى نصف السعر.'),
  closed:l('This quote has expired or been used. Select a new fare.','انتهى هذا العرض أو تم استخدامه. اختر سعراً جديداً.'),
  track_limit:l('This flight is already tracked or your 12 slots are full.','تتابع هذه الرحلة بالفعل أو وصلت للحد الأقصى.'),
  watch_limit:l('Remove a watch to add another.','احذف تنبيهاً لإضافة آخر.'),finished:l('This replay has finished.','انتهت المحاكاة.'),
  feed_off:l('The flight data feed is disconnected.','مصدر بيانات الطيران غير متصل.'),feed_error:l('The flight feed is unavailable. Try again later.','مصدر بيانات الرحلات غير متاح الآن.'),
  feed_match:l('No unique flight found for that date.','تعذر تحديد رحلة واحدة لذلك التاريخ.'),
  sign_in:l('Sign in to the private preview and reload.','سجّل الدخول إلى المعاينة الخاصة ثم أعد التحميل.'),
  invalid:l('Check your selection and try again.','تحقق من اختيارك وأعد المحاولة.'),
  order_limit:l('The 120-quote sandbox limit has been reached.','وصلت إلى حد 120 عرضاً للتجربة.')
};
export async function api<T>(path:string,body:unknown={}):Promise<T>{
  const res=await fetch('/api/studio/'+path,{method:'POST',headers:{'content-type':'application/json','x-trypora':'studio-v1'},
    body:JSON.stringify(body),cache:'no-store',credentials:'same-origin',signal:AbortSignal.timeout(25000)});
  const data=await res.json();if(!res.ok)throw Error(messages[data.error]||l('The sandbox could not process this request. Try again.','تعذر تنفيذ الطلب. حاول مرة أخرى.'));
  return data;
}
export const problem=(e:unknown)=>e instanceof Error&&Object.values(messages).includes(e.message)?e.message:l('Cannot reach the sandbox. Check your connection and retry.','تعذر الاتصال ببيئة الاختبار. حاول مجدداً.');
export type Page='plan'|'alerts'|'trips'|'rewards'|'agency';
export type Act=(o:Operation)=>Promise<Snapshot>;
export const stageName=(step:string)=>({
 held:l('On hold','محجوز مؤقتاً'),expired:l('Expired','منتهي'),authorized:l('Authorized','تم التفويض'),declined:l('Declined','مرفوض'),
 released:l('Authorization released','تم تحرير التفويض'),supplier_refused:l('Seat unavailable','المقعد غير متوفر'),
 reserved:l('Seat reserved','تم حجز المقعد'),captured:l('Test payment captured','تم الدفع التجريبي'),credit_debited:l('Credit applied','تم خصم الرصيد'),
 confirmed:l('Confirmed','مؤكد'),cancelled:l('Cancelled','ملغي'),refunded:l('Refunded','مسترد'),
 scheduled:l('Scheduled','مجدولة'),boarding:l('Boarding','صعود الطائرة'),airborne:l('In flight','في الجو'),active:l('In flight','في الجو'),
 landed:l('Landed','هبطت'),delayed:l('Delayed','متأخرة'),diverted:l('Diverted','تغير المسار')
} as Record<string,string>)[step]||step;
export const noteText=(n:Notice)=>({
  gate:l('Gate changed to ','تغيّرت البوابة إلى ')+n.value,belt:l('Baggage belt ','سير الأمتعة ')+n.value,
  delay:l('Delay in minutes · ','التأخير بالدقائق · ')+n.value,status:stageName(n.value),target:l('Price reached ','وصل السعر إلى ')+money(Number(n.value)),
  booked:l('Test ticket confirmed · ','تم تأكيد التذكرة التجريبية · ')+n.value,refunded:l('Test refund issued · ','تم الاسترداد التجريبي · ')+n.value,
  released:l('Hold released · no debit','تم تحرير الحجز دون خصم')
})[n.kind];
export type ShowQuote=(q:Quote)=>void;

