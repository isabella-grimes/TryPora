import { expect, it, vi } from 'vitest';
import { blank, parseTrip, missing, params, ranked, pickNumber, handoff, type Trip } from '../src/ask/trip';
import { travelDates, validDate } from '../src/ask/dates';
import { listen } from '../src/ask/speech';
import { buildQuery } from '../src/scripts/search-query';
import type { NormalizedOffer } from '@trypora/core/schema';
const today='2026-12-30';
const read=(text:string,trip=blank())=>parseTrip(text,trip,today,'en').trip;
const round=read('Find direct flights from Jeddah to London January 3rd returning January 7th for two adults in business class');
it('turns speech into structured flight fields without attaching a transcript',()=>{
  expect(missing(round,today)).toBeUndefined();
  expect(Object.fromEntries(params(round))).toMatchObject({from:'JED',to:'LON',trip:'round',adults:'2',cabin:'business',depart:'2027-01-03',return:'2027-01-07'});
  expect(round.direct).toBe(true);
  const single=read('One way from Dhaka instead',round);
  expect(single.from).toBe('DAC');
  expect(params(single).has('return')).toBe(false);
  expect(read('Fly to Dubai from Riyadh tomorrow')).toMatchObject({from:'RUH',to:'DXB'});
});
it('supports Arabic queries, numbers, and cross-year stays',()=>{
  expect(read('رحلة مباشرة من جدة إلى دكا غداً لشخصين')).toMatchObject({category:'flights',from:'JED',to:'DAC',start:'2026-12-31',direct:true,adults:2});
  const p=parseTrip('فندق في دبي غدًا لمدة ثلاث ليال لشخصين',blank(),today,'ar').trip;
  expect(p).toMatchObject({category:'hotels',city:'دبي',start:'2026-12-31',end:'2027-01-03',adults:2});
  expect(read('فنادق في دبي من ٥ يناير إلى ٧ يناير ٢٠٢٧')).toMatchObject({start:'2027-01-05',end:'2027-01-07'});
  expect(read('Hotels there',round)).toMatchObject({category:'hotels',to:'LON',city:'London',start:round.start,end:round.end,adults:2,direct:false});
});
it('recovers missing details in later turns without inventing a date',()=>{
  let trip=read('Book a hotel in Makkah');
  expect(missing(trip,today)).toBe('start');
  trip=read('tomorrow',trip);
  expect(missing(trip,today)).toBe('end');
  expect(read('for 3 nights',trip).end).toBe('2027-01-03');
  const outbound=read('round trip flight from Dhaka to Jeddah tomorrow');
  expect(missing(outbound,today)).toBe('end');
  expect(read('January 10th',outbound).end).toBe('2027-01-10');
  expect(read('Direct flights to Dubai tomorrow under SAR 850')).toMatchObject({budget:850,currency:'SAR',direct:true});
  expect(read('I need somewhere to stay in Madinah').category).toBe('hotels');
});
it('rejects ambiguous routes, impossible dates and unsupported parties',()=>{
  expect(missing(read('Jeddah to Jeddah tomorrow'),today)).toBe('same');
  expect(missing(read('Hotel in Dubai on February 30 for 2 nights'),today)).toBe('start');
  expect(missing(read('Fly to London 2026-11-01'),today)).toBe('start');
  expect(missing(read('Flight to Dubai with one child'),today)).toBe('family');
  expect(missing(read('Hotel in Dubai tomorrow for 3 nights 2 adults 4 rooms'),today)).toBe('people');
  expect(missing(read('Flight to Dubai tomorrow for ten passengers'),today)).toBe('people');
  expect(parseTrip('fly to Dubai and find a hotel',blank(),today,'en').issue).toBe('both');
  expect(parseTrip('I like pizza',blank(),today,'en').issue).toBe('unclear');
  expect(travelDates('Friday and 2027-1-3',today)).toEqual(['2027-01-01','2027-01-03']);
  expect(validDate('2027-02-29')).toBe(false);
});
it('uses the same search contract and splits adults across rooms',()=>{
  vi.stubGlobal('window',{GL:{locale:'en'}});
  vi.stubGlobal('localStorage',{getItem:()=> 'SAR'});
  try{
    const p=read('Five star hotels in Dubai next week for 3 nights for five guests in two rooms');
    expect(p.stars).toBe(5);
    expect(buildQuery(params(p))).toMatchObject({category:'hotels',location:'Dubai',destination:'DXB',
      departDate:'2027-01-06',returnDate:'2027-01-09',adults:5,rooms:2,roomGuests:[{adults:3,children:[]},{adults:2,children:[]}],currency:'SAR'});
  }finally{vi.unstubAllGlobals()}
});
const offer=(attrs:Partial<NormalizedOffer>={}):NormalizedOffer=>({category:'flights',price:560,currency:'SAR',provider_id:'fake',provider_name:'Sample',
  stops:0,return_stops:0,id:'offer1',...attrs});
it('filters both flight legs, budget currencies, and hotel stars before ranking',()=>{
  const a=offer(),b=offer({return_stops:1,price:50}),c=offer({price:700}),d=offer({currency:'USD',price:20});
  expect(ranked({...round,budget:600},[b,c,d,a],'SAR')).toEqual([a]);
  const hotel=offer({category:'hotels',stars:5,hotel_name:'Test'});
  expect(ranked(read('5 star hotels in Dubai'),[a,hotel,{...hotel,stars:4}],'SAR')).toEqual([hotel]);
});
it('selects only from visible options and hands off only through the OTA redirect',()=>{
  expect(pickNumber('book the second one')).toBe(1);
  expect(pickNumber('الخيار الأول')).toBe(0);
  expect(pickNumber('1 adult')).toBeUndefined();
  expect(pickNumber('pay now')).toBeUndefined();
  const direct=offer({direct:{request:false} as NormalizedOffer['direct'],deeplink:'https://example.invalid'});
  expect(handoff('search1',direct)).toEqual({kind:'checkout',path:'/go/search1/offer1'});
  expect(handoff('search1',offer())?.kind).toBe('partner');
  expect(handoff('search1',offer({own_booking:{kind:'team'}}))?.kind).toBe('team');
  expect(handoff('search1',offer({direct:{request:true} as NormalizedOffer['direct']}))?.kind).toBe('request');
  expect(handoff('',direct)).toBeUndefined();
  expect(handoff('search1',offer({id:'../a'}))).toBeUndefined();
});
it('treats interim speech as display only and ignores repeated or late recognition events',()=>{
  const finish=vi.fn(),partial=vi.fn();
  const mic={start:vi.fn(),stop:vi.fn(),abort:vi.fn()} as any;
  const Engine=class {constructor(){return mic}} as any;
  const event=(isFinal:boolean)=>({results:[{isFinal,0:{transcript:'Dubai'}}]});
  const cancel=listen(Engine,'ar',partial,finish);
  expect(mic.lang).toBe('ar-SA');
  mic.onresult(event(false));expect(partial).toHaveBeenCalledWith('Dubai');expect(finish).not.toHaveBeenCalled();
  cancel();mic.onresult(event(true));mic.onend();expect(finish).not.toHaveBeenCalled();
  listen(Engine,'en',partial,finish);
  mic.onresult(event(true));mic.onresult(event(true));mic.onend();expect(finish).toHaveBeenCalledTimes(1);
  listen(Engine,'en',partial,finish);mic.onerror({error:'not-allowed'});mic.onend();
  expect(finish).toHaveBeenLastCalledWith('','not-allowed');
});
it('understands spoken airport letters, shorthand dates and a grouped budget',()=>{
  expect(read('Fly J E D to D X B January 7 to 10 under SAR 1,500')).toMatchObject({
    from:'JED',to:'DXB',start:'2027-01-07',end:'2027-01-10',budget:1500,currency:'SAR'
  });
  expect(travelDates('7 to 10 January',today)).toEqual(['2027-01-07','2027-01-10']);
  expect(read('hotel in Dubai for tonight').end).toBe('2026-12-31');
  expect(read('fly to Somewhereville tomorrow',round).to).toBe('');
});
