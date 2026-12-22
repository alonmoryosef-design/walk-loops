// Walk together: find someone nearby who wants to walk now, invite them, and both get
// the same public meeting place and loop route. Talks to our Cloudflare Worker (/together/...).
// Other people never get your location: only a distance band (up to 1 km, 1-2 km, 2-3 km).
(function () {
  const cfg = window.WALK_CONFIG;
  const box = document.getElementById('togetherBox');
  if (!box || !cfg.PROXY_URL) return;
  const API = cfg.PROXY_URL.replace(/\/$/, '') + '/together/';
  const he = I18N.lang === 'he';
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const S = he ? {
    title: '🤝 הליכה משותפת',
    intro: 'מחפשים חברה להליכה? אפשר לראות מי עוד באזור רוצה ללכת עכשיו, להזמין, ולקבל מקום מפגש ציבורי ומסלול משותף.',
    nick: 'שם פרטי או כינוי', nickPh: 'למשל: דנה', nickBad: 'שם של 2 עד 20 תווים, בלי מספרי טלפון או קישורים.',
    adult: 'אני בן/בת 18 ומעלה', rules: 'אני מסכים/ה לכללים: נפגשים רק במקום ציבורי, מכבדים, ואפשר לסרב או לעזוב בכל רגע.',
    tips: 'טיפים לבטיחות: נפגשים במקום ציבורי ומואר, מספרים לחבר עם מי ומתי, שולחים לו את קישור המסלול, וסומכים על התחושה. אם משהו לא מרגיש נכון, עוזבים ומדווחים.',
    join: 'המשך', needBoth: 'צריך לאשר את שתי התיבות.',
    km: 'כמה ק״מ בערך', pace: 'קצב', paces: { slow: 'נינוח', normal: 'רגיל', fast: 'מהיר' },
    start: 'אני מחפש/ת שותף להליכה עכשיו', editName: 'שינוי שם',
    privacyNote: 'אחרים יראו רק את השם שבחרת, את הקצב והמרחק שרצית, וכמה רחוק אתה מהם בערך. לא את המיקום שלך.',
    looking: '🟢 מחפש/ת שותף · נגמר לבד ב-{t}', stop: 'הפסקה',
    nearby: 'מי מחפש עכשיו בסביבה', nobody: 'עוד אין אף אחד בסביבה. נשארים בחיפוש, וברגע שמישהו יצטרף הוא יופיע כאן.',
    dist: { 1: 'עד ק״מ ממך', 2: '1-2 ק״מ ממך', 3: '2-3 ק״מ ממך' },
    wants: '{km} ק״מ · קצב {pace}', invite: 'הזמנה', more: '⋯',
    incoming: '📩 {nick} מזמין/ה אותך ללכת יחד', accept: 'מאשר/ת', decline: 'לא תודה',
    waiting: '⏳ ההזמנה נשלחה ל{nick}. מחכים לתשובה…', declined: '{nick} לא יכול/ה כרגע.', cancelInv: 'ביטול',
    together: '🤝 הולכים יחד עם {nick}', planning: 'מחפש מקום מפגש ציבורי ומסלול…',
    meetAt: '📍 נפגשים ב: {name}', meetHere: 'נקודת המפגש על המפה', showMap: 'הצג מקום מפגש ומסלול',
    planFail: 'לא הצלחתי למצוא מסלול מנקודת המפגש. אפשר לחפש מסלול רגיל מהנקודה שעל המפה.',
    quick: 'הודעה מהירה', msgs: { omw: '🚶 בדרך', here: '📍 הגעתי', late5: '⏱ מאחר/ת ב-5 דקות', late15: '⏱ מאחר/ת ב-15 דקות',
      cant: '🙏 מצטער/ת, לא אוכל להגיע', wave: '👋', where: '❓ איפה את/ה?', thanks: '🙂 תודה על ההליכה' },
    you: 'את/ה', end: 'סיום ההליכה המשותפת', ended: 'ההליכה המשותפת הסתיימה.',
    block: '🚫 חסימה', report: '⚑ דיווח', blocked: 'חסמת. לא תראו זה את זה יותר.',
    reportWhy: 'למה מדווחים?', reasons: { rude: 'התנהגות פוגענית', unsafe: 'הרגשתי לא בטוח/ה', noshow: 'לא הגיע/ה', fake: 'שם או פרטים מזויפים', minor: 'נראה מתחת לגיל 18', other: 'אחר' },
    sendReport: 'שליחת דיווח וחסימה', cancel: 'ביטול', reported: 'תודה. הדיווח נשלח והמשתמש נחסם אצלך.',
    banned: 'האפשרות הזאת לא זמינה לך, בעקבות דיווחים של משתמשים אחרים.',
    errors: { 'one-at-a-time': 'אפשר לשלוח הזמנה אחת בכל פעם.', 'too-many-invites': 'שלחת הרבה הזמנות בשעה האחרונה. נסה שוב מאוחר יותר.',
      gone: 'המשתמש כבר לא מחפש.', busy: 'המשתמש כבר הולך עם מישהו אחר.', 'too-often': 'רגע, נסה שוב בעוד כמה שניות.',
      'not-enabled': 'האפשרות עוד לא הופעלה בשרת.', 'bad-nick': 'שם של 2 עד 20 תווים, בלי מספרי טלפון או קישורים.' },
    netFail: 'אין חיבור לשרת. בודק שוב בעוד רגע…', geoNeeded: 'כדי למצוא אנשים בסביבה צריך את המיקום שלך (הוא מעוגל לכ-300 מ׳ ולא מוצג לאף אחד).',
    sharedTitle: 'המסלול המשותף', notifyNew: '📩 הזמנה להליכה!',
  } : {
    title: '🤝 Walk together',
    intro: 'Want company? See who else nearby wants to walk now, send an invite, and get a public meeting place and a shared loop.',
    nick: 'First name or nickname', nickPh: 'e.g. Dana', nickBad: '2 to 20 characters, no phone numbers or links.',
    adult: 'I am 18 or older', rules: 'I agree to the rules: meet only in public places, be respectful, and anyone can say no or leave at any time.',
    tips: 'Safety tips: meet somewhere public and well lit, tell a friend who and when, send them the route link, and trust your gut. If something feels wrong, leave and report.',
    join: 'Continue', needBoth: 'Please tick both boxes.',
    km: 'About how many km', pace: 'Pace', paces: { slow: 'easy', normal: 'normal', fast: 'brisk' },
    start: 'I’m looking for a walking partner now', editName: 'Change name',
    privacyNote: 'Others see only the name you chose, your pace and distance, and roughly how far you are from them. Never your location.',
    looking: '🟢 Looking for a partner · ends by itself at {t}', stop: 'Stop',
    nearby: 'Looking now, nearby', nobody: 'Nobody nearby yet. Stay on, and anyone who joins will show up here.',
    dist: { 1: 'within 1 km', 2: '1-2 km away', 3: '2-3 km away' },
    wants: '{km} km · {pace} pace', invite: 'Invite', more: '⋯',
    incoming: '📩 {nick} invites you to walk together', accept: 'Accept', decline: 'No thanks',
    waiting: '⏳ Invite sent to {nick}. Waiting for an answer…', declined: '{nick} can’t right now.', cancelInv: 'Cancel',
    together: '🤝 Walking together with {nick}', planning: 'Finding a public meeting place and a route…',
    meetAt: '📍 Meet at: {name}', meetHere: 'Meeting point on the map', showMap: 'Show meeting place and route',
    planFail: 'Couldn’t find a route from the meeting place. You can find a regular route from the point on the map.',
    quick: 'Quick message', msgs: { omw: '🚶 On my way', here: '📍 I’m here', late5: '⏱ 5 minutes late', late15: '⏱ 15 minutes late',
      cant: '🙏 Sorry, I can’t make it', wave: '👋', where: '❓ Where are you?', thanks: '🙂 Thanks for the walk' },
    you: 'You', end: 'End walk together', ended: 'The walk together has ended.',
    block: '🚫 Block', report: '⚑ Report', blocked: 'Blocked. You won’t see each other again.',
    reportWhy: 'Why are you reporting?', reasons: { rude: 'Offensive behavior', unsafe: 'I felt unsafe', noshow: 'Didn’t show up', fake: 'Fake name or details', minor: 'Seems under 18', other: 'Other' },
    sendReport: 'Send report and block', cancel: 'Cancel', reported: 'Thanks. The report was sent and this person is blocked for you.',
    banned: 'This option isn’t available to you, following reports from other users.',
    errors: { 'one-at-a-time': 'You can send one invite at a time.', 'too-many-invites': 'You sent many invites in the last hour. Try again later.',
      gone: 'This person is no longer looking.', busy: 'This person is already walking with someone.', 'too-often': 'One moment, try again in a few seconds.',
      'not-enabled': 'This option isn’t switched on on the server yet.', 'bad-nick': '2 to 20 characters, no phone numbers or links.' },
    netFail: 'Can’t reach the server. Trying again shortly…', geoNeeded: 'To find people nearby the app needs your location (rounded to ~300 m and never shown to anyone).',
    sharedTitle: 'Your shared route', notifyNew: '📩 Walk invite!',
  };

  // ---------- Device id and profile (kept only on this phone) ----------
  const TOKEN_KEY = 'walkLoops.walker', PROFILE_KEY = 'walkLoops.together';
  const store = {
    get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
  };
  function token() {
    let tk = store.get(TOKEN_KEY);
    if (!tk) {
      const a = crypto.getRandomValues(new Uint8Array(32));
      tk = btoa(String.fromCharCode(...a)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
      store.set(TOKEN_KEY, tk);
    }
    return tk;
  }
  let profile = store.get(PROFILE_KEY);

  async function api(path, data) {
    const res = await fetch(API + path, {
      method: data ? 'POST' : 'GET',
      headers: { 'X-Walker': token(), ...(data ? { 'Content-Type': 'application/json' } : {}) },
      body: data ? JSON.stringify(data) : undefined,
    });
    const out = await res.json().catch(() => ({}));
    if (!res.ok) { const e = new Error(out.error || 'http-' + res.status); e.code = out.error; throw e; }
    return out;
  }

  // ---------- State and polling ----------
  let st = null, note = '', noteErr = false, reportFor = null, timer = null;
  let shownPlan = '', planning = '', lastIncoming = '', meetMarker = null;

  function say(msg, err) { note = msg || ''; noteErr = !!err; render(); }
  function errText(e) { return S.errors[e && e.code] || (e instanceof TypeError ? S.netFail : String(e && (e.code || e.message) || e)); }

  async function refresh() {
    clearTimeout(timer);
    try {
      st = await api('state');
      if (note === S.netFail) note = '';
    } catch (e) {
      if (e instanceof TypeError) note = S.netFail;
    }
    afterState();
    render();
    const busy = st && (st.me || st.match);
    if (busy) timer = setTimeout(refresh, document.hidden ? 30000 : 10000);
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden && st && (st.me || st.match)) refresh(); });

  function afterState() {
    if (!st) return;
    // New invite: buzz and a short beep, so it's noticed even with the phone in a pocket.
    const inc = (st.incoming || []).map(i => i.id).join(',');
    if (inc && inc !== lastIncoming) {
      try { navigator.vibrate && navigator.vibrate([200, 100, 200]); } catch {}
      beep();
      box.open = true;
    }
    lastIncoming = inc;
    const m = st.match;
    if (!m) { if (meetMarker) { meetMarker.remove(); meetMarker = null; } shownPlan = ''; return; }
    // The person who accepted picks the meeting place and route; the inviter steps in if that takes too long.
    if (!m.route && planning !== m.id && (!m.iInvited || Date.now() - m.created > 40000)) makePlan(m);
    const key = m.id + JSON.stringify(m.route);
    if (m.route && shownPlan !== key) { shownPlan = key; showPlan(m); }
  }

  function beep() {
    try {
      const ac = new (window.AudioContext || window.webkitAudioContext)();
      const o = ac.createOscillator(), g = ac.createGain();
      o.frequency.value = 880; g.gain.value = 0.15;
      o.connect(g); g.connect(ac.destination); o.start(); o.stop(ac.currentTime + 0.25);
    } catch {}
  }

  async function makePlan(m) {
    planning = m.id;
    try {
      const place = await Providers.publicPlace(m.meet).catch(() => null) || { ...m.meet, name: '' };
      const routes = await LoopRouting.findLoops(place, m.km * 1000, 3, Providers.fetchRoute);
      const best = routes.find(r => r.overlap <= 0.12) || routes[0];
      if (!best) throw new Error('no-route');
      await api('plan', { id: m.id, lat: place.lat, lng: place.lng, name: place.name, route: best.waypoints.map(p => [p.lat, p.lng]) });
      refresh();
    } catch (e) {
      console.warn('plan failed', e);
      say(S.planFail, true);
    }
  }

  async function showPlan(m) {
    const meet = { lat: m.meet.lat, lng: m.meet.lng, name: m.meet.name };
    const icon = L.divIcon({ className: '', html: '<div class="meet-pin">🤝</div>', iconSize: [34, 34], iconAnchor: [17, 17] });
    if (meetMarker) meetMarker.remove();
    meetMarker = L.marker(meet, { icon, zIndexOffset: 2000 }).addTo(WalkApp.map).bindPopup(esc(meet.name || S.meetHere));
    try {
      await WalkApp.showShared(meet, m.route.map(([lat, lng]) => ({ lat, lng })), S.sharedTitle + (meet.name ? ' · ' + meet.name : ''));
    } catch (e) { console.warn(e); WalkApp.map.setView(meet, 16); }
  }

  // ---------- Actions ----------
  async function act(fn) {
    try { await fn(); note = ''; } catch (e) { note = errText(e); noteErr = true; }
    await refresh();
  }

  function here() {
    return new Promise((ok, no) => {
      if (!navigator.geolocation) return no(new Error('geo'));
      navigator.geolocation.getCurrentPosition(p => ok({ lat: p.coords.latitude, lng: p.coords.longitude }), no,
        { enableHighAccuracy: false, timeout: 15000, maximumAge: 120000 });
    });
  }
  const snap = v => Math.round(v / 0.003) * 0.003; // ~300 m, before it leaves the phone

  async function startLooking() {
    const km = +box.querySelector('#tgKm').value, pace = box.querySelector('#tgPace').value;
    profile = { ...profile, km, pace };
    store.set(PROFILE_KEY, profile);
    let p;
    try { p = await here(); } catch { return say(S.geoNeeded, true); }
    act(() => api('presence', { nick: profile.nick, adult: true, lat: snap(p.lat), lng: snap(p.lng), km, pace, lang: I18N.lang }));
  }

  // ---------- Screen ----------
  const opt = (v, label, sel) => `<option value="${v}"${sel ? ' selected' : ''}>${esc(label)}</option>`;
  const hhmm = ms => new Date(ms).toLocaleTimeString(he ? 'he-IL' : 'en-GB', { hour: '2-digit', minute: '2-digit' });

  function reportForm(target) {
    return `<div class="tg-report"><b>${S.reportWhy}</b>
      <select id="tgReason">${Object.entries(S.reasons).map(([k, v]) => opt(k, v)).join('')}</select>
      <div class="tg-btns"><button type="button" class="danger" data-a="sendReport">${S.sendReport}</button>
      <button type="button" class="ghost" data-a="noReport">${S.cancel}</button></div></div>`;
  }
  const same = (a, b) => a && b && Object.keys(a)[0] === Object.keys(b)[0] && Object.values(a)[0] === Object.values(b)[0];

  function render() {
    const body = box.querySelector('.tg-body');
    let h = '';
    if (!profile || !profile.nick || !profile.adult) {
      h = `<p class="hint">${S.intro}</p>
        <label for="tgNick">${S.nick}</label><input id="tgNick" maxlength="20" placeholder="${S.nickPh}" value="${esc(profile && profile.nick || '')}">
        <label class="check"><input type="checkbox" id="tgAdult"> <span>${S.adult}</span></label>
        <label class="check"><input type="checkbox" id="tgRules"> <span>${S.rules}</span></label>
        <p class="hint">${S.tips}</p>
        <button type="button" data-a="join">${S.join}</button>`;
    } else if (st && st.banned) {
      h = `<p>${S.banned}</p>`;
    } else if (st && st.match) {
      const m = st.match;
      h = `<p class="tg-head">${esc(S.together.replace('{nick}', m.other))}</p>`;
      h += m.route ? `<p>${esc(S.meetAt.replace('{name}', m.meet.name || S.meetHere))}</p>
          <button type="button" class="ghost" data-a="showPlan">${S.showMap}</button>`
        : `<p class="hint">${S.planning}</p>`;
      h += `<p class="hint">${S.tips}</p><ul class="tg-msgs">${m.messages.slice(-8).map(x =>
        `<li class="${x.mine ? 'mine' : ''}"><b>${esc(x.mine ? S.you : m.other)}:</b> ${esc(S.msgs[x.code] || '')} <span>${hhmm(x.ts)}</span></li>`).join('')}</ul>
        <label>${S.quick}</label><div class="tg-quick">${Object.entries(S.msgs).map(([k, v]) => `<button type="button" data-a="msg" data-code="${k}">${v}</button>`).join('')}</div>
        <div class="tg-btns"><button type="button" class="ghost" data-a="end">${S.end}</button>
        <button type="button" class="ghost" data-a="block" data-match="${esc(m.id)}">${S.block}</button>
        <button type="button" class="ghost" data-a="report" data-match="${esc(m.id)}">${S.report}</button></div>`;
      if (reportFor && reportFor.match) h += reportForm();
    } else if (st && st.me) {
      h = `<div class="tg-row"><span>${esc(S.looking.replace('{t}', hhmm(st.me.expires)))}</span><button type="button" class="ghost" data-a="stop">${S.stop}</button></div>`;
      for (const i of st.incoming) {
        h += `<div class="tg-invite"><b>${esc(S.incoming.replace('{nick}', i.nick))}</b>
          <div class="hint">${S.dist[i.dist]} · ${esc(S.wants.replace('{km}', i.km).replace('{pace}', S.paces[i.pace] || i.pace))}</div>
          <div class="tg-btns"><button type="button" data-a="accept" data-id="${esc(i.id)}">${S.accept}</button>
          <button type="button" class="ghost" data-a="decline" data-id="${esc(i.id)}">${S.decline}</button>
          <button type="button" class="ghost" data-a="block" data-invite="${esc(i.id)}">${S.block}</button>
          <button type="button" class="ghost" data-a="report" data-invite="${esc(i.id)}">${S.report}</button></div>
          ${same(reportFor, { invite: i.id }) ? reportForm() : ''}</div>`;
      }
      const o = st.outgoing;
      if (o && o.status === 'pending') h += `<div class="tg-row"><span>${esc(S.waiting.replace('{nick}', o.nick))}</span><button type="button" class="ghost" data-a="cancelInv" data-id="${esc(o.id)}">${S.cancelInv}</button></div>`;
      else if (o && o.status === 'declined') h += `<p class="hint">${esc(S.declined.replace('{nick}', o.nick))}</p>`;
      h += `<label>${S.nearby}</label>`;
      if (!st.nearby.length) h += `<p class="hint">${S.nobody}</p>`;
      h += '<ul class="tg-list">' + st.nearby.map(n => `<li>
          <div class="tg-who"><b>${esc(n.nick)}</b><span class="hint">${S.dist[n.dist]} · ${esc(S.wants.replace('{km}', n.km).replace('{pace}', S.paces[n.pace] || n.pace))}</span></div>
          <button type="button" data-a="invite" data-pid="${esc(n.pid)}"${o && o.status === 'pending' ? ' disabled' : ''}>${S.invite}</button>
          <button type="button" class="ghost" data-a="more" data-pid="${esc(n.pid)}" aria-label="${S.block} / ${S.report}">${S.more}</button>
          ${same(reportFor, { pid: n.pid }) ? `<div class="tg-btns tg-wide"><button type="button" class="ghost" data-a="block" data-pid="${esc(n.pid)}">${S.block}</button></div>` + reportForm() : ''}
        </li>`).join('') + '</ul>';
    } else {
      const km = profile.km || 5, pace = profile.pace || 'normal';
      h = `<p class="hint">${S.intro}</p>
        <div class="row"><div style="flex:1"><label for="tgKm">${S.km}</label><select id="tgKm">${[2, 3, 4, 5, 6, 8, 10, 12, 15].map(k => opt(k, k, k === km)).join('')}</select></div>
        <div style="flex:1"><label for="tgPace">${S.pace}</label><select id="tgPace">${Object.entries(S.paces).map(([k, v]) => opt(k, v, k === pace)).join('')}</select></div></div>
        <button type="button" data-a="start">${S.start}</button>
        <p class="hint">${S.privacyNote}</p>
        <p class="hint">${esc(profile.nick)} · <button type="button" class="link" data-a="rename">${S.editName}</button></p>`;
    }
    if (note) h += `<p class="status${noteErr ? ' error' : ''}">${esc(note)}</p>`;
    body.innerHTML = h;
  }

  box.addEventListener('click', e => {
    const b = e.target.closest('button[data-a]');
    if (!b) return;
    const d = b.dataset, a = d.a;
    const who = d.pid ? { pid: d.pid } : d.invite ? { invite: d.invite } : d.match ? { match: d.match } : null;
    if (a === 'join') {
      const nick = box.querySelector('#tgNick').value.trim();
      if (!box.querySelector('#tgAdult').checked || !box.querySelector('#tgRules').checked) return say(S.needBoth, true);
      if (nick.length < 2 || nick.length > 20 || /\d[\d\s-]{4,}|https?:|www\.|@/i.test(nick)) return say(S.nickBad, true);
      profile = { ...profile, nick, adult: true };
      store.set(PROFILE_KEY, profile);
      say('');
    } else if (a === 'rename') { profile = { ...profile, adult: false }; render(); }
    else if (a === 'start') startLooking();
    else if (a === 'stop') act(() => api('stop', {}));
    else if (a === 'invite') act(() => api('invite', { pid: d.pid }));
    else if (a === 'cancelInv') act(() => api('cancel', { id: d.id }));
    else if (a === 'accept') act(() => api('answer', { id: d.id, accept: true }));
    else if (a === 'decline') act(() => api('answer', { id: d.id, accept: false }));
    else if (a === 'msg') act(() => api('message', { id: st.match.id, code: d.code }));
    else if (a === 'end') act(async () => { await api('end', { id: st.match.id }); note = S.ended; });
    else if (a === 'showPlan') { shownPlan = ''; afterState(); }
    else if (a === 'more') { reportFor = same(reportFor, who) ? null : who; render(); }
    else if (a === 'report') { reportFor = who; render(); }
    else if (a === 'noReport') { reportFor = null; render(); }
    else if (a === 'block') { reportFor = null; act(async () => { await api('block', who); }).then(() => say(S.blocked)); }
    else if (a === 'sendReport') {
      const target = reportFor, reason = box.querySelector('#tgReason').value;
      reportFor = null;
      act(() => api('report', { ...target, reason })).then(() => say(S.reported));
    }
  });

  box.querySelector('summary').textContent = S.title;
  render();
  // Only ask the server when the card is opened (or if we were already looking / walking together).
  let first = true;
  box.addEventListener('toggle', () => { if (box.open && first) { first = false; refresh(); } });
  if (profile && profile.nick) { first = false; refresh(); }
})();
