-- Emails: a line for each one that was sent or refused (never its text), and the language a customer booked in.
CREATE TABLE email_log (
  id TEXT PRIMARY KEY,
  at INTEGER NOT NULL,
  kind TEXT NOT NULL,                  -- requested, confirmed, pending, failed, staff, message, test
  to_email TEXT NOT NULL,              -- lower case
  subject TEXT NOT NULL,
  via TEXT NOT NULL,                   -- cloudflare (REST API), server (Worker binding or SMTP)
  status TEXT NOT NULL,                -- sent, queued, failed
  error TEXT,
  message_id TEXT,
  booking_id TEXT,
  sent_by TEXT                         -- staff email; empty: sent by the platform
);
CREATE INDEX email_log_at ON email_log(at);
CREATE INDEX email_log_to ON email_log(to_email);
ALTER TABLE bookings ADD COLUMN locale TEXT;
