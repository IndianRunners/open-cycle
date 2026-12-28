// Run with: node check.js
var assert = require('assert');
global.window = {};
global.document = { readyState: 'loading', addEventListener: function () {} };
require('./app.js');
var oc = window.OpenCycle;

// 1 km flat, 200 m rising 10 m (5%), then flat, with points too far apart to land on 200 m steps
var s = oc.steepest([0, 1000, 1200, 2000], [0, 0, 10, 10]);
assert(Math.abs(s.pct - 5) < 1e-9 && s.km === 1);
assert.strictEqual(oc.steepest([0, 50], [0, 9]).pct, 0);   // shorter than 200 m

// Stops are per point now: the start, the finish and the point itself never count.
var r = { checkpoints: [{ km: 0, stop: 0 }, { km: 5, stop: 3 }, { km: 8, stop: 7 }, { km: 10, stop: 0 }] };
assert.deepStrictEqual([0, 5, 8, 10].map(function (km) { return oc.stoppedBefore(r, km); }), [0, 0, 3, 10]);
assert.deepStrictEqual(oc.clampStop(-4), 0);
assert.deepStrictEqual(oc.clampStop('12'), 12);
assert.deepStrictEqual(oc.clampStop(''), 0);
assert.deepStrictEqual(oc.clampStop(99), 60);

// Wind from the north: riding north is a headwind, south a tailwind, east a side wind, and 350 and 10 degrees are close
assert.deepStrictEqual([oc.windOn(0, 0), oc.windOn(180, 0), oc.windOn(90, 0), oc.windOn(350, 10)], ['head', 'tail', 'side', 'head']);
var out = oc.buildRoute({ points: [[18, 73, null], [18.1, 73, null], [18, 73, null]] });
var north = { from: 0 }, k = oc.windSplit(out, [north, north, north, north, north]);
assert(Math.abs(k.head - out.km / 2) < 1e-6 && Math.abs(k.tail - out.km / 2) < 1e-6 && k.side === 0);

// A default stop reaches the points in between, never the start or the finish, and lat/lon is kept for saving and export
var built = oc.buildRoute({
  name: 'Test & ride',
  points: [[18, 73, null], [18.02, 73, null], [18.05, 73, null]],
  checkpoints: [{ name: 'Start', lat: 18, lon: 73 }, { name: 'Mid', lat: 18.02, lon: 73 }, { name: 'End', lat: 18.05, lon: 73 }]
}, 6);
assert.deepStrictEqual(built.checkpoints.map(function (c) { return c.stop; }), [0, 6, 0]);
assert.strictEqual(built.checkpoints[1].lat, 18.02);
assert.strictEqual(built.checkpoints[1].lon, 73);

// A point keeps its own stop even when the default changes
var kept = oc.buildRoute({ points: [[18, 73, null], [18.02, 73, null], [18.05, 73, null]],
  checkpoints: [{ name: 'Start', lat: 18, lon: 73 }, { name: 'Mid', lat: 18.02, lon: 73, stop: 2 }, { name: 'End', lat: 18.05, lon: 73 }] }, 9);
assert.deepStrictEqual(kept.checkpoints.map(function (c) { return c.stop; }), [0, 2, 0]);

// CSV: a header, one row per point, quoted names, and the stop minutes
oc.state.route = built;
oc.state.speed = 20;
oc.state.start = '06:00';
var csv = oc.csvText().split('\r\n');
assert.strictEqual(csv[0], 'Point,Role,Kilometres,Clock,Riding since previous,Minutes stopped');
assert.strictEqual(csv.length, 5);                       // header, three points, trailing newline
assert.strictEqual(csv[2].split(',')[1], 'Mid');
assert.strictEqual(csv[2].split(',').pop(), '6');        // minutes stopped at the middle point
var quoted = oc.buildRoute({ points: [[18, 73, null], [18.05, 73, null]],
  checkpoints: [{ name: 'Copper Chocs, Viman Nagar', lat: 18, lon: 73 }, { name: 'Garware "Chowk"', lat: 18.05, lon: 73 }] }, 0);
oc.state.route = quoted;
assert(oc.csvText().indexOf('"Copper Chocs, Viman Nagar"') > -1);
assert(oc.csvText().indexOf('"Garware ""Chowk"""') > -1);

// GPX: waypoints, the track, elevation where there is one, and escaping
oc.state.route = built;
var gpx = oc.gpxText();
assert.strictEqual(gpx.split('<trkpt').length - 1, 3);
assert.strictEqual(gpx.split('<wpt').length - 1, 3);
assert(gpx.indexOf('creator="Open Cycle"') > -1);
assert(gpx.indexOf('Test &amp; ride') > -1);
assert(gpx.indexOf('<ele>') === -1);                     // no elevation in this file
console.log('ok');
