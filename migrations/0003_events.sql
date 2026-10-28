-- Events move from Markdown files into D1, created and edited from
-- /admin/events. The old files are not copied over: every one of them had
-- already taken place.
--
-- `slug` is fixed at creation (e.g. 2026-11-20-1700). It is the /go/<slug>
-- link and the key event_hits counts clicks under, so it never follows a later
-- date change.
CREATE TABLE IF NOT EXISTS events (
  slug       TEXT    PRIMARY KEY,
  title      TEXT    NOT NULL,
  starts_at  INTEGER NOT NULL,           -- epoch ms
  city       TEXT    NOT NULL,
  venue      TEXT,
  url        TEXT    NOT NULL,           -- ticket link /go/<slug> redirects to
  cover_key  TEXT,                       -- POSTERS KV key; null = show logo
  priority   INTEGER NOT NULL DEFAULT 0, -- 1 = pinned ahead of the rest
  hidden     INTEGER NOT NULL DEFAULT 0, -- 1 = off /events, /go/ goes back to the list
  created_at INTEGER NOT NULL,           -- epoch ms
  updated_at INTEGER NOT NULL            -- epoch ms
);

CREATE INDEX IF NOT EXISTS idx_events_starts_at ON events(starts_at);

-- The open/close switch now lives on the event row itself.
DROP TABLE IF EXISTS event_visibility;
