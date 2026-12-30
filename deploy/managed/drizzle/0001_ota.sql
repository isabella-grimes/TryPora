CREATE TABLE users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('super_admin','manager','viewer')),
  disabled INTEGER NOT NULL DEFAULT 0,
  failed_logins INTEGER NOT NULL DEFAULT 0,
  locked_until INTEGER,
  created_at INTEGER NOT NULL,
  last_login_at INTEGER
, totp_enc TEXT, totp_on_at INTEGER, totp_last_step INTEGER, totp_pending TEXT, totp_pending_at INTEGER);
--> statement-breakpoint
CREATE TABLE sessions (
  id_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  csrf_token TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL,
  ip TEXT,
  user_agent TEXT
);
--> statement-breakpoint
CREATE TABLE connectors (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('generic','builtin')),
  builtin TEXT,
  name TEXT NOT NULL,
  category TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 0,
  definition TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  priority INTEGER NOT NULL DEFAULT 50,
  postback_token TEXT NOT NULL,
  health_status TEXT NOT NULL DEFAULT 'unknown',
  health_message TEXT,
  health_checked_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE connector_versions (
  connector_id TEXT NOT NULL REFERENCES connectors(id) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  definition TEXT NOT NULL,
  note TEXT,
  created_by TEXT,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (connector_id, version)
);
--> statement-breakpoint
CREATE TABLE secrets (
  connector_id TEXT NOT NULL REFERENCES connectors(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  ciphertext TEXT NOT NULL,
  hint TEXT NOT NULL,
  updated_by TEXT,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (connector_id, name)
);
--> statement-breakpoint
CREATE TABLE audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT,
  user_email TEXT,
  action TEXT NOT NULL,
  target_type TEXT,
  target_id TEXT,
  details TEXT,
  ip TEXT,
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE searches (
  id TEXT PRIMARY KEY,
  category TEXT NOT NULL,
  route TEXT,
  depart_date TEXT,
  params TEXT NOT NULL,
  result_count INTEGER NOT NULL DEFAULT 0,
  providers TEXT,
  duration_ms INTEGER,
  cached INTEGER NOT NULL DEFAULT 0,
  currency TEXT,
  locale TEXT,
  country TEXT,
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE search_results (
  search_id TEXT PRIMARY KEY,
  payload TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE clicks (
  id TEXT PRIMARY KEY,
  sub_id TEXT NOT NULL UNIQUE,
  search_id TEXT,
  connector_id TEXT NOT NULL,
  offer_id TEXT,
  category TEXT,
  route TEXT,
  price REAL,
  currency TEXT,
  display_price REAL,
  display_currency TEXT,
  target_host TEXT,
  status TEXT NOT NULL DEFAULT 'redirected',
  error TEXT,
  ip_hash TEXT,
  user_agent TEXT,
  country TEXT,
  locale TEXT,
  created_at INTEGER NOT NULL
, channel TEXT NOT NULL DEFAULT 'partner', details TEXT, lead_status TEXT, lead_note TEXT, lead_updated_at INTEGER, ip TEXT, region TEXT, city TEXT);
--> statement-breakpoint
CREATE TABLE conversions (
  id TEXT PRIMARY KEY,
  connector_id TEXT NOT NULL,
  click_id TEXT,
  sub_id TEXT,
  external_id TEXT,
  amount REAL,
  commission REAL,
  currency TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  raw TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE (connector_id, external_id)
);
--> statement-breakpoint
CREATE TABLE provider_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  connector_id TEXT NOT NULL,
  search_id TEXT,
  label TEXT,
  method TEXT,
  url TEXT,
  request_headers TEXT,
  request_body TEXT,
  status INTEGER,
  duration_ms INTEGER,
  response_bytes INTEGER,
  response_snippet TEXT,
  error TEXT,
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE content (
  key TEXT NOT NULL,
  locale TEXT NOT NULL DEFAULT '*',
  value TEXT NOT NULL,
  updated_by TEXT,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (key, locale)
);
--> statement-breakpoint
CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE rate_counters (
  key TEXT PRIMARY KEY,
  count INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE visa_requests (
  id TEXT PRIMARY KEY,
  reference TEXT NOT NULL UNIQUE,
  service_id TEXT NOT NULL,
  service_name TEXT NOT NULL,
  name TEXT NOT NULL,
  phone TEXT NOT NULL,
  iqama_masked TEXT,
  nationality TEXT,
  duration_months INTEGER,
  travel_date TEXT,
  notes TEXT,
  locale TEXT NOT NULL DEFAULT 'en',
  status TEXT NOT NULL DEFAULT 'new',
  team_note TEXT,
  ip_hash TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER
, kind TEXT NOT NULL DEFAULT 'ksa', destination TEXT, departure_date TEXT, email TEXT, travellers_count INTEGER, travellers_enc TEXT);
--> statement-breakpoint
CREATE TABLE app_secrets (
  name TEXT PRIMARY KEY,
  ciphertext TEXT NOT NULL,
  hint TEXT NOT NULL,
  updated_by TEXT,
  updated_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE visa_checks (
  id TEXT PRIMARY KEY,
  source TEXT NOT NULL,
  user_id TEXT,
  kind TEXT NOT NULL,
  base TEXT NOT NULL,
  number_masked TEXT NOT NULL,
  cross_check_by TEXT,
  environment TEXT NOT NULL,
  http_status INTEGER,
  found INTEGER,
  permitted INTEGER,
  status_code TEXT,
  status_en TEXT,
  error TEXT,
  transaction_id TEXT,
  duration_ms INTEGER,
  ip_hash TEXT,
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE bookings (
  id TEXT PRIMARY KEY,
  ref TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL CHECK (status IN ('awaiting_payment','authorized','booking','confirmed','failed','expired','cancelled','needs_attention')),
  category TEXT NOT NULL DEFAULT 'flights',
  connector_id TEXT NOT NULL,
  supplier TEXT NOT NULL,
  test_mode INTEGER NOT NULL DEFAULT 0,
  search_id TEXT,
  offer_id TEXT,
  supplier_offer_id TEXT NOT NULL,
  supplier_order_id TEXT UNIQUE,
  supplier_ref TEXT,
  offer TEXT NOT NULL,
  summary TEXT NOT NULL,
  passengers_enc TEXT,
  passenger_count INTEGER NOT NULL,
  lead_name TEXT NOT NULL,
  email TEXT NOT NULL,
  phone TEXT NOT NULL,
  currency TEXT NOT NULL,
  sell_minor INTEGER NOT NULL,
  supplier_minor INTEGER NOT NULL,
  supplier_currency TEXT NOT NULL,
  markup_minor INTEGER NOT NULL,
  vat_minor INTEGER NOT NULL DEFAULT 0,
  fee_minor INTEGER,
  rule_id TEXT,
  stripe_session_id TEXT UNIQUE,
  stripe_payment_intent TEXT,
  access_hash TEXT NOT NULL,
  tickets TEXT,
  conditions TEXT,
  error TEXT,
  first_departure TEXT,
  last_departure TEXT,
  pii_purged_at INTEGER,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  confirmed_at INTEGER,
  cancelled_at INTEGER
, pay_mode TEXT NOT NULL DEFAULT 'own', pay_session TEXT, commission_minor INTEGER, voucher TEXT, next_check_at INTEGER, fee_currency TEXT, search_query TEXT, request_sent_at INTEGER, locale TEXT);
--> statement-breakpoint
CREATE TABLE booking_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  booking_id TEXT NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  at INTEGER NOT NULL,
  actor TEXT NOT NULL,
  type TEXT NOT NULL,
  message TEXT NOT NULL,
  data TEXT
);
--> statement-breakpoint
CREATE TABLE payments (
  id TEXT PRIMARY KEY,
  booking_id TEXT NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  provider TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('charge','refund')),
  status TEXT NOT NULL,
  amount_minor INTEGER NOT NULL,
  currency TEXT NOT NULL,
  provider_ref TEXT,
  fee_minor INTEGER,
  reason TEXT,
  created_by TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
, handled_at INTEGER);
--> statement-breakpoint
CREATE TABLE webhook_events (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL,
  received_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE counters (
  name TEXT PRIMARY KEY,
  value INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE invoices (
  id TEXT PRIMARY KEY,
  number TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL CHECK (kind IN ('invoice','credit_note')),
  booking_id TEXT REFERENCES bookings(id),
  credits_id TEXT REFERENCES invoices(id),
  issued_on TEXT NOT NULL,
  currency TEXT NOT NULL,
  total_minor INTEGER NOT NULL,
  vat_minor INTEGER NOT NULL,
  customer_name TEXT NOT NULL,
  customer_email TEXT NOT NULL,
  doc TEXT NOT NULL,
  created_by TEXT,
  created_at INTEGER NOT NULL
, voided_at INTEGER);
--> statement-breakpoint
CREATE TABLE accounts (
  code TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('asset','liability','equity','income','expense')),
  system INTEGER NOT NULL DEFAULT 0,
  archived INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE journal_entries (
  id TEXT PRIMARY KEY,
  date TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('sale','cost','fee','refund','supplier_refund','manual')),
  memo TEXT NOT NULL,
  booking_id TEXT,
  invoice_id TEXT,
  source_key TEXT UNIQUE,
  reverses TEXT REFERENCES journal_entries(id),
  created_by TEXT,
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE journal_lines (
  entry_id TEXT NOT NULL REFERENCES journal_entries(id) ON DELETE CASCADE,
  line INTEGER NOT NULL,
  account TEXT NOT NULL REFERENCES accounts(code),
  debit INTEGER NOT NULL DEFAULT 0 CHECK (debit >= 0),
  credit INTEGER NOT NULL DEFAULT 0 CHECK (credit >= 0),
  currency TEXT NOT NULL,
  memo TEXT,
  date TEXT NOT NULL,
  PRIMARY KEY (entry_id, line)
);
--> statement-breakpoint
CREATE TABLE visits (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('page','search','click','checkout','request')),
  ip TEXT,
  country TEXT,
  region TEXT,
  city TEXT,
  path TEXT,
  detail TEXT,
  referrer TEXT,
  device TEXT,
  locale TEXT
);
--> statement-breakpoint
CREATE TABLE crm_contacts (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT,
  email_key TEXT UNIQUE,
  phone TEXT,
  phone_key TEXT,
  country TEXT,
  city TEXT,
  language TEXT,
  source TEXT NOT NULL,
  tags TEXT NOT NULL DEFAULT '[]',
  owner_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  marketing_consent INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  last_activity_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE crm_deals (
  id TEXT PRIMARY KEY,
  contact_id TEXT NOT NULL REFERENCES crm_contacts(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  stage TEXT NOT NULL CHECK (stage IN ('new','contacted','quoted','won','lost')),
  value_minor INTEGER,
  currency TEXT,
  source TEXT NOT NULL,
  source_id TEXT,
  source_status TEXT,
  owner_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  closed_at INTEGER
);
--> statement-breakpoint
CREATE TABLE crm_activities (
  id TEXT PRIMARY KEY,
  contact_id TEXT NOT NULL REFERENCES crm_contacts(id) ON DELETE CASCADE,
  deal_id TEXT REFERENCES crm_deals(id) ON DELETE SET NULL,
  kind TEXT NOT NULL CHECK (kind IN ('note','call','email','whatsapp','meeting','task','system')),
  text TEXT NOT NULL,
  due_on TEXT,
  done_at INTEGER,
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE crm_erased (
  key_hash TEXT PRIMARY KEY,
  at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE disputes (
  id TEXT PRIMARY KEY,
  booking_id TEXT REFERENCES bookings(id) ON DELETE SET NULL,
  payment_intent TEXT,
  live INTEGER NOT NULL DEFAULT 1,
  amount_minor INTEGER NOT NULL,
  currency TEXT NOT NULL,
  reason TEXT NOT NULL,
  status TEXT NOT NULL,
  due_by INTEGER,
  event_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE recovery_codes (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code_hash TEXT NOT NULL,
  used_at INTEGER,
  PRIMARY KEY (user_id, code_hash)
);
--> statement-breakpoint
CREATE TABLE login_challenges (
  id_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE checkout_attempts (
  key_hash TEXT PRIMARY KEY, request_hash TEXT NOT NULL,
  response_enc TEXT, expires_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE mail_retries (
  booking_id TEXT NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  kind TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, due_at INTEGER NOT NULL,
  PRIMARY KEY(booking_id,kind)
);
--> statement-breakpoint
CREATE TABLE booking_files (
  id TEXT PRIMARY KEY,
  booking_id TEXT NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  passenger INTEGER NOT NULL,
  kind TEXT NOT NULL,
  bytes INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  data_enc TEXT NOT NULL,
  UNIQUE(booking_id, passenger, kind)
);
--> statement-breakpoint
CREATE TABLE email_log (
  id TEXT PRIMARY KEY,
  at INTEGER NOT NULL,
  kind TEXT NOT NULL,
  to_email TEXT NOT NULL,
  subject TEXT NOT NULL,
  via TEXT NOT NULL,
  status TEXT NOT NULL,
  error TEXT,
  message_id TEXT,
  booking_id TEXT,
  sent_by TEXT
);
--> statement-breakpoint
CREATE TABLE app_errors (
  id TEXT PRIMARY KEY,
  source TEXT NOT NULL,
  place TEXT NOT NULL,
  message TEXT NOT NULL,
  detail TEXT,
  booking_id TEXT,
  count INTEGER NOT NULL DEFAULT 1,
  first_at INTEGER NOT NULL,
  last_at INTEGER NOT NULL,
  solved_at INTEGER,
  solved_by TEXT
);
--> statement-breakpoint
CREATE TABLE app_error_hours (
  hour INTEGER NOT NULL,
  source TEXT NOT NULL,
  n INTEGER NOT NULL,
  PRIMARY KEY (hour, source)
);
--> statement-breakpoint
CREATE TABLE health_checks (
  at INTEGER PRIMARY KEY,
  state TEXT NOT NULL,
  parts TEXT NOT NULL,
  ms INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX idx_sessions_user ON sessions(user_id);
--> statement-breakpoint
CREATE INDEX idx_audit_created ON audit_log(created_at);
--> statement-breakpoint
CREATE INDEX idx_searches_created ON searches(created_at);
--> statement-breakpoint
CREATE INDEX idx_searches_route ON searches(route);
--> statement-breakpoint
CREATE INDEX idx_clicks_created ON clicks(created_at);
--> statement-breakpoint
CREATE INDEX idx_clicks_connector ON clicks(connector_id, created_at);
--> statement-breakpoint
CREATE INDEX idx_conv_created ON conversions(created_at);
--> statement-breakpoint
CREATE INDEX idx_plogs_connector ON provider_logs(connector_id, created_at);
--> statement-breakpoint
CREATE INDEX idx_clicks_channel ON clicks(channel, created_at);
--> statement-breakpoint
CREATE INDEX idx_visa_requests_created ON visa_requests(created_at);
--> statement-breakpoint
CREATE INDEX idx_visa_requests_status ON visa_requests(status, created_at);
--> statement-breakpoint
CREATE INDEX idx_visa_checks_created ON visa_checks(created_at);
--> statement-breakpoint
CREATE INDEX idx_bookings_status ON bookings(status, created_at);
--> statement-breakpoint
CREATE INDEX idx_bookings_created ON bookings(created_at);
--> statement-breakpoint
CREATE INDEX idx_bookings_email ON bookings(email);
--> statement-breakpoint
CREATE INDEX idx_booking_events ON booking_events(booking_id, at);
--> statement-breakpoint
CREATE INDEX idx_payments_booking ON payments(booking_id);
--> statement-breakpoint
CREATE INDEX idx_payments_created ON payments(created_at);
--> statement-breakpoint
CREATE INDEX idx_invoices_issued ON invoices(issued_on);
--> statement-breakpoint
CREATE INDEX idx_invoices_booking ON invoices(booking_id);
--> statement-breakpoint
CREATE UNIQUE INDEX ux_invoices_one_per_booking ON invoices(booking_id) WHERE kind = 'invoice';
--> statement-breakpoint
CREATE INDEX idx_journal_date ON journal_entries(date);
--> statement-breakpoint
CREATE INDEX idx_journal_booking ON journal_entries(booking_id);
--> statement-breakpoint
CREATE INDEX idx_jlines_date ON journal_lines(date);
--> statement-breakpoint
CREATE INDEX idx_jlines_account ON journal_lines(account, date);
--> statement-breakpoint
CREATE INDEX idx_visits_created ON visits(created_at);
--> statement-breakpoint
CREATE INDEX idx_visits_ip ON visits(ip, created_at);
--> statement-breakpoint
CREATE INDEX idx_visits_detail ON visits(detail) WHERE kind IN ('checkout','request');
--> statement-breakpoint
CREATE INDEX idx_crm_contacts_phone ON crm_contacts(phone_key);
--> statement-breakpoint
CREATE INDEX idx_crm_contacts_active ON crm_contacts(last_activity_at);
--> statement-breakpoint
CREATE UNIQUE INDEX ux_crm_deals_source ON crm_deals(source, source_id) WHERE source_id IS NOT NULL;
--> statement-breakpoint
CREATE INDEX idx_crm_deals_contact ON crm_deals(contact_id);
--> statement-breakpoint
CREATE INDEX idx_crm_deals_stage ON crm_deals(stage, updated_at);
--> statement-breakpoint
CREATE INDEX idx_crm_activities_contact ON crm_activities(contact_id, created_at);
--> statement-breakpoint
CREATE INDEX idx_crm_activities_tasks ON crm_activities(due_on) WHERE kind='task' AND done_at IS NULL;
--> statement-breakpoint
CREATE INDEX idx_bookings_updated ON bookings(updated_at);
--> statement-breakpoint
CREATE INDEX idx_disputes_booking ON disputes(booking_id);
--> statement-breakpoint
CREATE INDEX idx_disputes_status ON disputes(status);
--> statement-breakpoint
CREATE INDEX idx_bookings_intent ON bookings(stripe_payment_intent);
--> statement-breakpoint
CREATE INDEX idx_login_challenges_user ON login_challenges(user_id);
--> statement-breakpoint
CREATE INDEX checkout_expiry ON checkout_attempts(expires_at);
--> statement-breakpoint
CREATE INDEX email_log_at ON email_log(at);
--> statement-breakpoint
CREATE INDEX email_log_to ON email_log(to_email);
--> statement-breakpoint
CREATE INDEX app_errors_last ON app_errors(last_at);
--> statement-breakpoint
CREATE INDEX idx_bookings_confirmed ON bookings(test_mode, confirmed_at);
--> statement-breakpoint
CREATE INDEX idx_plogs_created ON provider_logs(created_at, connector_id, status, duration_ms, error);
