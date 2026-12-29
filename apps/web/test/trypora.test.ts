import { it, vi, expect, afterEach } from 'vitest';
import { track } from '../src/scripts/analytics';
afterEach(()=>vi.unstubAllGlobals());

it('requires opt-in, redacts URL and category, and excludes production and admin',()=>{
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
  pref.clear();
  track('$pageview');
  expect(send).toHaveBeenCalledTimes(1);
});

