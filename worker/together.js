// Walk together: people who are out walking can see who else nearby wants a walking
// partner right now, invite them, and get a shared meeting place and loop route.
//
// Privacy and safety rules built in here:
// - No accounts. Each phone makes a random secret; we only keep its SHA-256 hash.
// - Locations are rounded to a ~300 m grid and never sent to other people. Others
//   only see a distance band (up to 1 km, 1-2 km, 2-3 km).
// - Each "looking" session gets a new random id and ends by itself after an hour.
// - Messages are fixed phrases only (on my way, I'm here...), no free text, no photos.
// - Block hides the two people from each other for good. Three people reporting
//   the same person blocks that person from the feature.
// - Everything is deleted after a day, except blocks and reports (kept for safety).

const GRID = 0.003;                  // ~300 m
const RADIUS_KM = 3;                 // how far "nearby" reaches
const PRESENCE_MIN = 60;             // a "looking" session lasts an hour
const INVITE_MIN = 10;               // an unanswered invite expires
const MATCH_HOURS = 4;               // a walk together ends by itself
const KEEP_HOURS = 24;               // then it is deleted
const INVITES_PER_HOUR = 10;
const MESSAGES_PER_MATCH = 40;
const BAN_REPORTERS = 3;             // different people reporting the same person
const PACES = ['slow', 'normal', 'fast'];
const MESSAGES = ['omw', 'here', 'late5', 'late15', 'cant', 'wave', 'where', 'thanks'];
const REASONS = ['rude', 'unsafe', 'noshow', 'fake', 'minor', 'other'];

const now = () => Date.now();
const MIN = 60 * 1000, HOUR = 60 * MIN;

async function sha256(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
}
function randomId(bytes = 12) {
  const a = crypto.getRandomValues(new Uint8Array(bytes));
  return btoa(String.fromCharCode(...a)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
const snap = v => Math.round(v / GRID) * GRID;
function distKm(a, b) {
  const R = 6371, rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad, dLng = (b.lng - a.lng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
const band = km => Math.min(RADIUS_KM, Math.max(1, Math.ceil(km))); // 1, 2 or 3

// Display names: short, no links, phone numbers or e-mail addresses.
function cleanNick(s) {
  if (typeof s !== 'string') return null;
  const n = s.normalize('NFC').replace(/[\u0000-\u001f\u007f<>]/g, '').replace(/\s+/g, ' ').trim();
  if (n.length < 2 || n.length > 20) return null;
  if (/https?:|www\.|@|\.(com|net|org|io|me|co|il)\b/i.test(n) || /\d[\d\s-]{4,}/.test(n)) return null;
  return n;
}

class HttpError extends Error { constructor(status, code) { super(code); this.status = status; this.code = code; } }
const fail = (status, code) => { throw new HttpError(status, code); };

async function body(request) {
  try { return await request.json(); } catch { fail(400, 'bad-json'); }
}

async function me(request, db) {
  const token = request.headers.get('X-Walker') || '';
  if (!/^[A-Za-z0-9_-]{32,64}$/.test(token)) fail(401, 'no-token');
  const uid = await sha256('walker:' + token);
  const t = now();
  const row = await db.prepare('SELECT banned, last_presence FROM tg_users WHERE uid = ?').bind(uid).first();
  if (!row) await db.prepare('INSERT INTO tg_users (uid, created, seen) VALUES (?, ?, ?)').bind(uid, t, t).run();
  else await db.prepare('UPDATE tg_users SET seen = ? WHERE uid = ?').bind(t, uid).run();
  return { uid, banned: !!(row && row.banned), lastPresence: row ? row.last_presence : 0 };
}

async function blockedWith(db, uid) {
  const { results } = await db.prepare('SELECT a, b FROM tg_blocks WHERE a = ? OR b = ?').bind(uid, uid).all();
  return new Set(results.map(r => (r.a === uid ? r.b : r.a)));
}

async function activeMatch(db, uid) {
  return db.prepare(`SELECT * FROM tg_matches WHERE (a_uid = ?1 OR b_uid = ?1) AND ended = 0 AND created > ?2
    ORDER BY created DESC LIMIT 1`).bind(uid, now() - MATCH_HOURS * HOUR).first();
}

// Old data goes away by itself. Runs now and then, on "start looking".
async function cleanup(db) {
  const t = now();
  const oldMatches = t - KEEP_HOURS * HOUR;
  await db.batch([
    db.prepare('DELETE FROM tg_presence WHERE expires < ?').bind(t),
    db.prepare('DELETE FROM tg_invites WHERE created < ?').bind(oldMatches),
    db.prepare('DELETE FROM tg_messages WHERE match_id IN (SELECT id FROM tg_matches WHERE created < ?)').bind(oldMatches),
    db.prepare('DELETE FROM tg_matches WHERE created < ?').bind(oldMatches),
    db.prepare('DELETE FROM tg_reports WHERE ts < ?').bind(t - 180 * 24 * HOUR),
    db.prepare('DELETE FROM tg_blocks WHERE ts < ?').bind(t - 365 * 24 * HOUR),
    db.prepare(`DELETE FROM tg_users WHERE seen < ? AND banned = 0
      AND uid NOT IN (SELECT reported FROM tg_reports) AND uid NOT IN (SELECT a FROM tg_blocks) AND uid NOT IN (SELECT b FROM tg_blocks)`).bind(t - 90 * 24 * HOUR),
  ]);
}

// ---------- Endpoints ----------

// Start (or update) "I'm looking for someone to walk with".
async function presence(request, db, user) {
  if (user.banned) fail(403, 'banned');
  const b = await body(request);
  if (b.adult !== true) fail(400, 'adult-required');
  const nick = cleanNick(b.nick);
  if (!nick) fail(400, 'bad-nick');
  const lat = +b.lat, lng = +b.lng, km = +b.km;
  if (!(Math.abs(lat) <= 90 && Math.abs(lng) <= 180)) fail(400, 'bad-point');
  if (!(km >= 1 && km <= 30)) fail(400, 'bad-km');
  const pace = PACES.includes(b.pace) ? b.pace : 'normal';
  const lang = b.lang === 'en' ? 'en' : 'he';
  const t = now();
  if (t - user.lastPresence < 20 * 1000) fail(429, 'too-often');
  if (Math.random() < 0.2) await cleanup(db);
  const existing = await db.prepare('SELECT pid FROM tg_presence WHERE uid = ? AND expires > ?').bind(user.uid, t).first();
  const pid = existing ? existing.pid : randomId(9);
  const expires = t + PRESENCE_MIN * MIN;
  await db.batch([
    db.prepare(`INSERT INTO tg_presence (uid, pid, nick, lat, lng, km, pace, lang, expires) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(uid) DO UPDATE SET pid = excluded.pid, nick = excluded.nick, lat = excluded.lat, lng = excluded.lng,
      km = excluded.km, pace = excluded.pace, lang = excluded.lang, expires = excluded.expires`)
      .bind(user.uid, pid, nick, snap(lat), snap(lng), Math.round(km * 2) / 2, pace, lang, expires),
    db.prepare('UPDATE tg_users SET last_presence = ? WHERE uid = ?').bind(t, user.uid),
  ]);
  return { pid, expires };
}

async function stop(db, user) {
  await db.batch([
    db.prepare('DELETE FROM tg_presence WHERE uid = ?').bind(user.uid),
    db.prepare(`UPDATE tg_invites SET status = 'cancelled' WHERE status = 'pending' AND (from_uid = ?1 OR to_uid = ?1)`).bind(user.uid),
  ]);
  return { ok: true };
}

// Everything the screen needs, in one call (the app asks every ~15 seconds).
async function state(db, user) {
  const t = now();
  const out = { banned: user.banned, me: null, nearby: [], incoming: [], outgoing: null, match: null };
  if (user.banned) return out;

  const m = await activeMatch(db, user.uid);
  if (m) {
    const mine = m.a_uid === user.uid;
    const { results } = await db.prepare('SELECT from_uid, code, ts FROM tg_messages WHERE match_id = ? ORDER BY ts').bind(m.id).all();
    out.match = {
      id: m.id, other: mine ? m.b_nick : m.a_nick, iInvited: mine,
      meet: { lat: m.meet_lat, lng: m.meet_lng, name: m.meet_name },
      route: m.route ? JSON.parse(m.route) : null, km: m.km, created: m.created,
      messages: results.map(r => ({ mine: r.from_uid === user.uid, code: r.code, ts: r.ts })),
    };
    return out;
  }

  const p = await db.prepare('SELECT pid, lat, lng, km, pace, expires FROM tg_presence WHERE uid = ? AND expires > ?').bind(user.uid, t).first();
  if (!p) return out;
  out.me = { pid: p.pid, expires: p.expires, km: p.km, pace: p.pace };

  const blocked = await blockedWith(db, user.uid);
  const dLat = RADIUS_KM / 111, dLng = RADIUS_KM / (111 * Math.max(0.2, Math.cos(p.lat * Math.PI / 180)));
  const { results: near } = await db.prepare(`SELECT p.uid, p.pid, p.nick, p.lat, p.lng, p.km, p.pace, p.lang FROM tg_presence p
    JOIN tg_users u ON u.uid = p.uid
    WHERE p.expires > ? AND p.uid != ? AND u.banned = 0 AND p.lat BETWEEN ? AND ? AND p.lng BETWEEN ? AND ? LIMIT 200`)
    .bind(t, user.uid, p.lat - dLat, p.lat + dLat, p.lng - dLng, p.lng + dLng).all();
  out.nearby = near
    .filter(r => !blocked.has(r.uid))
    .map(r => ({ pid: r.pid, nick: r.nick, km: r.km, pace: r.pace, lang: r.lang, d: distKm(p, r) }))
    .filter(r => r.d <= RADIUS_KM)
    .sort((a, b) => a.d - b.d)
    .slice(0, 30)
    .map(({ d, ...r }) => ({ ...r, dist: band(d) }));

  const since = t - INVITE_MIN * MIN;
  const { results: inc } = await db.prepare(`SELECT i.id, i.from_uid, i.from_nick, p.km, p.pace, p.lat, p.lng FROM tg_invites i
    JOIN tg_presence p ON p.uid = i.from_uid AND p.expires > ?
    WHERE i.to_uid = ? AND i.status = 'pending' AND i.created > ? ORDER BY i.created`).bind(t, user.uid, since).all();
  out.incoming = inc.filter(r => !blocked.has(r.from_uid))
    .map(r => ({ id: r.id, nick: r.from_nick, km: r.km, pace: r.pace, dist: band(distKm(p, r)) }));

  const o = await db.prepare(`SELECT id, to_nick, status, created FROM tg_invites WHERE from_uid = ? AND created > ?
    ORDER BY created DESC LIMIT 1`).bind(user.uid, since).first();
  if (o && o.status !== 'accepted') out.outgoing = { id: o.id, nick: o.to_nick, status: o.status, expires: o.created + INVITE_MIN * MIN };
  return out;
}

async function invite(request, db, user) {
  if (user.banned) fail(403, 'banned');
  const b = await body(request);
  const t = now();
  const mine = await db.prepare('SELECT nick FROM tg_presence WHERE uid = ? AND expires > ?').bind(user.uid, t).first();
  if (!mine) fail(409, 'not-looking');
  if (await activeMatch(db, user.uid)) fail(409, 'in-match');
  const target = await db.prepare(`SELECT p.uid, p.nick FROM tg_presence p JOIN tg_users u ON u.uid = p.uid
    WHERE p.pid = ? AND p.expires > ? AND u.banned = 0`).bind(String(b.pid || ''), t).first();
  if (!target || target.uid === user.uid) fail(404, 'gone');
  if ((await blockedWith(db, user.uid)).has(target.uid)) fail(404, 'gone');
  if (await activeMatch(db, target.uid)) fail(409, 'busy');
  const pending = await db.prepare(`SELECT id FROM tg_invites WHERE from_uid = ? AND status = 'pending' AND created > ?`)
    .bind(user.uid, t - INVITE_MIN * MIN).first();
  if (pending) fail(409, 'one-at-a-time');
  const { c } = await db.prepare('SELECT COUNT(*) AS c FROM tg_invites WHERE from_uid = ? AND created > ?').bind(user.uid, t - HOUR).first();
  if (c >= INVITES_PER_HOUR) fail(429, 'too-many-invites');
  const id = randomId();
  await db.prepare(`INSERT INTO tg_invites (id, from_uid, to_uid, from_nick, to_nick, created, status) VALUES (?, ?, ?, ?, ?, ?, 'pending')`)
    .bind(id, user.uid, target.uid, mine.nick, target.nick, t).run();
  return { id };
}

async function cancel(request, db, user) {
  const b = await body(request);
  await db.prepare(`UPDATE tg_invites SET status = 'cancelled' WHERE id = ? AND from_uid = ? AND status = 'pending'`)
    .bind(String(b.id || ''), user.uid).run();
  return { ok: true };
}

// Accept or decline. Accepting creates the walk together; the meeting place starts at
// the middle point between the two (rounded) and the app then moves it to a public place.
async function answer(request, db, user) {
  if (user.banned) fail(403, 'banned');
  const b = await body(request);
  const t = now();
  const inv = await db.prepare(`SELECT * FROM tg_invites WHERE id = ? AND to_uid = ? AND status = 'pending' AND created > ?`)
    .bind(String(b.id || ''), user.uid, t - INVITE_MIN * MIN).first();
  if (!inv) fail(404, 'gone');
  if (!b.accept) {
    await db.prepare(`UPDATE tg_invites SET status = 'declined' WHERE id = ?`).bind(inv.id).run();
    return { ok: true };
  }
  if ((await blockedWith(db, user.uid)).has(inv.from_uid)) fail(404, 'gone');
  if (await activeMatch(db, user.uid) || await activeMatch(db, inv.from_uid)) fail(409, 'busy');
  const a = await db.prepare('SELECT lat, lng, km FROM tg_presence WHERE uid = ? AND expires > ?').bind(inv.from_uid, t).first();
  const bb = await db.prepare('SELECT lat, lng, km FROM tg_presence WHERE uid = ? AND expires > ?').bind(user.uid, t).first();
  if (!a || !bb) fail(404, 'gone');
  const id = randomId();
  const meet = { lat: snap((a.lat + bb.lat) / 2), lng: snap((a.lng + bb.lng) / 2) };
  await db.batch([
    db.prepare(`UPDATE tg_invites SET status = 'accepted' WHERE id = ?`).bind(inv.id),
    db.prepare(`UPDATE tg_invites SET status = 'cancelled' WHERE status = 'pending' AND (from_uid IN (?1, ?2) OR to_uid IN (?1, ?2))`)
      .bind(user.uid, inv.from_uid),
    db.prepare(`INSERT INTO tg_matches (id, a_uid, b_uid, a_nick, b_nick, meet_lat, meet_lng, meet_name, route, km, created)
      VALUES (?, ?, ?, ?, ?, ?, ?, '', '', ?, ?)`)
      .bind(id, inv.from_uid, user.uid, inv.from_nick, inv.to_nick, meet.lat, meet.lng, Math.min(a.km, bb.km), t),
    // Both stop showing up as "looking" while they walk together.
    db.prepare('DELETE FROM tg_presence WHERE uid IN (?, ?)').bind(user.uid, inv.from_uid),
  ]);
  return { match: id };
}

// The app picks a public meeting place (park, café, square) near the middle point and a
// loop route from it, and saves them here so both people see the same thing. First one wins.
async function setPlan(request, db, user) {
  const b = await body(request);
  const m = await activeMatch(db, user.uid);
  if (!m || m.id !== b.id) fail(404, 'gone');
  if (m.route) return { ok: true, already: true };
  const lat = +b.lat, lng = +b.lng;
  if (!(Math.abs(lat) <= 90 && Math.abs(lng) <= 180) || distKm({ lat, lng }, { lat: m.meet_lat, lng: m.meet_lng }) > 1.5) fail(400, 'bad-point');
  const name = typeof b.name === 'string' ? b.name.replace(/[\u0000-\u001f<>]/g, '').slice(0, 80) : '';
  const route = Array.isArray(b.route) ? b.route : [];
  if (route.length < 1 || route.length > 8 || !route.every(p => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite)
    && distKm({ lat, lng }, { lat: p[0], lng: p[1] }) < 15)) fail(400, 'bad-route');
  await db.prepare(`UPDATE tg_matches SET meet_lat = ?, meet_lng = ?, meet_name = ?, route = ? WHERE id = ? AND route = ''`)
    .bind(lat, lng, name, JSON.stringify(route.map(p => [Math.round(p[0] * 1e5) / 1e5, Math.round(p[1] * 1e5) / 1e5])), m.id).run();
  return { ok: true };
}

async function message(request, db, user) {
  const b = await body(request);
  if (!MESSAGES.includes(b.code)) fail(400, 'bad-message');
  const m = await activeMatch(db, user.uid);
  if (!m || m.id !== b.id) fail(404, 'gone');
  const { c } = await db.prepare('SELECT COUNT(*) AS c FROM tg_messages WHERE match_id = ? AND from_uid = ?').bind(m.id, user.uid).first();
  if (c >= MESSAGES_PER_MATCH) fail(429, 'too-many-messages');
  await db.prepare('INSERT INTO tg_messages (match_id, from_uid, code, ts) VALUES (?, ?, ?, ?)').bind(m.id, user.uid, b.code, now()).run();
  return { ok: true };
}

async function end(request, db, user) {
  const b = await body(request);
  await db.prepare('UPDATE tg_matches SET ended = ? WHERE id = ? AND (a_uid = ?3 OR b_uid = ?3)')
    .bind(now(), String(b.id || ''), user.uid).run();
  return { ok: true };
}

// Who is "them": a person in the nearby list (pid), an invite, or the walk together.
async function otherUid(db, user, b) {
  if (b.pid) {
    const r = await db.prepare('SELECT uid FROM tg_presence WHERE pid = ?').bind(String(b.pid)).first();
    return r && r.uid;
  }
  if (b.invite) {
    const r = await db.prepare('SELECT from_uid, to_uid FROM tg_invites WHERE id = ?').bind(String(b.invite)).first();
    if (r && (r.from_uid === user.uid || r.to_uid === user.uid)) return r.from_uid === user.uid ? r.to_uid : r.from_uid;
  }
  if (b.match) {
    const r = await db.prepare('SELECT a_uid, b_uid FROM tg_matches WHERE id = ?').bind(String(b.match)).first();
    if (r && (r.a_uid === user.uid || r.b_uid === user.uid)) return r.a_uid === user.uid ? r.b_uid : r.a_uid;
  }
  return null;
}

async function blockUid(db, user, other) {
  const t = now();
  await db.batch([
    db.prepare('INSERT OR IGNORE INTO tg_blocks (a, b, ts) VALUES (?, ?, ?)').bind(user.uid, other, t),
    db.prepare(`UPDATE tg_invites SET status = 'cancelled' WHERE status = 'pending'
      AND ((from_uid = ?1 AND to_uid = ?2) OR (from_uid = ?2 AND to_uid = ?1))`).bind(user.uid, other),
    db.prepare(`UPDATE tg_matches SET ended = ?3 WHERE ended = 0
      AND ((a_uid = ?1 AND b_uid = ?2) OR (a_uid = ?2 AND b_uid = ?1))`).bind(user.uid, other, t),
  ]);
}

async function block(request, db, user) {
  const other = await otherUid(db, user, await body(request));
  if (!other || other === user.uid) fail(404, 'gone');
  await blockUid(db, user, other);
  return { ok: true };
}

// Report = block + a note for the owner. Three different people reporting the same
// person shuts that person out of the feature.
async function report(request, db, user) {
  const b = await body(request);
  if (!REASONS.includes(b.reason)) fail(400, 'bad-reason');
  const other = await otherUid(db, user, b);
  if (!other || other === user.uid) fail(404, 'gone');
  await blockUid(db, user, other);
  await db.prepare('INSERT OR REPLACE INTO tg_reports (reporter, reported, reason, ts) VALUES (?, ?, ?, ?)')
    .bind(user.uid, other, b.reason, now()).run();
  const { c } = await db.prepare('SELECT COUNT(*) AS c FROM tg_reports WHERE reported = ?').bind(other).first();
  if (c >= BAN_REPORTERS) {
    await db.batch([
      db.prepare('UPDATE tg_users SET banned = 1 WHERE uid = ?').bind(other),
      db.prepare('DELETE FROM tg_presence WHERE uid = ?').bind(other),
    ]);
  }
  return { ok: true };
}

export async function together(request, env, url) {
  const db = env.DB;
  if (!db) throw new HttpError(503, 'not-enabled');
  const user = await me(request, db);
  const p = url.pathname.replace(/^\/together\//, '');
  const post = request.method === 'POST';
  if (p === 'state' && request.method === 'GET') return state(db, user);
  if (!post) fail(404, 'not-found');
  switch (p) {
    case 'presence': return presence(request, db, user);
    case 'stop': return stop(db, user);
    case 'invite': return invite(request, db, user);
    case 'cancel': return cancel(request, db, user);
    case 'answer': return answer(request, db, user);
    case 'plan': return setPlan(request, db, user);
    case 'message': return message(request, db, user);
    case 'end': return end(request, db, user);
    case 'block': return block(request, db, user);
    case 'report': return report(request, db, user);
  }
  fail(404, 'not-found');
}

export { HttpError };
