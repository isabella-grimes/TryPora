type EventName = '$pageview' | 'search_submitted' | 'results_loaded' | 'no_results' | 'offer_selected' | 'checkout_started' | 'booking_submitted' | 'booking_accepted' | 'booking_failed' | 'booking_confirmed_viewed' | 'currency_changed' | 'language_changed';
const token = import.meta.env.PUBLIC_POSTHOG_PROJECT_TOKEN;
const host = import.meta.env.PUBLIC_POSTHOG_HOST;
const liveHost = 'trypora.com';
const privateHost = 'trypora-travel.frosty-hinny-4806.chatgpt.site';
const preference = 'trypora.metrics.v1';
const session = 'trypora.session';
function allowed() {
  return !!token && !!host && ([liveHost,privateHost,'localhost','127.0.0.1','terminal.local','trypora.frosty-hinny-4806.chatgpt.site'].includes(location.hostname))
    && !/^\/(ar\/)?admin(\/|$)/.test(location.pathname)
    && localStorage.getItem(preference) === 'yes';
}
export function track(event: EventName, category?: unknown) {
  try {
    if (!allowed()) return;
    const id = sessionStorage.getItem(session) || crypto.randomUUID();
    sessionStorage.setItem(session, id);
    const route = location.pathname.replace(/^\/ar(\/|$)/,'/').split('/')[1] || 'home';
    const page = ['home','search','flights','destinations','checkout','booking','tour','services','visa','terms','studio'].includes(route) ? route : 'other';
    const product = typeof category === 'string' && ['flights','hotels','tours','transfers','cars'].includes(category) ? category : undefined;
    const properties = {distinct_id:id, $session_id:id, $process_person_profile:false, $geoip_disable:true,
      $pathname:'/'+page, page, product, locale:document.documentElement.lang === 'ar'?'ar':'en',
      app:'TryPora', environment:location.hostname===liveHost?'production':location.hostname===privateHost?'private':document.querySelector('#tp-demo,[data-studio-link]')?'preview':'sandbox'};
    void fetch(host+'/i/v0/e/', {method:'POST', keepalive:true, credentials:'omit',
      referrerPolicy:'no-referrer', headers:{'Content-Type':'text/plain;charset=UTF-8'},
      body:JSON.stringify({api_key:token,event,properties})}).catch(()=>{});
  } catch { /* Analytics must never block travel tasks. */ }
}
export function initAnalytics() {
  const panel = document.querySelector<HTMLDialogElement>('#tp-consent')!;
  document.querySelector('#tp-settings')?.addEventListener('click',()=>{panel.returnValue='';panel.showModal()});
  panel?.addEventListener('close',()=>{
    try {
      const prior = allowed();
      if (!panel.returnValue) return;
      if (panel.returnValue === 'yes') {
        localStorage.setItem(preference,'yes');
        if (!prior) track('$pageview');
      } else {
        localStorage.removeItem(preference);
        sessionStorage.removeItem(session);
      }
    } catch { /* keep off */ }
  });
  track('$pageview');
  document.querySelector('#currency-select')?.addEventListener('change',()=>track('currency_changed'));
  document.addEventListener('click',e=>{
    const a = e.target instanceof Element && e.target.closest('a');
    if (!a) return;
    if (a.hasAttribute('data-lang-switch')) track('language_changed');
    if (a.pathname.includes('/api/go/')) track('offer_selected');
  },true);
}

