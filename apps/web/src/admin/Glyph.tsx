import { h } from 'preact';
import {
  Activity, Archive, Banknote, Bell, BookOpen, CalendarDays, ChartNoAxesCombined, ChartPie, ChevronDown, ChevronRight,
  CircleCheck, CircleDollarSign, CircleHelp, Clock3, Compass, CreditCard, Database, Download, ExternalLink,
  FileText, FlaskConical, Globe, Hotel, Landmark, LayoutDashboard, ListChecks, Mail, MapPinned, Menu, Monitor,
  Moon, NotebookText, PanelLeft, PanelLeftClose, Plane, Plug, LogOut, RefreshCw, Search, Settings, ShieldCheck, ShoppingBag,
  SlidersHorizontal, Sun, Tag, TicketCheck, Tickets, TrendingDown, TrendingUp, UserRound, Users, UsersRound, Wallet,
  X, type IconNode
} from 'lucide';

const shapes: Record<string, IconNode> = {
  dashboard: LayoutDashboard, analytics: ChartNoAxesCombined, sales: ChartPie, bookings: Tickets,
  invoices: FileText, accounting: Landmark, selling: Tag, payments: CreditCard, suppliers: Plane,
  email: Mail, partners: Users, own: TicketCheck, visa: BookOpen, content: NotebookText, settings: Settings,
  logs: Activity, crm: UsersRound, protection: ShieldCheck, backups: Database, users: Users, user: UserRound,
  menu: Menu, logout:LogOut, close: X, auto: Monitor, moon: Moon, sun: Sun, flights: Plane, hotels: Hotel, tours: MapPinned,
  calendar: CalendarDays, bell: Bell, external: ExternalLink, search: Search, refresh: RefreshCw, export: Download,
  wallet: Wallet, revenue: CircleDollarSign, margin: Banknote, average: ShoppingBag, clock: Clock3,
  ok: CircleCheck, info: CircleHelp, tasks: ListChecks, collapse: PanelLeftClose, expand: PanelLeft,
  down: ChevronDown, right: ChevronRight, test: FlaskConical, increase: TrendingUp, decrease: TrendingDown,
  site: Globe, admin: SlidersHorizontal, integrations: Plug, trip: Compass, archive: Archive,
};
export function Glyph({ name, size = 19 }: { name: string; size?: number }) {
  return <svg aria-hidden="true" focusable="false" class="ico" width={size} height={size} viewBox="0 0 24 24"
    stroke="currentColor" fill="none" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
    {(shapes[name] || shapes.dashboard).map(([tag, attrs]) => h(tag, attrs))}
  </svg>;
}
