# TryPora — GraceLink design development
This is an isolated copy of upstream Gracelink_ota main at cca672a712517a11bf13969a53fc905ed6deb962. All upstream integrations remain in the source (Duffel, LiteAPI, Viator, Stripe, visa services, CRM, accounting, protection, email, backups, etc.). Existing credentials, databases and configuration were not copied. The preview is static and uses browser-local sample inventory; every external booking, supplier, payment, contact and form submission is disabled.

## Design and added features
- Modern Astro homepage with self-hosted photography, native responsive styles, Tailwind 4, scoped selected daisyUI components, Open Props easing/shadows and Lucide icons.
- Reskinned results, booking forms and existing Preact administration console; English and Arabic layouts preserved.
- A locally stored trip board, save/remove controls, and compare up to three offers. Snapshots are never guarantees of availability and re-searches go through the existing engine.
- Original cinematic homepage remains available at /sky/ and /ar/sky/.
- For an interactive hosted preview use `npm run build:preview`. Never deploy this output as the production booking platform.
- To run with an isolated real backend locally, use the existing `npm run dev:api` and `npm run dev:web` (see original README). Use only separate sandbox keys and fresh storage; no live payments or test bookings were made.
- The Cloudflare project/Worker names are trypora-web/trypora-api. The default site domain is trypora.example.invalid, deliberately non-routable. Set fresh credentials, different domain and dedicated DB before any real deployment. Upstream README refers to original production for historical context only. Do not follow original production deployment instructions against the live site.

## Verification
- Original test suite: 691 tests in 46 files passed after correcting a non-interactive restore prompt. Type checking and the static preview build passed.
- Preview showcases fictional search results, save/compare, checkout and a read-only dashboard. Other admin areas and all mutating integrations need a separately configured backend. All bookings, payments and supplier requests remain disabled in the hosted preview.
