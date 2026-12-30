# TryPora

Independent online travel platform and isolated sandbox. No existing production credentials, databases, contacts or bookings are shared with this platform.

## Set up the private travel site

Open [API setup](https://trypora-travel.frosty-hinny-4806.chatgpt.site/admin/#/integrations) while signed in to the account that owns the site. This deployment uses the full travel API and its own D1 database. Keep supplier and payment credentials out of the studio, source code and chat.

1. On first use, verify the prefilled email, create a unique password of at least 12 characters, pair an authenticator, and save the recovery codes securely. The one-time bootstrap secret stays on the server.
2. Under **API setup**, select **Add key** for the product you plan to sell. The built-in forms support Duffel flights and stays, LiteAPI flights and hotels, and Viator tours. Use test credentials first. Save, return to **API setup** and run **Check connection**. A successful check alone does not confirm booking rights. Other REST suppliers can be mapped in **Partners** for supported operations.
3. Under **Payments**, create a restricted Stripe test key using the displayed permissions. Save it and check permissions. Once the endpoint is publicly reachable, add `https://trypora.com/api/payments/stripe/webhook` to Stripe with the nine events shown in **Payments**. Save the matching signing secret and check for a successful signed delivery in **API setup**. Each key and signing secret must belong to the same account and environment. Test and live modes are separate.
4. Configure email delivery with a verified sender. Fill in the company, tax, invoice and contact details and check pricing rules. Only enable contracted supplier products. Review cancellation, refund and fulfillment policies.

The launch lock is set to `TRYPORA_COMMERCE=closed`. Customer checkout and enabling sales are blocked. The dashboard can store keys and run connection checks. Private access prevents external payment notifications. Do not enter an administrator's session or any service bypass token in a webhook URL.

### Managed deployment

Use Node 24 and `npm ci`. Optional visitor analytics settings belong in `apps/web/.env.local` using the public variable names in `apps/web/.env.example`. Use only the TryPora project token and its HTTPS ingestion origin. Run `npm run typecheck`, `npm test`, `npm run test:release` and `npm run test:managed`. The last command builds the managed site, verifies the schema, and tests the finished Worker against a fresh in-memory database without contacting providers.

Publish the generated `.trypora/managed/dist` and `.trypora/managed/drizzle` directories on the existing private site with the managed D1 binding `DB`. The Worker expects trusted Sites identity headers and must only be used behind that gateway. The managed baseline includes the first 17 API migrations. Never rewrite a deployed migration. Add new numbered migrations for future upgrades. Keep the encryption key safe across releases or previously saved credentials will become unreadable.

Server settings are `ENVIRONMENT=production`, `PUBLIC_SITE_URL=https://trypora.com` and `TRYPORA_COMMERCE=closed`. Store a separate 32-byte base64 `ENCRYPTION_KEY`, high-entropy `SETUP_TOKEN` and `IP_HASH_SALT`, and verified `TRYPORA_OWNER_EMAIL` as runtime secrets. Do not copy production data or secrets from any other platform.

Before a public release, validate DNS and HTTPS, provide an authenticated admin access path, test scheduled reconciliation and backup restoration, and verify email and webhook delivery. Test end-to-end bookings, payment failures, cancellations and refunds in a dedicated provider test environment. The private build has a setup notice and disables indexing. Prepare a release build without those flags, check live permissions and matching modes, and separately authorize release before setting the server lock to `open` and enabling online booking in the panel.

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

In the separate Wrangler deployment template, the default project names are trypora-web and trypora-api. The placeholder domain is deliberately non-routable. Set a dedicated real domain and fresh secrets before any production deployment.


## Analytics
PostHog is opt-in on the TryPora preview, private travel site, trypora.com and local development hosts. It is disabled on admin pages and when the public configuration is absent. Page, search and checkout events exclude passenger data, payment details and full URLs. No analytics are sent until enabled in Analytics preferences.


## Homepage route explorer
The English and Arabic homepages use the local 2K Earth maps in public/space/v2. The routes from Jeddah are illustrations. Selecting a city fills the search form. Availability is determined by the search engine. The canvas pauses offscreen and honors reduced motion.

## Separate self-managed Cloudflare release checks
Run `npm run test:release` and `npm run check:production` before a Cloudflare release. Both workspace deploy scripts call the latter command before deployment. The local sandbox and preview builds are unchanged.

Set the TryPora D1 ID in apps/api/wrangler.jsonc, PUBLIC_SITE_URL and EMAIL_FROM for the verified TryPora domain, and SITE_URL for the matching web build. Check the API service binding and remove preview flags. The offline checks validate configuration only. Verify domain ownership, secret provisioning, database migrations and backups, mail delivery, supplier eligibility, payment webhooks and end-to-end cancellation and refund tests before opening live sales.
