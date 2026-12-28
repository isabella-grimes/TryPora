/**
 * Payment providers on the Payments page besides Stripe. Facts come from each provider's own pages (checked
 * December 2026). None is built yet: their contract and test keys come first. CONFIGURATION POINT.
 */
export interface PaymentProvider { name: string; about: string; access: string; links: [label: string, url: string][] }

export const PAYMENT_PROVIDERS: PaymentProvider[] = [
  {
    name: 'Tabby',
    about: 'Customers split the price into instalments. For shoppers in Saudi Arabia and the UAE, in SAR and AED.',
    access: 'A Tabby merchant account. Their pages do not say whether a UK company can join: ask them first.',
    links: [['Merchant account', 'https://tabby.ai/en-SA/business'], ['Documentation', 'https://docs.tabby.ai/']],
  },
  {
    name: 'Tamara',
    about: 'Customers split the price into instalments. For shoppers in Saudi Arabia, the UAE and Bahrain.',
    access: 'A Tamara partner account. Their pages do not say whether a UK company can join: ask them first.',
    links: [['Partner account', 'https://partners.tamara.co/#/onboarding?locale=en_US'], ['Documentation', 'https://docs.tamara.co/']],
  },
];
