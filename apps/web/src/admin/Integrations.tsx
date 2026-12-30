import { useEffect, useState } from 'preact/hooks';
import { get, post, can, type User } from './api';
import { Badge, ErrorBox, fmtDate, useAsync } from './ui';

interface Supplier {
  id:string; kind:string; builtin:string; enabled:boolean; name:string;
  health:{ status:string; checkedAt:number|null }; test?:boolean;
  secrets:{name:string;updated_at:number}[];
}
interface Payments {
  stripe:{secretKey:string|null; webhookSecret:string|null; mode:string|null};
  lastDelivery:number|null; checkedAt:number|null; commerceLocked:boolean; webhookUrl:string;
}
const labels:Record<string,string> = {
  duffel:'Duffel · Flights', duffel_stays:'Duffel · Stays', liteapi_hotels:'LiteAPI · Hotels',
  liteapi_flights:'LiteAPI · Flights', viator:'Viator · Tours'
};

export default function Integrations({user}:{user:User}) {
  const [data,setData]=useState<{suppliers:Supplier[];pay:Payments}|null>(null);
  const [note,setNote]=useState('');
  const op=useAsync<void>();
  const reload=async()=>{
    const [list,pay]=await Promise.all([get<{connectors:Supplier[]}>('/connectors'),get<Payments>('/payments')]);
    setData({suppliers:list.connectors.filter(item=>item.kind==='builtin'),pay});
  };
  const check=(id?:string)=>op.run(async()=>{
    setNote('');
    const result=await post(id?'/connectors/'+encodeURIComponent(id)+'/health':'/payments/stripe/test');
    setNote(result.ok?'The connection check passed.': 'The connection check failed. Review the key and permissions in settings.');
    await reload();
  });
  useEffect(()=>{if(can(user,'manager'))void op.run(reload)},[]);
  if (!can(user,'manager'))return <p>Manager access is required.</p>;
  const stripe=data?.pay.stripe;
  return <section class="tp-setup">
    <div class="row wrap"><h1 class="grow">API setup</h1><button class="b ghost sm" disabled={op.busy} onClick={()=>op.run(reload)}>Refresh</button></div>
    <p class="muted">Connect only the services you use. Keys are encrypted on the server. Saving a key does not turn on sales.</p>
    <ErrorBox error={op.error} />
    <div role="status">{op.busy?'Checking…':note}</div>
    {data && stripe && <>
      {data.pay.commerceLocked && <p class="warn-box"><strong>Checkout is locked.</strong> You can configure and test connections while the private site is being prepared. No customer can place an order.</p>}
      <h2>Travel suppliers</h2>
      <div class="tp-api-grid">
      {data.suppliers.map(row=>{
        const saved=row.secrets.length>0, checked=saved && !!row.health.checkedAt && row.secrets.every(k=>k.updated_at<=row.health.checkedAt!);
        const link='#/connectors/'+encodeURIComponent(row.id);
        return <article key={row.id} class="card">
          <div class="row wrap"><strong class="grow">{labels[row.builtin]||row.name}</strong>
            <Badge tone={row.enabled?'info':'muted'}>{row.enabled?'Enabled':'Off'}</Badge></div>
          <p>{!saved?'No key saved':row.test===true?'Sandbox credentials':row.test===false?'Live configuration':'Credentials saved'}</p>
          <p class="small muted">{checked?'Last check · '+row.health.status+' · '+fmtDate(row.health.checkedAt):'Connection not yet verified'}</p>
          <div class="row wrap"><a class="b primary sm" href={link}>{saved?'Settings':'Add key'}</a>
            <button class="b ghost sm" disabled={!saved||op.busy} onClick={()=>check(row.id)}>Check connection</button></div>
        </article>
      })}
      </div>
      <h2>Card payments</h2>
      <article class="card">
        <div class="row wrap"><strong class="grow">Stripe Checkout</strong>
          <Badge tone={stripe.secretKey?'info':'muted'}>{stripe.mode || 'No key saved'}</Badge></div>
        <p class="small">API permissions · {data.pay.checkedAt?'Checked '+fmtDate(data.pay.checkedAt):'Not verified'}</p>
        <p class="small">Webhook · {!stripe.webhookSecret?'Signing secret missing':data.pay.lastDelivery?'Signed delivery received '+fmtDate(data.pay.lastDelivery):'Waiting for a signed delivery'}</p>
        <code style="overflow-wrap:anywhere">{data.pay.webhookUrl}</code>
        <p class="muted small">Use a restricted Stripe key and the signing secret for this exact endpoint. Stripe requires a public HTTPS endpoint for delivery.</p>
        <div class="row wrap"><a class="b primary sm" href="#/payments">{can(user,'super_admin')?'Configure Stripe':'Payment settings'}</a>
          <button class="b ghost sm" disabled={!stripe.secretKey||op.busy} onClick={()=>check()}>Check permissions</button></div>
      </article>
      <h2>Before accepting payments</h2>
      <p class="muted">Verify your supplier contract, confirm the payment environment matches, and test checkout, cancellation and refunds. Review company and tax information before enabling sales.</p>
      <div class="row wrap"><a class="b ghost" href="#/selling/company">Company and tax</a><a class="b ghost" href="#/email">Email delivery</a><a class="b ghost" href="#/selling">Selling and pricing</a></div>
    </>}
  </section>;
}
