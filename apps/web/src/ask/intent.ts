// Local nearest-neighbour classifier. Score character trigrams against small bilingual
// example sets. No network, stored transcripts, generated prices or booking tools.
const examples = {
  flights: ['flight', 'flights', 'fly', 'fly out', 'plane ticket', 'airfare', 'air tickets', 'boarding pass',
    'business class', 'economy class', 'nonstop', 'round trip', 'رحلة', 'رحلات', 'طيران', 'تذاكر', 'تذكرة', 'طائرة', 'ذهاب وعودة'],
  hotels: ['hotel', 'hotels', 'resort', 'accommodation', 'lodging', 'somewhere to stay', 'stay', 'rooms', 'room', 'nights',
    'place to sleep', 'check in', 'فندق', 'فنادق', 'إقامة', 'سكن', 'منتجع', 'غرفة', 'غرفتين', 'ليلتين', 'ليال'],
  cheap: ['cheap', 'cheapest', 'low cost', 'best price', 'low fares', 'lowest price', 'affordable', 'less expensive', 'أرخص', 'رخيص', 'الأقل سعرا'],
  fast: ['fastest', 'shortest', 'quickest', 'least time', 'أسرع', 'أقصر مدة'],
  rating: ['best rated', 'highest rating', 'top rated', 'best reviews', 'أفضل تقييم', 'الأعلى تقييما'],
};
type Intent = keyof typeof examples;
export const normalize = (s: string) => s.toLowerCase().normalize('NFKD')
  .replace(/[\p{Mark}ـ]/gu,'').replace(/[ى]/g,'ي').replace(/[٠-٩۰-۹]/g, c => String(c.charCodeAt(0) & 15))
  .replace(/[^\p{Letter}\d\-]+/gu, ' ').trim().replace(/\s+/g,' ');

function grams(t: string) {
  const word = ' ' + t + ' ';
  return new Set(Array.from({length: t.length}, (_, i) => word.slice(i, i + 3)));
}
const training = (Object.keys(examples) as Intent[]).flatMap(intent => examples[intent].map(phrase => ({
  intent, vector: grams(normalize(phrase)), words: phrase.split(' ').length
})));

export function infer(text: string) {
  const words = normalize(text).split(' ');
  const scores = {flights:0, hotels:0, cheap:0, fast:0, rating:0};
  for (let i = 0; i < words.length; i++) {
    for (let length = 1; length <= 3 && i + length <= words.length; length++) {
      const v = grams(words.slice(i, i + length).join(' '));
      for (const row of training) {
        if (row.words !== length) continue;
        let common = 0;
        for (const g of row.vector) if (v.has(g)) common++;
        const score = 2 * common / (v.size + row.vector.size);
        if (score >= 0.65) scores[row.intent] = Math.max(scores[row.intent], score);
      }
    }
  }
  return scores;
}
