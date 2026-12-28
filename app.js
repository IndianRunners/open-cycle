/* Open Cycle — a ride report for group rides.
   Reads a GPX in the browser. No dependencies, no build step.
   The only network call is the forecast, and only when someone asks for it. */
(function () {
  'use strict';

  var EARTH = 6371008.8;              // mean earth radius, metres
  var BM_BBOX = [18.500, 73.825, 18.582, 73.925];   // south, west, north, east of the baked basemap
  var BASEMAP = window.OPEN_CYCLE_BASEMAP || null;
  var SAMPLE = window.OPEN_CYCLE_SAMPLE || null;

  var state = { route: null, speed: 22, start: '06:00', stop: 0, sample: false, wx: null };

  /* ---------- geometry ---------- */
  function rad(d) { return d * Math.PI / 180; }
  function hav(a, b) {
    var p1 = rad(a[0]), p2 = rad(b[0]);
    var dp = p2 - p1, dl = rad(b[1] - a[1]);
    var h = Math.sin(dp / 2) * Math.sin(dp / 2) +
            Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) * Math.sin(dl / 2);
    return 2 * EARTH * Math.asin(Math.sqrt(h));
  }

  // Elevation averaged over five points, or null when any point has none.
  function smoothEle(points) {
    var el = points.map(function (p) { return p[2]; });
    if (el.length < 3) return null;
    for (var i = 0; i < el.length; i++) if (el[i] === null || el[i] === undefined || !isFinite(el[i])) return null;
    return el.map(function (_, i) {
      var a = Math.max(0, i - 2), b = Math.min(el.length, i + 3), s = 0;
      for (var j = a; j < b; j++) s += el[j];
      return s / (b - a);
    });
  }

  function ascent(sm) {
    if (!sm) return null;
    var up = 0, ref = sm[0];
    for (var k = 1; k < sm.length; k++) {
      if (sm[k] - ref > 0.75) { up += sm[k] - ref; ref = sm[k]; }
      else if (sm[k] < ref) { ref = sm[k]; }
    }
    return up;
  }

  // The 200 m with the highest average gradient. cum is in metres.
  function steepest(cum, ele) {
    var best = { pct: 0, km: 0 }, j = 0;
    for (var i = 0; i < cum.length; i++) {
      var end = cum[i] + 200;
      while (j < cum.length && cum[j] < end) j++;
      if (j === cum.length) break;
      var z = ele[j - 1] + (ele[j] - ele[j - 1]) * (end - cum[j - 1]) / (cum[j] - cum[j - 1]);
      var pct = (z - ele[i]) / 2;
      if (pct > best.pct) best = { pct: pct, km: cum[i] / 1000 };
    }
    return best;
  }

  // Minutes stopped before reaching km. The start, the finish and the point itself do not count.
  function stoppedBefore(route, km, minutes) {
    return minutes * route.checkpoints.filter(function (c) { return c.km > 0.1 && c.km < km - 0.1; }).length;
  }

  function buildRoute(raw) {
    var pts = raw.points || [];
    var cum = [0];
    for (var i = 1; i < pts.length; i++) cum.push(cum[i - 1] + hav(pts[i - 1], pts[i]));
    var km = cum[cum.length - 1] / 1000, ele = smoothEle(pts);
    var cps = (raw.checkpoints || []).map(function (c, i, all) {
      var best = 0, bd = Infinity;
      for (var j = 0; j < pts.length; j++) {
        var d = hav([c.lat, c.lon], pts[j]);
        if (d < bd) { bd = d; best = j; }
      }
      // On a loop the finish sits on the start, so the nearest point alone would put it at 0 km.
      if (i && i === all.length - 1 && hav([c.lat, c.lon], pts[pts.length - 1]) < 100) best = pts.length - 1;
      return { name: c.name, role: c.role || '', km: cum[best] / 1000, idx: best };
    });
    if (!cps.length && pts.length) {
      cps = [{ name: 'Start', role: 'Start', km: 0, idx: 0 },
             { name: 'Finish', role: 'Finish', km: km, idx: pts.length - 1 }];
    }
    return {
      name: raw.name || 'Your route',
      date: raw.date || null,
      source: raw.source || '',
      points: pts,
      cum: cum,
      ele: ele,
      km: km,
      climb: ascent(ele),
      checkpoints: cps
    };
  }

  /* ---------- formatting ---------- */
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function fmtDur(sec) {
    sec = Math.max(0, Math.round(sec));
    return Math.floor(sec / 3600) + ':' + pad(Math.floor(sec % 3600 / 60)) + ':' + pad(sec % 60);
  }
  function fmtClock(minutes) {
    var m = Math.round(minutes) % 1440;
    if (m < 0) m += 1440;
    return pad(Math.floor(m / 60)) + ':' + pad(m % 60);
  }
  function parseClock(v) {
    var m = /^(\d{1,2}):(\d{2})$/.exec(v || '');
    return m ? (+m[1]) * 60 + (+m[2]) : 360;
  }
  function esc(s) {
    return String(s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }
  function setText(id, v) { var el = document.getElementById(id); if (el) el.textContent = v; }

  /* ---------- map ---------- */
  function renderMap(route) {
    var svg = document.getElementById('oc-map-svg');
    var pts = route.points;
    if (!svg || !pts.length) return;

    var minLat = Infinity, maxLat = -Infinity, minLon = Infinity, maxLon = -Infinity;
    for (var i = 0; i < pts.length; i++) {
      if (pts[i][0] < minLat) minLat = pts[i][0];
      if (pts[i][0] > maxLat) maxLat = pts[i][0];
      if (pts[i][1] < minLon) minLon = pts[i][1];
      if (pts[i][1] > maxLon) maxLon = pts[i][1];
    }
    var useBm = !!BASEMAP && minLat >= BM_BBOX[0] && minLon >= BM_BBOX[1] &&
                maxLat <= BM_BBOX[2] && maxLon <= BM_BBOX[3];
    var v = useBm ? BM_BBOX.slice() : [minLat, minLon, maxLat, maxLon];
    var padLat = (v[2] - v[0]) * 0.06, padLon = (v[3] - v[1]) * 0.06;
    var s = v[0] - padLat, n = v[2] + padLat, w = v[1] - padLon, e = v[3] + padLon;

    var lat0 = (s + n) / 2, kx = Math.cos(rad(lat0));
    var boxW = (svg.parentNode && svg.parentNode.getBoundingClientRect().width) || 1000;
    var W = Math.max(540, Math.min(1000, Math.round(boxW)));
    var dy = n - s, dx = (e - w) * kx;
    var H = W * dy / dx;
    if (H > 1300) { H = 1300; dx = dy * W / H; w = (w + e) / 2 - dx / (2 * kx); }
    if (H < 330) { H = 330; dx = dy * W / H; w = (w + e) / 2 - dx / (2 * kx); }
    H = Math.round(H);

    function px(lon) { return (lon - w) * kx / dx * W; }
    function py(lat) { return (n - lat) / dy * H; }
    function d(flat, close) {
      var out = '', j;
      for (j = 0; j < flat.length; j += 2) {
        out += (j ? 'L' : 'M') + px(flat[j]).toFixed(1) + ' ' + py(flat[j + 1]).toFixed(1);
      }
      return out + (close ? 'Z' : '');
    }
    function layer(key, attrs, close) {
      var arr = BASEMAP && BASEMAP[key];
      if (!arr || !arr.length) return '';
      return '<g ' + attrs + '>' + arr.map(function (f) { return '<path d="' + d(f, close) + '"/>'; }).join('') + '</g>';
    }

    var out = '<rect width="' + W + '" height="' + H + '" fill="#2B3272"/>';
    if (useBm) {
      out += layer('p', 'fill="#3A4287" stroke="none"', true);
      out += layer('w', 'fill="#1A1F4E" stroke="#1A1F4E" stroke-width="3.2" stroke-linejoin="round"', true);
      out += layer('r', 'fill="none" stroke="rgba(250,246,239,.15)" stroke-width="1.2" stroke-dasharray="5 5"', false);
      out += layer('c', 'fill="none" stroke="rgba(250,246,239,.14)" stroke-width="1.1"', false);
      out += layer('b', 'fill="none" stroke="rgba(250,246,239,.24)" stroke-width="1.9"', false);
      out += layer('a', 'fill="none" stroke="rgba(250,246,239,.38)" stroke-width="3.1"', false);
    }

    var line = '';
    for (var k = 0; k < pts.length; k++) {
      line += (k ? 'L' : 'M') + px(pts[k][1]).toFixed(1) + ' ' + py(pts[k][0]).toFixed(1);
    }
    out += '<path d="' + line + '" fill="none" stroke="#F4570A" stroke-width="3.6" stroke-linecap="round" stroke-linejoin="round"/>';

    route.checkpoints.forEach(function (c, idx) {
      var p = route.points[c.idx == null ? 0 : c.idx];
      var x = px(p[1]).toFixed(1), y = py(p[0]).toFixed(1);
      out += '<circle cx="' + x + '" cy="' + y + '" r="15" fill="#FFB627"/>';
      out += '<text x="' + x + '" y="' + (py(p[0]) + 5.4).toFixed(1) +
             '" text-anchor="middle" font-family="Anton, Arial Narrow, sans-serif" font-size="15.5" fill="#1C1917">' + (idx + 1) + '</text>';
    });

    // scale bar: about 150 units
    var mPerUnit = dx * 111320 / W;
    var target = 150 * mPerUnit, nice = [100, 200, 500, 1000, 2000, 5000];
    var pick = nice[0];
    for (var q = 0; q < nice.length; q++) if (Math.abs(nice[q] - target) < Math.abs(pick - target)) pick = nice[q];
    var barW = pick / mPerUnit, bx = 26, by = H - 30;
    out += '<g stroke="rgba(250,246,239,.75)" stroke-width="2" fill="none">' +
           '<path d="M' + bx + ' ' + (by - 5) + 'v10 M' + (bx + barW) + ' ' + (by - 5) + 'v10 M' + bx + ' ' + by + 'h' + barW + '"/></g>' +
           '<text x="' + bx + '" y="' + (by - 10) + '" font-family="Plex Mono, monospace" font-size="12" fill="rgba(250,246,239,.8)">' +
           (pick >= 1000 ? (pick / 1000) + ' km' : pick + ' m') + '</text>';

    // north arrow
    out += '<g transform="translate(' + (W - 40) + ' 40)">' +
           '<path d="M0 -16 L7 8 L0 3 L-7 8 Z" fill="rgba(250,246,239,.8)"/>' +
           '<text x="0" y="26" text-anchor="middle" font-family="Plex Mono, monospace" font-size="12" fill="rgba(250,246,239,.8)">N</text></g>';

    svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H);
    svg.innerHTML = '<title id="oc-map-title">' + esc(route.name) + '</title>' + out;
  }

  /* ---------- elevation ---------- */
  function renderProfile(route) {
    var box = document.getElementById('oc-profile'), svg = document.getElementById('oc-profile-svg');
    box.hidden = !route.ele || !route.km;
    if (box.hidden) return;
    var ele = route.ele, lo = Infinity, hi = -Infinity;
    ele.forEach(function (z) { if (z < lo) lo = z; if (z > hi) hi = z; });

    var W = Math.max(280, Math.round(svg.parentNode.clientWidth)), H = 190, top = 44, base = H - 26;
    var span = Math.max(hi - lo, 50);   // a flat ride should look flat
    function x(km) { return (km / route.km * W).toFixed(1); }
    function y(z) { return (base - 8 - (z - lo) / span * (base - 8 - top)).toFixed(1); }

    var line = ele.map(function (z, i) { return x(route.cum[i] / 1000) + ' ' + y(z); }).join('L');
    var out = '<path d="M0 ' + base + 'L' + line + 'L' + W + ' ' + base + 'Z" fill="#2B3272"/>' +
              '<path d="M' + line + '" fill="none" stroke="#F4570A" stroke-width="3" stroke-linejoin="round"/>';
    route.checkpoints.forEach(function (c, i) {
      var cx = Math.min(W - 11, Math.max(11, +x(c.km)));
      out += '<path d="M' + cx + ' 22V' + y(ele[c.idx]) + '" stroke="#1C1917" stroke-width="1" stroke-dasharray="3 3"/>' +
             '<circle cx="' + cx + '" cy="12" r="11" fill="#FFB627"/>' +
             '<text x="' + cx + '" y="16.5" text-anchor="middle" font-family="Anton, Arial Narrow, sans-serif" font-size="12.5" fill="#1C1917">' + (i + 1) + '</text>';
    });
    out += '<g font-family="Plex Mono, monospace" font-size="12" fill="#1C1917"><text x="0" y="' + (H - 6) + '">0 km</text>' +
           '<text x="' + W + '" y="' + (H - 6) + '" text-anchor="end">' + route.km.toFixed(1) + ' km</text></g>';
    svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H);
    svg.innerHTML = out;

    var s = steepest(route.cum, ele);
    setText('oc-profile-note', 'Lowest ' + Math.round(lo) + ' m, highest ' + Math.round(hi) + ' m.' +
      (s.pct >= 1 ? ' The steepest 200 m averages ' + s.pct.toFixed(1) + '%, from ' + s.km.toFixed(1) + ' km.' : ' No real climbs.'));
  }

  /* ---------- weather ---------- */
  function ymd(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function dayFrom(d, days) { return ymd(new Date(d.getFullYear(), d.getMonth(), d.getDate() + days)); }

  // Five spots spread evenly along the ride: start, quarter, half, three quarters, finish.
  function wxSpots(route) {
    return [0, 1, 2, 3, 4].map(function (q) {
      var m = route.km * 250 * q, i = 0;
      while (i < route.cum.length - 1 && route.cum[i] < m) i++;
      return { km: m / 1000, lat: route.points[i][0], lon: route.points[i][1] };
    });
  }

  function minutesTo(km) { return parseClock(state.start) + km / state.speed * 60 + stoppedBefore(state.route, km, state.stop); }

  // from is where the wind comes from, so riding towards it is a headwind.
  function windOn(bearing, from) {
    var off = Math.abs((bearing - from) % 360);
    if (off > 180) off = 360 - off;
    return off <= 45 ? 'head' : off >= 135 ? 'tail' : 'side';
  }
  function bearing(a, b) {
    return (Math.atan2((b[1] - a[1]) * Math.cos(rad((a[0] + b[0]) / 2)), b[0] - a[0]) * 180 / Math.PI + 360) % 360;
  }

  function windSplit(route, winds) {
    var km = { head: 0, tail: 0, side: 0 };
    for (var i = 1; i < route.points.length; i++) {
      var w = winds[Math.min(4, Math.round(route.cum[i] / 1000 / route.km * 4))];
      km[windOn(bearing(route.points[i - 1], route.points[i]), w.from)] += (route.cum[i] - route.cum[i - 1]) / 1000;
    }
    return km;
  }

  function wxMessage(text) { setText('oc-wx-note', text); }

  function loadWeather() {
    var date = document.getElementById('oc-date'), day = date.value, route = state.route, btn = document.getElementById('oc-wx-go');
    clearWeather();
    if (!day || !date.checkValidity()) { wxMessage('Pick a day from today up to ' + new Date(date.max + 'T00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'long' }) + '. Forecasts do not reach further.'); return; }
    var d = new Date(day + 'T00:00'), end = dayFrom(d, 2);
    var spots = wxSpots(route);
    // Two decimals is about 1 km: enough for a forecast, without giving away a front door.
    function list(k) { return spots.map(function (s) { return s[k].toFixed(2); }).join(','); }
    wxMessage('Getting the forecast…');
    btn.disabled = true;
    fetch('https://api.open-meteo.com/v1/forecast?latitude=' + list('lat') + '&longitude=' + list('lon') +
      '&hourly=temperature_2m,precipitation_probability,wind_speed_10m,wind_gusts_10m,wind_direction_10m&timezone=auto' +
      '&start_date=' + day + '&end_date=' + (end > date.max ? date.max : end))
      .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
      .then(function (data) {
        if (state.route !== route || date.value !== day) return;   // the ride or the day changed while waiting
        state.wx = data.map(function (x) { return x.hourly; });
        renderWeather();
      })
      .catch(function () {
        if (state.route === route && date.value === day) { state.wx = null; wxMessage('The forecast did not load. Check your connection and try again.'); }
      })
      .then(function () { btn.disabled = false; });
  }

  function clearWeather() {
    state.wx = null;
    document.getElementById('oc-wx').innerHTML = '';
    wxMessage('');
  }

  function renderWeather() {
    if (!state.wx) return;
    var winds = [], html = '';
    var spots = wxSpots(state.route).map(function (s, i) {
      var min = minutesTo(s.km), h = state.wx[i], t = Math.round(min / 60);
      return { km: s.km, min: min, temp: h.temperature_2m[t], rain: h.precipitation_probability[t],
        speed: h.wind_speed_10m[t], gust: h.wind_gusts_10m[t], from: h.wind_direction_10m[t] };
    });
    var known = spots.every(function (s) { return [s.temp, s.speed, s.gust, s.from].every(function (v) { return typeof v === 'number'; }); });
    if (!known) {
      document.getElementById('oc-wx').innerHTML = '';
      wxMessage('This ride runs past the end of the forecast. Pick an earlier day.');
      return;
    }
    spots.forEach(function (s, i) {
      var side = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'][Math.round(s.from / 45) % 8];
      winds.push(s);
      html += '<li class="oc-split"><span class="oc-n oc-n-time">' + fmtClock(s.min) + '</span>' +
        '<span class="oc-name">' + ['Start', 'A quarter in', 'Halfway', 'Three quarters in', 'Finish'][i] + '</span>' +
        '<span class="oc-clock">' + Math.round(s.temp) + '°C</span>' +
        '<span class="oc-sub">' + (typeof s.rain === 'number' ? 'rain ' + s.rain + '% · ' : '') +
        'wind ' + Math.round(s.speed) + ' km/h from the ' + side + ', gusts ' + Math.round(s.gust) + '</span></li>';
    });
    document.getElementById('oc-wx').innerHTML = html;
    var k = windSplit(state.route, winds);
    var strongest = Math.max.apply(null, winds.map(function (w) { return w.speed; }));
    wxMessage(strongest < 6 ? 'Barely any wind.' :
      'Headwind for ' + k.head.toFixed(1) + ' km, tailwind for ' + k.tail.toFixed(1) + ' km, side wind for ' + k.side.toFixed(1) + ' km.');
  }

  /* ---------- render ---------- */
  function update() {
    var r = state.route;
    if (!r) return;
    var speed = state.speed, startMin = parseClock(state.start);

    setText('oc-distance', r.km.toFixed(1));
    setText('oc-climb', r.climb == null ? '—' : '+' + Math.round(r.climb).toLocaleString('en-US') + ' m');
    var totalSec = r.km / speed * 3600;
    setText('oc-time', fmtDur(totalSec));
    renderWeather();
    var finish = fmtClock(startMin + totalSec / 60 + stoppedBefore(r, r.km, state.stop));
    setText('oc-finish', finish);

    var bits = [];
    if (r.date) {
      var d = new Date(r.date);
      if (!isNaN(d.getTime())) {
        bits.push(d.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }));
      }
    }
    bits.push(r.km.toFixed(1) + ' km');
    bits.push(r.checkpoints.length + (r.checkpoints.length === 1 ? ' point' : ' points'));
    setText('oc-kicker', bits.join(' · '));

    var rows = '', plan = ['*' + r.name + '*', bits.join(' · '), 'Average ' + speed + ' km/h' + (state.stop ? ', ' + state.stop + ' min at each stop' : ''), ''];
    r.checkpoints.forEach(function (c, i) {
      var clock = fmtClock(startMin + c.km / speed * 60 + stoppedBefore(r, c.km, state.stop));
      plan.push(clock + '  ' + c.name);
      var prev = i ? r.checkpoints[i - 1].km : 0;
      var sub = c.km.toFixed(1) + ' km';
      if (i) sub += ' · +' + fmtDur((c.km - prev) / speed * 3600);
      rows += '<li class="oc-split">' +
        '<span class="oc-n" aria-hidden="true">' + (i + 1) + '</span>' +
        '<span class="oc-name">' + esc(c.name) + '</span>' +
        '<span class="oc-clock">' + clock + '</span>' +
        '<span class="oc-sub">' + sub + '</span></li>';
    });
    document.getElementById('oc-splits').innerHTML = rows;

    plan.push('', 'Finish about ' + finish + '. Times are estimates.');
    // Only the sample ride can be opened from a link: a loaded GPX stays in this browser.
    if (state.sample && /^http/.test(location.protocol)) {
      plan.push(location.origin + location.pathname + '?speed=' + speed + '&start=' + state.start + '&stop=' + state.stop);
    }
    document.getElementById('oc-share').href = 'https://wa.me/?text=' + encodeURIComponent(plan.join('\n'));
  }

  function setRoute(route, isSample) {
    state.route = route;
    state.sample = !!isSample;
    document.getElementById('oc-gpx').hidden = !isSample;
    document.getElementById('oc-ride-name').textContent = route.name;
    document.title = route.name + ' — Open Cycle';
    document.getElementById('oc-reset').hidden = !!isSample || !SAMPLE;
    renderMap(route);
    renderProfile(route);
    clearWeather();
    update();
  }

  /* ---------- GPX ---------- */
  function parseGpx(text) {
    var doc = new DOMParser().parseFromString(text, 'application/xml');
    if (doc.getElementsByTagName('parsererror').length) throw new Error('That file could not be read as GPX.');
    var nodes = [].slice.call(doc.getElementsByTagName('trkpt'));
    if (!nodes.length) nodes = [].slice.call(doc.getElementsByTagName('rtept'));
    if (!nodes.length) throw new Error('No track points in that file.');

    var points = [];
    nodes.forEach(function (p) {
      var lat = parseFloat(p.getAttribute('lat')), lon = parseFloat(p.getAttribute('lon'));
      if (!isFinite(lat) || !isFinite(lon)) return;
      var ele = p.getElementsByTagName('ele')[0];
      var z = ele ? parseFloat(ele.textContent) : null;
      points.push([lat, lon, isFinite(z) ? z : null]);
    });
    if (points.length < 2) throw new Error('That file has fewer than two usable points.');

    var checkpoints = [].slice.call(doc.getElementsByTagName('wpt')).map(function (w) {
      var name = w.getElementsByTagName('name')[0];
      var desc = w.getElementsByTagName('desc')[0];
      var lat = parseFloat(w.getAttribute('lat')), lon = parseFloat(w.getAttribute('lon'));
      if (!isFinite(lat) || !isFinite(lon)) return null;
      return {
        name: name && name.textContent.trim() ? name.textContent.trim() : 'Waypoint',
        role: desc && desc.textContent.trim() ? desc.textContent.trim() : '',
        lat: lat, lon: lon
      };
    }).filter(Boolean);

    var nameEl = doc.querySelector('trk > name') || doc.querySelector('metadata > name') || doc.querySelector('rte > name');
    var name = nameEl && nameEl.textContent.trim() ? nameEl.textContent.trim() : 'Your route';

    return { name: name, date: null, points: points, checkpoints: checkpoints };
  }

  function showMessage(text) {
    var el = document.getElementById('oc-msg');
    el.textContent = text;
    el.hidden = !text;
  }

  function readFile(file) {
    showMessage('');
    var reader = new FileReader();
    reader.onload = function () {
      try {
        var raw = parseGpx(String(reader.result));
        var route = buildRoute(raw);
        setRoute(route, false);
        if (!raw.checkpoints.length) showMessage('No waypoints in that file, so this is the start and the finish only.');
        else if (route.climb == null) showMessage('No elevation in that file, so climbing is blank.');
      } catch (err) {
        showMessage(err.message || 'That file could not be read.');
      }
    };
    reader.onerror = function () { showMessage('That file could not be read.'); };
    reader.readAsText(file);
  }

  /* ---------- wire up ---------- */
  function init() {
    var params = new URLSearchParams(window.location.search);
    var speedInput = document.getElementById('oc-speed');
    var startInput = document.getElementById('oc-start');
    var stopInput = document.getElementById('oc-stop');

    if (params.has('speed')) {
      var s = parseFloat(params.get('speed'));
      if (isFinite(s) && s >= 10 && s <= 35) state.speed = s;
    }
    if (params.has('start') && /^([01]?\d|2[0-3]):[0-5]\d$/.test(params.get('start'))) state.start = params.get('start');

    if (/^([0-5]?\d|60)$/.test(params.get('stop') || '')) state.stop = +params.get('stop');

    speedInput.value = String(state.speed);
    stopInput.value = state.stop;
    function paintRange() {
      var p = (state.speed - 10) / (35 - 10) * 100;
      speedInput.style.setProperty('--p', p.toFixed(1) + '%');
    }
    paintRange();
    startInput.value = state.start;
    document.getElementById('oc-speed-out').innerHTML = state.speed.toFixed(1) + '<span>km/h</span>';

    speedInput.addEventListener('input', function () {
      state.speed = parseFloat(speedInput.value);
      document.getElementById('oc-speed-out').innerHTML = state.speed.toFixed(1) + '<span>km/h</span>';
      paintRange();
      update();
    });
    startInput.addEventListener('input', function () {
      var digits = startInput.value.replace(/\D/g, '').slice(0, 4);
      if (digits.length >= 3) {
        var hh = digits.slice(0, digits.length - 2), mm = digits.slice(-2);
        startInput.value = ('0' + hh).slice(-2) + ':' + mm;
      } else {
        startInput.value = digits;
      }
      var m = /^(\d{1,2}):(\d{2})$/.exec(startInput.value);
      if (m && +m[1] < 24 && +m[2] < 60) {
        state.start = ('0' + (+m[1])).slice(-2) + ':' + m[2];
        update();
      }
    });
    startInput.addEventListener('blur', function () {
      startInput.value = state.start;
    });
    stopInput.addEventListener('input', function () {
      state.stop = Math.min(60, Math.max(0, Math.round(+stopInput.value) || 0));
      update();
    });
    stopInput.addEventListener('blur', function () { stopInput.value = state.stop; });
    // The forecast reaches 16 days. Start on the ride's own day if it is in range, otherwise next Sunday.
    var dateInput = document.getElementById('oc-date'), now = new Date();
    var rideDay = SAMPLE && SAMPLE.date ? ymd(new Date(SAMPLE.date)) : '';
    dateInput.min = ymd(now);
    dateInput.max = dayFrom(now, 15);
    dateInput.value = rideDay >= dateInput.min && rideDay <= dateInput.max ? rideDay : dayFrom(now, 7 - now.getDay());
    dateInput.addEventListener('change', clearWeather);
    document.getElementById('oc-wx-go').addEventListener('click', loadWeather);
    document.getElementById('oc-file').addEventListener('change', function (e) {
      if (e.target.files && e.target.files[0]) readFile(e.target.files[0]);
    });
    document.getElementById('oc-reset').addEventListener('click', function () {
      if (!SAMPLE) return;
      showMessage('');
      document.getElementById('oc-file').value = '';
      setRoute(buildRoute(SAMPLE), true);
    });

    var t = null;
    window.addEventListener('resize', function () {
      clearTimeout(t);
      t = setTimeout(function () { if (state.route) { renderMap(state.route); renderProfile(state.route); } }, 150);
    });

    if (SAMPLE) setRoute(buildRoute(SAMPLE), true);
  }

  window.OpenCycle = { parseGpx: parseGpx, buildRoute: buildRoute, setRoute: setRoute, state: state, steepest: steepest, stoppedBefore: stoppedBefore, windOn: windOn, windSplit: windSplit };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
