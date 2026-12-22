(function () {
  const cfg = window.WALK_CONFIG;
  const COLORS = ['#1f8a4c', '#1a5fb4', '#c64600', '#8e3fb5', '#c01c6b', '#0f7c8a'];
  const WALK_KMH = 4.7; // used to turn minutes into km
  const FAV_KEY = 'walkLoops.favorites';
  const $ = id => document.getElementById(id);
  const { t, fmt } = I18N;
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  let startPoint = null, startMarker = null, lines = [], shown = [];
  const HIST_KEY = 'walkLoops.history';

  const map = L.map('map', { zoomControl: false }).setView([32.0853, 34.7818], 13);
  L.control.zoom({ position: 'bottomleft' }).addTo(map);
  L.tileLayer(cfg.TILE_URL, { maxZoom: 19, attribution: cfg.TILE_ATTRIBUTION, crossOrigin: '' }).addTo(map);
  const poiLayer = L.layerGroup().addTo(map);

  // OpenRouteService key: entered in the app and kept only on this device (never in the code).
  const ORS_STORE = 'walkLoops.orsKey';
  try { cfg.ORS_KEY = cfg.ORS_KEY || localStorage.getItem(ORS_STORE) || ''; } catch {}
  const refreshGreen = () => { $('greenRow').hidden = !(cfg.ROUTER === 'ors' || cfg.ORS_KEY || cfg.PROXY_URL); };
  refreshGreen();
  // The key box is for the owner only: shown with #settings in the address, or once a key is saved.
  // With the Cloudflare Worker connected it is never needed (the key lives on the server).
  $('settings').hidden = !!cfg.PROXY_URL || !(location.hash === '#settings' || cfg.ORS_KEY);
  $('orsKey').value = cfg.ORS_KEY;
  $('saveOrs').addEventListener('click', () => {
    cfg.ORS_KEY = $('orsKey').value.trim();
    try { cfg.ORS_KEY ? localStorage.setItem(ORS_STORE, cfg.ORS_KEY) : localStorage.removeItem(ORS_STORE); } catch {}
    refreshGreen();
    $('orsSaved').textContent = cfg.ORS_KEY ? t('orsSaved') : t('orsRemoved');
  });

  function setStatus(msg, isError) {
    const el = $('status');
    el.textContent = msg || '';
    el.className = 'status' + (isError ? ' error' : '');
  }

  function setStart(p) {
    startPoint = p;
    const icon = L.divIcon({ className: '', html: '<div class="start-pin" style="width:26px;height:26px">S</div>', iconSize: [26, 26], iconAnchor: [13, 13] });
    if (!startMarker) startMarker = L.marker(p, { icon, zIndexOffset: 1000 }).addTo(map);
    else startMarker.setLatLng(p);
    map.panTo(p);
  }

  function setStartText(text) {
    $('start').value = text;
    $('start').dataset.resolved = text;
  }

  map.on('click', async e => {
    if (Tracker.active) return;
    const p = { lat: e.latlng.lat, lng: e.latlng.lng };
    setStart(p);
    setStartText(`${p.lat.toFixed(5)}, ${p.lng.toFixed(5)}`);
    const name = await Providers.reverse(p);
    if (name && startPoint === p) setStartText(name);
  });

  function resolveStart(text) {
    const m = text.trim().match(/^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/);
    if (m) return Promise.resolve({ lat: +m[1], lng: +m[2] });
    return Providers.geocode(text);
  }

  function clearRoutes() {
    if (typeof hl !== 'undefined') hl.clearLayers();
    poiLayer.clearLayers();
    lines.forEach(l => l.remove());
    lines = [];
    shown = [];
    $('results').innerHTML = '';
  }

  // Rough estimates for an average adult: ~0.75 m a step, ~55 kcal a km plus climbing.
  const stepsFor = m => Math.round(m / 0.75 / 100) * 100;
  const kcalFor = (m, up) => Math.round((m / 1000 * 55 + (up || 0) * 0.5) / 10) * 10;
  const fmtInt = n => n.toLocaleString(I18N.lang === 'he' ? 'he-IL' : 'en-US');

  function fmtDuration(s) {
    const m = Math.round(s / 60);
    return m < 60 ? t('min', { m }) : t('hm', { h: Math.floor(m / 60), m: m % 60 });
  }

  function dirName(b) {
    return t('dirs')[Math.round(b / 45) % 8];
  }

  function bearingTo(a, b) {
    const y = Math.sin((b.lng - a.lng) * Math.PI / 180) * Math.cos(b.lat * Math.PI / 180);
    const x = Math.cos(a.lat * Math.PI / 180) * Math.sin(b.lat * Math.PI / 180) -
      Math.sin(a.lat * Math.PI / 180) * Math.cos(b.lat * Math.PI / 180) * Math.cos((b.lng - a.lng) * Math.PI / 180);
    return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
  }

  // ---------- Selected route: line that fills in, direction arrows, km marks ----------
  const hl = L.layerGroup().addTo(map);
  let animId = null;

  function decorate(r, color) {
    hl.clearLayers();
    if (animId) cancelAnimationFrame(animId);
    const n = Math.max(50, Math.round(r.distanceM / 10));
    const pts = LoopRouting.samplePath(r.path, n); // a point every ~10 m
    const step = r.distanceM / (n - 1);
    const kx = Math.cos(pts[0].lat * Math.PI / 180);
    const bearingAt = k => {
      const a = pts[Math.max(0, k - 2)], b = pts[Math.min(n - 1, k + 2)];
      return (Math.atan2((b.lng - a.lng) * kx, b.lat - a.lat) * 180 / Math.PI + 360) % 360;
    };
    // Direction arrows every ~300 m (fewer on long routes).
    const every = Math.max(300, r.distanceM / 25);
    for (let d = every / 2; d < r.distanceM - 50; d += every) {
      const k = Math.round(d / step);
      L.marker(pts[k], {
        interactive: false,
        icon: L.divIcon({ className: 'arrow', html: `<div style="transform:rotate(${bearingAt(k) - 90}deg);color:${color}">➤</div>`, iconSize: [18, 18], iconAnchor: [9, 9] }),
      }).addTo(hl);
    }
    // Kilometer marks.
    for (let km = 1; km * 1000 < r.distanceM - 100; km++) {
      L.marker(pts[Math.round(km * 1000 / step)], {
        interactive: false,
        icon: L.divIcon({ className: 'km', html: `<div style="border-color:${color}">${km}</div>`, iconSize: [22, 22], iconAnchor: [11, 11] }),
      }).addTo(hl);
    }
    // The line "fills in" from the start over ~1.8 s.
    const fill = L.polyline([], { color, weight: 7, opacity: 1, interactive: false }).addTo(hl);
    const t0 = performance.now(), dur = 1800;
    const tick = now => {
      const f = Math.min(1, (now - t0) / dur);
      const e = 1 - Math.pow(1 - f, 3); // ease out
      fill.setLatLngs(pts.slice(0, Math.max(2, Math.round(e * n))));
      if (f < 1) animId = requestAnimationFrame(tick); else animId = null;
    };
    animId = requestAnimationFrame(tick);
    return fill;
  }

  function select(i, fit = true) {
    lines.forEach((l, j) => {
      l.setStyle({ opacity: j === i ? 0.3 : 0.25, weight: j === i ? 7 : 4, dashArray: j === i ? null : '6 8' });
      if (j === i) l.bringToFront();
    });
    document.querySelectorAll('#results li').forEach((li, j) => li.classList.toggle('active', j === i));
    if (fit) map.fitBounds(lines[i].getBounds(), { padding: [30, 30] });
    decorate(shown[i], lines[i].options.color);
  }

  function routeTitle(r, i) {
    return r.title || t('routeTitle', { n: i + 1, dir: dirName(r.bearing) });
  }

  function showRoutes(routes) {
    clearRoutes();
    shown = routes;
    const group = [];
    routes.forEach((r, i) => {
      const color = COLORS[i % COLORS.length];
      const line = L.polyline(r.path, { color, weight: 5, opacity: 0.8 }).addTo(map);
      line.on('click', () => select(i));
      lines.push(line);
      group.push(line);

      const retrace = r.overlap > 0.15 ? `<div class="warn">${t('retrace', { p: Math.round(r.overlap * 100) })}</div>` : '';
      const li = document.createElement('li');
      li.style.setProperty('--c', color);
      li.innerHTML = `
        <div class="title"><span class="dot"></span>${esc(routeTitle(r, i))}</div>
        <div class="meta">${fmt.dist(r.distanceM)} · ${t('about', { t: fmtDuration(r.durationS) })}${r.ascentM != null ? ' · ' + t('climb', { h: fmt.height(r.ascentM) }) : ''}</div>
        <div class="meta">${t('stepsKcal', { s: fmtInt(stepsFor(r.distanceM)), k: fmtInt(kcalFor(r.distanceM, r.ascentM)) })}</div>
        ${retrace}
        ${r.elev ? profileSvg(r.elev, color) : ''}
        <div class="pois-line"></div>
        <div class="actions">
          <button type="button" data-act="walk" class="primary">${t('walk')}</button>
          <button type="button" data-act="share">${t('share')}</button>
          <button type="button" data-act="gpx">GPX</button>
          <button type="button" data-act="pois">${t('onTheWay')}</button>
          <button type="button" data-act="fav">${isFavorite(r) ? t('saved') : t('saveBtn')}</button>
        </div>`;
      li.addEventListener('click', e => {
        const act = e.target.dataset && e.target.dataset.act;
        if (act === 'walk') Tracker.start(r, color);
        else if (act === 'share') shareRoute(r);
        else if (act === 'gpx') gpxRoute(r, i);
        else if (act === 'pois') showPois(r, li);
        else if (act === 'fav') { toggleFavorite(r, routeTitle(r, i)); e.target.textContent = isFavorite(r) ? t('saved') : t('saveBtn'); }
        if (e.target.tagName !== 'A' && act !== 'walk') select(i);
      });
      $('results').appendChild(li);
    });
    if (group.length) {
      map.fitBounds(L.featureGroup(group).getBounds(), { padding: [30, 30] });
      select(0, false);
    }
  }

  async function addElevation(routes) {
    try {
      await Promise.all(routes.map(async r => {
        if (r.elev) return;
        const pts = LoopRouting.samplePath(r.path, 80);
        r.elev = await Providers.elevation(pts);
        r.ascentM = LoopRouting.ascent(r.elev);
      }));
      return true;
    } catch (e) {
      console.warn('elevation failed', e);
      return false;
    }
  }

  // Tiny elevation profile as inline SVG.
  function profileSvg(elev, color) {
    const w = 300, h = 44, min = Math.min(...elev), max = Math.max(...elev);
    const span = Math.max(max - min, 10); // at least 10 m so flat routes look flat
    const pts = elev.map((e, i) => `${(i / (elev.length - 1) * w).toFixed(1)},${(h - 4 - (e - min) / span * (h - 8)).toFixed(1)}`);
    return `<svg class="profile" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true">
      <polygon points="0,${h} ${pts.join(' ')} ${w},${h}" fill="${color}" fill-opacity=".15"/>
      <polyline points="${pts.join(' ')}" fill="none" stroke="${color}" stroke-width="2" vector-effect="non-scaling-stroke"/>
    </svg>`;
  }

  // Rebuild one route from its start + waypoints (shared links, favorites).
  async function loadRoute(start, wps, title) {
    const r = LoopRouting.trimSpurs(await Providers.fetchRoute(start, wps));
    const c = wps.reduce((a, p) => ({ lat: a.lat + p.lat / wps.length, lng: a.lng + p.lng / wps.length }), { lat: 0, lng: 0 });
    Object.assign(r, { start, waypoints: wps, bearing: bearingTo(start, c), err: 0, overlap: LoopRouting.overlapRatio(r.path), title });
    await addElevation([r]);
    return r;
  }

  // ---------- What's on the way: cafés, food, shops, water, toilets, benches ----------
  const POI_ICON = { cafe: '☕', food: '🍽️', shop: '🏪', sight: '📸', dog: '🐕', water: '🚰', toilet: '🚻', bench: '🪑' };
  const POI_ORDER = ['cafe', 'food', 'shop', 'sight', 'dog', 'water', 'toilet', 'bench'];
  const PLACES = ['cafe', 'food', 'shop', 'sight', 'dog']; // listed by name under the route
  const STOPS = ['cafe', 'food']; // places you can add to the route as a stop
  async function loadPois(r) {
    if (!r.pois) {
      const pois = await Providers.pois(r.path);
      pois.forEach(p => { p.along = LoopRouting.distanceAlong(r.path, p); });
      pois.sort((x, y) => x.along - y.along);
      r.pois = pois;
    }
    return r.pois;
  }
  const poiTypes = t('poiTypes');
  function poiPopup(p) {
    const type = poiTypes[p.sub] || poiTypes[p.kind] || '';
    return `<b>${POI_ICON[p.kind]} ${esc(p.name || type)}</b>` +
      (p.name && type ? `<br>${esc(type)}` : '') +
      (p.along != null ? `<br>${esc(t('atKm', { d: fmt.dist(p.along, 1) }))}` : '') +
      (p.hours ? `<br><span class="hours">🕒 ${esc(p.hours)}</span>` : '') +
      (STOPS.includes(p.kind) ? `<br><button type="button" class="stop-here">${t('stopHere')}</button>` : '');
  }

  // Walk through a café: the place becomes one more waypoint, in walking order.
  async function addStop(r, p) {
    const i = shown.indexOf(r);
    if (i < 0) return;
    const start = r.start || startPoint;
    const at = LoopRouting.distanceAlong(r.path, p);
    const wps = r.waypoints.filter(w => Math.hypot(w.lat - p.lat, w.lng - p.lng) > 1e-4);
    const pos = wps.findIndex(w => LoopRouting.distanceAlong(r.path, w) > at);
    wps.splice(pos < 0 ? wps.length : pos, 0, { lat: p.lat, lng: p.lng });
    if (wps.length > 8) return setStatus(t('tooManyStops'), true);
    setStatus(t('addingStop', { name: p.name || t('poiTypes')[p.kind] }));
    try {
      const nr = await loadRoute(start, wps, t('stopTitle', { name: p.name || t('poiTypes')[p.kind] }));
      const list = shown.slice();
      list[i] = nr;
      showRoutes(list);
      select(i);
      setStatus(t('stopAdded', { name: p.name || t('poiTypes')[p.kind], d: fmt.dist(nr.distanceM) }));
    } catch (e) { setStatus(t('loadFail', { e: e.message }), true); }
  }
  async function showPois(r, li) {
    const out = li.querySelector('.pois-line');
    out.textContent = t('poisLoading');
    try {
      await loadPois(r);
      const hidden = r.poiHidden = r.poiHidden || new Set();
      const markers = new Map();
      const draw = () => {
        poiLayer.clearLayers();
        markers.clear();
        r.pois.filter(p => !hidden.has(p.kind)).forEach(p => markers.set(p, L.marker(p, {
          icon: L.divIcon({ className: 'poi poi-' + p.kind, html: POI_ICON[p.kind], iconSize: [24, 24], iconAnchor: [12, 12] }),
        }).bindPopup(poiPopup(p)).on('popupopen', e => {
          const b = e.popup.getElement().querySelector('.stop-here');
          if (b) b.addEventListener('click', () => { map.closePopup(); addStop(r, p); });
        }).addTo(poiLayer)));
      };
      draw();
      if (!r.pois.length) { out.textContent = t('poisNone'); return; }

      out.innerHTML = '';
      const chips = document.createElement('div');
      chips.className = 'poi-chips';
      POI_ORDER.forEach(k => {
        const n = r.pois.filter(p => p.kind === k).length;
        if (!n) return;
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'chip' + (hidden.has(k) ? ' off' : '');
        b.textContent = `${POI_ICON[k]} ${n} ${t('poiKinds')[k]}`;
        b.title = t('poiToggle');
        b.addEventListener('click', e => {
          e.stopPropagation();
          hidden.has(k) ? hidden.delete(k) : hidden.add(k);
          b.classList.toggle('off', hidden.has(k));
          draw();
        });
        chips.appendChild(b);
      });
      out.appendChild(chips);

      // Evening and stroller info from the streets themselves.
      const st = r.pois.streets;
      if (st && st.total >= 3) {
        const info = document.createElement('div');
        info.className = 'street-info';
        // Street lights are only partly mapped, so say what is marked rather than a percentage.
        info.textContent = [st.steps ? t('hasSteps', { n: st.steps }) : t('noSteps'),
          st.dark ? t('litDark', { n: st.dark }) : st.lit ? t('litYes', { n: st.lit }) : ''].filter(Boolean).join(' · ');
        out.appendChild(info);
      }

      const places = r.pois.filter(p => PLACES.includes(p.kind) && p.name);
      if (places.length) {
        const ul = document.createElement('ul');
        ul.className = 'poi-list';
        places.slice(0, 8).forEach(p => {
          const row = document.createElement('li');
          row.innerHTML = `<span>${POI_ICON[p.kind]} ${esc(p.name)}</span><span class="km">${esc(fmt.dist(p.along, 1))}</span>`;
          row.addEventListener('click', e => {
            e.stopPropagation();
            if (hidden.has(p.kind)) { hidden.delete(p.kind); draw(); chips.querySelectorAll('.chip').forEach(c => c.classList.toggle('off', false)); }
            map.setView(p, Math.max(map.getZoom(), 17));
            const m = markers.get(p);
            if (m) m.openPopup();
          });
          ul.appendChild(row);
        });
        if (places.length > 8) {
          const more = document.createElement('li');
          more.className = 'more';
          more.textContent = t('poiMore', { n: places.length - 8 });
          ul.appendChild(more);
        }
        out.appendChild(ul);
      }
    } catch (e) {
      console.warn('pois failed', e);
      out.textContent = t('poisFail');
    }
  }

  // ---------- Share link ----------
  const f5 = p => `${p.lat.toFixed(5)},${p.lng.toFixed(5)}`;
  function routeUrl(r) {
    const u = new URL(location.href.split('?')[0].split('#')[0]);
    // Only digits, dots, minus and underscores, so WhatsApp/SMS never cut the link short.
    const pts = [r.start || startPoint, ...r.waypoints];
    return u.toString() + '?r=' + pts.map(p => `${p.lat.toFixed(5)}_${p.lng.toFixed(5)}`).join('_');
  }

  async function shareRoute(r) {
    const url = routeUrl(r);
    const text = t('shareText', { d: fmt.dist(r.distanceM, 1) });
    try {
      if (navigator.share) { await navigator.share({ title: t('shareTitle'), text, url }); return; }
    } catch (e) { if (e.name === 'AbortError') return; }
    try { await navigator.clipboard.writeText(url); setStatus(t('copied')); }
    catch { prompt(t('copyPrompt'), url); }
  }

  // ---------- GPX ----------
  function gpxRoute(r, i) {
    const name = t('gpxName', { d: fmt.dist(r.distanceM, 1) });
    const pts = r.path.map((p, k) => {
      const ele = r.elev ? `<ele>${r.elev[Math.round(k / (r.path.length - 1) * (r.elev.length - 1))].toFixed(1)}</ele>` : '';
      return `<trkpt lat="${p.lat.toFixed(6)}" lon="${p.lng.toFixed(6)}">${ele}</trkpt>`;
    }).join('\n      ');
    const gpx = `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="walk-loops" xmlns="http://www.topografix.com/GPX/1/1">
  <metadata><name>${esc(name)}</name></metadata>
  <trk><name>${esc(name)}</name><type>walking</type>
    <trkseg>
      ${pts}
    </trkseg>
  </trk>
</gpx>`;
    const filename = `walk-${(r.distanceM / 1000).toFixed(1)}km-${i + 1}.gpx`;
    const file = new File([gpx], filename, { type: 'application/gpx+xml' });
    // On phones: open the share sheet so the file can go straight to Strava / Garmin / WhatsApp.
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      navigator.share({ files: [file], title: name }).catch(() => {});
      return;
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(file);
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }

  // ---------- Favorites (kept on this device) ----------
  const favKey = r => [r.start || startPoint, ...r.waypoints].map(f5).join(';');
  function loadFavs() { try { return JSON.parse(localStorage.getItem(FAV_KEY)) || []; } catch { return []; } }
  function saveFavs(list) { try { localStorage.setItem(FAV_KEY, JSON.stringify(list)); } catch {} renderFavs(); }
  function isFavorite(r) { const k = favKey(r); return loadFavs().some(f => f.key === k); }

  function toggleFavorite(r, title) {
    const k = favKey(r), list = loadFavs();
    const idx = list.findIndex(f => f.key === k);
    if (idx >= 0) { list.splice(idx, 1); saveFavs(list); return; }
    const name = (prompt(t('favPrompt'), `${$('start').value.split(',')[0] || t('routeWord')} · ${fmt.dist(r.distanceM, 1)}`) || '').trim();
    if (!name) return;
    list.unshift({ key: k, name, start: r.start || startPoint, waypoints: r.waypoints,
      distanceM: r.distanceM, ascentM: r.ascentM, savedAt: Date.now() });
    saveFavs(list);
  }

  function renderFavs() {
    const list = loadFavs();
    $('favBox').hidden = !list.length;
    $('favCount').textContent = list.length;
    $('favList').innerHTML = list.map((f, i) => `
      <li data-i="${i}">
        <span class="fav-name">${esc(f.name)}</span>
        <span class="fav-meta">${fmt.dist(f.distanceM, 1)}${f.ascentM != null ? ' · ↗ ' + fmt.height(f.ascentM) : ''}</span>
        <button type="button" class="link" data-del="${i}" title="${t('del')}">✕</button>
      </li>`).join('');
  }

  $('favList').addEventListener('click', async e => {
    const li = e.target.closest('li');
    if (!li) return;
    const list = loadFavs();
    if (e.target.dataset.del != null) { list.splice(+e.target.dataset.del, 1); saveFavs(list); return; }
    const f = list[+li.dataset.i];
    setStatus(t('loadingFav'));
    try {
      setStart(f.start);
      setStartText(f5(f.start));
      showRoutes([await loadRoute(f.start, f.waypoints, '★ ' + f.name)]);
      setStatus('');
    } catch (err) { setStatus(t('loadFail', { e: err.message }), true); }
  });

  // Explain why location failed, with the fix for the viewer's phone.
  function geoErrorText(err) {
    const ios = /iPhone|iPad|iPod/.test(navigator.userAgent);
    const inApp = /FBAN|FBAV|Instagram|WhatsApp|Line\/|GSA\//.test(navigator.userAgent);
    if (err && err.code === 1) {
      if (inApp) return t('geoInApp');
      return ios ? t('geoIos') : t('geoAndroid');
    }
    if (err && err.code === 3) return t('geoTimeout');
    return t('geoFail');
  }

  // ---------- Voice + vibration ----------
  const TURN_TEXT = t('turns');
  const TURN_ARROW = { 'left': '⬅', 'right': '➡', 'slight left': '↖', 'slight right': '↗', 'sharp left': '↙', 'sharp right': '↘', 'uturn': '↩', 'roundabout': '⟳' };
  const turnText = x => (TURN_TEXT[x.turn] || t('continue')) + (x.name && x.turn !== 'roundabout' ? t('onto', { name: x.name }) : '');

  const ALERT_KINDS = ['cafe', 'sight', 'water', 'toilet'];
  const poiSpoken = p => {
    const type = t('poiTypes')[p.sub] || t('poiTypes')[p.kind] || '';
    return !p.name ? type : p.name.includes(type) ? p.name : type + ' ' + p.name;
  };

  const Voice = {
    on: (() => { try { return localStorage.getItem('walkLoops.voice') !== 'off'; } catch { return true; } })(),
    say(text) {
      if (!this.on || !window.speechSynthesis) return;
      speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.lang = I18N.voiceLang;
      const v = speechSynthesis.getVoices().find(v => (I18N.lang === 'he' ? /^he|^iw/i : /^en/i).test(v.lang));
      if (v) u.voice = v;
      speechSynthesis.speak(u);
    },
    buzz(pattern) { if (navigator.vibrate) navigator.vibrate(pattern); },
    toggle() {
      this.on = !this.on;
      try { localStorage.setItem('walkLoops.voice', this.on ? 'on' : 'off'); } catch {}
      if (!this.on && window.speechSynthesis) speechSynthesis.cancel();
      $('trackVoice').textContent = this.on ? '🔊' : '🔇';
    },
  };
  $('trackVoice').textContent = Voice.on ? '🔊' : '🔇';
  $('trackVoice').addEventListener('click', () => Voice.toggle());

  // ---------- Walk history (kept on this device) ----------
  function loadHist() { try { return JSON.parse(localStorage.getItem(HIST_KEY)) || []; } catch { return []; } }
  function addHistory(h) {
    const before = earnedBadges(loadHist()).map(b => b.id);
    const goalBefore = weekM(loadHist()) >= goalM();
    const list = loadHist();
    list.unshift(h);
    try { localStorage.setItem(HIST_KEY, JSON.stringify(list.slice(0, 500))); } catch {}
    renderHist();
    const fresh = earnedBadges(list).filter(b => !before.includes(b.id));
    if (fresh.length) { Voice.say(t('sayBadge', { b: t('badges')[fresh[0].id] })); setStatus(t('newBadge', { b: fresh.map(b => b.icon + ' ' + t('badges')[b.id]).join(', ') })); }
    else if (!goalBefore && weekM(list) >= goalM()) { Voice.say(t('sayGoal')); setStatus(t('goalDone')); }
  }

  // ---------- Weekly goal, streak and badges ----------
  const GOAL_KEY = 'walkLoops.goalKm';
  const goalKm = () => { try { return +localStorage.getItem(GOAL_KEY) || 10; } catch { return 10; } };
  const goalM = () => goalKm() * (I18N.units === 'imperial' ? 1609.344 : 1000);
  const weekStartMs = () => { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - d.getDay()); return d.getTime(); }; // Sunday
  const weekM = list => list.filter(h => h.date >= weekStartMs()).reduce((s, h) => s + h.walkedM, 0);
  const dayKey = ms => { const d = new Date(ms); return d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate(); };
  function streakDays(list) {
    const days = new Set(list.map(h => dayKey(h.date)));
    const d = new Date();
    if (!days.has(dayKey(d))) d.setDate(d.getDate() - 1); // today not walked yet: count up to yesterday
    let n = 0;
    while (days.has(dayKey(d))) { n++; d.setDate(d.getDate() - 1); }
    return n;
  }
  function bestStreak(list) {
    const days = [...new Set(list.map(h => dayKey(h.date)))].sort();
    let best = 0, run = 0, prev = null;
    days.forEach(k => {
      const d = new Date(Math.floor(k / 10000), Math.floor(k / 100) % 100 - 1, k % 100);
      run = prev && (d - prev) / 864e5 < 1.5 ? run + 1 : 1;
      best = Math.max(best, run); prev = d;
    });
    return best;
  }
  const BADGES = [
    { id: 'first', icon: '👟', ok: l => l.length >= 1 },
    { id: 'loop', icon: '🔁', ok: l => l.some(h => h.finished) },
    { id: 'k10', icon: '🥉', ok: l => l.reduce((s, h) => s + h.walkedM, 0) >= 10000 },
    { id: 'k50', icon: '🥈', ok: l => l.reduce((s, h) => s + h.walkedM, 0) >= 50000 },
    { id: 'k100', icon: '🥇', ok: l => l.reduce((s, h) => s + h.walkedM, 0) >= 100000 },
    { id: 'long', icon: '🏔️', ok: l => l.some(h => h.walkedM >= 10000) },
    { id: 'streak3', icon: '🔥', ok: l => bestStreak(l) >= 3 },
    { id: 'streak7', icon: '⚡', ok: l => bestStreak(l) >= 7 },
    { id: 'early', icon: '🌅', ok: l => l.some(h => new Date(h.date - h.seconds * 1000).getHours() < 7) },
  ];
  const earnedBadges = list => BADGES.filter(b => b.ok(list));
  function renderGoal(list) {
    const done = weekM(list), goal = goalM();
    const pct = Math.min(100, Math.round(done / goal * 100));
    const streak = streakDays(list);
    const opts = [5, 10, 15, 20, 30, 40, 60].map(k => `<option value="${k}"${k === goalKm() ? ' selected' : ''}>${k} ${t(I18N.units === 'imperial' ? 'mi' : 'km')}</option>`).join('');
    $('goal').innerHTML = `
      <div class="goal-row"><span>${t('goalLabel')}</span><select id="goalSel" aria-label="${esc(t('goalLabel'))}">${opts}</select></div>
      <div class="goal-bar"><div style="width:${pct}%"></div></div>
      <div class="goal-text">${esc(t('goalProgress', { d: fmt.dist(done, 1), p: pct }))}${streak ? ' · ' + esc(t('streak', { n: streak })) : ''}</div>`;
    $('goalSel').addEventListener('change', e => { try { localStorage.setItem(GOAL_KEY, e.target.value); } catch {} renderHist(); });
    const got = earnedBadges(list).map(b => b.id);
    $('badges').innerHTML = BADGES.map(b => `<span class="badge${got.includes(b.id) ? '' : ' locked'}" title="${esc(t('badgeHow')[b.id])}">${b.icon} ${esc(t('badges')[b.id])}</span>`).join('');
  }

  function renderHist() {
    const list = loadHist();
    renderGoal(list);
    $('histBox').hidden = false;
    $('histSummary').hidden = $('histList').hidden = !list.length;
    if (!list.length) return;
    const week = list.filter(h => h.date >= weekStartMs());
    const km = a => fmt.dist(a.reduce((s, h) => s + h.walkedM, 0), 1);
    $('histSummary').textContent = t('weekSummary', { w: km(week), n: week.length, all: km(list) }) +
      ' · ' + t('stepsKcal', { s: fmtInt(stepsFor(week.reduce((s, h) => s + h.walkedM, 0))), k: fmtInt(kcalFor(week.reduce((s, h) => s + h.walkedM, 0))) });
    const fmtDate = t => new Date(t).toLocaleDateString(I18N.lang === 'he' ? 'he-IL' : undefined, { weekday: 'short', day: 'numeric', month: 'numeric' });
    $('histList').innerHTML = list.slice(0, 15).map(h => `
      <li><span>${fmtDate(h.date)}</span><span>${fmt.dist(h.walkedM)}</span>
      <span>${fmtDuration(h.seconds)}</span><span>${h.finished ? '✓' : ''}</span></li>`).join('');
  }

  // ---------- Live walk tracking ----------
  const Tracker = {
    active: false,
    start(r, color) {
      if (!navigator.geolocation) return setStatus(t('noGeo'), true);
      this.stop();
      this.active = true;
      this.route = r;
      const n = Math.max(20, Math.round(r.distanceM / 10)); // a point every ~10 m
      this.samples = LoopRouting.samplePath(r.path, n);
      this.step = r.distanceM / (n - 1);
      this.idx = 0;
      this.kx = Math.cos(r.path[0].lat * Math.PI / 180) * 111320;
      this.done = L.polyline([], { color, weight: 8, opacity: 1 }).addTo(map);
      this.dot = L.circleMarker(r.path[0], { radius: 8, color: '#fff', weight: 3, fillColor: '#1a73e8', fillOpacity: 1 }).addTo(map);
      hl.clearLayers();
      if (animId) cancelAnimationFrame(animId);
      lines.forEach(l => l.setStyle({ opacity: l.options.color === color ? 0.3 : 0.08, dashArray: l.options.color === color ? '2 9' : null, weight: 6 }));
      document.body.classList.add('walking');
      map.invalidateSize();
      $('trackBar').hidden = false;
      $('trackText').textContent = t('findingYou');
      map.fitBounds(L.polyline(r.path).getBounds(), { padding: [30, 30] });
      this.follow = true;
      this.startedAt = Date.now();
      this.offAnnounced = false;
      this.finished = false;
      // Turn instructions mapped to their position along the route.
      let from = 0;
      this.turns = (r.steps || []).map(t => {
        let best = from, bestD = Infinity;
        for (let k = from; k < Math.min(this.samples.length, from + 400); k++) {
          const dx = (this.samples[k].lng - t.lng) * this.kx, dy = (this.samples[k].lat - t.lat) * 110540;
          const d = dx * dx + dy * dy;
          if (d < bestD) { bestD = d; best = k; }
        }
        from = best;
        return { ...t, idx: best, said: false };
      }).filter(t => t.idx > 2 && t.idx < this.samples.length - 3);
      Voice.say(t('sayStart', { d: fmt.spokenDist(r.distanceM) }) + (this.turns[0] ? t('sayFirst', { turn: turnText(this.turns[0]) }) : ''));
      // Spoken heads-up before cafés, water, toilets and sights on the way.
      this.alerts = [];
      loadPois(r).then(pois => {
        if (this.route !== r) return;
        this.alerts = pois.filter(p => ALERT_KINDS.includes(p.kind) && (p.name || !PLACES.includes(p.kind)))
          .map(p => ({ p, idx: Math.round(p.along / this.step), said: false }));
      }).catch(() => {});
      this.watch = navigator.geolocation.watchPosition(p => this.update(p), err =>
        $('trackText').textContent = geoErrorText(err), { enableHighAccuracy: true, maximumAge: 2000 });
      if (navigator.wakeLock) navigator.wakeLock.request('screen').then(l => this.lock = l).catch(() => {});
    },
    update(pos) {
      const me = { lat: pos.coords.latitude, lng: pos.coords.longitude };
      this.dot.setLatLng(me);
      if (this.follow) map.panTo(me);
      // Look for the nearest route point a bit behind and up to ~3 km ahead of where we were,
      // so a loop that passes the same street twice doesn't jump around.
      let best = this.idx, bestD = Infinity;
      const from = Math.max(0, this.idx - 20), to = Math.min(this.samples.length - 1, this.idx + 300);
      for (let k = from; k <= to; k++) {
        const s = this.samples[k];
        const dx = (s.lng - me.lng) * this.kx, dy = (s.lat - me.lat) * 110540;
        const d = dx * dx + dy * dy;
        if (d < bestD) { bestD = d; best = k; }
      }
      const off = Math.sqrt(bestD);
      if (off < 60) this.idx = best;
      this.done.setLatLngs(this.samples.slice(0, this.idx + 1));
      const walked = this.idx * this.step, left = Math.max(0, this.route.distanceM - walked);
      const pct = Math.round(walked / this.route.distanceM * 100);
      let msg = t('progress', { w: fmt.dist(walked), l: fmt.dist(left), p: pct });
      // Next turn: show it, and say it once when ~35 m away.
      const next = this.turns.find(t => t.idx > this.idx);
      let turnLine = '';
      if (next) {
        const dist = Math.round((next.idx - this.idx) * this.step / 10) * 10;
        turnLine = `${TURN_ARROW[next.turn] || '↑'} ${t('inDist', { d: fmt.short(dist) })}: ${turnText(next)}`;
        if (!next.said && dist <= 35 && off < 60) {
          next.said = true;
          Voice.say(t('sayIn', { d: fmt.spokenShort(dist), turn: turnText(next) }));
          Voice.buzz(/left/.test(next.turn) ? [150, 100, 150] : [400]);
        }
      }
      // A place coming up within ~50 m (but never on top of a turn instruction).
      const turnSoon = next && (next.idx - this.idx) * this.step <= 70;
      const ahead = (this.alerts || []).find(a => !a.said && a.idx >= this.idx && (a.idx - this.idx) * this.step <= 50);
      if (ahead && off < 60 && !turnSoon) {
        ahead.said = true;
        const d = Math.max(10, (ahead.idx - this.idx) * this.step);
        Voice.say(t('sayPoi', { d: fmt.spokenShort(d), what: poiSpoken(ahead.p) }));
      }
      if (off >= 60) {
        msg = t('offRoute', { d: fmt.short(off) }) + msg;
        if (!this.offAnnounced) { this.offAnnounced = true; Voice.say(t('sayOff')); Voice.buzz([300, 100, 300, 100, 300]); }
      } else this.offAnnounced = false;
      if (left < 30 && this.idx > this.samples.length * 0.9) {
        msg = t('done');
        turnLine = '';
        if (!this.finished) { this.finished = true; Voice.say(t('sayDone')); Voice.buzz([200, 100, 200, 100, 500]); }
      }
      this.walked = walked;
      $('trackText').innerHTML = (turnLine ? `<div class="turn">${esc(turnLine)}</div>` : '') + esc(msg);
    },
    stop() {
      if (this.active && this.walked > 200) {
        addHistory({ date: Date.now(), walkedM: Math.round(this.walked), seconds: Math.round((Date.now() - this.startedAt) / 1000),
          routeM: Math.round(this.route.distanceM), finished: !!this.finished });
      }
      this.walked = 0;
      if (this.watch != null) navigator.geolocation.clearWatch(this.watch);
      this.watch = null;
      if (this.lock) { this.lock.release().catch(() => {}); this.lock = null; }
      if (this.done) this.done.remove();
      if (this.active) lines.forEach(l => l.setStyle({ dashArray: null }));
      if (this.dot) this.dot.remove();
      this.done = this.dot = null;
      this.active = false;
      document.body.classList.remove('walking');
      map.invalidateSize();
      $('trackBar').hidden = true;
      lines.forEach(l => l.setStyle({ opacity: 0.8 }));
    },
  };
  map.on('dragstart', () => { Tracker.follow = false; });
  $('trackCenter').addEventListener('click', () => {
    Tracker.follow = true;
    if (Tracker.dot) map.panTo(Tracker.dot.getLatLng());
  });
  $('trackStop').addEventListener('click', () => Tracker.stop());

  // ---------- Weather and daylight: when is it nice to go? ----------
  const WX_ICON = c => c === 0 ? '☀️' : c <= 2 ? '🌤️' : c === 3 ? '☁️' : c <= 48 ? '🌫️' : c <= 67 ? '🌧️' : c <= 77 ? '❄️' : c <= 82 ? '🌦️' : '⛈️';
  const hhmm = s => s.slice(11, 16);
  async function showWeather(p, walkS) {
    const el = $('wx');
    try {
      const w = await Providers.weather(p);
      const now = w.current.time; // local time at the start point
      const temp = Math.round(w.current.temperature_2m), feels = Math.round(w.current.apparent_temperature);
      const today = x => x.slice(0, 10) === now.slice(0, 10);
      const sunrise = w.daily.sunrise.find(today) || w.daily.sunrise[0];
      const sunset = w.daily.sunset.find(today) || w.daily.sunset[0];
      const H = w.hourly, at = H.time.findIndex(x => x.slice(0, 13) >= now.slice(0, 13));
      const next = k => H.time.slice(at, at + k).map((x, i) => ({ x, temp: H.temperature_2m[at + i], rain: H.precipitation_probability[at + i] }));
      const addMin = (s, m) => { const d = new Date(s + ':00Z'); d.setUTCMinutes(d.getUTCMinutes() + m); return d.toISOString().slice(0, 16); };
      const endsAt = addMin(now, Math.round(walkS / 60));
      let advice;
      const rain = Math.max(0, ...next(3).map(h => h.rain || 0));
      if (rain >= 50) {
        const dry = next(12).find(h => h.rain < 30 && h.x > now);
        advice = dry ? t('wxRainUntil', { p: rain, at: hhmm(dry.x) }) : t('wxRain', { p: rain });
      } else if (feels >= 30) {
        const cool = next(14).find(h => h.temp <= 26 && h.x > now);
        advice = cool ? t('wxHotUntil', { at: hhmm(cool.x) }) : t('wxHot');
      } else if (now >= sunset || now < sunrise) {
        advice = t('wxDark');
      } else if (endsAt > sunset) {
        advice = t('wxDusk', { at: hhmm(sunset) });
      } else advice = t('wxGood', { at: hhmm(sunset) });
      el.textContent = `${WX_ICON(w.current.weather_code)} ${temp}°${feels !== temp ? ' ' + t('wxFeels', { f: feels }) : ''} · 🌅 ${hhmm(sunset)} · ${advice}`;
      el.hidden = false;
    } catch (e) { el.hidden = true; }
  }

  // ---------- Form ----------
  // Amount box: km, miles or minutes. Converts the number when switching, and remembers km vs miles.
  const KM_PER = { km: 1, mi: 1.609344 };
  let lastUnit = I18N.units === 'imperial' ? 'mi' : 'km';
  $('unit').value = lastUnit;
  if (lastUnit === 'mi') $('amount').value = 3;
  const amountKm = (v, u) => u === 'min' ? v / 60 * WALK_KMH : v * KM_PER[u];
  $('unit').addEventListener('change', () => {
    const u = $('unit').value;
    const km = amountKm(parseFloat($('amount').value) || 0, lastUnit);
    if (u === 'min') {
      $('amount').value = Math.round(km / WALK_KMH * 60 / 5) * 5 || 60;
      Object.assign($('amount'), { min: 10, max: 600, step: 5 });
    } else {
      $('amount').value = (Math.round(km / KM_PER[u] * 2) / 2) || 3;
      Object.assign($('amount'), { min: 0.5, max: 50, step: 0.5 });
      I18N.setUnits(u === 'mi' ? 'imperial' : 'metric');
      renderFavs(); renderHist();
    }
    lastUnit = u;
  });

  $('langBtn').addEventListener('click', () => I18N.toggleLang());
  if (I18N.lang !== 'he') document.querySelector('.foot a').href = 'privacy.html#en';

  $('form').addEventListener('submit', async e => {
    e.preventDefault();
    const km = amountKm(parseFloat($('amount').value), $('unit').value);
    if (!(km >= 0.5)) return setStatus(t('minDist'), true);
    const btn = $('go');
    btn.disabled = true;
    $('wx').hidden = true;
    Tracker.stop();
    clearRoutes();
    try {
      setStatus(t('findingStart'));
      const text = $('start').value;
      if (!startPoint || text !== $('start').dataset.resolved) {
        setStart(await resolveStart(text));
        $('start').dataset.resolved = text;
      }
      Providers.prefs.green = !$('greenRow').hidden && $('green').checked;
      const count = parseInt($('count').value, 10);
      const terrain = $('terrain').value;
      // Try a few extra directions and keep the best ones.
      const tries = Math.min(count + 3, 9);
      setStatus(t('computing', { d: 0, n: tries }));
      const dir = $('direction').value;
      let routes = await LoopRouting.findLoops(startPoint, km * 1000, tries, Providers.fetchRoute,
        (d, n) => setStatus(t('computing', { d, n })), dir === 'any' ? {} : { direction: +dir });
      routes.forEach(r => { r.start = startPoint; });
      setStatus(t('checkingHills'));
      const elevOk = await addElevation(routes);
      if (terrain !== 'any' && elevOk) {
        const good = routes.filter(r => r.err <= 0.12 && r.overlap <= 0.12);
        const pool = good.length >= count ? good : routes;
        pool.sort((a, b) => terrain === 'flat' ? a.ascentM - b.ascentM : b.ascentM - a.ascentM);
        routes = pool.slice(0, count);
      } else {
        // Real loops first (already sorted by closest length + least retracing).
        const loops = routes.filter(r => r.overlap <= 0.12);
        routes = loops.concat(routes.filter(r => r.overlap > 0.12)).slice(0, count);
      }
      showRoutes(routes);
      const order = terrain === 'flat' ? t('flatFirst') : terrain === 'hilly' ? t('hillyFirst') : '';
      setStatus(t('found', { n: routes.length, o: elevOk ? order : '' }) + (elevOk ? '' : t('noElev')));
      if (routes[0]) showWeather(startPoint, routes[0].durationS);
    } catch (err) {
      console.error(err);
      const msg = String(err && err.message || err);
      if (msg === 'geocode-notfound') setStatus(t('notFound'), true);
      else if (msg === 'rate-limit') setStatus(t('busy'), true);
      else if (msg === 'ors-key-missing') setStatus(t('orsMissing'), true);
      else if (/Failed to fetch|NetworkError/i.test(msg)) setStatus(t('offline'), true);
      else setStatus(t('routeFail', { e: msg }), true);
    } finally {
      btn.disabled = false;
    }
  });

  $('locate').addEventListener('click', () => {
    if (!navigator.geolocation) return setStatus(t('noGeo'), true);
    setStatus(t('locating'));
    navigator.geolocation.getCurrentPosition(pos => {
      const p = { lat: pos.coords.latitude, lng: pos.coords.longitude };
      setStart(p);
      setStartText(`${p.lat.toFixed(5)}, ${p.lng.toFixed(5)}`);
      setStatus('');
    }, err => setStatus(geoErrorText(err), true), { enableHighAccuracy: true, timeout: 15000 });
  });

  // Used by together.js (walk together): show the shared loop from the meeting place.
  window.WalkApp = {
    map, setStatus,
    async showShared(meet, wps, title) {
      Tracker.stop();
      setStart(meet);
      setStartText(meet.name || f5(meet));
      const r = await loadRoute(meet, wps, title);
      showRoutes([r]);
      return r;
    },
  };

  // ---------- Startup ----------
  renderFavs();
  renderHist();

  // Opened from a shared link: ?s=lat,lng&w=lat,lng;lat,lng;...
  (async () => {
    const q = new URLSearchParams(location.search);
    let s, wps;
    // New links: ?r=lat_lng_lat_lng_...  Older links: ?s=lat,lng&w=lat,lng;lat,lng
    if (q.get('r')) {
      const n = q.get('r').split('_').map(Number);
      const pts = [];
      for (let i = 0; i + 1 < n.length; i += 2) pts.push({ lat: n[i], lng: n[i + 1] });
      [s, ...wps] = pts;
    } else if (q.get('s') && q.get('w')) {
      const parse = t => { const [lat, lng] = t.split(',').map(Number); return { lat, lng }; };
      s = parse(q.get('s'));
      wps = q.get('w').split(/[;|]/).map(parse);
    } else return;
    try {
      if (!s || !wps.length) throw new Error('bad link');
      if (![s, ...wps].every(p => isFinite(p.lat) && isFinite(p.lng)) || wps.length > 8) throw new Error('bad link');
      setStart(s);
      setStartText(f5(s));
      setStatus(t('sharedLoading'));
      showRoutes([await loadRoute(s, wps, t('sharedTitle'))]);
      setStatus(t('sharedDone'));
    } catch (err) {
      setStatus(t('sharedFail'), true);
    }
  })();

  // Installable app (home-screen icon, full screen).
  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
})();
