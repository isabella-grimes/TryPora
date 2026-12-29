import type { ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';
import type { Overview } from './Dashboard';
import { Glyph } from './Glyph';
import { StatusBadge } from './sales-ui';
import { amount, curve, dateKey, dateLabel, DAY, difference, period, quantity, reportCsv, scale, type Metric, type Point } from './dashboard-data';

const metrics: { key:Metric; label:string; icon:string; color:string }[] = [
  {key:'sales',label:'Total revenue',icon:'revenue',color:'teal'},
  {key:'count',label:'Bookings',icon:'bookings',color:'blue'},
  {key:'margin',label:'Gross margin',icon:'margin',color:'violet'},
  {key:'average',label:'Avg. booking value',icon:'average',color:'orange'},
];
const axisLabel = (n:number) => Math.abs(n)>=1e6 ? quantity(n/1e6)+'M' : Math.abs(n)>=1000 ? quantity(n/1000)+'k' : quantity(n);
const dayAt = (end:number, length:number, i:number) => dateLabel(end-(length-1-i)*DAY);
type Breakdown = ReturnType<typeof period>;
const show = (v:number,m:Metric) => (m==='average' ? v.toLocaleString('en-GB',{minimumFractionDigits:2,maximumFractionDigits:2}) : quantity(v));

function Spark({values, color}:{values:number[];color:string}) {
  if (values.length<2) return null;
  const id='fade-'+color;
  const line=curve(values,105,31,Math.min(...values),Math.max(...values));
  return <svg class="spark" viewBox="-1 -3 107 43" aria-hidden="true" preserveAspectRatio="none">
    <defs><linearGradient id={id} x1="0%" y1="0%" x2="0%" y2="100%">
      <stop stop-color="currentColor" stop-opacity=".25"/><stop offset="1" stop-color="currentColor" stop-opacity="0"/>
    </linearGradient></defs>
    <path d={line+' L105 40 H0 Z'} fill={'url(#'+id+')'}/>
    <path d={line} fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" vector-effect="non-scaling-stroke"/>
  </svg>;
}

function Metrics({period:p,currency,span}:{period:Breakdown;currency:string;span:number}) {
  return <div class="metric-grid">{metrics.map(({key,label,icon,color})=>{
    const value=amount(p.sum,key);
    const delta=difference(value,amount(p.prior,key));
    return <article key={key} class={'surface metric tone-'+color}>
      <div class="metric-title"><span class="tone-icon"><Glyph name={icon} size={19}/></span>{label}</div>
      <div class="metric-value">{key!=='count'&&<small>{currency}</small>}{show(value,key)}</div>
      <div class="metric-foot">
        <div class="metric-delta" title={'Compared with the previous '+span+' days'}>
          {delta!==null ? <strong class={delta<0?'fall':delta>0?'rise':''}>
            {!!delta && <Glyph name={delta<0?'decrease':'increase'} size={14}/>}{Math.abs(delta)}%
          </strong> : <span>{p.previous.length&&value?'New':'—'}</span>}
          <span>vs. prior {span} days</span>
        </div>
        {(p.detailed||key!=='margin') && <Spark values={p.rows.map(r=>amount(r,key))} color={color}/>}
      </div>
    </article>;
  })}</div>;
}

function Trend({period:p,currency,end}:{period:Breakdown;currency:string;end:number}) {
  const [metric,select]=useState<'sales'|'count'>('sales');
  const [hover,set]=useState<number|null>(null);
  const data=p.rows.map(r=>amount(r,metric)),before=p.previous.map(r=>amount(r,metric));
  const length=data.length,last=length-1;
  const active=hover===null ? null : Math.min(last,hover);
  const {ticks,low,high}=scale(data.concat(before));
  const line=(v:number[])=>curve(v,600,200,low,high);
  const height=(n:number)=>(high-n)*100/(high-low)+'%';
  const left=(n:number)=>n*100/Math.max(last,1)+'%';
  const date=(n:number)=>dayAt(end,length,n);
  const positions=Array.from({length:Math.min(6,length)},(_,i)=>Math.round(i*last/Math.min(5,last||1)));
  const x=active??last;
  const unit=metric==='count'?'bookings':currency;
  const ariaValue=date(x)+', '+quantity(data[x])+' '+unit+(before.length?', previous '+quantity(before[x])+' '+unit:'');
  return <section class="surface trend">
    <div class="panel-head"><h2>{metric==='sales'?'Revenue':'Booking'} overview</h2>
      <div class="metric-tabs" role="group" aria-label="Chart metric">
        <button type="button" aria-pressed={metric==='sales'} onClick={()=>select('sales')}>Revenue</button>
        <button type="button" aria-pressed={metric==='count'} onClick={()=>select('count')}>Bookings</button>
      </div>
    </div>
    <div class="trend-legend">
      <span>Last {length||30} days{metric==='sales'&&currency?' ('+currency+')':''}</span>
      {!!before.length&&<span>Previous {length} days</span>}
    </div>
    {!length ? <p class="empty-insight">No confirmed bookings in this period.</p> :
    <div class="plot" role="slider" tabIndex={0} aria-label="Daily comparison, use left and right arrows"
      aria-valuemin={0} aria-valuemax={last} aria-valuenow={x} aria-valuetext={ariaValue}
      onFocus={()=>set(v=>v??last)} onBlur={()=>set(null)}
      onKeyDown={e=>{
        const keys:Record<string,number>={ArrowLeft:x-1,ArrowRight:x+1,Home:0,End:last,ArrowDown:x-1,ArrowUp:x+1};
        if(e.key==='Escape')set(null);
        if(Object.hasOwn(keys,e.key)){e.preventDefault();set(Math.max(0,Math.min(last,keys[e.key])));}
      }}
      onPointerMove={e=>{const rect=e.currentTarget.getBoundingClientRect();set(Math.max(0,Math.min(last,Math.round(last*(e.clientX-rect.left)/rect.width))))}}
      onPointerLeave={()=>set(null)}>
      {ticks.map(v=><div key={v} class="axis-y" style={{top:height(v)}}><span>{axisLabel(v)}</span></div>)}
      {positions.map(i=><span key={i} class="axis-x" style={{left:left(i)}}>{date(i)}</span>)}
      <svg viewBox="0 0 600 200" width="100%" height="100%" preserveAspectRatio="none" aria-hidden="true">
        <defs><linearGradient id="overview-teal" x1="0%" y1="0%" x2="0%" y2="100%">
          <stop stop-color="var(--chart-teal)" stop-opacity=".25"/><stop offset="1" stop-color="var(--chart-teal)" stop-opacity=".012"/>
        </linearGradient></defs>
        <path d={line(data)+' L600 200 H0 Z'} fill="url(#overview-teal)"/>
        {!!before.length&&<path d={line(before)} class="prior-path" stroke-width="2" stroke-dasharray="5 5" fill="none" vector-effect="non-scaling-stroke"/>}
        <path d={line(data)} class="now-path" stroke-width="2.8" fill="none" vector-effect="non-scaling-stroke"/>
      </svg>
      {active!==null&&<>
        <div class="plot-marker" style={{left:left(x)}}><span style={{top:height(data[x])}}/></div>
        <div class={'plot-note'+(x>last/2?' left':'')} style={{left:left(x)}}>
          <span>{date(x)}</span><b>{quantity(data[x])} {unit}</b>
          {!!before.length&&<small>{dayAt(end-length*DAY,length,x)} · {quantity(before[x])}</small>}
        </div>
      </>}
    </div>}
  </section>;
}

function Mix({sum,detail}:{sum:Point;detail:boolean}) {
  const list=[
    {label:'Flights',icon:'flights',value:sum.flights,color:'teal'},
    {label:'Hotels',icon:'hotels',value:sum.hotels,color:'blue'},
    {label:'Tours',icon:'tours',value:sum.tours,color:'orange'},
    {label:'Other',icon:'trip',value:sum.count-sum.flights-sum.hotels-sum.tours,color:'violet'},
  ].filter(r=>r.label!=='Other'||r.value>0);
  let offset=0;
  const whole=sum.count||1;
  return <section class="surface mix">
    <div class="panel-head"><h2>Bookings by service</h2><Glyph name="sales" size={19}/></div>
    {(!sum.count||detail)?<>
      <div class="ring-figure">
        <svg aria-hidden="true" viewBox="0 0 120 120" fill="none" stroke-width="13">
          {!sum.count&&<circle r="50" cx="60" cy="60" stroke="var(--line)"/>}
          {list.map(r=>{
            if(!r.value)return null;
            const length=100*r.value/whole,gap=length===100?0:Math.min(length/3,.74);
            const start=offset+gap/2;
            offset+=length;
            return <circle key={r.icon} class={'tone-'+r.color} r="50" cx="60" cy="60" pathLength={100}
              stroke="var(--chart-color)" stroke-dasharray={(length-gap)+' 100'} stroke-dashoffset={-start} transform="rotate(-90 60 60)"/>;
          })}
        </svg>
        <div><strong>{quantity(sum.count)}</strong><span>Bookings</span></div>
      </div>
      <ul>{list.map(r=><li class={'tone-'+r.color} key={r.icon}>
        <Glyph name={r.icon} size={17}/><span>{r.label}</span><b>{quantity(r.value)}</b><small>{Math.round(1000*r.value/whole)/10}%</small>
      </li>)}</ul>
    </>:<p class="empty-insight">Service breakdown unavailable.</p>}
  </section>;
}

function Recent({d}:{d:Overview}) {
  const href='#/bookings?mode='+d.mode;
  return <section class="surface recent">
    <div class="panel-head"><h2>Recent bookings</h2><a href={href}>View all <Glyph name="right" size={16}/></a></div>
    {!d.bookings.length?<p class="empty-insight">No bookings yet.</p>:<table>
      <thead><tr>{['Reference','Customer','Service','Date','Amount','Status',''].map(s=><th key={s} scope="col">{s}</th>)}</tr></thead>
      <tbody>{d.bookings.map((b,i)=>{
        const link='#/bookings/'+encodeURIComponent(b.id);
        const initials=(b.lead_name||'').trim().split(/\s+/).slice(0,2).map(s=>s.charAt(0)).join('').toUpperCase();
        return <tr key={b.id} onClick={e=>{if(!(e.target as Element).closest('a')) location.hash=link;}}>
          <td class="ref-col"><a href={link}>{b.ref}</a></td>
          <td class="customer-col"><div><span class={'avatar-letter tone-'+['blue','orange','violet','teal'][i%4]} aria-hidden="true">{initials||'–'}</span>{b.lead_name||'Guest'}</div></td>
          <td class="service-col"><div><Glyph name={b.category} size={16}/><span title={b.summary}>{b.summary||b.category}</span></div></td>
          <td class="date-col">{dateLabel(b.created_at)} {new Date(b.created_at).getUTCFullYear()}</td>
          <td class="price-col">{b.currency} {quantity(b.sell_minor/100)}</td>
          <td class="state-col"><StatusBadge s={b.status}/></td>
          <td class="arrow-col"><Glyph name="right" size={16}/></td>
        </tr>;
      })}</tbody>
    </table>}
  </section>;
}

export function Insights({d,modeSwitch,busy,refresh}:{d:Overview;modeSwitch:ComponentChildren;busy:boolean;refresh:()=>void}) {
  const [span,range]=useState(30),[chosen,choose]=useState('');
  const sales=d.sales.find(s=>s.currency===chosen)??d.sales[0];
  const currency=sales?.currency??'';
  const p=period(sales,span);
  const preview=import.meta.env.PUBLIC_TRYPORA_PREVIEW==='1';
  function download(){
    const url=URL.createObjectURL(new Blob([reportCsv(p.rows,currency,d.at,d.mode)],{type:'text/csv;charset=utf-8'}));
    const a=document.createElement('a');
    a.download=['TryPora',d.mode,currency,span+'days',dateKey(d.at)].join('-')+'.csv';
    a.href=url;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  return <>
    <header class="overview-head">
      <div>
        <h1>Dashboard</h1>
        <div class="dashboard-line">
          {preview?'Sample data · ':d.mode==='test'?'Test data · ':''}
          Updated {new Date(d.at).toLocaleTimeString('en-GB',{hour:'2-digit',minute:'2-digit',timeZone:'UTC'})} UTC
          {d.system.state!=='ok'&&<a href="#/dashboard?panel=status">Review system health</a>}
        </div>
      </div>
      <div class="report-actions">
        {modeSwitch}
        {d.sales.length>1&&<select aria-label="Currency" value={currency} onChange={e=>choose(e.currentTarget.value)}>
          {d.sales.map(s=><option key={s.currency}>{s.currency}</option>)}</select>}
        <label class="range-pick"><Glyph name="calendar" size={17}/>
          <select aria-label="Reporting period" value={span} onChange={e=>range(Number(e.currentTarget.value))} disabled={!p.detailed}>
            {[7,14,30].map(n=><option key={n} value={n}>Last {n} days</option>)}
          </select><Glyph name="down" size={16}/>
        </label>
        <button type="button" class="b reload" aria-label="Refresh dashboard" title="Refresh dashboard" onClick={refresh} disabled={busy}><Glyph name="refresh" size={17}/></button>
        <button type="button" class="b primary" disabled={!p.detailed} onClick={download} aria-label="Export CSV" title="Export daily totals as CSV"><Glyph name="export" size={17}/>Export<span> CSV</span></button>
      </div>
    </header>
    <Metrics period={p} currency={currency} span={span}/>
    <div class="insight-grid">
      <Trend key={currency+d.mode} period={p} currency={currency} end={d.at}/>
      <Mix sum={p.sum} detail={p.detailed}/>
    </div>
    <Recent d={d}/>
    {!!sales&&<details class="surface snapshots">
      <summary>Sales summary · {currency}</summary>
      <div>{([['Today',sales.today],['Last 7 days',sales.week],['Last 30 days',sales.month]] as const).map(([label,row])=>
        <div key={label}>{label}<b>{currency} {quantity(row[1]/100)}</b>{row[0]} bookings</div>)}
        <div>Refunds<b>{currency} {quantity(sales.refunded/100)}</b>Last 30 days</div>
      </div>
    </details>}
  </>;
}
