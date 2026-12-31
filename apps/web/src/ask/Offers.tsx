import { h } from 'preact';
import type { Locale, NormalizedOffer, SearchResponse } from '@trypora/core/schema';
import { api, dateLabel, duration, localeHref, moneyAs, timeOf } from '../scripts/common';
import { buildQuery, handOver } from '../scripts/search-query';
import { cityLabel, currencyOf, handoff, params, priceOf, type Trip } from './trip';

export const setup = import.meta.env.PUBLIC_TRYPORA_SETUP==='1';
export type L = (en:string,ar:string)=>string;
export const titleOf = (o:NormalizedOffer) => o.category==='hotels'?o.hotel_name||o.title||o.provider_name:
  [o.airline_name||o.airline||o.provider_name,o.flight_number].filter(Boolean).join(' · ');

export function describe(p:Trip,lang:Locale,l:L) {
  const field = (code:string)=>{const name=cityLabel(code,lang);return name&&name!==code?name+' ('+code+')':code||'…'};
  const dates = [p.start, p.end].filter(Boolean).map(d=>dateLabel(d,{month:'short',day:'numeric',year:'numeric'})).filter(Boolean).join(' – ');
  const flight=p.category==='flights';
  const cabin={economy:l('Economy','سياحية'),premium:l('Premium economy','سياحية ممتازة'),business:l('Business','أعمال'),first:l('First class','أولى')};
  const main=flight?field(p.from)+l(' to ',' إلى ')+field(p.to):l('Hotels in ','فنادق في ')+(p.city||'…');
  const tags=[p.adults+' '+l(p.adults===1?'adult':'adults','بالغ'),
    flight?cabin[p.cabin]:p.rooms+' '+l(p.rooms===1?'room':'rooms','غرفة'),
    flight&&l(p.round?'Round trip':'One way',p.round?'ذهاب وعودة':'ذهاب فقط'),
    p.direct&&l('Nonstop','مباشر'),!!p.stars&&p.stars+'★+',p.budget!==undefined&&l('Up to ','حتى ')+p.budget+' '+(p.currency||'')];
  return {main,dates,info:tags.filter(Boolean).join(' · ')};
}

function details(o:NormalizedOffer,l:L) {
  if(o.category==='hotels')return [o.stars&&o.stars+'★',o.rating&&o.rating+'/10',o.room_name,o.board,o.address];
  const stops=(n?:number)=>n===0?l('Nonstop','مباشر'):n?l(n===1?'1 stop':n+' stops',n+' توقف'):undefined;
  const leg=(a?:string,b?:string)=>[timeOf(a),timeOf(b)].filter(Boolean).join(' – ');
  return [o.origin&&o.destination?o.origin+' – '+o.destination:undefined,leg(o.depart_at,o.arrive_at),
    duration(o.duration),stops(o.stops),o.return_depart_at&&l('Return ','العودة ')+leg(o.return_depart_at,o.return_arrive_at),
    stops(o.return_stops),o.baggage];
}

export function Offers({l,result,trip,offers,selected,pick,sample}:{l:L;result:SearchResponse;trip:Trip;offers:NormalizedOffer[];selected?:number;
  pick:(i?:number)=>void;sample:boolean}) {
  const review=selected!==undefined && offers[selected];
  const next=review&&handoff(result.search_id,review);
  const search=params(trip);
  const paths={checkout:l('Continue to checkout','متابعة الدفع'),request:l('Review booking request','مراجعة طلب الحجز'),
    partner:l('Continue to provider','متابعة لدى المزوّد'),team:l('Open WhatsApp enquiry','فتح استفسار واتساب')};
  return <>
    {sample&&<div class="ask-notice">{l('Practice only. These examples have no live availability.','للتجربة فقط. هذه أمثلة وليست عروضًا متاحة.')}</div>}
    {offers.slice(0,3).map((o,i)=>review && i!==selected?null:
      <article class="ask-offer" key={o.id}>
        <div class="ask-row">
          <strong><span class="ask-number">{i+1}</span> <bdi>{titleOf(o)}</bdi></strong>
          <span class="ask-price"><bdi>{moneyAs(priceOf(o),currencyOf(o))}</bdi> <small>{l('total','الإجمالي')}</small></span>
        </div>
        <p dir="auto">{details(o,l).filter(Boolean).join(' · ')}</p>
        {o.pay_at_hotel?.map(x=><p>{l('Extra at the hotel','رسوم إضافية لدى الفندق')} · {x.description} {moneyAs(x.amount,x.currency)}</p>)}
        <div class="ask-row">
          <small>{o.provider_name}{o.direct?.test_mode&&l(' · Test offer',' · عرض تجريبي')}{o.direct?.request&&l(' · Request only',' · طلب فقط')}</small>
          {!review&&<button class="ask-link" type="button" onClick={()=>pick(i)}>{l('Review option','مراجعة الخيار')} {i+1}</button>}
        </div>
      </article>)}
    {review && <>
      <p class="ask-notice">{sample ? l('Practice review complete. No reservation or payment was made.','اكتملت المراجعة التجريبية. لم يتم الحجز أو الدفع.') :
        setup ? l('Private setup. Booking and payments are off.','إعداد خاص. الحجز والدفع متوقفان.') :
        l('Nothing is booked yet. Check the final price and cancellation terms before confirming.','لم يتم الحجز بعد. راجع السعر النهائي وشروط الإلغاء قبل التأكيد.')}</p>
      {next&&!sample&&!setup&&<a class="ask-action" href={api(next.path)} rel="nofollow noopener">{paths[next.kind]}</a>}
      <button type="button" class="ask-link" onClick={()=>pick()}>{l('Back to options','العودة للخيارات')}</button>
    </>}
    {!sample&&!review&&!!result.offers.length&&
      <a class="ask-link" href={localeHref('/search/')+'?'+search} onClick={()=>{
        const q=buildQuery(search);
        if(q.currency===result.currency) handOver(q,result,true);
      }}>{l('View all search results','عرض جميع نتائج البحث')}</a>}
  </>;
}

// Enabled only via an explicit practice action on the closed setup build. These
// items never enter the supplier cache, results page, redirect or checkout.
export function examples(p:Trip, currency:string, l:L):SearchResponse {
  const flight=p.category==='flights';
  const n=flight?p.adults*(p.round?2:1):p.rooms*((Date.parse(p.end)-Date.parse(p.start))/86400000);
  return {search_id:'',currency,cached:false,providers:[],query:buildQuery(params(p)) as unknown as SearchResponse['query'],
    offers:[0,1,2].map(i=>({
      id:'practice-'+i,provider_id:'practice',provider_name:l('Sample only','مثال تجريبي'),
      price:(flight?140+i*48:95+i*53)*n,currency,category:p.category,
      ...(flight?{airline_name:l('Sample flight','رحلة تجريبية')+' '+(i+1),origin:p.from,destination:p.to,
        depart_at:p.start+'T'+['08:00','12:30','17:40'][i],stops:i===1?1:0,...(p.round?{return_depart_at:p.end+'T16:20',return_stops:0}:{})}:
        {hotel_name:l('Sample hotel','فندق تجريبي')+' '+(i+1),stars:i+3,rating:8+i*.5,room_name:l('Double room','غرفة مزدوجة')})
    }))};
}
