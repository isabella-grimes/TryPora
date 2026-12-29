import { track } from '../scripts/analytics';
import { useState,useEffect,useRef } from 'preact/hooks';
import { Compass,Bell,Tickets,Gift,BriefcaseBusiness,Download,RefreshCw,ShieldCheck } from 'lucide';
import { type Plan,type Route,type Snapshot,type Quote,routeKey } from '@trypora/core/studio';
import { api,l,Icon,initialRoute,problem,noteText,type Page,type Act } from './ui';
import { RouteMap } from './Map';
import { Assistant } from './Assistant';
import { Search,Comparison } from './Planner';
import { Watch,Alerts } from './Alerts';
import { Checkout,Trips,Rewards,Agency,type Selection } from './Orders';

const tabs=[['plan',Compass,'Explore','استكشف'],['alerts',Bell,'Alerts','التنبيهات'],['trips',Tickets,'My trips','رحلاتي'],['rewards',Gift,'Rewards','المكافآت'],['agency',BriefcaseBusiness,'Agent desk','مكتب الوكيل']] as const;
const currentPage=():Page=>tabs.find(t=>t[0]===location.hash.slice(1))?.[0]||'plan';
export function Studio(){
  const [page,setPage]=useState<Page>(currentPage),[route,setRoute]=useState(()=>initialRoute(Date.now(),new URLSearchParams(location.search)));
  const [snapshot,setSnap]=useState<Snapshot>(),[plan,setPlan]=useState<Plan>(),[error,fail]=useState(''),[planError,pfail]=useState('');
  const [busy,wait]=useState(false),[retry,refresh]=useState(0),[agent,setAgent]=useState(false);
  const [watch,setWatch]=useState(false),[selection,setSelection]=useState<Selection>(),[quoteId,setQuote]=useState<string>();
  const [installInfo,setInstallInfo]=useState('');
  const latest=useRef<Snapshot|undefined>(undefined),tick=useRef(false),operation=useRef(false);
  function accept(s:Snapshot){
    const before=latest.current;
    if(before&&before.revision>s.revision)return;
    latest.current=s;setSnap(s);
    if(before&&typeof Notification!=='undefined'&&Notification.permission==='granted'&&'serviceWorker' in navigator){
      const known=new Set(before.state.notices.map(n=>n.id));
      for(const n of s.state.notices.filter(n=>!known.has(n.id)&&!n.read))navigator.serviceWorker.ready.then(reg=>reg.showNotification('TryPora · '+n.title,{body:noteText(n),icon:'/brand/favicon-192.png',tag:n.id})).catch(()=>{});
    }
  }
  const sync=async()=>{
    if(tick.current)return;
    tick.current=true;
    try{accept(await api<Snapshot>('sync'));fail('')}catch(e){fail(problem(e))}finally{tick.current=false}
  };
  useEffect(()=>{
    sync();
    const onVisible=()=>{if(!document.hidden)sync()};
    const timer=setInterval(onVisible,30000);
    document.addEventListener('visibilitychange',onVisible);window.addEventListener('online',onVisible);
    const hash=()=>setPage(currentPage());window.addEventListener('hashchange',hash);
    return()=>{clearInterval(timer);document.removeEventListener('visibilitychange',onVisible);window.removeEventListener('online',onVisible);window.removeEventListener('hashchange',hash)};
  },[]);
  const saleUntil=snapshot?.state.saleUntil||0;
  const clock=snapshot?.now||Date.now(),sale=saleUntil>clock;
  useEffect(()=>{
    let valid=true;setPlan(undefined);pfail('');
    api<Plan>('plan',route).then(p=>{if(valid)setPlan(p)}).catch(e=>{if(valid)pfail(problem(e))});
    return()=>{valid=false};
  },[routeKey(route),sale,retry]);
  useEffect(()=>{if(plan&&clock>=plan.validUntil)refresh(n=>n+1)},[clock,plan?.validUntil]);
  const act:Act=async op=>{
    if(operation.current)throw new Error('busy');
    operation.current=true;wait(true);fail('');
    try{const s=await api<Snapshot>('action',op);accept(s);return s}catch(e){fail(problem(e));throw e}finally{operation.current=false;wait(false)}
  };
  function go(p:Page){setPage(p);history.replaceState(null,'','#'+p)}
  function choose(r:Route){track('search_submitted','flights');setRoute({...r});go('plan');refresh(n=>n+1)}
  const start=(asAgent=false)=>{setAgent(asAgent);setQuote(undefined);setSelection(undefined);go('plan')};
  const showQuote=(q:Quote)=>{setQuote(q.id);setSelection(undefined)};
  const close=()=>{setQuote(undefined);setSelection(undefined)};
  async function install(){
    const w=window as Window&{studioInstallEvent?:{prompt:()=>Promise<void>;userChoice:Promise<{outcome:string}>}};
    if(w.studioInstallEvent){try{await w.studioInstallEvent.prompt();await w.studioInstallEvent.userChoice;delete w.studioInstallEvent;return;}catch{}}
    setInstallInfo(l('Open your browser menu and choose Install app or Add to Home Screen.','من قائمة المتصفح اختر تثبيت التطبيق أو الإضافة إلى الشاشة الرئيسية.'));
  }
  const snap=snapshot,quote=snap?.state.quotes.find(q=>q.id===quoteId);
  return <main class="container tp-shell">
    <div class="tp-banner"><span><Icon icon={ShieldCheck}/>{l('Private sandbox · sample fares and payments','بيئة اختبار خاصة · أسعار ومدفوعات تجريبية')}</span><button class="tp-link" onClick={install}><Icon icon={Download}/>{l('Install app','ثبّت التطبيق')}</button></div>
    {installInfo&&<div class="tp-box tp-head"><p>{installInfo}</p><button class="tp-link" onClick={()=>setInstallInfo('')}>{l('Dismiss','إغلاق')}</button></div>}
    <div class="tp-hero">
      <div class="tp-intro">
        <p>TryPora <span>{l('Trip studio','استوديو السفر')}</span></p>
        <h1>{l('Where to next?','إلى أين رحلتك القادمة؟')}</h1>
        <div class="tp-sub">{l('Discover a smarter way to fly. Compare fares, find the right day and manage your journey in one place.','قارن الأسعار، اعثر على اليوم الأنسب وتابع رحلتك في مكان واحد.')}</div>
        <Assistant route={route} choose={choose} go={go}/>
      </div>
      {plan?<RouteMap plan={plan} choose={choose}/>:<div class="tp-hero-placeholder"/>}
    </div>
    <Search route={route} choose={choose} now={clock}/>
    <nav aria-label={l('Trip tools','أدوات الرحلة')} class="tp-tabs">
      {tabs.map(([id,icon,en,ar])=><button key={id} onClick={()=>go(id)} aria-current={page===id?'page':undefined}><Icon icon={icon}/>{l(en,ar)}{id==='alerts'&&!!snap?.state.notices.filter(n=>!n.read).length&&<b>{snap.state.notices.filter(n=>!n.read).length}</b>}</button>)}
    </nav>
    {(error||planError)&&<div class="tp-error tp-head" role="alert"><span>{error||planError}</span><button class="tp-outline" onClick={()=>{sync();refresh(n=>n+1)}}><Icon icon={RefreshCw}/>{l('Retry','حاول مجدداً')}</button></div>}
    {!snap?<div class="tp-box" role="status">{error?l('Sandbox unavailable.','بيئة الاختبار غير متاحة.'):l('Opening your workspace…','جارٍ فتح مساحة العمل…')}</div>:
      page==='plan'?plan?<div class="tp-stack"><Comparison key={routeKey(plan.route)+plan.validUntil} plan={plan} snap={snap} choose={choose} openFare={(fare,agent)=>{setQuote(undefined);setSelection({fare,route:plan.route,agent});track('checkout_started','flights')}} watch={()=>setWatch(true)} agent={agent} setAgent={setAgent}/> </div>:<div class="tp-box" role="status">{l('Checking sample fares…','جارٍ البحث عن الأسعار التجريبية…')}</div>:
      page==='alerts'?<Alerts snap={snap} act={act} choose={choose} watch={()=>plan?setWatch(true):go('plan')} back={()=>go('plan')} busy={busy}/>:
      page==='trips'?<Trips snap={snap} showQuote={showQuote} plan={()=>start()}/>:
      page==='rewards'?<Rewards snap={snap} plan={()=>start()}/>:
      <Agency snap={snap} act={act} showQuote={showQuote} plan={()=>start(true)}/>}
    {watch&&plan&&<Watch plan={plan} act={act} close={()=>setWatch(false)} done={()=>{setWatch(false);go('alerts')}}/>}
    {snap&&(selection||quote)&&<Checkout selection={selection} quote={quote} snap={snap} act={act} showQuote={showQuote} close={close} trips={()=>{close();go(quote?.agent?'agency':'trips')}} plan={()=>start(!!quote?.agent)}/>}
  </main>
}
