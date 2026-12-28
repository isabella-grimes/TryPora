/**
 * What a flight passenger has to be and have. The server and the booking page check with the same rules, so the page
 * can say at once, next to the right box, what the server would refuse. No dependencies: this goes to the browser.
 */
export const NAME = /^[A-Za-z][A-Za-z' -]{0,48}[A-Za-z]$|^[A-Za-z]$/;
export const PASSPORT = /^[A-Z0-9]{5,20}$/i;
/** E.164, e.g. +447350490078 */
export const PHONE = /^\+[1-9]\d{6,14}$/;

/** Age in whole years on a given day (for checking passenger types against dates of birth). */
export function ageOn(bornOn: string, on: string): number {
  const b = new Date(bornOn + 'T00:00:00Z'), d = new Date(on + 'T00:00:00Z');
  let age = d.getUTCFullYear() - b.getUTCFullYear();
  if (d.getUTCMonth() < b.getUTCMonth() || (d.getUTCMonth() === b.getUTCMonth() && d.getUTCDate() < b.getUTCDate())) age--;
  return age;
}

/** The age each child and infant was priced at, in passenger order. */
export function pricedAges(types: string[], childAges: number[] = [], infantAges: number[] = []): (number | undefined)[] {
  let child = 0, infant = 0;
  return types.map((type) => (type === 'child' ? childAges[child++] : type === 'infant_without_seat' ? infantAges[infant++] : undefined));
}

export type PassengerProblem = 'born_future' | 'adult_age' | 'child_age' | 'infant_age' | 'priced_age' | 'nationality' | 'nationality_refused' | 'passport' | 'passport_expired';

export interface TripRules {
  first_departure: string;
  last_departure: string;
  documents_required: boolean;
  nationality_required?: boolean;
  /** only passengers with one of these nationalities (empty or missing: any) */
  nationalities?: string[];
  /** YYYY-MM-DD */
  today: string;
}

/** `age`: the age a child or infant was priced at. Dates that are not filled in yet are left out, and not checked. */
export function passengerProblems(p: { type: string; born_on?: string; nationality?: string; document?: { expires_on?: string } }, trip: TripRules, age?: number): PassengerProblem[] {
  const out: PassengerProblem[] = [];
  if (p.born_on) {
    const then = ageOn(p.born_on, trip.first_departure);
    if (p.born_on > trip.today) out.push('born_future');
    if (p.type === 'adult' && then < 12) out.push('adult_age');
    if (p.type === 'child' && (then < 2 || then > 11)) out.push('child_age');
    if (p.type === 'infant_without_seat' && ageOn(p.born_on, trip.last_departure) >= 2) out.push('infant_age');
    if (age !== undefined && then !== age) out.push('priced_age');
  }
  if (trip.nationality_required && !p.nationality) out.push('nationality');
  else if (trip.nationalities?.length && p.nationality && !trip.nationalities.includes(p.nationality)) out.push('nationality_refused');
  if (trip.documents_required && !p.document) out.push('passport');
  if (p.document?.expires_on && p.document.expires_on <= trip.last_departure) out.push('passport_expired');
  return out;
}
