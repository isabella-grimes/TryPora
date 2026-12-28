/** Where a city is, for hotel suppliers that search around a point on the map (Duffel Stays). */
import { FALLBACK_PLACES } from './places';

export interface Point { latitude: number; longitude: number }

/** City centres, written as "latitude,longitude". Keys: English city names in lower case, as in places.ts. */
const CENTRES: Record<string, string> = {
  makkah: '21.4225,39.8262', madinah: '24.4686,39.6142', riyadh: '24.7136,46.6753', jeddah: '21.5433,39.1728', dammam: '26.4207,50.0888', abha: '18.2164,42.5053',
  taif: '21.2703,40.4158', tabuk: '28.3838,36.5550', qassim: '26.3260,43.9750', 'al jouf': '29.9697,40.2064', alula: '26.6085,37.9232',
  london: '51.5074,-0.1278', manchester: '53.4808,-2.2426', birmingham: '52.4862,-1.8904', edinburgh: '55.9533,-3.1883', glasgow: '55.8642,-4.2518',
  dubai: '25.2048,55.2708', 'abu dhabi': '24.4539,54.3773', sharjah: '25.3463,55.4209', doha: '25.2854,51.5310', manama: '26.2285,50.5860', 'kuwait city': '29.3759,47.9774',
  muscat: '23.5880,58.3829', amman: '31.9539,35.9106', cairo: '30.0444,31.2357', hurghada: '27.2579,33.8116', 'sharm el sheikh': '27.9158,34.3300',
  casablanca: '33.5731,-7.5898', marrakesh: '31.6295,-7.9811', istanbul: '41.0082,28.9784', trabzon: '41.0027,39.7168', paris: '48.8566,2.3522', frankfurt: '50.1109,8.6821',
  amsterdam: '52.3676,4.9041', vienna: '48.2082,16.3738', geneva: '46.2044,6.1432', milan: '45.4642,9.1900', madrid: '40.4168,-3.7038', rome: '41.9028,12.4964',
  'kuala lumpur': '3.1390,101.6869', jakarta: '-6.2088,106.8456', bali: '-8.7000,115.1800', bangkok: '13.7563,100.5018', 'malé': '4.1755,73.5093', colombo: '6.9271,79.8612',
  delhi: '28.6139,77.2090', mumbai: '19.0760,72.8777', karachi: '24.8607,67.0011', lahore: '31.5204,74.3587', islamabad: '33.6844,73.0479', dhaka: '23.8103,90.4125',
  manila: '14.5995,120.9842', 'new york': '40.7549,-73.9840', washington: '38.9072,-77.0369', toronto: '43.6532,-79.3832', nairobi: '-1.2921,36.8219', 'addis ababa': '9.0192,38.7525',
};
const OTHER_NAMES: Record<string, string> = {
  mecca: 'makkah', 'makkah al mukarramah': 'makkah', 'مكة': 'makkah', 'مكة المكرمة': 'makkah', medina: 'madinah', 'al madinah': 'madinah', 'al madinah al munawwarah': 'madinah', 'المدينة': 'madinah',
};
/** codes that stand for a whole city, not for one airport */
const CITY_CODES: Record<string, string> = { LON: 'london', PAR: 'paris', NYC: 'new york', WAS: 'washington', ROM: 'rome', MIL: 'milan', IST: 'istanbul', YTO: 'toronto', JKT: 'jakarta' };

const point = (city?: string): Point | null => {
  const [latitude, longitude] = (city && Object.hasOwn(CENTRES, city) ? CENTRES[city] : '').split(',').map(Number);
  return longitude === undefined ? null : { latitude, longitude };
};

export function pointOfCode(code: string): Point | null {
  return point(Object.hasOwn(CITY_CODES, code) ? CITY_CODES[code] : FALLBACK_PLACES.find((p) => p.code === code)?.city.en.toLowerCase());
}

/** "Dubai", "دبي" or "Dubai, United Arab Emirates". */
export function pointOfCity(text: string): Point | null {
  const name = text.split(/[,،(]/)[0].trim().toLowerCase();
  return point(Object.hasOwn(OTHER_NAMES, name) ? OTHER_NAMES[name] : FALLBACK_PLACES.find((p) => p.city.en.toLowerCase() === name || p.city.ar === name)?.city.en.toLowerCase() ?? name);
}
