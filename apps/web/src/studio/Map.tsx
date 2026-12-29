import { useState } from 'preact/hooks';
import { Map, LocateFixed, Plus, Minus } from 'lucide';
import { airport, airports, type Plan, type Route } from '@trypora/core/studio';
import { city,l,money,Icon,Modal } from './ui';

type Point={x:number;y:number};
export function frame(r:Route,wide:boolean,zoom:number) {
  const a=airport(r.from)!,b=airport(r.to)!;
  const span=wide?230/zoom:Math.max(40,Math.abs(a[4]-b[4])*1.65,Math.abs(a[3]-b[3])*3.8);
  const height=span/(wide?2.05:2.2);
  const cx=wide&&zoom===1?27:(a[4]+b[4])/2,cy=wide&&zoom===1?30:(a[3]+b[3])/2+height*.09;
  const x0=Math.max(-180,Math.min(180-span,cx-span*.5)),y0=Math.min(90,cy+height*.5);
  const project=(lat:number,lon:number):Point=>({x:(lon-x0)/span*100,y:(y0-lat)/height*100});
  return {project,from:project(a[3],a[4]),to:project(b[3],b[4]),
    image:{width:360/span*100+'%',height:180/height*100+'%',left:-(x0+180)/span*100+'%',top:-(90-y0)/height*100+'%'}};
}
function Atlas({plan,wide,zoom,select}:{plan:Plan;wide:boolean;zoom:number;select:(code:string)=>void}){
  const {from:a,to:b,image,project}=frame(plan.route,wide,zoom);
  const controlX=(a.x+b.x)*.5, controlY=Math.max(1,Math.min(a.y,b.y)-30);
  return <div class={'tp-atlas'+(wide?' tp-bigmap':'')} dir="ltr">
    <img class="tp-satellite" src="/space/v2/earth-day-4k.webp" style={image} alt=""/>
    <div class="tp-mapwash"/>
    <svg class="tp-line" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
      <path d={'M'+a.x+' '+a.y+' Q'+controlX+' '+controlY+' '+b.x+' '+b.y} vectorEffect="non-scaling-stroke" fill="none" stroke="#f6c380" strokeWidth="2" strokeDasharray="5 4"/>
    </svg>
    {airports.map(([code,en,arabic,lat,lon])=>{
      const p=project(lat,lon),from=code===plan.route.from,to=code===plan.route.to;
      if(p.x<1||p.x>99||p.y<1||p.y>99||(!wide&&!from&&!to))return null;
      const f=plan.map.find(x=>x.code===code);
      return <button key={code} class={'tp-pin '+(from?'tp-origin':to?'tp-dest':'')} disabled={from}
        title={city(code)+(f?' · '+money(f.amount):'')} aria-label={city(code)+(f?' · '+money(f.amount):'')}
        style={{left:p.x+'%',top:p.y+'%'}} onClick={()=>select(code)}>
        <i/>{(from||to||wide)&&<span>{code}</span>}
      </button>;
    })}
    {!wide&&<div class="tp-distance">{plan.distance.toLocaleString('en')} km</div>}
  </div>
}
export function RouteMap({plan,choose}:{plan:Plan;choose:(r:Route)=>void}){
  const [open,set]=useState(false),[zoom,setZoom]=useState(1),[limit,budget]=useState(0);
  const select=(to:string)=>{choose({...plan.route,to});set(false)};
  return <div class="tp-map">
    <Atlas plan={plan} wide={false} zoom={1} select={()=>set(true)}/>
    <button class="tp-mapopen" onClick={()=>set(true)}><Icon icon={Map}/>{l('Explore map','استكشف الخريطة')}</button>
    {open&&<Modal wide title={l('Fly from ','رحلات من ')+city(plan.route.from)} close={()=>set(false)}>
      <div class="tp-maplarge">
        <Atlas plan={plan} wide zoom={zoom} select={select}/>
        <div class="tp-zoom">
          <button class="tp-icon" disabled={zoom>=8} aria-label={l('Zoom in','تكبير')} onClick={()=>setZoom(zoom*2)}><Icon icon={Plus}/></button>
          <button class="tp-icon" aria-label={l('Reset map','إعادة الخريطة')} onClick={()=>setZoom(1)}><Icon icon={LocateFixed}/></button>
          <button class="tp-icon" disabled={zoom<=1} aria-label={l('Zoom out','تصغير')} onClick={()=>setZoom(zoom/2)}><Icon icon={Minus}/></button>
        </div>
      </div>
      <label class="tp-row">{l('Maximum total fare','الحد الأعلى للسعر')}
        <select value={limit} onChange={e=>budget(+e.currentTarget.value)}>{[0,500,1000,2000,5000].map(v=><option value={v}>{v?money(v*100):l('Any budget','أي ميزانية')}</option>)}</select></label>
      <div class="tp-maplist">{plan.map.filter(f=>!limit||f.amount<=limit*100).sort((a,b)=>a.amount-b.amount).map(f=>
        <button key={f.code} onClick={()=>select(f.code)}><span>{city(f.code)} · {f.code}</span><strong>{money(f.amount)}</strong></button>)}
        {limit>0&&!plan.map.some(f=>f.amount<=limit*100)&&<p>{l('No fares in this range.','لا توجد أسعار ضمن الميزانية.')}</p>}
      </div>
    </Modal>}
  </div>;
}
