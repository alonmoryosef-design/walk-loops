// Routing + geocoding backends. Each router returns
// fetchRoute(start, waypoints) -> Promise<{distanceM, durationS, path:[{lat,lng}]}>
(function () {
  const cfg = window.WALK_CONFIG;
  const WALK_SPEED = 1.3; // m/s (~4.7 km/h), used when a service gives no usable time

  function limiter(max) {
    let active = 0; const queue = [];
    const next = () => {
      if (active >= max || !queue.length) return;
      active++;
      const { fn, res, rej } = queue.shift();
      fn().then(res, rej).finally(() => { active--; next(); });
    };
    return fn => new Promise((res, rej) => { queue.push({ fn, res, rej }); next(); });
  }
  const limit = limiter(cfg.CONCURRENCY || 2);
  const OVERPASS = ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter'];

  async function osrm(start, wps) {
    const pts = [start, ...wps, start].map(p => `${p.lng.toFixed(6)},${p.lat.toFixed(6)}`).join(';');
    const base = cfg.OSRM_URL.replace(/\/$/, '');
    const r = await fetch(`${base}/route/v1/foot/${pts}?overview=full&geometries=polyline&steps=true`);
    if (r.status === 429) throw new Error('rate-limit');
    const data = await r.json();
    if (data.code !== 'Ok' || !data.routes || !data.routes[0]) throw new Error(data.message || data.code || 'no-route');
    const route = data.routes[0];
    return {
      distanceM: route.distance,
      durationS: route.distance / WALK_SPEED,
      path: LoopRouting.decodePolyline(route.geometry),
      steps: osrmSteps(route),
    };
  }

  // Turn instructions in one shape for both routers: {lat, lng, turn, name}
  // turn: left | right | slight left | slight right | sharp left | sharp right | uturn | roundabout
  function osrmSteps(route) {
    const out = [];
    (route.legs || []).forEach(leg => (leg.steps || []).forEach(st => {
      const m = st.maneuver || {};
      if (['depart', 'arrive'].includes(m.type)) return;
      let turn = m.modifier;
      if (/roundabout|rotary/.test(m.type)) turn = 'roundabout';
      if (!turn || turn === 'straight') return;
      out.push({ lng: m.location[0], lat: m.location[1], turn, name: st.name || '' });
    }));
    return out;
  }

  const ORS_TURNS = { 0: 'left', 1: 'right', 2: 'sharp left', 3: 'sharp right', 4: 'slight left', 5: 'slight right', 7: 'roundabout', 9: 'uturn', 12: 'slight left', 13: 'slight right' };
  function orsSteps(feature) {
    const coords = feature.geometry.coordinates, out = [];
    (feature.properties.segments || []).forEach(seg => (seg.steps || []).forEach(st => {
      const turn = ORS_TURNS[st.type];
      if (!turn) return;
      const [lng, lat] = coords[st.way_points[0]];
      out.push({ lat, lng, turn, name: st.name && st.name !== '-' ? st.name : '' });
    }));
    return out;
  }

  // Through our Cloudflare Worker (key hidden there). Same answer shape as ORS.
  async function proxy(start, wps) {
    const r = await fetch(cfg.PROXY_URL.replace(/\/$/, '') + '/route', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ coordinates: [start, ...wps, start].map(p => [p.lng, p.lat]), green: !!window.Providers.prefs.green }),
    });
    if (r.status === 429) throw new Error('rate-limit');
    const data = await r.json();
    if (!r.ok) throw new Error((data.error && (data.error.message || data.error)) || r.statusText);
    return orsResult(data.features[0]);
  }

  function orsResult(f) {
    return {
      distanceM: f.properties.summary.distance,
      durationS: f.properties.summary.distance / WALK_SPEED,
      path: f.geometry.coordinates.map(([lng, lat]) => ({ lat, lng })),
      steps: orsSteps(f),
    };
  }

  async function ors(start, wps) {
    if (!cfg.ORS_KEY) throw new Error('ors-key-missing');
    const r = await fetch('https://api.openrouteservice.org/v2/directions/foot-walking/geojson', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: cfg.ORS_KEY },
      body: JSON.stringify({
        coordinates: [start, ...wps, start].map(p => [p.lng, p.lat]),
        radiuses: [-1, ...wps.map(() => -1), -1], // snap waypoints to the nearest path, however far
        ...(window.Providers.prefs.green ? { options: { profile_params: { weightings: { green: 1, quiet: 1 } } } } : {}),
      }),
    });
    if (r.status === 429) throw new Error('rate-limit');
    const data = await r.json();
    if (!r.ok) throw new Error((data.error && (data.error.message || data.error)) || r.statusText);
    return orsResult(data.features[0]);
  }

  const impl = cfg.ROUTER === 'ors' ? ors : osrm; // 'osm-public' and 'osrm' both speak OSRM
  window.Providers = {
    prefs: { green: false }, // green/quiet streets (OpenRouteService only)
    // Green/quiet uses OpenRouteService; everything else uses the default router,
    // falling back to OpenRouteService (when a key exists) if the default is busy or down.
    fetchRoute: (start, wps) => limit(async () => {
      if (cfg.PROXY_URL) {
        try { return await proxy(start, wps); }
        catch (e) { console.warn('proxy failed, using public server', e); return osrm(start, wps); }
      }
      if (window.Providers.prefs.green && cfg.ORS_KEY) return ors(start, wps);
      try { return await impl(start, wps); }
      catch (e) {
        if (impl !== ors && cfg.ORS_KEY && (e.message === 'rate-limit' || e instanceof TypeError)) return ors(start, wps);
        throw e;
      }
    }),

    // Nominatim first: it reads Hebrew addresses well. Our server (OpenRouteService) is the backup.
    async geocode(text) {
      try {
        const he = !window.I18N || I18N.lang === 'he';
        const url = `https://nominatim.openstreetmap.org/search?format=json&limit=1&accept-language=${he ? 'he' : 'en'}${he ? '&countrycodes=il' : ''}&q=` + encodeURIComponent(text);
        let res = await (await fetch(url)).json();
        if (!res.length && he) res = await (await fetch(url.replace('&countrycodes=il', ''))).json(); // outside Israel
        if (res.length) return { lat: +res[0].lat, lng: +res[0].lon };
      } catch (e) { console.warn('nominatim failed', e); }
      if (cfg.PROXY_URL) {
        try {
          const r = await fetch(cfg.PROXY_URL.replace(/\/$/, '') + '/geocode?q=' + encodeURIComponent(text));
          const res = r.ok ? await r.json() : [];
          if (res.length) return { lat: res[0].lat, lng: res[0].lng };
        } catch (e) { console.warn('proxy geocode failed', e); }
      }
      throw new Error('geocode-notfound');
    },

    // Elevation (m) for up to 100 points per call. Open-Meteo: free, no key
    // (free tier is for non-commercial use, ~10,000 calls/day).
    async elevation(points) {
      const out = [];
      for (let i = 0; i < points.length; i += 100) {
        const chunk = points.slice(i, i + 100);
        const url = 'https://api.open-meteo.com/v1/elevation?latitude=' +
          chunk.map(p => p.lat.toFixed(5)).join(',') + '&longitude=' + chunk.map(p => p.lng.toFixed(5)).join(',');
        const r = await fetch(url);
        if (!r.ok) throw new Error('elevation-failed');
        const data = await r.json();
        out.push(...data.elevation);
      }
      return out;
    },

    // Weather now and for the next hours, plus sunrise/sunset, at a point (Open-Meteo).
    // Times come back in the place's own time zone, as "YYYY-MM-DDTHH:MM".
    async weather(p) {
      const url = `https://api.open-meteo.com/v1/forecast?latitude=${p.lat.toFixed(3)}&longitude=${p.lng.toFixed(3)}` +
        '&current=temperature_2m,apparent_temperature,weather_code&hourly=temperature_2m,precipitation_probability' +
        '&daily=sunrise,sunset&timezone=auto&forecast_days=2';
      const r = await fetch(url);
      if (!r.ok) throw new Error('weather-failed');
      return r.json();
    },

    // Places along the route (OpenStreetMap / Overpass): drinking water, toilets and
    // benches within ~30 m; cafés, food, small shops, dog parks and sights within ~40 m.
    // Also returns .streets: how many of the streets walked are stairs or lit.
    async pois(path) {
      const pts = LoopRouting.samplePath(path, Math.min(120, Math.max(20, path.length)));
      const line = pts.map(p => `${p.lat.toFixed(5)},${p.lng.toFixed(5)}`).join(',');
      const q = `[out:json][timeout:25];(
        node(around:30,${line})[amenity=drinking_water];
        node(around:30,${line})[amenity=toilets];
        node(around:20,${line})[amenity=bench];
        node(around:20,${line})[leisure=picnic_table];
        nwr(around:40,${line})[amenity~"^(cafe|ice_cream|restaurant|fast_food)$"];
        nwr(around:40,${line})[shop~"^(bakery|coffee|pastry|convenience|kiosk|supermarket)$"];
        nwr(around:40,${line})[leisure=dog_park];
        nwr(around:40,${line})[tourism~"^(viewpoint|attraction|artwork|museum)$"];
        nwr(around:40,${line})[historic][name];
      );out center tags;
      way(around:6,${line})[highway~"^(footway|path|steps|pedestrian|living_street|residential|unclassified|tertiary|secondary|primary|service|cycleway|track)$"];
      out tags;`;
      // The main Overpass server is often busy: fall back to a second public mirror.
      let data;
      for (const host of OVERPASS) {
        try {
          const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 15000);
          const r = await fetch(host, {
            method: 'POST', body: 'data=' + encodeURIComponent(q), signal: ctl.signal,
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          });
          clearTimeout(timer);
          if (r.ok) { data = await r.json(); break; }
        } catch (e) { /* try the next server */ }
      }
      if (!data) throw new Error('pois-failed');
      const he = !window.I18N || I18N.lang === 'he';
      const kindOf = g => {
        const a = g.amenity, s = g.shop;
        if (a === 'drinking_water') return 'water';
        if (a === 'toilets') return 'toilet';
        if (a === 'bench' || g.leisure === 'picnic_table') return 'bench';
        if (a === 'cafe' || a === 'ice_cream' || /^(bakery|coffee|pastry)$/.test(s)) return 'cafe';
        if (a === 'restaurant' || a === 'fast_food') return 'food';
        if (s) return 'shop';
        if (g.leisure === 'dog_park') return 'dog';
        if (g.tourism || g.historic) return 'sight';
      };
      // Streets the route walks on: stairs (no strollers) and street lights.
      const ways = data.elements.filter(e => e.type === 'way' && e.tags && e.tags.highway && !kindOf(e.tags));
      const streets = { steps: ways.filter(w => w.tags.highway === 'steps').length,
        lit: ways.filter(w => w.tags.lit === 'yes').length, dark: ways.filter(w => w.tags.lit === 'no').length, total: ways.length };
      const seen = new Set();
      const list = data.elements.map(e => {
        const g = e.tags || {}, c = e.center || e;
        const kind = kindOf(g);
        if (!kind || c.lat == null) return null;
        const name = (he ? g['name:he'] || g.name : g['name:en'] || g.name) || '';
        // The same place can come back twice (as a point and as a building): keep one.
        if (name) { const key = kind + '|' + name + '|' + c.lat.toFixed(3) + c.lon.toFixed(3); if (seen.has(key)) return null; seen.add(key); }
        return { lat: c.lat, lng: c.lon, kind, name, hours: g.opening_hours || '',
          sub: g.amenity === 'ice_cream' ? 'ice_cream' : g.shop || g.amenity || g.leisure || g.tourism || (g.historic && 'historic') || '' };
      }).filter(Boolean);
      list.streets = streets;
      return list;
    },

    // A public meeting place near a point: a named park, square, café or fountain,
    // closest first. Null when nothing is mapped within ~500 m.
    async publicPlace(p) {
      const q = `[out:json][timeout:15];(
        nwr(around:500,${p.lat},${p.lng})[leisure~"^(park|garden)$"][name];
        nwr(around:500,${p.lat},${p.lng})[place=square][name];
        nwr(around:500,${p.lat},${p.lng})[amenity~"^(cafe|fountain)$"][name];
      );out center tags 60;`;
      for (const host of OVERPASS) {
        try {
          const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 12000);
          const r = await fetch(host, { method: 'POST', body: 'data=' + encodeURIComponent(q), signal: ctl.signal,
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });
          clearTimeout(timer);
          if (!r.ok) continue;
          const he = !window.I18N || I18N.lang === 'he';
          const kx = Math.cos(p.lat * Math.PI / 180);
          const list = (await r.json()).elements.map(e => {
            const c = e.center || e, g = e.tags || {};
            if (c.lat == null) return null;
            const name = (he ? g['name:he'] || g.name : g['name:en'] || g.name) || '';
            // Parks and squares are better meeting places than a café of the same distance.
            const bonus = g.leisure || g.place ? 0.7 : 1;
            return { lat: c.lat, lng: c.lon, name, d: Math.hypot(c.lat - p.lat, (c.lon - p.lng) * kx) * bonus };
          }).filter(x => x && x.name).sort((a, b) => a.d - b.d);
          return list[0] ? { lat: list[0].lat, lng: list[0].lng, name: list[0].name } : null;
        } catch (e) { /* next server */ }
      }
      return null;
    },

    async reverse(p) {
      try {
        const r = await (await fetch(`https://nominatim.openstreetmap.org/reverse?format=json&accept-language=${!window.I18N || I18N.lang === 'he' ? 'he' : 'en'}&lat=${p.lat}&lon=${p.lng}`)).json();
        if (r.display_name) return r.display_name.split(',').slice(0, 3).join(',');
      } catch {}
      if (cfg.PROXY_URL) {
        try {
          const r = await (await fetch(`${cfg.PROXY_URL.replace(/\/$/, '')}/reverse?lat=${p.lat}&lng=${p.lng}`)).json();
          if (r.label) return r.label;
        } catch {}
      }
      return null;
    },
  };
})();
