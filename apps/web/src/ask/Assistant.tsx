import { h, render } from 'preact';
import { useState, useRef, useEffect } from 'preact/hooks';
import { Mic, Volume2, VolumeX, X, Send, Square, Plane, BedDouble, RotateCcw, type IconNode } from 'lucide';
import type { SearchResponse, Locale } from '@trypora/core/schema';
import { getCurrency, getJson, locale, moneyAs } from '../scripts/common';
import { buildQuery } from '../scripts/search-query';
import { blank, parseTrip, params, missing, ranked, pickNumber, priceOf, currencyOf, type Trip } from './trip';
import { describe, Offers, setup, examples, titleOf, type L } from './Offers';
import { today } from './dates';
import { listen, recognizer, say } from './speech';
import Editor from './Editor';
import './ask.css';

function Icon({icon}:{icon:IconNode}){
  return <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85"
    stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">{icon.map(([tag,attrs])=>h(tag,attrs))}</svg>;
}

function seed():Trip {
  const value=(name:string)=>document.querySelector<HTMLInputElement>('[data-search-form] [name="'+name+'"]')?.value||'';
  const airport=(s:string)=>/^[A-Z]{3}$/.test(s)?s:'';
  const trip=blank(airport(value('from'))||'JED');
  trip.to=airport(value('to'));
  const url=new URLSearchParams(location.search);
  if(url.get('category')==='hotels'||value('category')==='hotels'){
    trip.category='hotels';trip.city=(url.get('location')||'').slice(0,80);
    trip.to=airport(url.get('dest')||'');
  }
  if(!location.pathname.endsWith('/search/'))return trip;
  const q=buildQuery(url);
  if(!['flights','hotels'].includes(String(q.category))||q.tripType==='multi')return blank();
  const isHotel=q.category==='hotels';
  if(!isHotel){trip.from=airport(String(q.origin));trip.to=airport(String(q.destination))}
  return {...trip,start:String(q.departDate||''),end:String(q.returnDate||''),round:q.tripType==='round',adults:Number(q.adults),
    rooms:Number(q.rooms||1),family:!!(q.children||q.infants),cabin:q.cabin==='premium'||q.cabin==='first'||q.cabin==='business'?q.cabin:'economy'};
}

function prompts(l:L,p:Trip) {
  return {
    unclear:l('Try a city, airport code, date or number of adults.','جرّب اسم مدينة أو رمز مطار أو تاريخاً أو عدد البالغين.'),
    both:l('Which should we find first, a flight or a hotel?','بماذا نبدأ، رحلة أم فندق؟'),
    many:l('Use the full search form for multi-city trips.','استخدم نموذج البحث الكامل للرحلات متعددة المدن.'),
    family:l('Add children and their ages in the full search form for accurate pricing.','أضف الأطفال وأعمارهم في نموذج البحث الكامل للحصول على السعر الصحيح.'),
    from:l('Where are you flying from? Say the city or enter its three-letter airport code.','من أين ستسافر؟ اذكر المدينة أو أدخل رمز المطار.'),
    to:l('Where are you flying to? Say the city or enter its three-letter airport code.','إلى أين ستسافر؟ اذكر المدينة أو أدخل رمز المطار.'),
    city:l('Which city would you like to stay in? You can also use Edit trip.','في أي مدينة ترغب بالإقامة؟ يمكنك أيضًا تعديل الرحلة.'),
    same:l('Choose a different arrival airport.','اختر مطار وصول مختلفًا.'),
    start:p.category==='hotels'?l('What is your check-in date?','متى ستسجّل الدخول؟'):l('When would you like to fly?','متى تريد السفر؟'),
    end:p.category==='hotels'?l('When will you check out, or how many nights will you stay?','متى ستغادر الفندق أو كم ليلة ستقيم؟'):l('Which date will you fly back?','ما تاريخ العودة؟'),
    people:l('Choose 1 to 9 adults and up to 8 rooms, with an adult in every room.','اختر من بالغ واحد إلى 9 بالغين وبحد أقصى 8 غرف مع بالغ في كل غرفة.'),
    nights:l('How many nights? Choose between 1 and 365.','كم ليلة؟ اختر بين ليلة و365 ليلة.'),
    stars:l('Choose a hotel rating up to five stars.','اختر تصنيفًا يصل إلى خمس نجوم.'),
  };
}

function Assistant({dialog}:{dialog:HTMLDialogElement}){
  const [lang,setLang]=useState<Locale>(locale());
  const l:L=(en,ar)=>lang==='ar'?ar:en;
  const [trip,setTrip]=useState<Trip>(seed);
  const [text,setText]=useState(''),[question,asked]=useState(''),[answer,setAnswer]=useState('');
  const [interim,transcript]=useState(''),[feedback,note]=useState('');
  const [busy,pending]=useState(false),[listening,hearing]=useState(false),[editing,edit]=useState(false);
  const [result,found]=useState<SearchResponse>(),[selected,choose]=useState<number>();
  const [sample,practice]=useState(false),[started,start]=useState(false);
  const [audio,enable]=useState<boolean|undefined>();
  const mic=useRef<(()=>void)|null>(null),request=useRef<AbortController|null>(null);
  const content=useRef<HTMLDivElement>(null);
  const engine=recognizer(), canSpeak=!!window.speechSynthesis&&!!window.SpeechSynthesisUtterance;
  const options=result?ranked(trip,result.offers,result.currency).slice(0,3):[];
  const summary=describe(trip,lang,l);
  const speak=(s:string)=>{
    if(!canSpeak||!s||!dialog.open||document.hidden)return;
    const error=()=>note(l('Voice playback is unavailable. You can read the response here.','تعذر تشغيل الصوت. يمكنك قراءة الرد هنا.'));
    try{say(s,lang,error)}catch{error()}
  };
  function stop(){
    mic.current?.();mic.current=null;hearing(false);transcript('');
    if(canSpeak)window.speechSynthesis.cancel();
  }
  function abort(){request.current?.abort();request.current=null;pending(false)}
  function clear(){
    abort();stop();found(undefined);choose(undefined);setTrip(blank());asked('');setAnswer('');setText('');start(false);note('');edit(false);practice(false);
  }
  useEffect(()=>{
    const hide=()=>{if(document.hidden)stop()};
    const leave=()=>dialog.close();
    document.addEventListener('visibilitychange',hide);
    window.addEventListener('pagehide',leave);
    return ()=>{
      mic.current?.();request.current?.abort();
      if(canSpeak)window.speechSynthesis.cancel();
      document.removeEventListener('visibilitychange',hide);
      window.removeEventListener('pagehide',leave);
    };
  },[]);
  useEffect(()=>{content.current?.scrollTo({top:0})},[answer,selected,editing,question]);
  function reply(s:string,read=audio,voiceText=s){
    setAnswer(s);
    if(read)speak(voiceText);
  }
  function select(i?:number,read=audio) {
    stop();note('');
    if(i===undefined){choose(undefined);reply(l('Choose an option to review.','اختر عرضاً لمراجعته.'),read);return}
    const o=options[i];
    if(!o){reply(l('Choose a number from the options shown.','اختر رقماً من الخيارات المعروضة.'),read);return}
    choose(i);
    const prompt=sample?l('Practice only. This is a sample trip.','هذه رحلة تجريبية فقط.'):
      setup?l('Review your trip. Booking is off during setup.','راجع رحلتك. الحجز متوقف خلال الإعداد.'):
      l('Review your trip, then tap to continue. Nothing has been booked.','راجع تفاصيل رحلتك واضغط للمتابعة. لم يتم الحجز بعد.');
    reply(prompt,read,titleOf(o)+'. '+moneyAs(priceOf(o),currencyOf(o))+'. '+prompt);
  }
  function show(p:Trip,r:SearchResponse,isExample:boolean,read=audio){
    found(r);practice(isExample);choose(undefined);
    const results=ranked(p,r.offers,r.currency);
    const lead=isExample?l('Practice only. ','للتجربة فقط. '):'';
    if(!results.length){
      const msg=r.offers.length?l('No match for those filters. Try clearing them.','لا يوجد تطابق. جرّب إزالة الفلاتر.'):
        setup && !r.providers.length?l('No supplier returned offers. You can try a practice search below.','لم تتوفر عروض من المزوّدين. يمكنك تجربة البحث أدناه.'):
        r.providers.some(x=>x.status==='error'||x.status==='timeout')?l('The supplier did not respond. Please retry.','لم يستجب المزوّد. أعد المحاولة.'):
        l('No offers came back. Try different dates or a different city.','لا توجد عروض. جرّب تواريخ أو مدينة أخرى.');
      reply(lead+msg,read);return;
    }
    const first=results[0];
    const prompt=lead+l('I found '+results.length+(results.length===1?' option.':' options.')+' Say “review option one” or pick one below.',
      'وجدت '+results.length+' من الخيارات. قل «الخيار الأول» أو اختر عرضًا أدناه.');
    const spoken=describe(p,lang,l);
    reply(prompt,read,lead+spoken.main+'. '+spoken.dates+'. '+l('Option one. ','الخيار الأول. ')+titleOf(first)+'. '+
      moneyAs(priceOf(first),currencyOf(first))+'. '+l('Say review option one to see details.','قل الخيار الأول لعرض التفاصيل.'));
  }
  async function run(p:Trip,read=audio,demo=false) {
    abort();stop();edit(false);start(true);setTrip(p);note('');choose(undefined);found(undefined);practice(false);
    const why=missing(p,today());
    if(why){reply(prompts(l,p)[why],read);return}
    const query=buildQuery(params(p));
    if(p.currency)query.currency=p.currency;
    if(setup&&demo){show(p,examples(p,p.currency||getCurrency(),l),true,read);return}
    const controller=new AbortController();
    request.current=controller;pending(true);setAnswer(p.category==='flights'?l('Checking flights…','أبحث عن الرحلات…'):l('Checking hotels…','أبحث عن الفنادق…'));
    const timeout=setTimeout(()=>controller.abort(),35000);
    try{
      const r=await getJson<SearchResponse>('/search',{method:'POST',body:JSON.stringify(query),signal:controller.signal});
      if(request.current===controller && dialog.open) show(p,r,false,read);
    }catch(e){
      if(request.current===controller && dialog.open)reply((e as {status?:number}).status===429?
        l('Please wait a minute, then retry.','انتظر دقيقة ثم أعد المحاولة.'):l('I couldn’t complete the search. Check your trip and retry.','تعذّر إكمال البحث. راجع تفاصيل الرحلة وحاول مجدداً.'),read);
    }finally{
      clearTimeout(timeout);
      if(request.current===controller){request.current=null;pending(false)}
    }
  }
  function ask(query:string,voice=false) {
    const q=query.trim();
    if(!q||busy)return;
    stop();note('');setText('');
    const read=audio??(voice&&canSpeak);
    if(voice&&audio===undefined)enable(read);
    if(/^(?:start over|reset|new trip|ابدأ من جديد|رحلة جديدة)[.!]?$/i.test(q)){clear();return}
    if(/@|\d(?:[ -]?\d){11,}|password|cvv|card number|passport number|رقم (?:الجواز|البطاقة)/i.test(q)){
      note(l('Use trip details only. Enter personal or payment information at checkout.','استخدم تفاصيل السفر فقط. أدخل البيانات الشخصية وبيانات الدفع في صفحة الحجز.'));return;
    }
    asked(q);
    const i=pickNumber(q);
    if(i!==undefined&&options.length){select(i,read);return}
    if(/^(?:book(?: it| now)?|confirm|pay|احجز|احجزها|ادفع|تأكيد)[.!]?$/i.test(q)){
      if(options.length===1||selected!==undefined)select(selected??0,read);
      else reply(options.length?l('Which option would you like to review?','أي عرض تريد مراجعته؟'):
        l('Find a flight or hotel first. I can help you review it before checkout.','ابحث أولاً عن رحلة أو فندق، ثم راجع العرض قبل الحجز.'),read);
      return;
    }
    const parsed=parseTrip(q,trip,today(),lang);
    if(parsed.issue){choose(undefined);reply(prompts(l,trip)[parsed.issue],read);return}
    void run(parsed.trip,read,sample);
  }
  function toggleMic(){
    if(listening){stop();return}
    if(!engine||busy)return;
    stop();note('');hearing(true);
    try{
      mic.current=listen(engine,lang,transcript,(words,error)=>{
        mic.current=null;hearing(false);transcript('');
        if(error){
          const denied=error==='not-allowed'||error==='service-not-allowed';
          note(denied?l('Microphone access is blocked. Allow it in browser settings or type below.','الميكروفون محظور. اسمح باستخدامه من إعدادات المتصفح أو اكتب طلبك.'):
            l('I couldn’t hear that. Try again or type your request.','تعذر سماع طلبك. حاول مجددًا أو اكتب طلبك.'));
        }else ask(words,true);
      });
    }catch{hearing(false);note(l('Microphone unavailable. Type your request below.','الميكروفون غير متاح. اكتب طلبك أدناه.'))}
  }
  const flight=l('Jeddah to Dhaka tomorrow for two adults','من جدة إلى دكا غدًا لشخصين');
  const hotel=l('Hotel in Dubai tomorrow for three nights','فندق في دبي غدًا لمدة ثلاث ليال');
  const micLabel=listening?l('Stop listening','إيقاف الاستماع'):l('Tap to speak','اضغط للتحدث');
  const mute=audio?l('Mute replies','كتم الردود'):l('Read replies aloud','قراءة الردود صوتيًا');
  return <div class="ask-shell" dir={lang==='ar'?'rtl':'ltr'} lang={lang}>
    <div class="ask-top">
      <h2 id="ask-heading"><span>TryPora</span> {l('Ask AI','مساعد السفر')}</h2>
      <button class="ask-icon ask-language" type="button" onClick={()=>{clear();setLang(lang==='ar'?'en':'ar')}}>{l('عربي','EN')}</button>
      {canSpeak&&<button class="ask-icon" type="button" onClick={()=>{if(audio)window.speechSynthesis.cancel();else speak(answer||l('Where would you like to go?','إلى أين ترغب بالسفر؟'));enable(!audio)}} aria-pressed={!!audio} aria-label={mute} title={mute}><Icon icon={audio?Volume2:VolumeX}/></button>}
      <button class="ask-icon" aria-label={l('Close','إغلاق')} type="button" onClick={()=>dialog.close()}><Icon icon={X}/></button>
    </div>
    <div class="ask-content" ref={content}>
      {!started && !editing && <div class="ask-intro">
        <div class="ask-wave" aria-hidden="true" data-active={listening}>{[9,18,32,22,41,58,32,43,24,14,24,35,51,62,39,28,43,26,15,7].map((height,i)=><i style={{height:height+'px',animationDelay:(-i*.17)+'s'}}/>)}</div>
        <h3>{l('Where to next?','ما وجهتك القادمة؟')}</h3>
        <p>{l('Tell me your cities, dates and who’s traveling. I’ll compare flights or hotels.','أخبرني بالوجهة والتواريخ وعدد المسافرين لأقارن لك الرحلات أو الفنادق.')}</p>
        <div class="ask-examples">
          <button type="button" disabled={listening} onClick={()=>ask(flight)}><Icon icon={Plane}/>{flight}</button>
          <button type="button" disabled={listening} onClick={()=>ask(hotel)}><Icon icon={BedDouble}/>{hotel}</button>
        </div>
      </div>}
      {question&&<p class="ask-query" dir="auto">{question}</p>}
      <div role="status" aria-live="polite" aria-atomic="true">{answer&&<p class="ask-answer">{answer}</p>}</div>
      {editing?<Editor trip={trip} l={l} run={p=>void run(p,audio,sample)} cancel={()=>edit(false)}/>:
        started&&<section class="ask-summary">
          <div class="ask-row"><strong>{summary.main}</strong>
            <button class="ask-link" type="button" disabled={busy||listening} onClick={()=>{stop();edit(true)}}>{l('Edit trip','تعديل الرحلة')}</button>
          </div>
          {summary.dates&&<div>{summary.dates}</div>}
          <div>{summary.info}</div>
        </section>}
      {!editing&&<>
        {busy&&<button class="ask-link" type="button" onClick={()=>{abort();setAnswer(l('Search stopped.','توقف البحث.'))}}>{l('Stop search','إيقاف البحث')}</button>}
        {result&&<Offers l={l} trip={trip} result={result} offers={options} selected={selected} pick={select} sample={sample}/>}
        {started&&!busy&&!options.length&&<div class="ask-tools">
          {setup&&result&&!result.offers.length&&!sample&&<button class="ask-action" type="button" onClick={()=>void run(trip,audio,true)}>{l('Try sample options','جرّب عروضًا توضيحية')}</button>}
          {result && !!result.offers.length&&<button class="ask-link" type="button" onClick={()=>ask('Clear filters')}>{l('Clear filters','إلغاء الفلاتر')}</button>}
          {!missing(trip,today())&&!sample&&<button class="ask-link" type="button" onClick={()=>void run(trip)}>{l('Retry search','إعادة البحث')}</button>}
          {trip.family&&<button class="ask-link" type="button" onClick={()=>{dialog.close();const panel=document.querySelector<HTMLDetailsElement>('[data-edit-search]');if(panel)panel.open=true;document.querySelector<HTMLButtonElement>('[data-cat="'+trip.category+'"]')?.click();document.querySelector('[data-search-form]')?.scrollIntoView()}}>{l('Open search form','فتح نموذج البحث')}</button>}
        </div>}
        {started && !busy && selected===undefined && trip.category==='flights' && trip.to && trip.start && !trip.family &&
          <button class="ask-link" type="button" onClick={()=>ask(l('Hotels there','فنادق هناك'))}>{l('Find a hotel there','ابحث عن فندق هناك')}</button>}
        {sample&&<button type="button" class="ask-link" onClick={()=>void run(trip)}>{l('Leave practice mode','الخروج من التجربة')}</button>}
      </>}
    </div>
    {!editing&&<div class="ask-bottom">
      <div class="ask-row">
        <span role="status" class="ask-feedback">{listening?(interim||l('Listening…','أستمع…')):feedback||(!engine?l('Type or use your keyboard microphone.','اكتب أو استخدم ميكروفون لوحة المفاتيح.'):micLabel)}</span>
        {(started||answer)&&<button type="button" class="ask-link" onClick={clear}><Icon icon={RotateCcw}/>{l('Start over','بدء جديد')}</button>}
      </div>
      <form method="dialog" class="ask-composer" onSubmit={e=>{e.preventDefault();ask(text)}}>
        {engine&&<button class="ask-mic" type="button" aria-label={micLabel} title={micLabel} aria-pressed={listening} disabled={busy} onClick={toggleMic}>
          <Icon icon={listening?Square:Mic}/></button>}
        <input type="text" autoComplete="off" aria-label={l('Your trip request','طلب السفر')} placeholder={l('Ask about a trip…','اكتب طلب السفر…')} maxLength={320}
          disabled={busy||listening} value={text} dir="auto" onInput={e=>setText(e.currentTarget.value)}/>
        <button type="submit" class="ask-icon ask-send" aria-label={l('Send','إرسال')} disabled={!text.trim()||busy||listening}><Icon icon={Send}/></button>
      </form>
      <small>{l('Trip details only. Keep ID and card details for checkout.','استخدم تفاصيل الرحلة فقط. أدخل الهوية وبيانات الدفع عند الحجز.')} {engine&&l('Your browser may process voice online.','قد يعالج المتصفح الصوت عبر الإنترنت.')}</small>
    </div>}
  </div>;
}

export function openAssistant(button:HTMLButtonElement) {
  if(document.querySelector('dialog.tp-voice'))return;
  const dialog=document.createElement('dialog');
  dialog.className='tp-voice';dialog.setAttribute('aria-labelledby','ask-heading');
  document.body.append(dialog);
  dialog.addEventListener('close',()=>{
    render(null,dialog);dialog.remove();button.focus({preventScroll:true});
  },{once:true});
  dialog.addEventListener('click',e=>{if(e.target===dialog)dialog.close()});
  render(<Assistant dialog={dialog}/>,dialog);
  dialog.showModal();
}
