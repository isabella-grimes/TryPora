# TryPora isolated development copy
Imported from isabella-grimes/Gracelink_ota at cca672a712517a11bf13969a53fc905ed6deb962. The original README and deployment guides describe GraceLink infrastructure. Do not run those deployment instructions against GraceLink. The original workflow is stored disabled. No databases, credentials or production bindings were imported.

## Static preview
Use Node 22 and npm ci. Build with SITE_NOINDEX=1 PUBLIC_TRYPORA_DEMO=1 npm run build:web and serve apps/web/dist as a static site. Leave API_BUILD_URL and PUBLIC_API_BASE unset. The demo uses local airport suggestions and three synthetic offers. No backend or real checkout is available in this build.

## Analytics
Analytics → Allow analytics enables explicit PostHog events in project 852652. Analytics → Turn off revokes consent. The project token is a public ingestion key. A tab-scoped random ID connects page views, language and currency changes, searches, results and offer selections. Checkout and booking events require an isolated backend. A confirmation view represents a displayed status, not unique revenue. No replay, form fields, full URLs, or user profiles. Validate in PostHog Activity with environment preview or sandbox. The legacy standalone check is independent of the app.
