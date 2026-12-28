-- Monitoring (Admin → Dashboard): what went wrong, and whether everything worked, over time.

-- One line for each kind of problem. The text is cleaned of personal details and keys before it is saved.
CREATE TABLE app_errors (
  id TEXT PRIMARY KEY,                 -- the same problem always gets the same id
  source TEXT NOT NULL,                -- server, job (the 15-minute work), website (a visitor's browser)
  place TEXT NOT NULL,                 -- the request, the job or the page
  message TEXT NOT NULL,
  detail TEXT,                         -- where in the code
  booking_id TEXT,                     -- the last booking it happened to
  count INTEGER NOT NULL DEFAULT 1,
  first_at INTEGER NOT NULL,
  last_at INTEGER NOT NULL,
  solved_at INTEGER,                   -- empty again as soon as it comes back
  solved_by TEXT
);
CREATE INDEX app_errors_last ON app_errors(last_at);

-- How many problems there were in each hour
CREATE TABLE app_error_hours (
  hour INTEGER NOT NULL,               -- hours since 1970
  source TEXT NOT NULL,
  n INTEGER NOT NULL,
  PRIMARY KEY (hour, source)
);

-- One line every time the 15-minute work is done. No line: the server was not running.
CREATE TABLE health_checks (
  at INTEGER PRIMARY KEY,
  state TEXT NOT NULL,                 -- ok, warn, bad: the worst of its parts
  parts TEXT NOT NULL,                 -- JSON: the parts that were not ok
  ms INTEGER NOT NULL                  -- how long the work took
);

-- The dashboard asks often, so what it counts stands in the indexes and no row has to be read.
CREATE INDEX idx_bookings_confirmed ON bookings(test_mode, confirmed_at);
DROP INDEX IF EXISTS idx_plogs_created;
CREATE INDEX idx_plogs_created ON provider_logs(created_at, connector_id, status, duration_ms, error);
