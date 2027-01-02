/** TryPora admin panel (client-only SPA). Hash routing keeps it a single static page. */
import { useEffect, useState } from 'preact/hooks';
import { get, post, setCsrf, type TwoStep, type User } from './api';
import { itemOf } from './menu';
import { page } from './page';
import { Shell } from './Shell';

const SandboxPage = import.meta.env.PUBLIC_TRYPORA_PREVIEW === '1' ? page(() => import('./SandboxPage').then(m => m.default)) : null;
const Login = page(() => import('./Login').then((m) => m.default));
const Door = page(() => import('./Login').then((m) => m.Door));
const Dashboard = page(() => import('./Dashboard').then((m) => m.default));
const Analytics = page(() => import('./Analytics').then((m) => m.default));
const Partners = page(() => import('./Partners').then((m) => m.default));
const ConnectorEditor = page(() => import('./ConnectorEditor').then((m) => m.default));
const Content = page(() => import('./Content').then((m) => m.default));
const OwnBooking = page(() => import('./OwnBooking').then((m) => m.default));
const VisaServices = page(() => import('./VisaServices').then((m) => m.default));
const Settings = page(() => import('./Settings').then((m) => m.default));
const Logs = page(() => import('./Logs').then((m) => m.default));
const Crm = page(() => import('./Crm').then((m) => m.default));
const Users = page(() => import('./Users').then((m) => m.default));
const Account = page(() => import('./TwoStep').then((m) => m.default));
const TwoStepSetup = page(() => import('./TwoStep').then((m) => m.TwoStepSetup));
const SalesOverview = page(() => import('./Sales').then((m) => m.SalesOverview));
const Bookings = page(() => import('./Bookings').then((m) => m.Bookings));
const BookingDetail = page(() => import('./Bookings').then((m) => m.BookingDetail));
const Invoices = page(() => import('./Sales').then((m) => m.Invoices));
const Accounting = page(() => import('./Sales').then((m) => m.Accounting));
const Selling = page(() => import('./Selling').then((m) => m.Selling));
const Integrations = page(() => import('./Integrations').then((m) => m.default));
const Payments = page(() => import('./Selling').then((m) => m.Payments));
const Suppliers = page(() => import('./Selling').then((m) => m.Suppliers));
const Email = page(() => import('./Email').then((m) => m.default));
const Protection = page(() => import('./Protection').then((m) => m.default));
const Backups = page(() => import('./Backups').then((m) => m.default));

function useHash() {
  const [hash, setHash] = useState(location.hash.slice(1) || '/dashboard');
  useEffect(() => {
    const on = () => setHash(location.hash.slice(1) || '/dashboard');
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return hash;
}

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [checked, setChecked] = useState(false);
  const [twoStep, setTwoStep] = useState<TwoStep>({ on: true, on_at: null, recovery_left: 10, required: false });
  const hash = useHash();
  useEffect(() => {
    get('/me').then((r) => { setCsrf(r.csrfToken); setTwoStep(r.twoStep); setUser(r.user); }).catch(() => setUser(null)).finally(() => setChecked(true));
    const out = () => setUser(null);
    // a super admin made two-step login a must while this person was signed in
    const must = () => { get('/me').then((r) => setTwoStep(r.twoStep)).catch(() => {}); };
    window.addEventListener('gl:logout', out);
    window.addEventListener('gl:two-step', must);
    return () => { window.removeEventListener('gl:logout', out); window.removeEventListener('gl:two-step', must); };
  }, []);
  if (!checked) return null; // Keep the initial page loader visible until the session check finishes.
  if (!user) return <Login onLogin={(u, t) => { setTwoStep(t); setUser(u); }} />;
  const signOut = async () => { await post('/logout').catch(() => {}); setUser(null); };
  if (twoStep.required && !twoStep.on) {
    return (
      <Door>
        <div class="card wide">
          <h1>Set up your authenticator app</h1>
          <p class="muted">Everyone who works in this admin needs two-step login: a code from an app on your phone after the password.</p>
          <TwoStepSetup user={user} onDone={() => { get('/me').then((r) => setTwoStep(r.twoStep)).catch(() => setUser(null)); }} />
          <div><button type="button" class="linkish" onClick={signOut}>Sign out</button></div>
        </div>
      </Door>
    );
  }

  const [path, qs = ''] = hash.split('?');
  const query = new URLSearchParams(qs);
  const [, section, id, sub] = path.split('/');
  let shown;
  if (SandboxPage && ((section === 'bookings' && id) ||
    !['dashboard', 'bookings', 'crm', 'invoices', 'sales', 'analytics', ''].includes(section))) {
    shown = <SandboxPage section={section} id={id} />;
  } else switch (section) {
    case 'sales': shown = <SalesOverview />; break;
    case 'bookings': shown = id ? <BookingDetail key={id} id={id} user={user} /> : <Bookings key={qs} query={query} />; break;
    case 'invoices': shown = <Invoices />; break;
    case 'accounting': shown = <Accounting key={(id || '') + qs} tab={id} user={user} query={query} />; break;
    case 'selling': shown = <Selling tab={id} user={user} />; break;
    case 'integrations': shown = <Integrations user={user} />; break;
    case 'payments': shown = <Payments user={user} />; break;
    case 'suppliers': shown = <Suppliers user={user} />; break;
    case 'email': shown = <Email user={user} />; break;
    case 'protection': shown = <Protection user={user} />; break;
    case 'backups': shown = <Backups user={user} />; break;
    case 'connectors': case 'partners': case 'hotels': // (a bare #/connectors and #/hotels: links from before these were one page)
      shown = section === 'connectors' && id ? <ConnectorEditor key={id} id={id} user={user} tab={sub} /> : <Partners key={section + (id || '')} user={user} open={section === 'partners' ? id : undefined} category={section === 'hotels' ? 'hotels' : ''} />;
      break;
    case 'visa': shown = <VisaServices user={user} tab={id} />; break;
    case 'own': shown = <OwnBooking user={user} tab={id} />; break;
    case 'content': shown = <Content user={user} tab={id} />; break;
    case 'settings': shown = <Settings user={user} />; break;
    case 'logs': shown = <Logs tab={id} user={user} />; break;
    case 'crm': shown = <Crm id={id} user={user} />; break;
    case 'users': shown = <Users user={user} />; break;
    case 'account': shown = <Account user={user} state={twoStep} onState={setTwoStep} />; break;
    case 'analytics': shown = <Analytics />; break;
    default: shown = <Dashboard user={user} twoStep={twoStep} showHealth={query.get("panel") === "status"} />;
  }
  return <Shell user={user} current={itemOf(section, id)} at={hash} onSignOut={signOut}>{shown}</Shell>;
}
