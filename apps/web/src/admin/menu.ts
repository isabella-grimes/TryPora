/** Every page of the admin: the menu, and what the quick search knows. */
import type { Role } from './api';

export interface MenuItem {
  path: string; label: string; icon: string; min?: Role;
  /** also found under these words */
  words?: string;
  /** parts of the page that can be opened directly */
  parts?: [path: string, label: string, words?: string][];
}

export const MENU: { group?: string; items: MenuItem[] }[] = [
  { items: [
    { path: '/dashboard', label: 'Dashboard', icon: 'dashboard', words: 'home status system health working monitor' },
    { path: '/bookings', label: 'Bookings', icon: 'bookings', words: 'orders tickets pnr reservations requests' },
    { path: '/crm', label: 'Customers', icon: 'crm', words: 'crm customers contacts people tasks', parts: [['/crm/deals', 'Deals', 'pipeline']] },
  ] },
  { group: 'Sales', items: [
    { path: '/sales', label: 'Sales overview', icon: 'sales', words: 'report margin profit' },
    { path: '/invoices', label: 'Invoices', icon: 'invoices', words: 'credit notes vat pdf' },
    { path: '/accounting', label: 'Accounting', icon: 'accounting', words: 'profit loss balance ledger', parts: [['/accounting/journal', 'Journal', 'entries'], ['/accounting/accounts', 'Chart of accounts']] },
    { path: '/selling', label: 'Selling & pricing', icon: 'selling', words: 'online booking checkout whatsapp', parts: [['/selling/pricing', 'Pricing rules', 'markup commission'], ['/selling/company', 'Company & VAT', 'address tax number'], ['/selling/invoices', 'Invoices & checkout', 'terms']] },
  ] },
  { group: 'API connections', items: [
    { path: '/integrations', label: 'API setup', icon: 'settings', min: 'manager', words: 'keys setup readiness connect supplier stripe integrations' },
    { path: '/payments', label: 'Payments', icon: 'payments', words: 'stripe card keys webhook' },
    { path: '/suppliers', label: 'Direct selling', icon: 'suppliers', words: 'duffel liteapi viator stays suppliers keys' },
    { path: '/partners', label: 'Partners', icon: 'partners', words: 'travelpayouts affiliate connectors widgets booking skyscanner referral', parts: [['/connectors/new', 'Add an API', 'wizard rest graphql xml']] },
    { path: '/email', label: 'Email', icon: 'email', words: 'cloudflare smtp mail alerts' },
  ] },
  { group: 'Website', items: [
    { path: '/own', label: 'TryPora fares', icon: 'own', words: 'whatsapp requests own', parts: [['/own/fares', 'Fares'], ['/own/rules', 'Rules for partner flights']] },
    { path: '/visa', label: 'Visa & services', icon: 'visa', words: 'ksa muqeem tamreer iqama requests', parts: [['/visa/global', 'Global visas'], ['/visa/services', 'KSA services'], ['/visa/general', 'General services'], ['/visa/check', 'Muqeem check', 'tamreer key report']] },
    { path: '/content', label: 'Content', icon: 'content', words: 'banners deals routes pages seo translations', parts: [['/content/contacts', 'Contact details', 'phone whatsapp number offices']] },
    { path: '/analytics', label: 'Revenue & analytics', icon: 'analytics', words: 'searches clicks commission conversions' },
    { path: '/settings', label: 'Settings', icon: 'settings', words: 'currency cache order rates retention' },
  ] },
  { group: 'System', items: [
    { path: '/logs', label: 'Logs', icon: 'logs', words: 'requests clicks', parts: [['/logs/errors', 'Errors', 'problems bugs crash'], ['/logs/visitors', 'Visitors', 'ip address location country']] },
    { path: '/protection', label: 'Bot protection', icon: 'protection', min: 'manager', words: 'turnstile captcha spam' },
    { path: '/backups', label: 'Backups', icon: 'backups', min: 'super_admin', words: 'r2 restore recovery key' },
    { path: '/users', label: 'Users & audit', icon: 'users', min: 'manager', words: 'team roles password history' },
  ] },
];

/** The menu item a place belongs to. Connectors made here (cn_…) and the wizard belong to Partners, the built-in suppliers to Direct selling. */
export function itemOf(section: string, id?: string): string {
  if (section === 'hotels') return '/partners';
  if (section === 'connectors') return !id || /^(cn|new)/.test(id) ? '/partners' : '/suppliers';
  return '/' + (section || 'dashboard');
}
