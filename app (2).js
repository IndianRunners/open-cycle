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

  function clampStop(v) {
    v = Math.round(+v);
    return isFinite(v) ? Math.min(60, Math.max(0, v)) : 0;
  }

  // Minutes stopped at every point before reaching km. The start, the finish and the point itself do not count.
  function stoppedBefore(route, km) {
    var t = 0;
    route.checkpoints.forEach(function (c) {
      if (c.km > 0.1 && c.km < km - 0.1) t += clampStop(c.stop);
    });
    return t;
  }

  function buildRoute(raw, defaultStop) {
    var pts = raw.points || [];
    var cum = [0];
    for (var i = 1; i < pts.length; i++) cum.push(cum[i - 1] + hav(pts[i - 1], pts[i]));
    var km = cum[cum.length - 1] / 1000, ele = smoothEle(pts), stop0 = clampStop(defaultStop);
    var cps = (raw.checkpoints || []).map(function (c, i, all) {
      var best = 0, bd = Infinity;
      for (var j = 0; j < pts.length; j++) {
        var d = hav([c.lat, c.lon], pts[j]);
        if (d < bd) { bd = d; best = j; }
      }
      // On a loop the finish sits on the start, so the nearest point alone would put it at 0 km.
      if (i && i === all.length - 1 && hav([c.lat, c.lon], pts[pts.length - 1]) < 100) best = pts.length - 1;
      // The first and last point are where the ride starts and ends, so they never carry a stop.
      var dflt = (i > 0 && i < all.length - 1) ? stop0 : 0;
      return { name: c.name, role: c.role || '', km: cum[best] / 1000, idx: best,
               lat: c.lat, lon: c.lon, stop: c.stop == null ? dflt : clampStop(c.stop) };
    });
    if (!cps.length && pts.length) {
      cps = [{ name: 'Start', role: 'Start', km: 0, idx: 0, lat: pts[0][0], lon: pts[0][1], stop: 0 },
             { name: 'Finish', role: 'Finish', km: km, idx: pts.length - 1,
                    lat: pts[pts.length - 1][0], lon: pts[pts.length - 1][1], stop: 0 }];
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

  function minutesTo(km) { return parseClock(state.start) + km / state.speed * 60 + stoppedBefore(state.route, km); }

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

    var rows = '', last = r.checkpoints.length - 1;
    r.checkpoints.forEach(function (c, i) {
      var prev = i ? r.checkpoints[i - 1].km : 0;
      var sub = c.km.toFixed(1) + ' km';
      if (i) sub += ' · +' + fmtDur((c.km - prev) / speed * 3600);
      var stopCell = (i > 0 && i < last)
        ? '<span class="oc-stop"><label for="oc-stop-' + i + '">stop</label>' +
          '<input class="oc-stop-in" id="oc-stop-' + i + '" data-i="' + i + '" type="number" inputmode="numeric" min="0" max="60" step="1" value="' + clampStop(c.stop) + '" aria-label="Minutes stopped at ' + esc(c.name) + '">' +
          '<span class="oc-stop-u">min</span></span>'
        : '<span class="oc-stop"></span>';
      rows += '<li class="oc-split">' +
        '<span class="oc-n" aria-hidden="true">' + (i + 1) + '</span>' +
        '<span class="oc-name">' + esc(c.name) + '</span>' +
        '<span class="oc-clock" id="oc-clock-' + i + '">' + fmtClock(startMin + c.km / speed * 60 + stoppedBefore(r, c.km)) + '</span>' +
        '<span class="oc-sub">' + sub + '</span>' + stopCell + '</li>';
    });
    document.getElementById('oc-splits').innerHTML = rows;
    Array.prototype.forEach.call(document.querySelectorAll('#oc-splits .oc-stop-in'), function (el) {
      el.addEventListener('input', function () {
        var i = +el.getAttribute('data-i');
        if (r.checkpoints[i]) r.checkpoints[i].stop = clampStop(el.value);
        repaintTimes();
      });
      el.addEventListener('blur', function () {
        var i = +el.getAttribute('data-i');
        if (r.checkpoints[i]) { el.value = clampStop(r.checkpoints[i].stop); repaintTimes(); }
      });
    });

    repaintTimes();
  }

  // Clocks, totals and the shared plan only, so a stop field being typed in keeps its focus.
  function repaintTimes() {
    var r = state.route;
    if (!r) return;
    var speed = state.speed, startMin = parseClock(state.start);
    var totalSec = r.km / speed * 3600;
    r.checkpoints.forEach(function (c, i) {
      var el = document.getElementById('oc-clock-' + i);
      if (el) el.textContent = fmtClock(startMin + c.km / speed * 60 + stoppedBefore(r, c.km));
    });
    setText('oc-time', fmtDur(totalSec));
    setText('oc-finish', fmtClock(startMin + totalSec / 60 + stoppedBefore(r, r.km)));
    renderWeather();
    updateShare();
  }

  function rideBits() {
    var r = state.route, bits = [];
    if (r.date) {
      var d = new Date(r.date);
      if (!isNaN(d.getTime())) bits.push(d.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }));
    }
    bits.push(r.km.toFixed(1) + ' km');
    bits.push(r.checkpoints.length + (r.checkpoints.length === 1 ? ' point' : ' points'));
    return bits;
  }

  function updateShare() {
    var r = state.route, speed = state.speed, startMin = parseClock(state.start), last = r.checkpoints.length - 1;
    var plan = ['*' + r.name + '*', rideBits().join(' · '), 'Average ' + speed + ' km/h', ''];
    r.checkpoints.forEach(function (c, i) {
      var clock = fmtClock(startMin + c.km / speed * 60 + stoppedBefore(r, c.km));
      plan.push(clock + '  ' + c.name + (i > 0 && i < last && clampStop(c.stop) ? ' · ' + clampStop(c.stop) + ' min' : ''));
    });
    plan.push('', 'Finish about ' + fmtClock(startMin + r.km / speed * 60 + stoppedBefore(r, r.km)) + '. Times are estimates.');
    // Only the sample ride can be opened from a link: a loaded GPX stays in this browser.
    if (state.sample && /^http/.test(location.protocol)) {
      plan.push(location.origin + location.pathname + '?speed=' + speed + '&start=' + state.start + '&stop=' + state.stop);
    }
    document.getElementById('oc-share').href = 'https://wa.me/?text=' + encodeURIComponent(plan.join('\n'));
  }

  function setRoute(route, isSample) {
    state.route = route;
    state.sample = !!isSample;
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
        var route = buildRoute(raw, state.stop);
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

  /* ---------- files out: CSV, GPX, the card ---------- */
  function slug(s) {
    return String(s || 'ride').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'ride';
  }

  function download(blob, name) {
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(url); if (a.parentNode) a.parentNode.removeChild(a); }, 5000);
  }

  function csvText() {
    var r = state.route, speed = state.speed, startMin = parseClock(state.start), last = r.checkpoints.length - 1;
    function q(v) {
      var s2 = v == null ? '' : String(v);
      return /[",\n\r]/.test(s2) ? '"' + s2.replace(/"/g, '""') + '"' : s2;
    }
    var out = ['Point,Role,Kilometres,Clock,Riding since previous,Minutes stopped'];
    r.checkpoints.forEach(function (c, i) {
      var prev = i ? r.checkpoints[i - 1].km : 0;
      out.push([
        i + 1,
        c.name,
        c.role,
        c.km.toFixed(2),
        fmtClock(startMin + c.km / speed * 60 + stoppedBefore(r, c.km)),
        i ? fmtDur((c.km - prev) / speed * 3600) : '0:00:00',
        (i > 0 && i < last) ? clampStop(c.stop) : 0
      ].map(q).join(','));
    });
    return out.join('\r\n') + '\r\n';
  }

  function gpxText() {
    var r = state.route;
    function x(v) {
      return String(v).replace(/[&<>"]/g, function (ch) {
        return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch];
      });
    }
    var desc = r.km.toFixed(2) + ' km' + (r.climb == null ? '' : ', +' + Math.round(r.climb) + ' m') +
      '. Exported from Open Cycle, a tool from Morning Pedal by PuneRunners.';
    var out = ['<?xml version="1.0" encoding="UTF-8"?>',
      '<gpx version="1.1" creator="Open Cycle" xmlns="http://www.topografix.com/GPX/1/1">',
      '  <metadata><name>' + x(r.name) + '</name><desc>' + x(desc) + '</desc></metadata>'];
    r.checkpoints.forEach(function (c) {
      if (c.lat == null || c.lon == null) return;
      out.push('  <wpt lat="' + (+c.lat).toFixed(6) + '" lon="' + (+c.lon).toFixed(6) + '"><name>' + x(c.name) + '</name>' +
        (c.role ? '<desc>' + x(c.role) + '</desc>' : '') + '</wpt>');
    });
    out.push('  <trk><name>' + x(r.name) + '</name><trkseg>');
    r.points.forEach(function (pt) {
      out.push('    <trkpt lat="' + pt[0].toFixed(6) + '" lon="' + pt[1].toFixed(6) + '">' +
        (pt[2] == null ? '' : '<ele>' + pt[2].toFixed(1) + '</ele>') + '</trkpt>');
    });
    out.push('  </trkseg></trk>', '</gpx>', '');
    return out.join('\n');
  }

  function wrapLines(g, text, maxW) {
    var words = String(text).split(/\s+/), out = [], line = '';
    words.forEach(function (w) {
      var t = line ? line + ' ' + w : w;
      if (line && g.measureText(t).width > maxW) { out.push(line); line = w; }
      else line = t;
    });
    if (line) out.push(line);
    return out;
  }

  // A 1080 by 1350 card: the ride, the route, the times. Drawn flat in the brand kit.
  function cardCanvas() {
    var r = state.route;
    if (!r) return null;
    var W = 1080, H = 1350;
    var cv = document.createElement('canvas');
    cv.width = W; cv.height = H;
    var g = cv.getContext('2d');
    var INK = '#1C1917', PAPER = '#FAF6EF', INDIGO = '#2B3272', SAFFRON = '#F4570A', MARIGOLD = '#FFB627';
    var DISP = '"Anton","Arial Narrow",Impact,sans-serif';
    var BODY = '"Mukta",-apple-system,"Segoe UI",Roboto,sans-serif';
    var MONO = '"Plex Mono",ui-monospace,Menlo,Consolas,monospace';
    var speed = state.speed, startMin = parseClock(state.start), last = r.checkpoints.length - 1;

    g.fillStyle = PAPER; g.fillRect(0, 0, W, H);

    g.fillStyle = INDIGO; g.fillRect(0, 0, W, 124);
    g.textBaseline = 'alphabetic'; g.textAlign = 'left';
    g.fillStyle = PAPER; g.font = '50px ' + DISP;
    g.fillText('OPEN CYCLE', 56, 80);
    g.textAlign = 'right';
    g.font = '600 21px ' + MONO; g.fillText('MORNING PEDAL', W - 56, 58);
    g.fillStyle = 'rgba(250,246,239,.72)'; g.font = '17px ' + MONO;
    g.fillText('BY PUNERUNNERS', W - 56, 90);
    g.textAlign = 'left';

    g.fillStyle = INK; g.font = '56px ' + DISP;
    var nameLines = wrapLines(g, r.name.toUpperCase(), W - 112).slice(0, 2), y = 206;
    nameLines.forEach(function (ln) { g.fillText(ln, 56, y); y += 60; });

    g.fillStyle = 'rgba(28,25,23,.62)'; g.font = '22px ' + MONO;
    g.fillText(rideBits().join('  \u00b7  '), 56, y + 4);

    var top = y + 44;
    g.strokeStyle = INK; g.lineWidth = 3;
    g.beginPath(); g.moveTo(56, top); g.lineTo(W - 56, top); g.stroke();
    var stats = [
      ['DISTANCE', r.km.toFixed(1) + ' km'],
      ['CLIMBING', r.climb == null ? '\u2014' : '+' + Math.round(r.climb) + ' m'],
      ['RIDE TIME', fmtDur(r.km / speed * 3600)],
      ['FINISH', fmtClock(startMin + r.km / speed * 60 + stoppedBefore(r, r.km))]
    ];
    var colW = (W - 112) / 4;
    stats.forEach(function (st, i) {
      var x0 = 56 + i * colW;
      g.textAlign = 'left';
      g.fillStyle = 'rgba(28,25,23,.62)'; g.font = '700 16px ' + MONO;
      g.fillText(st[0], x0, top + 34);
      g.fillStyle = INK; g.font = '42px ' + DISP;
      g.fillText(st[1], x0, top + 84);
    });

    var mx = 56, my = top + 112, mw = W - 112, mh = 400;
    g.save();
    g.beginPath(); g.rect(mx, my, mw, mh); g.clip();
    g.fillStyle = INDIGO; g.fillRect(mx, my, mw, mh);
    var minLat = Infinity, maxLat = -Infinity, minLon = Infinity, maxLon = -Infinity;
    r.points.forEach(function (pt) {
      if (pt[0] < minLat) minLat = pt[0];
      if (pt[0] > maxLat) maxLat = pt[0];
      if (pt[1] < minLon) minLon = pt[1];
      if (pt[1] > maxLon) maxLon = pt[1];
    });
    var kx = Math.cos(rad((minLat + maxLat) / 2));
    var dxm = Math.max((maxLon - minLon) * kx, 1e-7), dym = Math.max(maxLat - minLat, 1e-7);
    var pad = 52, scale = Math.min((mw - pad * 2) / dxm, (mh - pad * 2) / dym);
    function cx(lon) { return mx + (mw - dxm * scale) / 2 + (lon - minLon) * kx * scale; }
    function cy(lat) { return my + (mh - dym * scale) / 2 + (maxLat - lat) * scale; }
    // The same baked OpenStreetMap context the page uses, faint, when the ride is inside its box.
    if (BASEMAP && minLat >= BM_BBOX[0] && minLon >= BM_BBOX[1] && maxLat <= BM_BBOX[2] && maxLon <= BM_BBOX[3]) {
      function layer(key, style, close) {
        var arr = BASEMAP[key];
        if (!arr || !arr.length) return;
        g.beginPath();
        arr.forEach(function (flat) {
          for (var j = 0; j < flat.length; j += 2) {
            var X = cx(flat[j]), Y = cy(flat[j + 1]);
            if (j) g.lineTo(X, Y); else g.moveTo(X, Y);
          }
          if (close) g.closePath();
        });
        if (style.fill) { g.fillStyle = style.fill; g.fill(); }
        if (style.stroke) { g.strokeStyle = style.stroke; g.lineWidth = style.w; g.stroke(); }
      }
      layer('p', { fill: '#3A4287' }, true);
      layer('w', { fill: '#1A1F4E', stroke: '#1A1F4E', w: 2.4 }, true);
      layer('r', { stroke: 'rgba(250,246,239,.13)', w: 1.2 });
      layer('c', { stroke: 'rgba(250,246,239,.12)', w: 1.1 });
      layer('b', { stroke: 'rgba(250,246,239,.22)', w: 1.8 });
      layer('a', { stroke: 'rgba(250,246,239,.34)', w: 2.8 });
    }

    g.beginPath();
    r.points.forEach(function (pt, i) { if (i) g.lineTo(cx(pt[1]), cy(pt[0])); else g.moveTo(cx(pt[1]), cy(pt[0])); });
    g.strokeStyle = SAFFRON; g.lineWidth = 8; g.lineJoin = 'round'; g.lineCap = 'round'; g.stroke();
    // Two checkpoints a few hundred metres apart land on top of each other, so badges get nudged
    // apart and a thin leader keeps each one tied to the spot it belongs to.
    var nodes = r.checkpoints.map(function (c, i) {
      var pt = r.points[c.idx == null ? 0 : c.idx];
      return { i: i, tx: cx(pt[1]), ty: cy(pt[0]), x: cx(pt[1]), y: cy(pt[0]) };
    });
    for (var a = 0; a < nodes.length; a++) {
      for (var b = a + 1; b < nodes.length; b++) {
        var vx = nodes[b].x - nodes[a].x, vy = nodes[b].y - nodes[a].y;
        var dist = Math.sqrt(vx * vx + vy * vy) || 0.01;
        if (dist < 44) {
          var push = (44 - dist) / 2 + 0.5, ux = vx / dist, uy = vy / dist;
          nodes[a].x -= ux * push; nodes[a].y -= uy * push;
          nodes[b].x += ux * push; nodes[b].y += uy * push;
        }
      }
    }
    nodes.forEach(function (nd) {
      if (Math.abs(nd.x - nd.tx) > 1 || Math.abs(nd.y - nd.ty) > 1) {
        g.beginPath(); g.moveTo(nd.tx, nd.ty); g.lineTo(nd.x, nd.y);
        g.strokeStyle = 'rgba(250,246,239,.65)'; g.lineWidth = 1.6; g.stroke();
      }
    });
    nodes.forEach(function (nd) {
      g.beginPath(); g.arc(nd.x, nd.y, 24, 0, Math.PI * 2); g.fillStyle = PAPER; g.fill();
      g.beginPath(); g.arc(nd.x, nd.y, 20, 0, Math.PI * 2); g.fillStyle = MARIGOLD; g.fill();
      g.fillStyle = INK; g.font = '21px ' + DISP; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText(String(nd.i + 1), nd.x, nd.y + 1);
    });
    g.textAlign = 'left'; g.textBaseline = 'alphabetic';
    g.restore();

    var sy = my + mh + 56;
    g.fillStyle = 'rgba(28,25,23,.62)'; g.font = '700 17px ' + MONO; g.textAlign = 'left';
    g.fillText('WHEN THE GROUP GETS THERE', 56, sy - 16);
    g.strokeStyle = INK; g.lineWidth = 3;
    g.beginPath(); g.moveTo(56, sy); g.lineTo(W - 56, sy); g.stroke();

    var rows = r.checkpoints, shown = rows.length > 5 ? 4 : rows.length, ry = sy + 44;
    for (var i = 0; i < shown; i++) {
      var c = rows[i];
      g.beginPath(); g.arc(74, ry - 6, 19, 0, Math.PI * 2); g.fillStyle = INDIGO; g.fill();
      g.fillStyle = MARIGOLD; g.font = '19px ' + DISP; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText(String(i + 1), 74, ry - 5);
      g.textAlign = 'left'; g.textBaseline = 'alphabetic';
      g.fillStyle = INK; g.font = '600 27px ' + BODY;
      var label = c.name;
      while (g.measureText(label).width > 620 && label.length > 10) label = label.slice(0, -2);
      if (label !== c.name) label = label.replace(/[\s,]+$/, '') + '\u2026';
      g.fillText(label, 108, ry + 2);
      g.fillStyle = 'rgba(28,25,23,.62)'; g.font = '17px ' + MONO;
      g.fillText(c.km.toFixed(1) + ' km' + (i > 0 && i < last && clampStop(c.stop) ? '  \u00b7  ' + clampStop(c.stop) + ' min stop' : ''), 108, ry + 28);
      g.fillStyle = INK; g.font = '32px ' + DISP; g.textAlign = 'right';
      g.fillText(fmtClock(startMin + c.km / speed * 60 + stoppedBefore(r, c.km)), W - 56, ry + 12);
      g.textAlign = 'left';
      g.strokeStyle = 'rgba(28,25,23,.18)'; g.lineWidth = 2;
      g.beginPath(); g.moveTo(56, ry + 44); g.lineTo(W - 56, ry + 44); g.stroke();
      ry += 62;
    }
    if (rows.length > shown) {
      g.fillStyle = 'rgba(28,25,23,.62)'; g.font = '18px ' + MONO; g.textAlign = 'left';
      g.fillText('and ' + (rows.length - shown) + ' more points in the full report', 56, ry + 6);
    }

    g.fillStyle = 'rgba(28,25,23,.62)'; g.font = '18px ' + MONO; g.textAlign = 'left';
    g.fillText('Average ' + speed + ' km/h  \u00b7  times are estimates, not a schedule', 56, 1306);
    g.textAlign = 'right';
    g.fillText('MORNING PEDAL BY PUNERUNNERS', W - 56, 1306);
    return cv;
  }

  function saveCard() {
    function go() {
      var cv = cardCanvas();
      if (!cv) return;
      var name = 'open-cycle-' + slug(state.route.name) + '.png';
      if (cv.toBlob) {
        cv.toBlob(function (b) { if (b) download(b, name); }, 'image/png');
      } else {
        var a = document.createElement('a');
        a.href = cv.toDataURL('image/png'); a.download = name;
        document.body.appendChild(a); a.click(); a.remove();
      }
    }
    if (document.fonts && document.fonts.ready && document.fonts.ready.then) document.fonts.ready.then(go);
    else go();
  }

  /* ---------- saved rides, in this browser only ---------- */
  var STORE = 'open-cycle-rides-v1';

  function savedList() {
    try {
      var v = JSON.parse(window.localStorage.getItem(STORE) || '[]');
      return Object.prototype.toString.call(v) === '[object Array]' ? v : [];
    } catch (e) { return []; }
  }

  function savedWrite(list) {
    try { window.localStorage.setItem(STORE, JSON.stringify(list)); return true; }
    catch (e) { return false; }
  }

  function snapshot() {
    var r = state.route;
    return {
      id: String(new Date().getTime()),
      savedAt: new Date().toISOString(),
      name: r.name, date: r.date || null, source: r.source || '',
      km: r.km, climb: r.climb,
      speed: state.speed, start: state.start,
      points: r.points.map(function (pt) {
        return [+pt[0].toFixed(6), +pt[1].toFixed(6), pt[2] == null ? null : Math.round(pt[2] * 10) / 10];
      }),
      checkpoints: r.checkpoints.map(function (c) {
        return { name: c.name, role: c.role || '', lat: c.lat, lon: c.lon, stop: clampStop(c.stop) };
      })
    };
  }

  function saveRide() {
    if (!state.route) return;
    var snap = snapshot(), list = savedList();
    // The same ride saved again replaces the old copy instead of piling up.
    list = list.filter(function (x) { return !(x.name === snap.name && Math.abs(x.km - snap.km) < 0.05); });
    list.unshift(snap);
    list = list.slice(0, 12);
    if (!savedWrite(list)) {
      showMessage('This browser will not keep saved rides. A private window usually blocks it.');
      return;
    }
    renderSaved();
    showMessage('Saved. It is in your saved rides below, on this device only.');
  }

  function loadRide(id) {
    var s = savedList().filter(function (x) { return x.id === id; })[0];
    if (!s) return;
    var route = buildRoute({ name: s.name, date: s.date, source: s.source, points: s.points, checkpoints: s.checkpoints }, 0);
    state.speed = s.speed >= 10 && s.speed <= 35 ? s.speed : 22;
    state.start = /^([01]?\d|2[0-3]):[0-5]\d$/.test(s.start || '') ? s.start : '06:00';
    var speedInput = document.getElementById('oc-speed');
    speedInput.value = String(state.speed);
    document.getElementById('oc-speed-out').innerHTML = state.speed.toFixed(1) + '<span>km/h</span>';
    paintRange();
    document.getElementById('oc-start').value = state.start;
    showMessage('');
    document.getElementById('oc-file').value = '';
    setRoute(route, false);
    try { window.scrollTo({ top: 0, behavior: 'smooth' }); } catch (e) { window.scrollTo(0, 0); }
  }

  function deleteRide(id) {
    var list = savedList().filter(function (x) { return x.id !== id; });
    savedWrite(list);
    renderSaved();
  }

  function renderSaved() {
    var box = document.getElementById('oc-saved'), sec = document.getElementById('oc-saved-sec');
    if (!box || !sec) return;
    var list = savedList();
    sec.hidden = !list.length;
    box.innerHTML = list.map(function (s) {
      var when = '';
      try { when = new Date(s.savedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }); } catch (e) {}
      var meta = [];
      if (s.km) meta.push(s.km.toFixed(1) + ' km');
      if (s.climb != null) meta.push('+' + Math.round(s.climb) + ' m');
      if (s.speed) meta.push(s.speed + ' km/h');
      if (when) meta.push('saved ' + when);
      return '<li class="oc-saved-row">' +
        '<span class="oc-saved-name">' + esc(s.name) + '</span>' +
        '<span class="oc-saved-meta">' + meta.join(' \u00b7 ') + '</span>' +
        '<span class="oc-saved-act">' +
        '<button class="oc-btn oc-btn-s" type="button" data-load="' + esc(s.id) + '">Open</button>' +
        '<button class="oc-btn-s oc-btn-quiet" type="button" data-del="' + esc(s.id) + '">Delete</button>' +
        '</span></li>';
    }).join('');
  }

  /* ---------- wire up ---------- */
  function paintRange() {
    var el = document.getElementById('oc-speed');
    if (!el) return;
    el.style.setProperty('--p', ((state.speed - 10) / (35 - 10) * 100).toFixed(1) + '%');
  }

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
      state.stop = clampStop(stopInput.value);
      // The field is the default for every regroup; a single point can still differ in the list.
      state.route.checkpoints.forEach(function (c, i) {
        if (i > 0 && i < state.route.checkpoints.length - 1) c.stop = state.stop;
      });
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
      setRoute(buildRoute(SAMPLE, state.stop), true);
    });

    document.getElementById('oc-card').addEventListener('click', saveCard);
    document.getElementById('oc-csv').addEventListener('click', function () {
      if (state.route) download(new Blob([csvText()], { type: 'text/csv;charset=utf-8' }), 'open-cycle-' + slug(state.route.name) + '-splits.csv');
    });
    document.getElementById('oc-gpx').addEventListener('click', function () {
      if (state.route) download(new Blob([gpxText()], { type: 'application/gpx+xml;charset=utf-8' }), 'open-cycle-' + slug(state.route.name) + '.gpx');
    });
    document.getElementById('oc-print').addEventListener('click', function () { window.print(); });
    document.getElementById('oc-save').addEventListener('click', saveRide);
    document.getElementById('oc-saved').addEventListener('click', function (e) {
      var b = e.target.closest ? e.target.closest('button') : null;
      if (!b) return;
      if (b.getAttribute('data-load')) loadRide(b.getAttribute('data-load'));
      else if (b.getAttribute('data-del')) deleteRide(b.getAttribute('data-del'));
    });

    var t = null;
    window.addEventListener('resize', function () {
      clearTimeout(t);
      t = setTimeout(function () { if (state.route) { renderMap(state.route); renderProfile(state.route); } }, 150);
    });

    renderSaved();
    if (SAMPLE) setRoute(buildRoute(SAMPLE, state.stop), true);
  }

  window.OpenCycle = { parseGpx: parseGpx, buildRoute: buildRoute, setRoute: setRoute, state: state, steepest: steepest,
    stoppedBefore: stoppedBefore, windOn: windOn, windSplit: windSplit, csvText: csvText, gpxText: gpxText,
    snapshot: snapshot, clampStop: clampStop, cardCanvas: cardCanvas, saveCard: saveCard, renderSaved: renderSaved };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
