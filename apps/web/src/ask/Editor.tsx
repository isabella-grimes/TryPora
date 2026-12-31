import { h } from 'preact';
import { useState } from 'preact/hooks';
import { airportCode, type Trip } from './trip';
import { today } from './dates';
import type { L } from './Offers';

export default function Editor({trip,l,run,cancel}:{trip:Trip;l:L;run:(p:Trip)=>void;cancel:()=>void}) {
  const [draft,set]=useState(trip);
  const [from,origin]=useState(trip.from),[to,dest]=useState(trip.to);
  const flights=draft.category==='flights';
  const change=(patch:Partial<Trip>)=>set({...draft,...patch});
  return <form method="dialog" class="ask-edit" onSubmit={e=>{
    e.preventDefault();
    run({...draft,from:airportCode(from),to:flights?airportCode(to):airportCode(draft.city),
      nights:undefined,end:flights&&!draft.round?'':draft.end});
  }}>
    {flights?<><label>{l('From · city or code','من · مدينة أو رمز')}<input required maxLength={60} dir="auto" value={from} onInput={e=>origin(e.currentTarget.value)}/></label>
      <label>{l('To · city or code','إلى · مدينة أو رمز')}<input required maxLength={60} dir="auto" value={to} onInput={e=>dest(e.currentTarget.value)}/></label></>:
      <label class="ask-wide">{l('Destination city','مدينة الإقامة')}<input required pattern="[\p{L}\p{M} .\-']{2,80}" maxLength={80} dir="auto" value={draft.city} onInput={e=>change({city:e.currentTarget.value})}/></label>}
    <label>{flights?l('Depart','الذهاب'):l('Check in','تسجيل الدخول')}<input required type="date" value={draft.start} min={today()} onInput={e=>change({start:e.currentTarget.value})}/></label>
    <label>{flights?l('Return (optional)','العودة (اختياري)'):l('Check out','تسجيل الخروج')}<input required={!flights} type="date" value={draft.end} min={draft.start||today()} onInput={e=>change({end:e.currentTarget.value,round:flights&&!!e.currentTarget.value})}/></label>
    <label>{l('Adults','البالغون')}<input type="number" required min={1} max={9} value={draft.adults} onInput={e=>change({adults:Number(e.currentTarget.value)})}/></label>
    {flights?<label>{l('Cabin','الدرجة')}<select value={draft.cabin} onChange={e=>change({cabin:e.currentTarget.value as Trip['cabin']})}>
      <option value="economy">{l('Economy','سياحية')}</option><option value="premium">{l('Premium economy','سياحية ممتازة')}</option>
      <option value="business">{l('Business','أعمال')}</option><option value="first">{l('First class','أولى')}</option>
    </select></label>:<label>{l('Rooms','الغرف')}<input type="number" min={1} max={8} required value={draft.rooms} onInput={e=>change({rooms:Number(e.currentTarget.value)})}/></label>}
    <button class="ask-action" type="submit">{l('Search','بحث')}</button>
    <button class="ask-link" type="button" onClick={cancel}>{l('Cancel','إلغاء')}</button>
  </form>;
}
