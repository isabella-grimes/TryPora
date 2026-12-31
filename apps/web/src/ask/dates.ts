import { normalize } from './intent';
import { addDays } from '../scripts/common';

export function today() {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}
export function validDate(s: string) {
  return /^\d{4}-\d\d-\d\d$/.test(s) && Number.isFinite(Date.parse(s)) && new Date(s).toISOString().slice(0,10) === s;
}

const months = ['january jan يناير', 'february feb فبراير', 'march mar مارس', 'april apr أبريل', 'may مايو', 'june jun يونيو',
  'july jul يوليو', 'august aug أغسطس', 'september sep sept سبتمبر', 'october oct أكتوبر', 'november nov نوفمبر', 'december dec ديسمبر'];
const weekdays = ['sunday sun الأحد الاحد', 'monday mon الاثنين الإثنين', 'tuesday tue الثلاثاء', 'wednesday wed الأربعاء',
  'thursday thu الخميس', 'friday fri الجمعة', 'saturday sat السبت'];
const lookup = (groups:string[]) => new Map(groups.flatMap((g,i) => normalize(g).split(' ').map(key=>[key,i] as const)));
const month = lookup(months), dow = lookup(weekdays);
const two = (n:number) => String(n).padStart(2,'0');
const absolute = (year:number, m:number, day:number) => year+'-'+two(m)+'-'+two(day);

// Day-first, month-first, ISO or relative. A yearless month rolls forward across New Year.
// Never normalize an impossible date such as February 30 into the following month.
export function travelDates(text:string, base:string) {
  const words = normalize(text).replace(/\b(\d{1,2})(st|nd|rd|th)\b/g,'$1')
    .replace(/day after tomorrow|بعد غد(?:ا)?/g,'overmorrow').split(' ');
  // Expand spoken ranges such as “7 to 10 January” and “January 7 to 10”.
  for(let i=0; i+3<words.length; i++) {
    if(month.has(words[i]) && /^\d{1,2}$/.test(words[i+1]) && /^(to|until|through|الي)$/.test(words[i+2])
      && /^\d{1,2}$/.test(words[i+3]) && !month.has(words[i+4])) {
      words.splice(i+3,0,words[i]); i+=3;
    } else if(/^\d{1,2}$/.test(words[i]) && /^(to|until|through|الي)$/.test(words[i+1])
      && /^\d{1,2}$/.test(words[i+2]) && month.has(words[i+3]) && !month.has(words[i-1])) {
      words.splice(i+1,0,words[i+3]); i+=3;
    }
  }
  const dates:string[] = [];
  for (let i=0; i<words.length; i++) {
    const w=words[i], next=words[i+1];
    if (/^\d{4}-\d{1,2}-\d{1,2}$/.test(w)) {
      const [y,m,d]=w.split('-').map(Number);
      dates.push(absolute(y,m,d));
    } else if (['today','اليوم','tonight'].includes(w)) dates.push(base);
    else if (['tomorrow','غدا','غد','بكره','بكرة'].includes(w)) dates.push(addDays(base,1));
    else if (w==='overmorrow') dates.push(addDays(base,2));
    else if (w==='next' && next==='week' || w==='الاسبوع' && next==='القادم') {dates.push(addDays(base,7)); i++;}
    else if (['in','بعد'].includes(w) && /^\d{1,3}$/.test(next) && /^(days?|ايام|يوم)$/.test(words[i+2])) {
      dates.push(addDays(base,Number(next))); i+=2;
    } else if (dow.has(w)) {
      if (month.has(next) || month.has(words[i+2]) || /^\d{4}-/.test(next)) continue;
      const anchor=dates.at(-1)||base;
      if (validDate(anchor)) dates.push(addDays(anchor,(dow.get(w)! - new Date(anchor).getUTCDay()+7)%7 || 7));
    } else {
      const dayFirst=/^\d{1,2}$/.test(w) && month.has(next);
      if (!dayFirst && !(month.has(w) && /^\d{1,2}$/.test(next))) continue;
      const day=Number(dayFirst?w:next), m=month.get(dayFirst?next:w)!+1;
      i++;
      const anchor=dates.at(-1)||base;
      const year=Number(anchor.slice(0,4));
      if (/^\d{4}$/.test(words[i+1])) dates.push(absolute(Number(words[++i]),m,day));
      else dates.push(absolute(year + Number(absolute(year,m,day)<anchor),m,day));
    }
  }
  return dates;
}
