import type { Cabin, Locale, NormalizedOffer } from '@trypora/core/schema';
import { FALLBACK_PLACES } from '@trypora/core/places';
import { addDays } from '../scripts/common';
import { infer, normalize } from './intent';
import { travelDates, validDate } from './dates';

export type Product = 'flights' | 'hotels';
export type Trip = {
  category: Product; from:string; to:string; city:string;
  start:string; end:string; round:boolean; adults:number; rooms:number; cabin:Cabin;
  direct:boolean; stars:number; sort:'price'|'fast'|'rating'; budget?:number; currency?:string;
  nights?:number; family?:boolean;
};

export const blank = (from='JED'):Trip => ({
  category:'flights', from, to:'', city:'', start:'', end:'', round:false, adults:1, rooms:1,
  cabin:'economy', direct:false, stars:0, sort:'price'
});

const locations = FALLBACK_PLACES.map(p => ({code:p.code, en:p.city.en, ar:p.city.ar, names:[p.name.en,p.name.ar]}));
for (const [code,en,ar] of [
  ['FCO','Rome','روما'],['DAD','Da Nang','دا نانج'],['ASR','Kayseri','قيصرية'],['ZRH','Zurich','زيورخ'],
  ['CCU','Kolkata','كلكتا'],['CGP','Chattogram','شيتاغونغ'],['MAA','Chennai','تشيناي'],['HYD','Hyderabad','حيدر آباد'],
  ['BLR','Bengaluru','بنغالور'],['COK','Kochi','كوتشي'],['PEW','Peshawar','بيشاور'],['SKT','Sialkot','سيالكوت'],
  ['LAX','Los Angeles','لوس أنجلوس'],['SIN','Singapore','سنغافورة'],['TYO','Tokyo','طوكيو'],['BCN','Barcelona','برشلونة'],
  ['HKG','Hong Kong','هونغ كونغ'],['SYD','Sydney','سيدني'],['CAN','Guangzhou','غوانزو'],['HKT','Phuket','بوكيت'],
  ['','Makkah','مكة المكرمة'],['','Cappadocia','كابادوكيا'],['','Hoi An','هوي آن']
]) locations.push({code,en,ar,names:[]});
const aliases:Record<string,string[]> = {
  JED:['Jeddah','Jidda','Jeddah Saudi Arabia','جده'], MED:['Medina','المدينة'], DAC:['Dacca','داكا'],
  CGP:['Chittagong'], BLR:['Bangalore'], CAI:['القاهره'], IST:['اسطنبول'], DEL:['New Delhi'], '':['Mecca','مكة','مكه']
};
const dictionary = new Map<string,typeof locations[number]>();
for (const p of locations) {
  for (const term of [p.en,p.ar,p.code,...p.names,...(p.code||p.en==='Makkah'?aliases[p.code]||[]:[])]) {
    if (term && !dictionary.has(normalize(term))) dictionary.set(normalize(term),p);
  }
}
export const cityLabel = (code:string, lang:Locale) => locations.find(p=>p.code===code && code)?.[lang] || code;
export function airportCode(text:string) {
  const airport=dictionary.get(normalize(text));
  return airport?.code || (/^[a-z]{3}$/i.test(text.trim())?text.trim().toUpperCase():'');
}
function places(text:string,raw:string) {
  const tokens=text.replace(/\b([a-z]) ([a-z]) ([a-z])\b/g,'$1$2$3').split(' ');
  const hits=[];
  for (let i=0; i<tokens.length; i++) {
    for(let n=Math.min(5,tokens.length-i); n>0; n--) {
      const name=tokens.slice(i,i+n).join(' ');
      let point=dictionary.get(name);
      if(!point && /^ل[\u0600-\u06ff]+$/.test(name))point=dictionary.get(name.slice(1));
      if(!point && n===1 && /^[a-z]{3}$/.test(name) && !/^(for|via|the|two|one|six|ten|may|jan|feb|mar|apr|jun|jul|aug|sep|oct|nov|dec|sar|usd|gbp|eur|and|can|fly|get|see|now|new|day|sat|sun|mon|tue|wed|thu|fri)$/.test(name)
         && (raw.trim().length===3||new RegExp('\\b'+name.toUpperCase()+'\\b').test(raw)))
        point={code:name.toUpperCase(),en:name.toUpperCase(),ar:name.toUpperCase(),names:[]};
      if(!point || (point.code==='CAN' && name==='can' && !/\bCAN\b/.test(raw)))continue;
      hits.push({...point,origin:['from','من'].includes(tokens[i-1]),destination:['to','الي','الى','إلى'].includes(tokens[i-1])});
      i+=n-1;
      break;
    }
  }
  return hits;
}

const counts = ['zero صفر','one a واحد واحدة','two اثنان اثنين اثنتين','three ثلاث ثلاثة','four اربع اربعة',
  'five خمس خمسة','six ست ستة','seven سبع سبعة','eight ثمان ثمانية','nine تسع تسعة','ten عشر عشرة'];
const numbers = new Map(counts.flatMap((group,i)=>group.split(' ').map(w=>[w,i] as const)));
function withCounts(s:string) {
  return s.split(' ').map((w,i,a)=>w==='a' && !/^(night|room|guest|travell?er|passenger|day)$/.test(a[i+1])?w:numbers.get(w)??w).join(' ');
}

export function pickNumber(s:string):number | undefined {
  const text=normalize(s);
  const match=/^(?:(?:please |can i |i want to )?(?:book|choose|pick|select|review|show|احجز|اختار|اختر|اعرض)(?: me| لي)? )?(?:(?:the|option|number|خيار|الخيار|رقم|الرحلة|الفندق) )*(1|2|3|first|second|third|one|two|three|الاول|الاولي|الثاني|الثانية|الثالث|الثالثة)(?: one| option| flight| hotel| please)?$/.exec(text);
  if (!match) return undefined;
  return ['1','first','one','الاول','الاولي'].includes(match[1]) ? 0 : ['2','second','two','الثاني','الثانية'].includes(match[1]) ? 1 : 2;
}

export function parseTrip(raw:string, previous:Trip, base:string, lang:Locale) {
  const text=normalize(raw.slice(0,320)), scores=infer(text);
  const explicitStay=/فندق|فنادق|غرف|اقام[ةه]|\b(hotels?|rooms?|resorts?)\b/.test(text);
  const explicitFlight=/رحل[ةه]|رحلات|طيران|تذ[اك]كر|\b(flights?|fly|plane)\b/.test(text);
  if (explicitFlight && explicitStay) return {trip:previous, issue:'both' as const};
  const category:Product=explicitStay?'hotels':explicitFlight?'flights':
    scores.hotels>scores.flights?'hotels':scores.flights?'flights':previous.category;
  const switching=category!==previous.category;
  const p=switching?{...blank(previous.from),category,adults:previous.adults}: {...previous};
  const stops=places(text,raw);
  const dates=travelDates(text,base);
  const numeric=withCounts(text);
  // Do not silently reuse the old destination when we cannot understand a new one.
  if (!stops.length && !/there|هناك|same city|نفس المدينة/.test(text)) {
    if(category==='hotels' && /(?:hotels?|stay|rooms?) (?:in|near) |(?:فندق|فنادق) في /.test(text)){
      p.city='';p.to='';
    }
    if(category==='flights' && /(?:^| )(?:to|الي) (?!\d|fly|book|travel|go|leave|depart|tomorrow)/.test(text))p.to='';
    if(category==='flights' && /(?:^| )from (?!\d|tomorrow|today|next)/.test(text))p.from='';
  }
  if(stops.length>(category==='flights'?2:1) || dates.length>2 || /multi city|multi-city|متعددة المدن/.test(text))
    return {trip:previous,issue:'many' as const};
  if (category==='hotels') {
    if (stops.length) {p.city=stops[0][lang];p.to=stops[0].code;}
    else if (switching && /there|same city|هناك|نفس المدينة/.test(text)) {p.city=cityLabel(previous.to,lang);p.to=previous.to;}
    if (switching && !dates.length && p.to && p.to===previous.to) {p.start=previous.start;p.end=previous.end;}
  } else {
    if (stops.length===2) {
      const [a,b]=stops[1].origin?[stops[1],stops[0]]:stops;
      p.from=a.code;p.to=b.code;
    } else if(stops.length===1){
      const a=stops[0];
      if(a.origin || (!p.from && p.to && !a.destination)) p.from=a.code;
      else p.to=a.code;
      if ((a.destination && /(?:^| )(?:from|من) /.test(text)) && !/من (?:\d+|اليوم|غدا)/.test(text))p.from='';
      if (a.origin && /(?:^| )(?:to|الي) /.test(text))p.to='';
    }
  }
  const nights = /(\d+)\s*(?:nights?|ليال|ليلة)/.exec(numeric);
  if (category==='hotels') {
    if (nights) p.nights=Number(nights[1]);
    else if (/ليلتين|ليلتان/.test(text)) p.nights=2;
    else if (/(?:^| )ليلة(?: |$)|\btonight\b/.test(text) && dates.length<2)p.nights=1;
  }
  const returning=/(?:^| )(?:return(?:ing)?|back|check out|checkout|check-out|العودة|عودة|المغادرة من الفندق|تسجيل الخروج)(?: |$)/.test(text);
  const round=/round[ -]?trip|return ticket|return flight|ذهاب و?عود[ةه]|ذهابا وايابا/.test(text);
  if (dates.length===2) {p.start=dates[0];p.end=dates[1];p.nights=undefined;}
  else if (dates.length===1) {
    const answeringEnd=p.start && !p.end && (category==='hotels'||p.round) && !p.nights && !stops.length && !/depart|check in|travel|مغادرة|الوصول/.test(text);
    if (p.start && ((returning && !round) || answeringEnd)) {p.end=dates[0];p.nights=undefined;}
    else {p.start=dates[0];if(switching || (stops.length && !returning && !round)) p.end='';}
  }
  if (category==='hotels' && p.nights && validDate(p.start) && p.nights<=365)p.end=addDays(p.start,p.nights);
  if (category==='flights') {
    p.round=!!p.end || round || returning || p.round;
    if (/one[ -]?way|ذهاب فقط/.test(text)){p.round=false;p.end='';}
    if (/business|اعمال/.test(text)) p.cabin='business';
    else if (/premium|ممتازة/.test(text))p.cabin='premium';
    else if (/first class|الدرجة الاولي/.test(text))p.cabin='first';
    else if (/economy|اقتصاد/.test(text))p.cabin='economy';
    if (/\bdirect\b|non[ -]?stop|no stops|مباشر|بدون توقف/.test(text))p.direct=true;
    if (/any stops|include stops|with stops|مع توقف/.test(text))p.direct=false;
  }
  const adults=/(\d+)\s*(?:adults?|pax|people|persons?|passengers?|guests?|travell?ers?|بالغ|اشخاص|شخص|مسافر|نزلاء)/.exec(numeric)
    ?? /(?:^| )for (\d)(?: people)?$/.exec(numeric);
  if (adults)p.adults=Number(adults[1]);
  else if (/شخصين|لشخصين|بالغين|مسافرين|couple|for us both/.test(text))p.adults=2;
  if (/children|child|infant|babies|baby|kids?|طفل|اطفال|رضيع/.test(text))p.family=true;
  if (/adults only|بدون اطفال/.test(text))p.family=false;
  if(category==='hotels'){
    const rooms=/(\d+)\s*(?:rooms?|غرف)/.exec(numeric);
    if(rooms)p.rooms=Number(rooms[1]);
    else if (/غرفتين|غرفتان/.test(text))p.rooms=2;
    const stars=/(\d)[ -]?(?:stars?|نجوم)/.exec(numeric);
    if(stars)p.stars=Number(stars[1]);
  }
  if(scores.fast && category==='flights')p.sort='fast';
  else if(scores.rating && category==='hotels')p.sort='rating';
  else if(scores.cheap)p.sort='price';
  const price=/(?:under|below|less than|up to|budget(?: of)?|max|اقل من|تحت|بحدود|بميزانية) *(?:sar|usd|gbp|eur)? *(\d{1,7})(?!\d)/.exec(normalize(raw.replace(/(\d)[,٬](?=\d{3}\b)/g,'$1')));
  if(price) {
    p.budget=Number(price[1]);
    p.currency=/riyal|sar|ريال/.test(text)?'SAR':/gbp|pound|جنيه|£/.test(text+raw)?'GBP':/usd|dollar|دولار|\$/.test(text+raw)?'USD':/eur|يورو|€/.test(text+raw)?'EUR':undefined;
  }
  if(/clear filters|any price|no limit|بدون شروط|اي سعر/.test(text)){p.budget=undefined;p.currency=undefined;p.direct=false;p.stars=0;}
  const known=Object.values(scores).some(Boolean)||stops.length||dates.length||JSON.stringify(previous)!==JSON.stringify(p)||/^(search|search again|retry|ابحث|اعادة البحث)$/.test(text);
  return {trip:p,issue:!known?'unclear' as const:undefined};
}

export function missing(p:Trip, base:string) {
  if(p.family) return 'family';
  if(p.category==='flights'){
    if(!/^[A-Z]{3}$/.test(p.from))return 'from';
    if(!/^[A-Z]{3}$/.test(p.to))return 'to';
    if(p.from===p.to)return 'same';
  } else if(!p.city || p.city.trim().length<2 || p.city.length>80)return 'city';
  if (!validDate(p.start) || p.start<base)return 'start';
  if(p.category==='hotels' && p.nights!==undefined && (p.nights<1 || p.nights>365)) return 'nights';
  if((p.category==='hotels'||p.round) && (!validDate(p.end)||p.end<p.start||(p.category==='hotels'&&p.end===p.start)))return 'end';
  if(!Number.isInteger(p.adults)||p.adults<1||p.adults>9||!Number.isInteger(p.rooms)||p.rooms<1||p.rooms>8||p.rooms>p.adults)return 'people';
  if(p.stars>5) return 'stars';
}

export function params(p:Trip) {
  if(p.category==='flights')return new URLSearchParams({category:p.category,from:p.from,to:p.to,trip:p.round?'round':'oneway',
    depart:p.start,...(p.round?{return:p.end}:{}),adults:String(p.adults),children:'0',infants:'0',cabin:p.cabin});
  const rooms=Array.from({length:p.rooms},(_,i)=>Math.floor(p.adults/p.rooms)+Number(i<p.adults%p.rooms));
  return new URLSearchParams({category:p.category,location:p.city,...(p.to?{dest:p.to}:{}),checkin:p.start,checkout:p.end,
    guests:p.adults+':'+p.rooms,roomGuests:rooms.join('|')});
}

export const priceOf=(o:NormalizedOffer)=>o.display_price??o.price;
export const currencyOf=(o:NormalizedOffer)=>o.display_currency??o.currency;
export function ranked(p:Trip, offers:NormalizedOffer[], currency:string) {
  return offers.filter(o=>o.category===p.category && Number.isFinite(priceOf(o)) && priceOf(o)>=0 && /^[A-Z]{3}$/.test(currencyOf(o)) &&
    (!p.direct || (o.stops===0 && (!p.round || o.return_stops===0))) &&
    (!p.stars || (o.stars??0)>=p.stars) && (p.budget===undefined || (currencyOf(o)===(p.currency||currency) && priceOf(o)<=p.budget)))
    .sort((a,b)=>{
      if(p.sort==='fast') {
        const duration=(o:NormalizedOffer)=> (o.duration??Infinity)+(p.round?o.return_duration??Infinity:0);
        const diff=duration(a)-duration(b);if(diff)return diff;
      }
      if(p.sort==='rating'&&a.rating!==b.rating)return (b.rating??0)-(a.rating??0);
      if(currencyOf(a)!==currencyOf(b))return Number(currencyOf(b)===currency)-Number(currencyOf(a)===currency);
      return priceOf(a)-priceOf(b);
    });
}

export function handoff(id:string, offer:NormalizedOffer) {
  if(!/^[a-z0-9]{4,40}$/i.test(id)||!/^[a-z0-9]{4,60}$/i.test(offer.id))return;
  const kind=offer.direct?offer.direct.request?'request':'checkout':offer.own_booking && offer.own_booking.kind!=='rule'?'team':'partner';
  return {path:'/go/'+id+'/'+offer.id,kind} as const;
}
