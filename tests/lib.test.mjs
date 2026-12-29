import test from 'node:test'; import assert from 'node:assert/strict'; import * as L from '../lib.js';
test('decodes Google\'s documented polyline', () => assert.deepEqual(L.decodePolyline('_p~iF~ps|U_ulLnnqC_mqNvxq`@'), [{ lat: 38.5, lng: -120.2 }, { lat: 40.7, lng: -120.95 }, { lat: 43.252, lng: -126.453 }]));
test('points are timed by step speed and include stops', () => {
  const path = [{ lat: 0, lng: 0 }, { lat: 0, lng: 1 }], p = L.samplePoints(path, [{ dist: 10e3, dur: 5400 }, { dist: 101e3, dur: 5400 }], 111e3, 10800, 60);
  assert.equal(p.length, 5); assert.equal(p.at(-1).off, 14400); assert.equal(p.at(-1).lng, 1); assert.equal(p[2].dist, 10000); assert.ok(Math.abs(p[2].lng - 10 / 111) < 1e-3);
});
test('wall time respects zones and daylight saving', () => {
  assert.equal(L.wallToUnix('2027-01-05T08:00', 'America/Chicago'), Date.UTC(2027, 0, 5, 14) / 1000);
  assert.equal(L.wallToUnix('2027-07-05T08:00', 'America/Denver'), Date.UTC(2027, 6, 5, 14) / 1000);
});
const now = Date.UTC(2026, 11, 28, 15), pts = [{ lat: 43, lng: -88, off: 0 }, { lat: 44, lng: -90, off: 7200 }];
test('forecast window', () => {
  assert.equal(L.weatherUrl(pts, '2027-01-13T08:00', now), null);
  const u = new URL(L.weatherUrl(pts, '2027-01-12T08:00', now)); assert.equal(u.searchParams.get('end_date'), '2027-01-12'); assert.equal(u.searchParams.get('latitude'), '43,44');
});
test('reads the hour you pass each point', () => {
  const t0 = Date.UTC(2027, 0, 5) / 1000, mk = tz => ({ timezone: tz, hourly: { time: [...Array(24)].map((_, i) => t0 + i * 3600), temperature_2m: [...Array(24).keys()], weather_code: Array(24).fill(71) } });
  const r = L.readWeather([mk('America/Chicago'), mk('America/Chicago')], pts, '2027-01-05T08:00'); assert.deepEqual(r.w.map(w => w.t), [14, 16]);
  assert.equal(L.readWeather([mk('America/Chicago'), mk('America/Chicago')], [pts[0], { ...pts[1], off: 86400 }], '2027-01-05T08:00').w[1], null);
});
const w = o => ({ t: 40, pop: 60, rain: 0, snow: 0, code: 0, gust: 5, vis: 10, day: true, ...o });
test('grades', () => { assert.deepEqual([w(), w({ code: 71 }), w({ code: 75, snow: .5 }), w({ code: 66 }), w({ gust: 40 }), w({ gust: 55 }), w({ vis: .17 }), w({ code: 61, rain: .02 })].map(x => L.grade(x).level), [0, 1, 2, 2, 1, 2, 2, 0]); });
test('changes', () => { assert.equal(L.change(w({ code: 71 }), w({ pop: 20 })), 'was clear, chance was 20%'); assert.equal(L.change(w(), w()), ''); assert.equal(L.trend([w({ code: 71 })], [w()]), 1); });
test('uses the units the reply names', () => {
  const mk = u => L.readWeather({ timezone: 'UTC', hourly_units: u, hourly: { time: [0], temperature_2m: [1], snowfall: [2.54], visibility: [5280] } }, [{ off: 0 }], '1970-01-01T00:00').w[0];
  assert.equal(mk({ snowfall: 'cm', visibility: 'ft' }).snow.toFixed(3), '1.000'); assert.equal(mk({ visibility: 'ft' }).vis, 1); assert.ok(Math.abs(mk({ visibility: 'm' }).vis - 3.28) < .01);
});
test('widget code: fits 100 characters for 1 to 5 drives', () => {
  for (let n = 1; n <= 6; n++) { const legs = [...Array(n)].map((_, i) => ({ unix: Date.UTC(2027, 0, 2 + i, 20) / 1000, pts: [...Array(13)].map((_, k) => ({ lat: 38.83 + k * .2, lng: -104.82 + k * .7, off: k * 2595 })) })); const c = L.widgetCode(legs); assert.ok(c.length <= 100, n + ':' + c.length); assert.match(c, /^W[\w-]+$/); }
});
import * as Free from '../free.js';
test('free search labels', () => {
  assert.equal(Free.label({ name: 'Omaha', state: 'Nebraska', countrycode: 'US', type: 'city' }), 'Omaha, NE');
  assert.equal(Free.label({ housenumber: '12', street: 'Main Street', city: 'Waukesha', state: 'Wisconsin', countrycode: 'US', type: 'house' }), '12 Main Street, Waukesha, WI');
  assert.equal(Free.label({ name: 'Segovia', state: 'Castile and León', country: 'Spain', countrycode: 'ES' }), 'Segovia, Castile and León, Spain');
});
test('share link: short, round trip, and only whole, well formed plans', () => {
  const t = { id: 'abc123def', name: 'Café run', legs: [{ from: 'Omaha, NE', fromPos: { lat: 41.2587, lng: -95.9378 }, to: 'Waukesha, WI, USA', toId: 'PID', depart: '2027-01-03T09:05', stops: 30, vias: [{ text: 'Des Moines, IA' }], snaps: [1] }, { from: 'Waukesha, WI, USA', toId: 'x', to: 'Segovia, Spain', depart: '2027-07-04T18:00', vias: [] }] };
  const code = L.shareCode(t), r = L.readShare(code);
  assert.match(code, /^[\w-]+[a-zA-Z0-9]$/); assert.equal(L.shareCode(r), code); assert.equal(r.name, 'Café run'); assert.deepEqual(r.legs[0].fromPos, { lat: 41.2587, lng: -95.9378 });
  assert.equal(r.legs[0].to, 'Waukesha, WI'); assert.equal(r.legs[1].from, 'Waukesha, WI'); assert.equal(r.legs[0].depart, '2027-01-03T09:05'); assert.equal(r.legs[1].depart, '2027-07-04T18:00'); assert.equal(r.legs[0].stops, 30); assert.equal(r.legs[0].vias[0].text, 'Des Moines, IA'); assert.equal(r.legs[0].snaps, undefined);
  let slipped = 0; for (let n = 0; n < code.length; n++) if (L.readShare(code.slice(0, n))) slipped++;
  assert.ok(slipped === 0, 'cut links read as whole: ' + slipped);
  for (const bad of ['', 'abc', L.shareCode({ ...t, id: '"><x' })]) assert.equal(L.readShare(bad), null);
});
test('links from the first version still open, and shrink', () => {
  const v1 = 'WzEsImFiYzEyM2RlZjQ1NiIsIlJvYWQgdHJpcCIsW1tbIlBvcnRsYW5kLCBPUiwgVVNBIiwiQ2hJSmFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhIl0sWyJCb2lzZSwgSUQsIFVTQSIsIkNoSUpiYmJiYmJiYmJiYmJiYmJiYmJiYmJiYiJdLCIyMDI3LTA1LTAxVDA4OjAwIiwwLFtdXSxbWyJCb2lzZSwgSUQsIFVTQSIsIkNoSUpiYmJiYmJiYmJiYmJiYmJiYmJiYmJiYiJdLFsiU2FsdCBMYWtlIENpdHksIFVULCBVU0EiLCJDaElKY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2MiXSwiMjAyNy0wNS0wMlQwOTowMCIsMCxbXV1dXQ';
  const t = L.readShare(v1), c = L.shareCode(t); assert.equal(t.legs[1].to, 'Salt Lake City, UT, USA'); assert.ok(c.length < 160);
});
test('Nominatim address in our words', () => assert.equal(Free.label(Free.fromNominatim({ name: '', address: { house_number: '1504', road: 'Harney Street', city: 'Omaha', state: 'Nebraska', country_code: 'us' } })), '1504 Harney Street, Omaha, NE'));
import { nearCity } from '../cities.js';
test('backup names and cities', () => {
  assert.equal(nearCity({ lat: 41.26, lng: -95.94 }), 'Omaha'); assert.equal(nearCity({ lat: 41.12, lng: -101.2 }), 'Near North Platte'); assert.equal(nearCity({ lat: 40.4, lng: -3.7 }), '');
  const list = ['Portland, OR', 'Portland, ME', 'Segovia, Castile and León, Spain'].map(text => ({ text }));
  assert.equal(Free.rightCity('Portland, ME', list).text, 'Portland, ME'); assert.equal(Free.rightCity('Portland, Oregon, USA', list).text, 'Portland, OR'); assert.equal(Free.rightCity('Portland', list).text, 'Portland, OR'); assert.equal(Free.rightCity('Portland, TX', list), undefined); assert.equal(Free.rightCity('Portland, ME 04101', list).text, 'Portland, ME'); assert.equal(Free.rightCity('Segovia, Spain', list).text, list[2].text);
});

// Road model. f(i) gives the hour, i hours after midnight; you pass at hour n
const day0 = Date.UTC(2027, 0, 5) / 1000, hrs = (n, f) => [...Array(n + 1)].map((_, i) => ({ at: day0 + i * 3600, air: 40, ground: null, rain: 0, snow: 0, code: 3, pop: 80, gust: 5, day: i > 7 && i < 17, ...f(i) }));
test('road: rain, then a freeze', () => {
  const r = L.roadAt(hrs(18, i => ({ air: i < 15 ? 38 : 27, rain: i === 9 || i === 10 ? .1 : 0 })));
  assert.equal(r.kind, 'ice'); assert.equal(r.at, day0 + 10 * 3600); assert.match(L.roadWords(r, () => '10 AM'), /rain until about 10 AM, then freezing \(27°\)/);
});
test('road: rain with no freeze, or dried long before it, leaves nothing', () => {
  assert.equal(L.roadAt(hrs(18, i => ({ air: 45, rain: i === 9 ? .2 : 0 }))), null);
  assert.equal(L.roadAt(hrs(30, i => ({ air: i < 26 ? 48 : 25, rain: i === 5 ? .2 : 0 }))), null);
  assert.equal(L.roadAt(hrs(18, i => ({ air: i < 15 ? 38 : 27, rain: i === 9 ? .1 : 0, pop: 10 }))), null);
});
test('road: a cold surface freezes though the air is above', () => assert.equal(L.roadAt(hrs(14, i => ({ air: 34, ground: i > 11 ? 30 : 33, rain: i === 10 ? .1 : 0 }))).kind, 'ice'));
test('road: morning snow, slippery afternoon, clear after a thaw', () => {
  const f = air => i => ({ air, snow: i >= 6 && i < 10 ? .6 : 0, rain: 0, code: 73 });
  const r = L.roadAt(hrs(15, f(28))); assert.equal(r.kind, 'snow'); assert.equal(r.amount, 2.4); assert.match(L.roadWords(r, () => '9 AM'), /2.4 in of snow fell by about 9 AM/);
  assert.equal(L.roadAt(hrs(30, i => ({ ...f(i < 10 ? 30 : 48)(i) }))), null);
  assert.equal(L.roadAt(hrs(15, i => ({ ...f(25)(i), gust: 35 }))).kind, 'blow');
});
test('road: melt by day, ice by night', () => { const r = L.roadAt(hrs(21, i => ({ air: i < 9 ? 30 : i < 17 ? 38 : 24, snow: i > 2 && i < 6 ? .5 : 0 }))); assert.equal(r.kind, 'ice'); assert.equal(r.why, 'melting snow'); });
test('road: freezing rain is rough, a downpour leaves water', () => { assert.equal(L.roadAt(hrs(12, i => ({ air: 30, rain: i > 8 && i < 11 ? .05 : 0, code: i > 8 && i < 11 ? 66 : 3 }))).level, 2); assert.equal(L.roadAt(hrs(12, i => ({ air: 60, rain: i > 9 ? .5 : 0 }))).kind, 'water'); });
test('road: raises the grade, and forecasts saved before it are not called worse', () => {
  const road = { level: 1, kind: 'ice', why: 'rain', at: 0, amount: 0, low: 28 };
  assert.deepEqual(L.grade(w({ road })), { level: 1, why: 'possible ice on the road' });
  assert.equal(L.trend([w({ road })], [w()]), 0); assert.equal(L.trend([w({ road })], [w({ road: null })]), 1); assert.equal(L.change(w({ road }), w()), ''); assert.equal(L.change(w({ road }), w({ road: null })), 'road risk is new');
});
test('road: crews clear it within the day', () => {
  const f = i => ({ air: 27, snow: i < 4 ? .6 : 0 });
  assert.equal(L.roadAt(hrs(8, f)).level, 1); assert.equal(L.roadAt(hrs(14, f)), null);
  assert.equal(L.roadAt(hrs(14, i => ({ air: i < 3 ? 34 : 27, rain: i < 2 ? .05 : 0 }))).level, 1); assert.equal(L.roadAt(hrs(22, i => ({ air: i < 3 ? 34 : 27, rain: i < 2 ? .05 : 0 }))), null);
});
test('grid of start times', () => {
  const t0 = Date.UTC(2027, 0, 2, 6) / 1000, n = 24 * 7, time = [...Array(n)].map((_, i) => t0 + i * 3600), z = 'America/Chicago'; // from Jan 2, midnight in Chicago
  const snowy = i => i >= 72 && i < 96; // all of Jan 5
  const mk = () => ({ timezone: z, hourly_units: { snowfall: 'inch', visibility: 'ft' }, hourly: { time, temperature_2m: time.map(() => 25), weather_code: time.map((_, i) => snowy(i) ? 75 : 0), snowfall: time.map((_, i) => snowy(i) ? .5 : 0), precipitation: time.map((_, i) => snowy(i) ? .07 : 0), precipitation_probability: time.map((_, i) => snowy(i) ? 90 : 0), wind_gusts_10m: time.map(() => 5), visibility: time.map(() => 50000), is_day: time.map(() => 1) } });
  const r = L.readWeather([mk(), mk()], pts, '2027-01-05T08:30'), g = r.grid;
  assert.deepEqual(g.days, ['2027-01-03', '2027-01-04', '2027-01-05', '2027-01-06', '2027-01-07']); assert.equal(g.min, '30'); assert.equal(g.cells[0].length, 24);
  assert.equal(g.cells[2][8][0], 2); assert.equal(g.cells[2][8][0], L.worst(r.w).level); assert.equal(g.cells[1][8][0], 0); assert.equal(g.cells[1][8][6], 'sun');
  assert.equal(L.shortWhy(g.cells[3][4][1]), 'Slick'); assert.equal(g.cells[3][20][0], 0); assert.equal(L.shortWhy('possible ice on the road'), 'Ice'); assert.equal(L.shortWhy('41 mph gusts'), 'Wind');
  const u = new URL(L.weatherUrl(pts, '2027-01-05T08:30', now)).searchParams; assert.equal(u.get('start_date'), '2027-01-02'); assert.equal(u.get('end_date'), '2027-01-09');
  assert.equal(L.readWeather([mk(), mk()], pts, '2027-01-08T08:00').grid.cells[4][12], null);
});

test('moving one drive moves only what it must', () => {
  const z = 'America/Chicago', H = 3600, D = (day, h, secs = 8 * H, done) => ({ depart: `2027-03-${day}T${h}:00`, zone: z, secs, done });
  const go = (drives, k, day, h) => L.moveDrives(drives, k, `2027-03-${day}T${h}:00`).map(w => w.slice(8, 13)).join(' ');
  const three = [D('05', '09'), D('06', '09'), D('07', '09')], stay = [D('05', '09'), D('06', '09'), D('09', '09')];
  assert.equal(go(three, 0, '06', '11'), '06T11 07T09 08T09'); // first: all
  assert.equal(go(three, 0, '04', '09'), '04T09 05T09 06T09');
  assert.equal(go(three, 1, '07', '09'), '05T09 07T09 08T09'); // later: it and those after
  assert.equal(go(stay, 1, '07', '09'), '05T09 07T09 10T09');  // a stay keeps its length
  assert.equal(go(three, 2, '08', '09'), '05T09 06T09 08T09');
  assert.equal(go(three, 1, '05', '09'), '04T09 05T09 07T09'); // earlier: only those before it, those after stay
  assert.equal(go(three, 2, '06', '09'), '04T09 05T09 06T09'); // a chain
  assert.equal(go(stay, 2, '08', '09'), '05T09 06T09 08T09');  // free days before it: nothing else moves
  assert.equal(go(stay, 2, '07', '09'), '05T09 06T09 07T09');
  assert.equal(go(three, 1, '05', '21'), '04T09 05T21 07T09'); // a day each, even if 2 drives would fit in one
  assert.equal(go(three, 1, '06', '12'), '05T09 06T12 07T09'); // an hour alone moves nothing else
  assert.equal(go([D('05', '09'), D('06', '09', 14 * H), D('07', '09')], 1, '06', '20'), '05T09 06T20 08T09'); // unless it runs into the next
  assert.equal(go([D('05', '09', 8 * H, true), D('06', '09'), D('07', '09')], 1, '07', '09'), '05T09 07T09 08T09'); // done drives stay
  assert.equal(go([D('05', '09', 8 * H, true), D('06', '09'), D('07', '09')], 2, '06', '09'), '05T09 05T09 06T09');
  assert.equal(go([D('05', '08', 3 * H), D('05', '14', 3 * H)], 1, '05', '12'), '05T08 05T12'); // 2 drives on one day may stay so
});
