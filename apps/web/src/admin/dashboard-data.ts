/** Counts use the same UTC confirmation date and currency as the sales report. */
export interface Point { sales:number; count:number; margin:number; flights:number; hotels:number; tours:number }
export interface CurrencySales {
  currency:string;
  today:[number,number]; yesterday:[number,number]; week:[number,number]; weekBefore:[number,number];
  month:[number,number]; monthBefore:[number,number]; margin:number; refunded:number;
  days:number[]; counts:number[]; trend?:Point[];
}
export type Metric = 'sales'|'count'|'margin'|'average';
export const DAY = 86_400_000;
export const dateKey = (time:number) => new Date(time).toISOString().slice(0,10);
export const dateLabel = (time:number) => new Date(time).toLocaleDateString('en-GB',{month:'short',day:'numeric',timeZone:'UTC'});
export const quantity = (n:number) => n.toLocaleString('en-GB',{maximumFractionDigits:2});
export const amount = (p:Point,metric:Metric) => metric === 'count' ? p.count : metric === 'average' ? (p.count ? Math.round(p.sales/p.count)/100 : 0) : p[metric]/100;
export function total(rows:Point[]):Point {
  return rows.reduce((a,r)=>({
    sales:a.sales+r.sales, count:a.count+r.count, margin:a.margin+r.margin,
    flights:a.flights+r.flights, hotels:a.hotels+r.hotels, tours:a.tours+r.tours
  }),{sales:0,count:0,margin:0,flights:0,hotels:0,tours:0});
}
export function period(s:CurrencySales|undefined,span:number) {
  const points=s?.trend?.length===60 ? s.trend : [];
  const rows=points.length ? points.slice(-span) : (s?.days??[]).map((sales,i)=>({...total([]),sales,count:s!.counts[i]})).slice(-span);
  const previous=points.slice(-span*2,-span);
  const sum=total(rows);
  if (!points.length && span===30 && s) sum.margin=s.margin;
  return {rows,previous,sum,prior:total(previous),detailed:!!points.length};
}
export function difference(value:number,prior:number) {
  if (!prior) return null;
  return Math.round(1000*(value-prior)/Math.abs(prior))/10;
}
/** Smooth the line through samples without drawing peaks or dips outside their range. */
export function curve(values:number[],width:number,height:number,lo:number,hi:number) {
  if (!values.length) return '';
  const step=width/Math.max(1,values.length-1);
  const ys=values.map(v=>height-(v-lo)*height/(hi-lo||1));
  const slopes=ys.map((v,i)=>{
    const l=v-ys[i-1],r=ys[i+1]-v;
    return l*r>0 ? (2*l*r)/(l+r) : 0;
  });
  let path='M0 '+ys[0];
  for(let i=1;i<ys.length;i++){
    path+=' C'+(step*(i-2/3))+' '+(ys[i-1]+slopes[i-1]/3)+' '+(step*(i-1/3))+' '+(ys[i]-slopes[i]/3)+' '+(step*i)+' '+ys[i];
  }
  return path;
}
export function scale(values:number[]) {
  const max=Math.max(0,...values),min=Math.min(0,...values);
  const target=(max-min||4)/4;
  const base=10**Math.floor(Math.log10(target));
  const step=([1,1.25,1.5,2,2.5,3,4,5,6,8,10].find(x=>x*base>=target)??10)*base;
  const low=Math.floor(min/step)*step,high=Math.max(low+step,Math.ceil(max/step)*step);
  return {low, high, ticks:Array.from({length:Math.round((high-low)/step)+1},(_,i)=>high-i*step)};
}

export function reportCsv(rows:Point[],currency:string,time:number,mode:string) {
  const code=/^[A-Z]{3}$/.test(currency) ? currency : '';
  return [
    'Date (UTC),Mode,Currency,Revenue,Bookings,Gross margin,Average booking,Flights,Hotels,Tours,Other',
    ...rows.map((r,i)=>[dateKey(time-(rows.length-1-i)*DAY),mode==='live'?'Live':'Test',code,
      amount(r,'sales').toFixed(2),r.count,amount(r,'margin').toFixed(2),amount(r,'average').toFixed(2),
      r.flights,r.hotels,r.tours,r.count-r.flights-r.hotels-r.tours].join(','))
  ].join('\r\n')+'\r\n';
}
