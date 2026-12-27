/* Open Cycle — a ride report for group rides.
   Reads a GPX in the browser. No dependencies, no network, no build step. */
(function () {
  'use strict';

  var EARTH = 6371008.8;              // mean earth radius, metres
  var BM_BBOX = [18.500, 73.825, 18.582, 73.925];   // south, west, north, east of the baked basemap
  var BASEMAP = window.OPEN_CYCLE_BASEMAP || null;
  var SAMPLE = window.OPEN_CYCLE_SAMPLE || null;

  var state = { route: null, speed: 22, start: '06:00' };

  /* ---------- geometry ---------- */
  function rad(d) { return d * Math.PI / 180; }
  function hav(a, b) {
    var p1 = rad(a[0]), p2 = rad(b[0]);
    var dp = p2 - p1, dl = rad(b[1] - a[1]);
    var h = Math.sin(dp / 2) * Math.sin(dp / 2) +
            Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) * Math.sin(dl / 2);
    return 2 * EARTH * Math.asin(Math.sqrt(h));
  }

  function ascent(points) {
    var el = points.map(function (p) { return p[2]; });
    if (el.length < 3) return null;
    for (var i = 0; i < el.length; i++) if (el[i] === null || el[i] === undefined || !isFinite(el[i])) return null;
    var sm = el.map(function (_, i) {
      var a = Math.max(0, i - 2), b = Math.min(el.length, i + 3), s = 0;
      for (var j = a; j < b; j++) s += el[j];
      return s / (b - a);
    });
    var up = 0, ref = sm[0];
    for (var k = 1; k < sm.length; k++) {
      if (sm[k] - ref > 0.75) { up += sm[k] - ref; ref = sm[k]; }
      else if (sm[k] < ref) { ref = sm[k]; }
    }
    return up;
  }

  function buildRoute(raw) {
    var pts = raw.points || [];
    var cum = [0];
    for (var i = 1; i < pts.length; i++) cum.push(cum[i - 1] + hav(pts[i - 1], pts[i]));
    var km = cum[cum.length - 1] / 1000;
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
      km: km,
      climb: ascent(pts),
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

  /* ---------- render ---------- */
  function update() {
    var r = state.route;
    if (!r) return;
    var speed = state.speed, startMin = parseClock(state.start);

    setText('oc-distance', r.km.toFixed(1));
    setText('oc-climb', r.climb == null ? '—' : '+' + Math.round(r.climb).toLocaleString('en-US') + ' m');
    var totalSec = r.km / speed * 3600;
    setText('oc-time', fmtDur(totalSec));
    setText('oc-finish', fmtClock(startMin + totalSec / 60));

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

    var rows = '';
    r.checkpoints.forEach(function (c, i) {
      var sec = c.km / speed * 3600;
      var prev = i ? r.checkpoints[i - 1].km : 0;
      var sub = c.km.toFixed(1) + ' km';
      if (i) sub += ' · +' + fmtDur((c.km - prev) / speed * 3600);
      rows += '<li class="oc-split">' +
        '<span class="oc-n" aria-hidden="true">' + (i + 1) + '</span>' +
        '<span class="oc-name">' + esc(c.name) + '</span>' +
        '<span class="oc-clock">' + fmtClock(startMin + sec / 60) + '</span>' +
        '<span class="oc-sub">' + sub + '</span></li>';
    });
    document.getElementById('oc-splits').innerHTML = rows;
  }

  function setRoute(route, isSample) {
    state.route = route;
    document.getElementById('oc-ride-name').textContent = route.name;
    document.title = route.name + ' — Open Cycle';
    document.getElementById('oc-reset').hidden = !!isSample || !SAMPLE;
    renderMap(route);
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

    if (params.has('speed')) {
      var s = parseFloat(params.get('speed'));
      if (isFinite(s) && s >= 10 && s <= 35) state.speed = s;
    }
    if (params.has('start') && /^([01]?\d|2[0-3]):[0-5]\d$/.test(params.get('start'))) state.start = params.get('start');

    speedInput.value = String(state.speed);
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
      t = setTimeout(function () { if (state.route) renderMap(state.route); }, 150);
    });

    window.OpenCycle = { parseGpx: parseGpx, buildRoute: buildRoute, setRoute: setRoute, state: state };
    if (SAMPLE) setRoute(buildRoute(SAMPLE), true);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
