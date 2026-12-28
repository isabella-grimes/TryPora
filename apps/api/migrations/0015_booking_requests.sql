-- Booking requests (pay_mode 'team'): saved on the site without a payment, completed by staff.
-- The customer's search finds the same trip again when the supplier's offer has run out.
ALTER TABLE bookings ADD COLUMN search_query TEXT;
ALTER TABLE bookings ADD COLUMN request_sent_at INTEGER;
-- Passport pictures, encrypted; erased together with the travellers' other details.
CREATE TABLE booking_files (
  id TEXT PRIMARY KEY,
  booking_id TEXT NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  passenger INTEGER NOT NULL,          -- position in the traveller list, from 0
  kind TEXT NOT NULL,                  -- 'passport'
  bytes INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  data_enc TEXT NOT NULL,
  UNIQUE(booking_id, passenger, kind)
);
