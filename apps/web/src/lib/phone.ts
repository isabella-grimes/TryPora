/**
 * Phone numbers the way people type them, turned into the international form that the server and WhatsApp need.
 *
 * PLANS: country, dialling code, and how many digits a mobile number has after it, in hexadecimal (a = 10). From
 * Google's libphonenumber (libphonenumber-js 1.13.19). A number of another length only gets a hint: plans change.
 */
const PLANS = (
  'AD376-69 AE971-9 AF93-9 AG1-a AI1-a AL355-9 AM374-8 AO244-9 AR54-ab AS1-a AT43-789abcd AU61-9 AW297-7 AX358-6789a AZ994-9 BA387-89 BB1-a BD880-a '
  + 'BE32-9 BF226-8 BG359-89 BH973-8 BI257-8 BJ229-a BL590-9 BM1-a BN673-7 BO591-8 BQ599-7 BR55-ab BS1-a BT975-8 BW267-8 BY375-9 BZ501-7 CA1-a CC61-9 '
  + 'CD243-79 CF236-8 CG242-9 CH41-9 CI225-a CK682-5 CL56-9 CM237-9 CN86-b CO57-a CR506-8 CU53-8 CV238-7 CW599-78 CX61-9 CY357-8 CZ420-9 DE49-ab DJ253-8 '
  + 'DK45-8 DM1-a DO1-a DZ213-9 EC593-9 EE372-78 EG20-a EH212-9 ER291-7 ES34-9 ET251-9 FI358-6789a FJ679-7 FK500-5 FM691-7 FO298-6 FR33-9 GA241-78 GB44-a '
  + 'GD1-a GE995-9 GF594-9 GG44-a GH233-9 GI350-8 GL299-6 GM220-79 GN224-9 GP590-9 GQ240-9 GR30-a GT502-8 GU1-a GW245-9 GY592-7 HK852-8 HN504-8 HR385-89 '
  + 'HT509-8 HU36-9 ID62-9abc IE353-9 IL972-9 IM44-a IN91-a IO246-7 IQ964-a IR98-a IS354-79 IT39-9a JE44-a JM1-a JO962-9 JP81-a KE254-9 KG996-9 KH855-89 '
  + 'KI686-8 KM269-7 KN1-a KP850-a KR82-9a KW965-8 KY1-a KZ7-a LA856-9a LB961-78 LC1-a LI423-79 LK94-9 LR231-79 LS266-8 LT370-8 LU352-9 LV371-8 LY218-9 '
  + 'MA212-9 MC377-89 MD373-8 ME382-8 MF590-9 MG261-9 MH692-7 MK389-8 ML223-8 MM95-789a MN976-8 MO853-8 MP1-a MQ596-9 MR222-8 MS1-a MT356-8 MU230-8 MV960-7 '
  + 'MW265-9 MX52-a MY60-9a MZ258-9 NA264-9 NC687-6 NE227-8 NF672-6 NG234-a NI505-8 NL31-9 NO47-8 NP977-a NR674-7 NU683-47 NZ64-89a OM968-8 PA507-78 '
  + 'PE51-9 PF689-8 PG675-8 PH63-a PK92-a PL48-9 PM508-69 PN64-89a PR1-a PS970-9 PT351-9 PW680-7 PY595-9 QA974-8 RE262-9 RO40-9 RS381-89a RU7-a RW250-9 '
  + 'SA966-9 SB677-57 SC248-7 SD249-9 SE46-9 SG65-8 SH290-5 SI386-8 SJ47-8 SK421-9 SL232-8 SM378-8 SN221-9 SO252-789 SR597-7 SS211-9 ST239-7 SV503-8 SX1-a '
  + 'SY963-9 SZ268-8 TC1-a TD235-8 TG228-8 TH66-9 TJ992-9 TK690-4567 TL670-8 TM993-8 TN216-8 TO676-7 TR90-a TT1-a TV688-67 TW886-9 TZ255-9 UA380-9 UG256-9 '
  + 'US1-a UY598-8 UZ998-9 VA39-9a VC1-a VE58-a VG1-a VI1-a VN84-9 VU678-7 WF681-6 WS685-7a XK383-8 YE967-9 YT262-9 ZA27-56789 ZM260-9 ZW263-9'
).split(' ');

interface Plan { country: string; dial: string; lengths: number[] }
export const PHONE_PLANS: readonly Plan[] = PLANS.map((p) => {
  const [, country, dial, lengths] = /^(..)(\d+)-(\w+)$/.exec(p)!;
  return { country, dial, lengths: [...lengths].map((n) => parseInt(n, 16)) };
});
const planOf = new Map(PHONE_PLANS.map((p) => [p.country, p]));
export const dialOf = (country: string) => planOf.get(country)?.dial ?? '';

/** Which country a code is shown for when several share it. */
const MAIN: Record<string, string> = { 1: 'US', 7: 'RU', 39: 'IT', 44: 'GB', 47: 'NO', 61: 'AU', 64: 'NZ', 212: 'MA', 262: 'RE', 358: 'FI', 590: 'GP', 599: 'CW' };
/** What is dialled before a number inside a country and left out from abroad. Nearly everywhere that is 0. */
const TRUNK: Record<string, string> = { 1: '1', 7: '8', 36: '06', 375: '80', 993: '8' };
/** Where numbers really begin with 0, so it stays. */
const ZERO_STAYS = new Set(['39', '225', '226', '229', '241', '242']);

/** Arabic and Persian digits as 0–9. */
export const latinDigits = (s: string) => s.replace(/[\u0660-\u0669\u06f0-\u06f9]/g, (c) => String(c.charCodeAt(0) & 15));

/** What is left of a typed number without its first digits; spaces stay where the person put them. */
function without(text: string, digits: number): string {
  let i = 0;
  for (; digits && i < text.length; i++) if (/\d/.test(text[i])) digits--;
  return text.slice(i).replace(/^\D+/, '');
}

export interface Phone {
  country: string;
  /** the number without its country code, as typed */
  national: string;
  /** +447350490078, or '' while there is no number, or its country code does not exist */
  full: string;
  /** false: not as long as mobile numbers of this country are */
  usual: boolean;
}

/** Reads a number typed next to a chosen country. A number that brings its own country code changes the country. */
export function readPhone(typed: string, chosen: string): Phone {
  let text = latinDigits(typed).trim(), country = chosen;
  const none = { country, national: text, full: '', usual: false };
  const count = (s: string) => s.replace(/\D/g, '');
  if (!count(text)) return none;
  if (/^(?:\+|00)/.test(text)) {
    if (text.startsWith('00')) text = without(text, 2);
    const digits = count(text), dial = [1, 2, 3].map((n) => digits.slice(0, n)).find((d) => PHONE_PLANS.some((p) => p.dial === d));
    if (!dial) return none;
    if (dialOf(country) !== dial) country = MAIN[dial] ?? PHONE_PLANS.find((p) => p.dial === dial)!.country;
    text = without(text, dial.length);
  }
  const { dial, lengths } = planOf.get(country) ?? { dial: '', lengths: [] as number[] };
  const fits = (n: number) => lengths.includes(n);
  const digits = count(text);
  // written with the code for calls inside the country, or with the country code but no plus
  const extra = fits(digits.length) ? undefined : [TRUNK[dial], `${dial}0`, dial].find((p) => p && digits.startsWith(p) && fits(digits.length - p.length));
  if (extra) text = without(text, extra.length);
  else if (digits[0] === '0' && !(ZERO_STAYS.has(dial) && fits(digits.length))) text = without(text, 1);
  const national = count(text);
  return { country, national: text.replace(/\s+/g, ' '), full: national && dial ? `+${dial}${national}` : '', usual: fits(national.length) };
}

/** Looked at first, as most visitors are there. */
const OFTEN = ['GB', 'SA', 'PK', 'AE', 'IN', 'BD', 'EG', 'QA', 'KW', 'BH', 'OM', 'JO', 'US'];
/** Names of time zones that browsers still know by their old spelling. */
const OLD_ZONES: Record<string, string> = { 'Asia/Calcutta': 'IN', 'Asia/Kolkata': 'IN', 'Asia/Katmandu': 'NP', 'Asia/Kathmandu': 'NP', 'Asia/Saigon': 'VN', 'Asia/Ho_Chi_Minh': 'VN', 'Asia/Rangoon': 'MM', 'Asia/Yangon': 'MM' };

/** The country a visitor most likely is in: from the time zone, else from the language of the browser, else the United Kingdom. */
export function homeCountry(timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone, languages: readonly string[] = navigator.languages): string {
  if (OLD_ZONES[timeZone]) return OLD_ZONES[timeZone];
  const regions = languages.map((l) => /-([A-Z]{2})\b/.exec(l)?.[1] ?? '').filter((r) => planOf.has(r));
  if (timeZone?.includes('/')) for (const country of new Set([...regions, ...OFTEN, ...planOf.keys()])) {
    try {
      const l = new Intl.Locale(`und-${country}`) as Intl.Locale & { getTimeZones?(): string[]; timeZones?: string[] };
      if ((l.getTimeZones?.() ?? l.timeZones)?.includes(timeZone)) return country;
    } catch { break; }
  }
  return regions.find((r) => r !== 'US') ?? 'GB'; // en-US is what browsers say when nobody chose a language
}
