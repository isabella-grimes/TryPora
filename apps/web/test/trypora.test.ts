import { it, vi, expect, afterEach } from 'vitest';
afterEach(()=>{vi.unstubAllGlobals();vi.unstubAllEnvs();vi.resetModules()});

it('requires opt-in, redacts URL and category, and excludes unknown domains and admin',async()=>{
  vi.stubEnv('PUBLIC_POSTHOG_PROJECT_TOKEN','phc_example');
  vi.stubEnv('PUBLIC_POSTHOG_HOST','https://analytics.example');
  const {track}=await import('../src/scripts/analytics');
  const send = vi.fn().mockResolvedValue({});
  const pref = new Map();
  const location = {hostname:'trypora.frosty-hinny-4806.chatgpt.site',pathname:'/ar/booking/ref-secret',search:'?email=secret'};
  vi.stubGlobal('location', location);
  vi.stubGlobal('fetch', send);
  vi.stubGlobal('localStorage',{getItem:(k:string)=>pref.get(k)});
  vi.stubGlobal('sessionStorage',{getItem:()=>null,setItem:vi.fn()});
  vi.stubGlobal('document',{documentElement:{lang:'ar'},querySelector:()=>true});
  track('$pageview');
  expect(send).not.toHaveBeenCalled();
  pref.set('trypora.metrics.v1','yes');
  track('search_submitted','secret');
  expect(send).toHaveBeenCalledTimes(1);
  const request = send.mock.calls[0]![1];
  expect(request.referrerPolicy).toBe('no-referrer');
  expect(request.body).not.toContain('secret');
  expect(JSON.parse(request.body).properties).toMatchObject({page:'booking',locale:'ar',environment:'preview'});
  location.pathname='/admin/';
  track('$pageview');
  location.pathname='/';
  location.hostname='unrelated.example';
  track('$pageview');
  location.hostname='trypora.frosty-hinny-4806.chatgpt.site';
  for (const [domain,label] of [['trypora.com','production'],['trypora-travel.frosty-hinny-4806.chatgpt.site','private']] as const) {
    location.hostname=domain;
    location.pathname='/ar/admin/';
    const count=send.mock.calls.length;
    track('$pageview');
    expect(send).toHaveBeenCalledTimes(count);
    location.pathname='/search/';
    track('$pageview');
    expect(send).toHaveBeenCalledTimes(count+1);
    const [url,request]=send.mock.calls.at(-1)!;
    expect(url).toBe('https://analytics.example/i/v0/e/');
    expect(JSON.parse(request.body).properties.environment).toBe(label);
    expect(request.body).not.toContain('secret');
  }
  pref.clear();
  track('$pageview');
  expect(send).toHaveBeenCalledTimes(3);
});

