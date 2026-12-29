import { validFlight, type Route, type PartnerResult, type Movement } from '@trypora/core/studio';
import { DuffelAdapter, DUFFEL_DEFAULTS } from '../../../packages/core/src/adapters/duffel';
import { LiteApiFlightsAdapter, LITEAPI_FLIGHTS_DEFAULTS } from '../../../packages/core/src/adapters/liteapi';
import { safeFetch } from '../../../packages/core/src/http';
import type { AdapterContext, ProviderAdapter } from '../../../packages/core/src/adapter';
import type { SearchQuery } from '@trypora/core/schema';
import { requireThat, isDate } from './inventory';

export interface Keys {
  TRYPORA_DUFFEL_TEST_TOKEN?:string;
  TRYPORA_LITEAPI_SANDBOX_KEY?:string;
  TRYPORA_AVIATIONSTACK_KEY?:string;
}
const duffel=/^duffel_test_[A-Za-z0-9_-]{10,}$/;
const lite=/^sand(box)?_[A-Za-z0-9-]{10,}$/;
export const partnerReady=(k:Keys)=>duffel.test(k.TRYPORA_DUFFEL_TEST_TOKEN||'')||lite.test(k.TRYPORA_LITEAPI_SANDBOX_KEY||'');
export async function suppliers(r:Route,keys:Keys):Promise<PartnerResult[]> {
  const query:SearchQuery={category:'flights',tripType:r.back?'round':'oneway',origin:r.from,destination:r.to,
    departDate:r.date,returnDate:r.back,adults:r.pax,children:0,infants:0,cabin:r.cabin,currency:'SAR',locale:'en',country:'SA'};
  async function lookup(name:string,adapter:ProviderAdapter,key:string|undefined,rule:RegExp,secret:string,paths:string[]):Promise<PartnerResult>{
    const result:PartnerResult={name,state:'offline',offers:[]};
    if(!key)return result;
    if(!rule.test(key))return {...result,state:'invalid'};
    const ctx:AdapterContext={secrets:{[secret]:key},exchanges:[],cache:{get:async()=>null,put:async()=>{}},
      fetch:async req=>{
        const u=new URL(req.url);
        if(!paths.includes(req.method+' '+u.origin+u.pathname)||u.username||u.password)throw new Error('not a search');
        return safeFetch(req,{maxRedirects:0,retries:0,timeoutMs:12500,maxBytes:3000000});
      }};
    try {
      const normalized=adapter.normalize(await adapter.search(query,ctx),query);
      if(normalized.providerError||normalized.offers.some(o=>o.direct?.test_mode!==true))return {...result,state:'failed'};
      result.offers=normalized.offers.filter(o=>Number.isFinite(o.price)&&o.price>0&&/^[A-Z]{3}$/.test(o.currency))
        .sort((a,b)=>a.price-b.price).slice(0,5).map(o=>({name:(o.airline_name||o.airline||name).slice(0,70),amount:o.price,
          currency:o.currency,depart:o.depart_at?.slice(0,16),stops:o.stops}));
      result.state=result.offers.length?'available':'empty';
      return result;
    }catch{return {...result,state:'failed'};}
  }
  return Promise.all([
    lookup('Duffel',new DuffelAdapter('tp_duffel',DUFFEL_DEFAULTS),keys.TRYPORA_DUFFEL_TEST_TOKEN,duffel,'access_token',
      ['POST https://api.duffel.com/air/offer_requests','GET https://api.duffel.com/air/offers']),
    lookup('LiteAPI',new LiteApiFlightsAdapter('tp_liteapi',LITEAPI_FLIGHTS_DEFAULTS),keys.TRYPORA_LITEAPI_SANDBOX_KEY,lite,'api_key',
      ['POST https://api.liteapi.travel/v3.0/flights/rates'])
  ]);
}

// Only the requested flight and date leave TryPora. Unknown gates and belts stay blank.
export async function flightMovement(flight:string,date:string,now:number,key?:string):Promise<Movement>{
  requireThat(validFlight.test(flight)&&isDate(date));
  requireThat(key,'feed_off',409);
  const u=new URL('https://api.aviationstack.com/v1/flights');
  u.search=new URLSearchParams({access_key:key,flight_iata:flight,flight_date:date,limit:'10'}).toString();
  const response=await safeFetch({url:u.href,method:'GET',headers:{accept:'application/json'}},
    {maxRedirects:0,maxBytes:250000,timeoutMs:8000,retries:0}).catch(()=>null);
  requireThat(response?.status===200,'feed_error',502);
  let data;
  try{data=JSON.parse(response.text).data;}catch{}
  requireThat(Array.isArray(data),'feed_error',502);
  const records=data.filter(x=>x?.flight?.iata===flight&&x?.flight_date===date);
  requireThat(records.length===1,'feed_match',404);
  const x=records[0],dep=x.departure,arr=x.arrival;
  const field=(s:unknown)=>typeof s==='string'||typeof s==='number'?String(s).slice(0,32):'';
  requireThat(dep?.iata&&arr?.iata&&x.flight_status,'feed_error',502);
  return {flight,date,observed:now,from:field(dep.iata),to:field(arr.iata),status:field(x.flight_status),
    gate:field(dep.gate),terminal:field(dep.terminal),belt:field(arr.baggage),delay:Number.isFinite(dep.delay)?dep.delay:null,live:true};
}

