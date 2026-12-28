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

var r = { checkpoints: [{ km: 0 }, { km: 5 }, { km: 8 }, { km: 10 }] };
assert.deepStrictEqual([0, 5, 8, 10].map(function (km) { return oc.stoppedBefore(r, km, 5); }), [0, 0, 5, 10]);

// Wind from the north: riding north is a headwind, south a tailwind, east a side wind, and 350 and 10 degrees are close
assert.deepStrictEqual([oc.windOn(0, 0), oc.windOn(180, 0), oc.windOn(90, 0), oc.windOn(350, 10)], ['head', 'tail', 'side', 'head']);
var out = oc.buildRoute({ points: [[18, 73, null], [18.1, 73, null], [18, 73, null]] });
var north = { from: 0 }, k = oc.windSplit(out, [north, north, north, north, north]);
assert(Math.abs(k.head - out.km / 2) < 1e-6 && Math.abs(k.tail - out.km / 2) < 1e-6 && k.side === 0);
console.log('ok');
