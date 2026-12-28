// Only loaded by the isolated static demo. No API, supplier or payment requests.
(() => {
  const nativeFetch = window.fetch.bind(window);
  const json = (value, status=200) => Promise.resolve(Response.json(value,{status}));
  window.fetch = (input, init={}) => {
    const url = new URL(input instanceof Request ? input.url : input, location.href);
    if (url.href === 'https://us.i.posthog.com/i/v0/e/') return nativeFetch(input,init);
    if (url.origin !== location.origin) return json({},403);
    const path = url.pathname;
    if (!path.startsWith('/api/')) return nativeFetch(input,init);
    if (path === '/api/categories') return json({categories:['flights','hotels','cars','tours']});
    if (path === '/api/places') {
      const q = (url.searchParams.get('q') || '').toLowerCase();
      const lang = document.documentElement.lang === 'ar' ? 'ar':'en';
      const places = window.tryPlaces.filter(p=>JSON.stringify(p).toLowerCase().includes(q)).slice(0,10)
        .map(p=>({...p,name:p.name[lang],city:p.city[lang]}));
      return json({places});
    }
    if (path === '/api/search/start') return json({});
    if (path === '/api/search') {
      const query = JSON.parse(init.body || '{}');
      const {category,currency,origin,destination,departDate} = query;
      const offers = [0,1,2].map(i=>({
        id:'sample-'+i,category,currency,price:[480,620,750][i],provider_id:'demo',provider_name:'TryPora Demo',
        title:['Harbour','Oasis','Skyline'][i]+' · Demo', rating:8+i/2,origin,destination,
        airline_name:'TryPora Demo',flight_number:'TP '+(100+i),stops:0,duration:180,
        depart_at:departDate+'T'+['08','12','16'][i]+':00:00',arrive_at:departDate+'T'+['11','15','19'][i]+':00:00'
      }));
      return json({search_id:'demo',query,currency,offers,cached:false,providers:[{provider_name:'TryPora Demo',status:'ok',count:3}]});
    }
    return json({error:'Unavailable in preview'},503);
  };
  document.addEventListener('click', e=>{
    const link = e.target.closest('a[href]');
    if (link && (link.origin !== location.origin || /^\/(ar\/)?(api|checkout|booking|admin|visa)(\/|$)/.test(link.pathname))) {
      e.preventDefault();
      alert(document.documentElement.lang==='ar'?'عرض تجريبي فقط':'Preview only. Bookings and external links are disabled.');
    }
  },true);
})();
