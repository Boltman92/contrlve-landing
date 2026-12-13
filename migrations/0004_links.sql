-- Link shortener (/admin/links): short links at contrlve.com.ua/<code> that
-- redirect to a destination with UTM tags added, plus the presets that fill the
-- form and an anonymous click log. Event tickets (/go/<slug>, event_hits) are a
-- separate system and stay untouched.

-- `code` is the short path, lowercase, and never changes. It stays taken after
-- a delete: click history is keyed by it, and a freed code could be handed out
-- again while old printed material still points at it.
CREATE TABLE IF NOT EXISTS links (
  code         TEXT    PRIMARY KEY,
  title        TEXT    NOT NULL,
  created_by   TEXT    NOT NULL,           -- typed in, not verified (shared password)
  base_url     TEXT    NOT NULL,           -- destination as pasted
  utm_source   TEXT,
  utm_medium   TEXT,
  utm_campaign TEXT,
  utm_term     TEXT,
  utm_content  TEXT,
  extra_params TEXT    NOT NULL DEFAULT '{}', -- JSON object, string -> string
  final_url    TEXT    NOT NULL,           -- base_url with UTM + extras merged; what /<code> redirects to
  created_at   INTEGER NOT NULL,           -- epoch ms
  updated_at   INTEGER NOT NULL,           -- epoch ms
  deleted_at   INTEGER                     -- epoch ms; null = live, set = redirects home
);

CREATE INDEX IF NOT EXISTS idx_links_created_at ON links(created_at);
CREATE INDEX IF NOT EXISTS idx_links_created_by ON links(created_by);

-- Saved UTM sets. Choosing one copies its values into the link form once; links
-- never reference a preset, so editing or deleting one changes nothing already
-- published.
CREATE TABLE IF NOT EXISTS link_presets (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  name         TEXT    NOT NULL UNIQUE,
  utm_source   TEXT,
  utm_medium   TEXT,
  utm_campaign TEXT,
  utm_term     TEXT,
  utm_content  TEXT,
  extra_params TEXT    NOT NULL DEFAULT '{}',
  created_at   INTEGER NOT NULL,
  updated_at   INTEGER NOT NULL
);

-- Same derived fields as event_hits and the same promise: no IP address and no
-- raw user-agent string. `code` has no foreign key on purpose, so history
-- outlives a deleted link.
CREATE TABLE IF NOT EXISTS link_clicks (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  ts            INTEGER NOT NULL,          -- epoch ms
  code          TEXT    NOT NULL,
  visitor_id    TEXT    NOT NULL,
  country       TEXT,
  region        TEXT,
  city          TEXT,
  timezone      TEXT,
  colo          TEXT,
  device        TEXT,
  os            TEXT,
  browser       TEXT,
  referrer_host TEXT,
  referrer      TEXT,
  lang          TEXT
);

CREATE INDEX IF NOT EXISTS idx_link_clicks_code_ts ON link_clicks(code, ts);
CREATE INDEX IF NOT EXISTS idx_link_clicks_ts      ON link_clicks(ts);
