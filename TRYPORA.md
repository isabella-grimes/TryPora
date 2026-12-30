# TryPora

Independent online travel platform and isolated sandbox. No existing production credentials, databases, contacts or bookings are shared with this platform.

## Run the sandbox

Requires Node.js 24 or newer.

```sh
npm ci
npm run typecheck
npm test
npm run build:sandbox
npm run start:sandbox
```

Open http://127.0.0.1:4173/studio/ (Arabic: /ar/studio/). The local database is .trypora/studio.sqlite. The server binds to loopback by default. The hosted preview uses a separate D1 binding DB with the schema in apps/api/studio/migrations. It requires authenticated Site dispatch to access user-isolated workspaces.

## Try the features

- Explore 21 airports with flexible dates, direct and connecting sample flights, round trips, cabin and traveler selection.
- Compare overlapping flights from three sample suppliers; compare baggage, flexibility, and prices.
- Ask the local English/Arabic trained intent model about fares, dates, destinations, baggage and the other trip tools.
- Save a target price, then simulate a price drop under Alerts. Track sample flight SIM102 and advance its movement to replay gate and baggage changes.
- Hold a quote, redeem points and test approval, decline, or supplier failure. Try a refund from the confirmed order. All transactions use simulated funds and tickets with no travel value.
- Activate a practice agency, add markup, hold a client quote and issue using test credit.
- Install the PWA. Device notifications work with browser permission while the studio is open. The offline checklist and icons are cached; private booking data is never cached.

The original search, booking, visa, CRM, accounting, admin, and partner integration code remains in the repository. The preview restricts these flows to sample data. The studio has its own API, state and storage. No real orders, charges, email or WhatsApp messages are generated.

## Optional provider configuration

Configure isolated environment secrets only if you have separate authorized test credentials. The studio supports read-only test searches with TRYPORA_DUFFEL_TEST_TOKEN (test token only) and TRYPORA_LITEAPI_SANDBOX_KEY (sandbox key only). TRYPORA_AVIATIONSTACK_KEY enables read-only real flight movement lookup where included by that feed. These are optional and the fixtures run without them. Provider booking and Stripe payments remain disabled within the studio. Original OTA integrations are available in source for separately configured testing using npm run sandbox:check. See README.md for backend architecture. Never use production credentials or production storage for sandbox testing.

The default deployment names are trypora-web and trypora-api. The placeholder domain is deliberately non-routable. Set a dedicated real domain and fresh secrets before any production deployment.


## Analytics
PostHog remains opt-in and limited to the TryPora preview/localhost. Page, search and checkout events exclude passenger data, payment details and full URLs. No analytics are sent until enabled in Analytics preferences.


## Homepage route explorer
The English and Arabic homepages use the local 2K Earth maps in public/space/v2. The routes from Jeddah are illustrations. Selecting a city fills the search form. Availability is determined by the search engine. The canvas pauses offscreen and honors reduced motion.

## Cloudflare release checks
Run `npm run test:release` and `npm run check:production` before a Cloudflare release. Both workspace deploy scripts call the latter command before deployment. The local sandbox and preview builds are unchanged.

Set the TryPora D1 ID in apps/api/wrangler.jsonc, PUBLIC_SITE_URL and EMAIL_FROM for the verified TryPora domain, and SITE_URL for the matching web build. Check the API service binding and remove preview flags. The offline checks validate configuration only. Verify domain ownership, secret provisioning, database migrations and backups, mail delivery, supplier eligibility, payment webhooks and end-to-end cancellation and refund tests before opening live sales.
