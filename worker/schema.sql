-- Walk together: tables in Cloudflare D1 (database bound to the worker as DB).
-- Nothing here holds a name, phone, e-mail or exact location.
-- uid = SHA-256 of a random secret that stays on the phone. Others never see it.

CREATE TABLE IF NOT EXISTS tg_users (
  uid TEXT PRIMARY KEY,
  created INTEGER NOT NULL,
  seen INTEGER NOT NULL,
  banned INTEGER NOT NULL DEFAULT 0,
  last_presence INTEGER NOT NULL DEFAULT 0
);

-- "I'm looking for someone to walk with". pid is a new random id each time,
-- so other people can't follow someone from one day to the next.
-- lat/lng are already rounded to a ~300 m grid by the app and again here.
CREATE TABLE IF NOT EXISTS tg_presence (
  uid TEXT PRIMARY KEY,
  pid TEXT NOT NULL UNIQUE,
  nick TEXT NOT NULL,
  lat REAL NOT NULL,
  lng REAL NOT NULL,
  km REAL NOT NULL,
  pace TEXT NOT NULL,
  lang TEXT NOT NULL,
  expires INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS tg_presence_geo ON tg_presence (lat, lng);

CREATE TABLE IF NOT EXISTS tg_invites (
  id TEXT PRIMARY KEY,
  from_uid TEXT NOT NULL,
  to_uid TEXT NOT NULL,
  from_nick TEXT NOT NULL,
  to_nick TEXT NOT NULL,
  created INTEGER NOT NULL,
  status TEXT NOT NULL -- pending, accepted, declined, cancelled
);
CREATE INDEX IF NOT EXISTS tg_invites_to ON tg_invites (to_uid, status);
CREATE INDEX IF NOT EXISTS tg_invites_from ON tg_invites (from_uid, created);

CREATE TABLE IF NOT EXISTS tg_matches (
  id TEXT PRIMARY KEY,
  a_uid TEXT NOT NULL,
  b_uid TEXT NOT NULL,
  a_nick TEXT NOT NULL,
  b_nick TEXT NOT NULL,
  meet_lat REAL NOT NULL,
  meet_lng REAL NOT NULL,
  meet_name TEXT NOT NULL,
  route TEXT NOT NULL, -- JSON [[lat,lng],...] waypoints of the loop from the meeting place
  km REAL NOT NULL,
  created INTEGER NOT NULL,
  ended INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS tg_matches_a ON tg_matches (a_uid, ended);
CREATE INDEX IF NOT EXISTS tg_matches_b ON tg_matches (b_uid, ended);

-- Only fixed messages ("on my way", "I'm here"...), never free text.
CREATE TABLE IF NOT EXISTS tg_messages (
  match_id TEXT NOT NULL,
  from_uid TEXT NOT NULL,
  code TEXT NOT NULL,
  ts INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS tg_messages_match ON tg_messages (match_id, ts);

CREATE TABLE IF NOT EXISTS tg_blocks (
  a TEXT NOT NULL,
  b TEXT NOT NULL,
  ts INTEGER NOT NULL,
  PRIMARY KEY (a, b)
);

CREATE TABLE IF NOT EXISTS tg_reports (
  reporter TEXT NOT NULL,
  reported TEXT NOT NULL,
  reason TEXT NOT NULL,
  ts INTEGER NOT NULL,
  PRIMARY KEY (reporter, reported)
);
CREATE INDEX IF NOT EXISTS tg_reports_reported ON tg_reports (reported);
