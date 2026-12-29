/** Shared public contract. All TryPora money is in integer halalas, including credit and rewards. */
export const airports = [
  ['JED','Jeddah','جدة',21.68,39.16,'Asia/Riyadh'],
  ['DXB','Dubai','دبي',25.25,55.36,'Asia/Dubai'],
  ['RUH','Riyadh','الرياض',24.96,46.70,'Asia/Riyadh'],
  ['MED','Madinah','المدينة',24.55,39.71,'Asia/Riyadh'],
  ['DMM','Dammam','الدمام',26.47,49.80,'Asia/Riyadh'],
  ['DOH','Doha','الدوحة',25.27,51.61,'Asia/Qatar'],
  ['CAI','Cairo','القاهرة',30.12,31.41,'Africa/Cairo'],
  ['IST','Istanbul','إسطنبول',41.26,28.74,'Europe/Istanbul'],
  ['LHR','London','لندن',51.47,-0.45,'Europe/London'],
  ['DAC','Dhaka','دكا',23.84,90.40,'Asia/Dhaka'],
  ['KHI','Karachi','كراتشي',24.91,67.16,'Asia/Karachi'],
  ['ISB','Islamabad','إسلام آباد',33.55,72.82,'Asia/Karachi'],
  ['DEL','Delhi','دلهي',28.56,77.10,'Asia/Kolkata'],
  ['BKK','Bangkok','بانكوك',13.69,100.75,'Asia/Bangkok'],
  ['KUL','Kuala Lumpur','كوالالمبور',2.75,101.71,'Asia/Kuala_Lumpur'],
  ['MCT','Muscat','مسقط',23.59,58.28,'Asia/Muscat'],
  ['CDG','Paris','باريس',49.01,2.55,'Europe/Paris'],
  ['FCO','Rome','روما',41.80,12.25,'Europe/Rome'],
  ['NBO','Nairobi','نيروبي',-1.32,36.93,'Africa/Nairobi'],
  ['JFK','New York','نيويورك',40.64,-73.78,'America/New_York'],
  ['CMN','Casablanca','الدار البيضاء',33.37,-7.59,'Africa/Casablanca'],
] as const;
export type Airport = typeof airports[number];
export const airport = (code:string) => airports.find(a => a[0] === code);
export const DAY = 86400000;
export const day = (ms:number) => new Date(ms).toISOString().slice(0,10);
export const shift = (date:string, n:number) => day(Date.parse(date) + n * DAY);
export interface Route { from:string; to:string; date:string; back?:string; pax:number; cabin:'economy'|'business' }
export interface Fare {
  id:string; flight:string; carrier:string; provider:string; amount:number; duration:number;
  dep:string; arr:string; nextDay:number; stops:number; kg:number; flexible:boolean;
  inbound?:{flight:string; dep:string; arr:string; nextDay:number; duration:number};
}
export interface Plan {
  route:Route; fares:Fare[]; dates:{date:string; amount:number}[]; map:{code:string; amount:number}[];
  validUntil:number; distance:number;
}
export interface Alert {
  id:string; route:Route; target:number; current:number; history:{amount:number;at:number}[];
  hit:boolean; checked:number;
}
export interface Movement { flight:string; date:string; from:string; to:string; gate:string; belt:string;
  status:string; terminal:string; delay:number|null; observed:number; live:boolean }
export interface Track { id:string; movement:Movement; step:number; next:number; problem?:boolean }
export type EventKind='target'|'gate'|'belt'|'status'|'delay'|'booked'|'refunded'|'released';
export interface Notice { id:string; kind:EventKind; at:number; title:string; value:string; read:boolean }
export type Scenario='approve'|'decline'|'sold-out'|'credit';
export type Stage='held'|'expired'|'declined'|'released'|'confirmed'|'refunded';
export interface Quote {
  id:string; route:Route; fare:Fare; created:number; expires:number; stage:Stage;
  agent:boolean; markup:number; total:number; redeemed:number; earned:number;
  scenario?:Scenario; reference?:string; events:{step:string;at:number}[];
}
export interface MovementOfFunds {at:number; quote:string; points:number; credit:number; reason:'welcome'|'booking'|'refund'}
export interface Workspace {
  points:number; credit:number; alerts:Alert[]; tracks:Track[]; notices:Notice[];
  quotes:Quote[]; ledger:MovementOfFunds[]; saleUntil:number; agency:boolean;
}
export type Intent='cheap'|'fast'|'baggage'|'calendar'|'alerts'|'status'|'rewards'|'agent'|'help';
export interface Advice { intent:Intent; route:Route; pick?:Fare; budget?:number; noMatch?:boolean }
export interface PartnerResult { name:string; state:'available'|'empty'|'failed'|'offline'|'invalid';
  offers:{name:string; amount:number; currency:string; depart?:string; stops?:number}[] }
export interface Snapshot {
  state:Workspace; now:number; live:boolean; partners:boolean; revision:number;
}
export type Operation =
  | {action:'watch'; route:Route; target:number}
  | {action:'remove-watch'|'untrack'|'advance'|'refund'; id:string}
  | {action:'sale'|'read'|'agency'}
  | {action:'track';flight:string;date:string; live:boolean}
  | {action:'quote';route:Route;fare:string;expected:number;agent:boolean;markup:number;redeem:number;id:string}
  | {action:'pay';id:string; scenario:Scenario};
export const routeKey=(r:Route)=>[r.from,r.to,r.date,r.back||'',r.pax,r.cabin].join('/');
export const validFlight=/^[A-Z0-9]{2}[0-9]{1,4}$/;
export const studios = { pointsPerRiyal:10, maxWatches:16, maxTracks:12, maxOrders:120 };

