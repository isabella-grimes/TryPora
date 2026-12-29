import { Glyph } from './Glyph';
import { itemOf, MENU } from './menu';
import { bookings } from './sample';
import { money, StatusBadge } from './sales-ui';
import { fmtDate } from './ui';

const sections:Record<string,[string,string][]> = {
  payments:[['Stripe','Payment processing'],['Webhooks','Payment updates']],
  partners:[['Travel partners','Referral links'],['Partner APIs','Availability and prices']],
  suppliers:[['Duffel','Flights'],['LiteAPI','Hotels'],['Viator','Tours and activities']],
  email:[['Outgoing mail','Guest confirmations'],['Staff alerts','Internal notifications']],
  selling:[['Pricing rules','Markup and commission'],['Checkout','Taxes and invoices']],
  accounting:[['Journal','Sales and refunds'],['Accounts','Balances and reporting']],
  settings:[['Regional settings','Currencies and exchange rates'],['Data','Caching and retention']],
  content:[['Homepage','Banners and offers'],['Pages','Search and translations']],
  visa:[['Visa requests','Global and Saudi services'],['Checks','Document verification']],
  own:[['Fares','Private inventory'],['Rules','Flight offers']],
  logs:[['Errors','Application and website'],['Requests','Supplier connections']],
  account:[['Demo Viewer','Read-only account'],['Sign-in','Account changes disabled']],
};

export default function SandboxPage({section,id}:{section:string;id?:string}){
  if(section==='bookings'){
    const b=bookings.find(r=>r.id===id);
    return <>
      <a class="back" href="#/bookings?mode=test">← All bookings</a>
      {!b ? <p>Sample booking unavailable.</p>:<>
        <header class="ph"><div><h1>Booking {b.ref}</h1><p>Created {fmtDate(b.created_at)} · Sample data</p></div><StatusBadge s={b.status}/></header>
        <div class="grid g2">
          <section class="card"><h2><Glyph name={b.category}/> {b.summary}</h2>
            <p class="muted">Customer</p><a href={'#/crm/'+b.contact_id}>{b.lead_name}</a><div class="muted">{b.email}</div>
          </section>
          <section class="card"><h2>Price breakdown</h2><dl class="sample-facts">
            <dt>Supplier cost</dt><dd>{money(b.supplier_minor,b.currency)}</dd>
            <dt>Gross margin</dt><dd>{money(b.sell_minor-b.supplier_minor,b.currency)}</dd>
            <dt>Total</dt><dd>{money(b.sell_minor,b.currency)}</dd>
          </dl></section>
        </div>
        <p class="muted">This sample trip is read-only. No reservation or payment has been made.</p>
      </>}
    </>;
  }
  const item=MENU.flatMap(g=>g.items).find(m=>m.path===itemOf(section,id));
  return <>
    <header class="ph"><div><h1>{item?.label||'My account'}</h1><p>This area is disconnected in the read-only preview.</p></div></header>
    <div class="card flush"><table class="t max-md:as-cards">
      <thead><tr><th>Service</th><th>Purpose</th><th>Access</th></tr></thead>
      <tbody>{(sections[section]??[['Workspace','Staff tools']]).map(([title,detail])=>
        <tr key={title}><td class="strong"><Glyph name={item?.icon||'user'} size={17}/> {title}</td><td class="muted">{detail}</td><td class="end">Preview only</td></tr>)}
      </tbody></table></div>
    <div class="row wrap"><a class="b primary" href="#/dashboard">Dashboard</a><a class="b" href="#/bookings">Browse sample bookings</a><a class="b" href="#/sales">Sales overview</a></div>
  </>;
}
