/* Browser-only fixtures. Loaded ONLY for PUBLIC_TRYPORA_PREVIEW=1. No traffic is sent to any supplier. */
(() => {
  const fetchAsset=window.fetch.bind(window);
  const ar=document.documentElement.lang==='ar';
  const lang=(en,arabic)=>ar?arabic:en;
  const places=[['JED','Jeddah','جدة','SA'],['RUH','Riyadh','الرياض','SA'],['DXB','Dubai','دبي','AE'],['LHR','London','لندن','GB'],['IST','Istanbul','إسطنبول','TR'],['DAC','Dhaka','دكا','BD'],['DOH','Doha','الدوحة','QA'],['CAI','Cairo','القاهرة','EG'],['MED','Madinah','المدينة المنورة','SA'],['LON','London','لندن','GB'],['MCT','Muscat','مسقط','OM'],['BKK','Bangkok','بانكوك','TH']].map(([code,en,ar,country])=>({code,type:'airport',name:{en,ar},city:{en,ar},country}));
  const cities=Object.fromEntries(places.map(p=>[p.code,p.city[ar?'ar':'en']]));
  const reply=(x,status=200)=>Promise.resolve(new Response(JSON.stringify(x),{status,headers:{'content-type':'application/json'}}));
  const denied=()=>reply({error:lang('This action is disabled in the design preview. No request was sent.','هذا الإجراء معطل في المعاينة. لم يتم إرسال أي طلب.')},403);
  const read=(key,fallback)=>{try{return JSON.parse(sessionStorage.getItem(key)||'null')||fallback}catch{return fallback}};
  const write=(key,value)=>{try{sessionStorage.setItem(key,JSON.stringify(value))}catch{}};
  function sample(q){
    const cat=q.category||'flights',cur=['SAR','GBP','USD','EUR'].includes(q.currency)?q.currency:'SAR',f={SAR:1,GBP:.21,USD:.27,EUR:.25}[cur];
    const date=q.departDate||new Date(Date.now()+86400000*14).toISOString().slice(0,10),end=q.returnDate||new Date(Date.parse(date)+86400000*4).toISOString().slice(0,10);
    const origin=q.origin||'JED',destination=q.destination||'DXB',n=Math.max(1,Number(q.adults)||1);
    const providers=['Demo Airways','Demo Regional','Demo Connect'];
    const names=['Skyline Residence','Palm Courtyard Hotel','Harbour View Suites'];
    const response=(offers)=>({search_id:'demosearch',query:q,offers,providers:[{provider_id:'demo',provider_name:'Demo inventory',name:'Demo inventory',status:'ok',count:offers.length,ms:28}],currency:cur,cached:false,cities,airlines:{DM:{name:'Demo Airways',color:'#12485a',ink:'#fff',accent:'#d9b474',logo:false},DR:{name:'Demo Regional',color:'#364061',ink:'#fff',accent:'#c3d0f4',logo:false},DC:{name:'Demo Connect',color:'#3a625b',ink:'#fff',accent:'#ccca90',logo:false}}});
    function make(query){
      const from=query.origin||origin,to=query.destination||destination,day=query.departDate||date;
      return [0,1,2].map(i=>{
        const price=Math.round((cat==='flights'?(660+i*170)*n*(q.returnDate?1.65:1):cat==='hotels'?(350+i*145)*Math.max(1,Math.round((Date.parse(end)-Date.parse(date))/86400000))*(q.rooms||1):240+i*105)*f);
        const base={id:'demooffer'+i,category:cat,provider_id:'demo',provider_name:'Demo inventory',price,currency:cur,display_price:price,display_currency:cur};
        if(['flights','hotels'].includes(cat))base.direct={supplier:'demo',documents_required:false,passenger_types:cat==='hotels'?Array(Math.max(1,q.rooms||1)).fill('guest'):[...Array(n).fill('adult'),...Array(q.children||0).fill('child'),...Array(q.infants||0).fill('infant_without_seat')],test_mode:true,refundable:i!==0,changeable:i!==0,request:i===2};
        if(cat==='flights')return {...base,airline:['DM','DR','DC'][i],airline_name:providers[i],flight_number:['DM 102','DR 281','DC 761'][i],origin:from,destination:to,depart_at:day+'T'+['08:10','13:20','19:05'][i]+':00',arrive_at:day+'T'+['11:25','18:10','22:55'][i]+':00',duration:[195,290,230][i],stops:i===1?1:0,stop_airports:i===1?'DOH':undefined,cabin:q.cabin||'economy',baggage:i===0?'7 kg cabin':'23 kg checked + 7 kg cabin',...(q.returnDate?{return_airline:['DM','DR','DC'][i],return_depart_at:end+'T14:10:00',return_arrive_at:end+'T17:55:00',return_duration:225,return_stops:0,return_flight_number:['DM 103','DR 282','DC 762'][i]}:{})};
        if(cat==='hotels')return {...base,hotel_name:names[i],city:q.location||cities[destination]||destination,stars:3+i,rating:8+i*.5,reviews:30+i*26,room_name:i?'Superior king':'Standard twin',board:i?'Breakfast included':'Room only',check_in:date,check_out:end,rooms:q.rooms||1,guests:n};
        return {...base,title:cat==='tours'?['City highlights','Guided heritage tour','Sunset experience'][i]:['Compact car','Comfort sedan','Premium SUV'][i],location:q.location||destination,rating:8+i*.5,reviews:20+i*12,duration:cat==='tours'?120+i*60:undefined};
      });
    }
    const r=response(make(q));if(q.legs?.length){r.legs=q.legs.map((leg,j)=>({leg,offers:make({origin:leg.origin,destination:leg.destination,departDate:leg.date}).map(o=>({...o,id:o.id+'leg'+j}))}));r.offers=r.legs.flatMap(x=>x.offers);}
    write('trypora-demo-search',r);return r;
  }
  function getQuote(id){const r=read('trypora-demo-search',null),o=r?.offers.find(x=>x.id===id);if(!o?.direct)return null;
    const q=r.query,first=o.depart_at?.slice(0,10)||o.check_in||q.departDate,last=o.return_depart_at?.slice(0,10)||o.check_out||first;
    return {search_id:r.search_id,offer_id:o.id,category:o.category,offer:o,airlines:r.airlines,sell_minor:o.price*100,currency:o.currency,price_changed:false,passenger_types:o.direct.passenger_types,childAges:q.childAges,infantAges:q.infantAges,documents_required:false,conditions:[lang('Illustrative offer only. No real ticket or reservation will be issued.','عرض توضيحي فقط. لن يتم إصدار تذكرة أو حجز حقيقي.')],first_departure:first,last_departure:last,test_mode:true,terms_url:'/terms/',request:o.direct.request};
  }
  const now=Date.now(); const days=[...Array.from({length:23},(_,i)=>20000+(i*17311)%56000),42000,61000,38000,72000,58000,93000,104000];
  const overview={at:now,mode:'test',modes:{test:12,live:0},system:{state:'ok',parts:[{id:'preview',label:'Preview environment',state:'ok',text:'Local fictional data only'},{id:'stripe',label:'Stripe',state:'off',text:'Live payment calls disabled'},{id:'suppliers',label:'Suppliers',state:'off',text:'Live calls disabled'}]},lights:{from:now-86400000,step:900000,states:'o'.repeat(96),day:1,month:1,since:now-30*86400000},sales:[{currency:'SAR',today:[4,104000],yesterday:[3,93000],week:[19,468000],weekBefore:[12,291000],month:[48,1240000],monthBefore:[35,890000],margin:124000,refunded:0,days,counts:[...Array.from({length:23},(_,i)=>i%4),2,3,1,3,2,4,4]}],todo:[{id:'requests',label:'Sample booking requests',n:2,href:'/bookings',level:'info'}],traffic:{visitors:[148,127],searches:[74,62],noResults:0,searchMs:740,hours:[0,1,0,2,1,5,8,12,14,20,28,32,20,18,15,11,15,12,11,10,7,5,3,2],firstHour:now-86400000,week:{visitors:920,searches:414,started:32,confirmed:19}},errors:{open:0,today:0,website:0,latest:[],hours:Array(24).fill(0)},suppliers:[{id:'duffel',name:'Duffel (sample)',category:'flights',href:'/suppliers',state:'off',message:'Integration code retained; live API disabled',checked:null,calls:0,errors:0,ms:null,slow:0},{id:'liteapi',name:'LiteAPI (sample)',category:'hotels',href:'/suppliers',state:'off',message:'Integration code retained; live API disabled',checked:null,calls:0,errors:0,ms:null,slow:0}],bookings:[{id:'sample001',ref:'TPDEMO0001',status:'requested',category:'flights',summary:'JED → DXB · fictional itinerary',lead_name:'Sample guest',currency:'SAR',sell_minor:104000,created_at:now-3600000}],activity:[]};
  window.fetch=async(input,init={})=>{
    const url=new URL(typeof input==='string'||input instanceof URL?String(input):input.url,location.origin);
    // Allow local static assets only; do not send any API or external requests.
    if(url.href==='https://us.i.posthog.com/i/v0/e/' && init.method==='POST' && init.credentials==='omit' && localStorage.getItem('trypora.metrics.v1')==='yes')return fetchAsset(input,init);
    if(url.origin!==location.origin)return denied();
    if(url.pathname.startsWith('/api/studio/')&&document.querySelector('[data-studio-link]'))return fetchAsset(input,init);
    if(!url.pathname.startsWith('/api/'))return (init.method&&init.method!=='GET')?denied():fetchAsset(input,init);
    let body={};try{body=JSON.parse(init.body||'{}')}catch{}
    const p=url.pathname,method=(init.method||'GET').toUpperCase();
    if(p==='/api/places'){const q=(url.searchParams.get('q')||'').toLowerCase();let matching=places.filter(x=>[x.code,x.name.en,x.name.ar].some(a=>a.toLowerCase().includes(q)));if(url.searchParams.get('types')==='city')matching=matching.map(x=>({...x,type:'city'}));return reply({places:matching});}
    if(p==='/api/categories')return reply({categories:['flights','hotels','cars','tours']});
    if(p==='/api/search'&&method==='POST')return reply(sample(body));
    if(p==='/api/search/start'||p==='/api/visit'||p==='/api/website-error')return reply({ok:true});
    if(p==='/api/pay-logos')return reply({logos:[]});
    if(p==='/api/human')return reply({});
    if(p==='/api/visa')return reply({global:{enabled:true},enabled:true,services:[],general:[]});
    if(p==='/api/checkout/quote'){const quote=getQuote(url.searchParams.get('o'));return quote?reply({quote}):reply({error:'Search again to display a sample fare'},404);}
    if(p==='/api/checkout/book')return denied(); // do not collect personal data or simulate a real reservation
    if(p==='/api/admin/me'&&method==='GET')return reply({user:{id:'demo-viewer',name:'Preview viewer',email:'preview@example.invalid',role:'viewer'},twoStep:{on:true,on_at:now,recovery_left:0,required:false},csrfToken:'preview-only'});
    if(p==='/api/admin/overview'&&method==='GET')return reply(url.searchParams.get('mode')==='live'?{...overview,mode:'live',sales:[],bookings:[],todo:[]}:overview);
    if(p==='/api/admin/overview/light'&&method==='GET')return reply({state:'ok',parts:[],mode:'test',todo:overview.todo,errors:0});
    if(p.startsWith('/api/admin/'))return reply({error:'Read-only design preview. This section needs a separate configured backend.'},403);
    return denied();
  };
  // Block native form submissions and all external contact or booking links in preview.
  document.addEventListener('click',e=>{const link=e.target.closest?.('a[href]');if(!link)return;const raw=link.getAttribute('href'),u=new URL(link.href,location.origin);
    if(u.origin===location.origin&&u.pathname.startsWith('/api/go/')){e.preventDefault();const id=u.pathname.split('/').at(-1);const quote=getQuote(id);if(quote)location.assign((ar?'/ar':'')+'/checkout/?s=demosearch&o='+encodeURIComponent(id));else alert(lang('This is an illustrative offer. No partner reservation is available in preview.','عرض توضيحي فقط.'));return;}
    if(u.origin!==location.origin||/^(tel:|mailto:)/.test(raw)||u.pathname.startsWith('/api/')){e.preventDefault();alert(lang('External actions are disabled in this preview.','الإجراءات الخارجية معطلة في المعاينة.'));}
  },true);
  document.addEventListener('submit',e=>{const form=e.target;if(form.closest('#trip-studio')||form.matches('[data-search-form],form[method=dialog]'))return;e.preventDefault();if(form.closest('[data-checkout]')){e.stopImmediatePropagation();alert(lang('Preview only. No passenger details, payment or booking are submitted.','معاينة فقط. لن يتم إرسال بيانات المسافر أو الدفع أو الحجز.'));}else{e.stopImmediatePropagation();alert(lang('This form is disabled in the preview.','هذا النموذج معطل في المعاينة.'));}},true);
})();
