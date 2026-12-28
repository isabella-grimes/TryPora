/** Footer: the logos of the payments the site takes (Admin → Selling), as `/api/pay-logos` names them. */
const LOGOS: Record<string, [name: string, width: number, height: number]> = {
  visa: ['Visa', 44, 14], mastercard: ['Mastercard', 34, 21], applepay: ['Apple Pay', 36, 23], googlepay: ['Google Pay', 45, 18],
};

export function payLogo(id: string): string {
  if (!Object.hasOwn(LOGOS, id)) return '';
  const [name, width, height] = LOGOS[id];
  return `<svg role="img" aria-label="${name}" width="${width}" height="${height}"><use href="/brand/pay-logos.svg#${id}"/></svg>`;
}
