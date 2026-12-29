// Pure helpers: no DOM, no storage. Tested by tests/lib.test.mjs.
export const HOUR = 3600, DAY = 86400, FORECAST_DAYS = 16, SHIFT = 2;

export function decodePolyline(s) {
  const out = []; let i = 0, lat = 0, lng = 0;
  const next = () => { let r = 0, shift = 0, b; do { b = s.charCodeAt(i++) - 63; r |= (b & 31) << shift; shift += 5; } while (b >= 32); return r & 1 ? ~(r >> 1) : r >> 1; };
  while (i < s.length) { lat += next(); lng += next(); out.push({ lat: lat / 1e5, lng: lng / 1e5 }); }
  return out;
}

export function metersBetween(a, b) {
  const r = Math.PI / 180, dLat = (b.lat - a.lat) * r, dLng = (b.lng - a.lng) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.min(1, Math.sqrt(h)));
}

// Points along the drive, evenly spaced in time (about every 45 minutes).
// steps: [{dist, dur}] so slow city streets and fast highways are timed properly.
// stopMin (gas, food) is spread evenly over the drive.
export function samplePoints(path, steps, dist, dur, stopMin = 0) {
  const n = Math.min(14, Math.max(2, Math.round(dur / (45 * 60))));
  const cum = [0];
  for (let i = 1; i < path.length; i++) cum.push(cum[i - 1] + metersBetween(path[i - 1], path[i]));
  const pathLen = cum.at(-1) || 1;
  const valid = steps.filter(s => s.dist > 0 && s.dur > 0);
  const use = valid.length ? valid : [{ dist, dur }];
  const sumDist = use.reduce((t, s) => t + s.dist, 0), sumDur = use.reduce((t, s) => t + s.dur, 0);
  const distAt = share => { // share of driving time -> share of distance
    let left = share * sumDur, d = 0;
    for (const s of use) { if (left <= s.dur) return (d + s.dist * left / s.dur) / sumDist; left -= s.dur; d += s.dist; }
    return 1;
  };
  const pts = [];
  for (let k = 0, j = 0; k <= n; k++) {
    const share = k / n, dShare = distAt(share), target = dShare * pathLen;
    while (j < cum.length - 2 && cum[j + 1] < target) j++;
    const a = path[j], b = path[Math.min(j + 1, path.length - 1)], seg = (cum[j + 1] ?? cum[j]) - cum[j];
    const f = seg > 0 ? Math.min(1, Math.max(0, (target - cum[j]) / seg)) : 0;
    pts.push({
      lat: +(a.lat + (b.lat - a.lat) * f).toFixed(4), lng: +(a.lng + (b.lng - a.lng) * f).toFixed(4),
      off: Math.round(share * (dur + stopMin * 60)), dist: Math.round(dShare * dist),
    });
  }
  return pts;
}

// "2027-01-05T08:00" on the clock in `tz` -> unix seconds
export function wallToUnix(wall, tz) {
  const want = Date.parse(wall + ':00Z');
  const fmt = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' });
  let t = want;
  for (let i = 0; i < 3; i++) {
    const p = Object.fromEntries(fmt.formatToParts(t).map(x => [x.type, +x.value]));
    const diff = want - Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute);
    if (!diff) break;
    t += diff;
  }
  return t / 1000;
}

export const addDays = (ymd, n) => new Date(Date.parse(ymd + 'T00:00:00Z') + n * DAY * 1000).toISOString().slice(0, 10);
export const lastForecastDay = (now = Date.now()) => addDays(new Date(now).toISOString().slice(0, 10), FORECAST_DAYS - 1);

const VARS = ['temperature_2m', 'precipitation_probability', 'precipitation', 'snowfall', 'weather_code', 'wind_gusts_10m', 'visibility', 'is_day', 'soil_temperature_0cm'];

// null when no part of the drive is inside the forecast range yet
export function weatherUrl(pts, departWall, now = Date.now()) {
  const day = departWall.slice(0, 10), last = lastForecastDay(now), today = new Date(now).toISOString().slice(0, 10);
  if (day > last) return null;
  // SHIFT days each way for the grid of start times, and 1 before that for the road. The service counts places, not days: no extra cost
  let start = addDays(day, -1 - SHIFT), end = addDays(day, Math.ceil(pts.at(-1).off / DAY) + 1 + SHIFT);
  if (start < addDays(today, -1)) start = addDays(today, -1);
  if (end > last) end = last;
  if (end < start) return null;
  const q = new URLSearchParams({
    latitude: pts.map(p => p.lat).join(), longitude: pts.map(p => p.lng).join(), hourly: VARS.join(),
    temperature_unit: 'fahrenheit', wind_speed_unit: 'mph', precipitation_unit: 'inch',
    timeformat: 'unixtime', timezone: 'auto', start_date: start, end_date: end,
  });
  return 'https://api.open-meteo.com/v1/forecast?' + q;
}

// Reads a reply once, then tells the weather along the drive for any start: at(depart unix) -> one entry for each point,
// for the hour you pass it. null = beyond the forecast.
function reader(reply, pts) {
  const list = Array.isArray(reply) ? reply : [reply];
  if (list.length !== pts.length) throw new Error('The forecast service returned an unexpected reply.');
  const seen = list.map(() => []);
  const one = (i, k) => {
    const h = list[i].hourly, units = list[i].hourly_units || {};
    if (h.temperature_2m[k] == null) return null;
    // Go by the units the reply names: inches and miles from here on
    const toInch = units.snowfall === 'cm' ? 1 / 2.54 : 1, toMile = units.visibility === 'ft' ? 1 / 5280 : 1 / 1609.34;
    const g = name => h[name]?.[k] ?? null, from = Math.max(0, k - LOOKBACK);
    return { t: Math.round(g('temperature_2m')), pop: g('precipitation_probability'), rain: g('precipitation') ?? 0, snow: (g('snowfall') ?? 0) * toInch, code: g('weather_code') ?? 3,
      gust: g('wind_gusts_10m') == null ? null : Math.round(g('wind_gusts_10m')), vis: g('visibility') == null ? null : g('visibility') * toMile, day: g('is_day') !== 0,
      road: roadAt(h.time.slice(from, k + 1).map((at, n) => { const v = name => h[name]?.[from + n] ?? null, snow = (v('snowfall') ?? 0) * toInch;
        return { at, air: v('temperature_2m'), ground: v('soil_temperature_0cm'), rain: Math.max(0, (v('precipitation') ?? 0) - snow / 7), snow, code: v('weather_code') ?? 3, pop: v('precipitation_probability'), gust: v('wind_gusts_10m') ?? 0, day: v('is_day') !== 0 }; })) };
  };
  return { zones: list.map(l => l.timezone), at: depart => pts.map((p, i) => {
    const time = list[i].hourly.time, k = Math.round((depart + p.off - time[0]) / HOUR); // hours follow each other with no gap
    return k < 0 || k >= time.length ? null : seen[i][k] ??= one(i, k);
  }) };
}
export function readWeather(reply, pts, departWall) {
  const r = reader(reply, pts), depart = wallToUnix(departWall, r.zones[0]);
  return { depart, zones: r.zones, w: r.at(depart), grid: gridOf(r, departWall) };
}

export const daysBetween = (a, b) => Math.round((Date.parse(b.slice(0, 10)) - Date.parse(a.slice(0, 10))) / 86400e3);
// New starts for all drives when drive k starts at `wall`. drives: [{depart, zone, secs, done}]. Drives that are done never move.
// The first drive to come: every drive moves by the same number of days.
// A later drive, moved later: it and all after it move by the same number of days, so stays between them keep their length.
// Moved earlier: drives before it go back by whole days, but only as far as they must. Those after it stay.
// Must: the drive before would not be finished, or 2 drives that had a day each would share one.
export function moveDrives(drives, k, wall) {
  const by = daysBetween(drives[k].depart, wall), first = k === drives.findIndex(x => !x.done), move = (w, n) => addDays(w.slice(0, 10), n) + w.slice(10);
  const next = drives.map((x, i) => i === k ? wall : x.done || !(first || (by > 0 && i > k)) ? x.depart : move(x.depart, by));
  if (first) return next;
  const unix = i => drives[i].zone ? wallToUnix(next[i], drives[i].zone) : Date.parse(next[i] + 'Z') / 1000, day = w => w.slice(0, 10);
  const clash = i => unix(i) + drives[i].secs > unix(i + 1) || (day(next[i]) >= day(next[i + 1]) && day(drives[i].depart) < day(drives[i + 1].depart)); // i and the one after it
  for (let i = k - 1; i >= 0 && !drives[i].done; i--) for (let n = 0; n < 9 && clash(i); n++) next[i] = move(next[i], -1);
  for (let i = k + 1; i < drives.length; i++) for (let n = 0; n < 9 && clash(i - 1); n++) next[i] = move(next[i], 1);
  return next;
}

// Every start time, SHIFT days each way: {days: ["2027-01-01", ...], min: "00", cells: [[24 for the first day], ...]}
// A cell: null = no forecast for the whole drive, or [level, why, point, how many points have trouble, low °F, high °F, icon]
function gridOf(r, departWall) {
  const days = [...Array(2 * SHIFT + 1)].map((_, d) => addDays(departWall.slice(0, 10), d - SHIFT)), min = departWall.slice(14);
  return { days, min, cells: days.map(day => [...Array(24)].map((_, h) => {
    const w = r.at(wallToUnix(`${day}T${String(h).padStart(2, '0')}:${min}`, r.zones[0])); if (w.some(x => !x)) return null;
    const b = worst(w), temps = w.map(x => x.t), kinds = w.map(kind), common = [...new Set(kinds)].sort((a, b) => kinds.filter(x => x === b).length - kinds.filter(x => x === a).length)[0];
    const x = w[b.i], icon = !b.level ? common : /gusts|blowing/.test(b.why) ? 'wind' : x.road && b.why === ROADS[x.road.kind] ? { ice: 'ice', snow: 'snow', water: 'rain' }[x.road.kind] : /visibility/.test(b.why) ? 'fog' : kind(x);
    return [b.level, b.why, b.i, w.filter(y => grade(y).level).length, Math.min(...temps), Math.max(...temps), icon];
  })) };
}
// One word for a small cell
export const shortWhy = why => !why ? 'OK' : /possible ice/.test(why) ? 'Ice' : /freezing rain/.test(why) ? 'Ice rain' : /left on/.test(why) ? 'Slick' : /blowing/.test(why) ? 'Drifts' : /snow/.test(why) ? 'Snow' : /gusts/.test(why) ? 'Wind' : /thunder/.test(why) ? 'Storms' : /water/.test(why) ? 'Water' : /rain/.test(why) ? 'Rain' : 'Fog';

const ICE = [56, 57, 66, 67], SNOW = [71, 73, 75, 77, 85, 86], STORM = [95, 96, 99], FOG = [45, 48];
export function kind(w) {
  const c = w.code;
  if (ICE.includes(c)) return 'ice';
  if (SNOW.includes(c)) return 'snow';
  if (STORM.includes(c)) return 'storm';
  if (FOG.includes(c)) return 'fog';
  if (c >= 51) return 'rain';
  if (c === 3) return 'cloud';
  if (c === 2) return w.day ? 'partly' : 'partlynight';
  return w.day ? 'sun' : 'moon';
}
export const WORDS = { ice: 'Freezing rain', snow: 'Snow', storm: 'Thunderstorms', fog: 'Fog', rain: 'Rain', cloud: 'Cloudy', partly: 'Partly cloudy', partlynight: 'Partly cloudy', sun: 'Clear', moon: 'Clear' };

// THE ROAD, not the sky: what the weather of the last 12 hours may have left on it when you get there.
// A rough hour by hour account of water, ice and snow on the road. It assumes crews are out: once the snow or
// ice stops falling, what is left fades by half every 3 to 4 hours. It cannot know the real plowing or salt, so it speaks of "possible".
// hours: [{at, air, ground (°F, or null), rain, snow (inches), code, pop, gust (mph), day}], oldest first, the last one is the hour you pass.
// Returns null, or {level, kind: ice|snow|blow|water, why, at (unix time of the last rain or snow), amount (inches), low (°F)}
const LOOKBACK = 12;
export function roadAt(hours) {
  let wet = 0, from = '', ice = 0, iceFrom = '', glaze = false, snow = 0, rainAt = 0, snowAt = 0, fell = 0, low = 99;
  for (const h of hours) {
    if (h.air == null) continue;
    const cold = Math.min(h.air, h.ground ?? h.air), icy = ICE.includes(h.code);
    if (h.pop == null || h.pop >= 30) { // unlikely rain or snow leaves nothing
      if (icy && h.rain > 0) { ice = Math.min(0.3, ice + h.rain); iceFrom = 'freezing rain'; glaze = true; rainAt = h.at; }
      else if (h.rain >= 0.01) { wet = Math.min(0.05, wet + h.rain); from = 'rain'; rainAt = h.at; }
      if (h.snow >= 0.05) { snow += h.snow; fell += h.snow; snowAt = h.at; }
    }
    if (h.air >= 34) {
      const melt = Math.min(snow, 0.04 * (h.air - 32)); snow -= melt;
      if (melt > 0.02) { wet = Math.min(0.05, wet + melt / 7); if (rainAt < h.at - 3 * HOUR) from = 'melting snow'; }
      if (cold > 31.5) ice = Math.max(0, ice - 0.01 * (h.air - 32)); if (!ice) glaze = false;
    }
    if (cold <= 31.5 && h.air <= 36) { if (wet > 0.003) { ice = Math.min(0.3, ice + wet); if (!glaze) iceFrom = from; } wet = 0; }
    else wet = Math.max(0, wet - (h.day ? 0.006 : 0.003)); // it dries
    if (ice) low = Math.min(low, Math.round(cold)); else low = 99;
    snow *= h.snow >= 0.05 ? 0.95 : 0.82; ice *= icy ? 0.96 : 0.82; // plows, salt and traffic, slower to win while it still comes down
    if (snow < 0.1) { snow = 0; if (h.at - snowAt > 6 * HOUR) fell = 0; }
  }
  const last = hours.at(-1), end = last.at, now = Math.round(last.air), found = [];
  if (ice >= 0.004) found.push({ level: glaze && ice >= 0.02 ? 2 : 1, kind: 'ice', why: iceFrom, at: iceFrom === 'melting snow' ? snowAt : rainAt, amount: 0, low });
  if (fell >= 1 && now <= 30 && last.gust >= 30) found.push({ level: last.gust >= 40 ? 2 : 1, kind: 'blow', why: 'snow', at: snowAt, amount: +fell.toFixed(1), low: now });
  if (snow >= 0.3) found.push({ level: snow >= 2 ? 2 : 1, kind: 'snow', why: 'snow', at: snowAt, amount: +fell.toFixed(1), low: now });
  const soak = hours.slice(-3).reduce((t, h) => t + h.rain, 0);
  if (soak >= 1) found.push({ level: 1, kind: 'water', why: 'rain', at: rainAt || end, amount: +soak.toFixed(1), low: now });
  return found.sort((a, b) => b.level - a.level)[0] || null;
}
export const ROADS = { ice: 'possible ice on the road', snow: 'snow left on the road', blow: 'blowing snow', water: 'standing water' };
// In words. clock: unix seconds -> "9 AM"
export function roadWords(r, clock) {
  if (r.kind === 'ice') return r.why === 'freezing rain' ? `Possible ice: freezing rain until about ${clock(r.at)}` : r.why === 'melting snow' ? `Possible ice: melted snow may refreeze (${r.low}°)` : `Possible ice: rain until about ${clock(r.at)}, then freezing (${r.low}°)`;
  if (r.kind === 'blow') return `Blowing snow: ${r.amount} in fell by about ${clock(r.at)}, with strong wind`;
  if (r.kind === 'snow') return `May be slippery: ${r.amount} in of snow fell by about ${clock(r.at)}`;
  return `Possible standing water: ${r.amount} in of rain in 3 hours`;
}

// 0 fine, 1 take care, 2 rough. why = the reason that set the level.
// snow and rain are inches per hour, gust is mph, vis is miles.
export function grade(w) {
  const k = kind(w), r = [];
  const wet = w.pop == null || w.pop >= 30;
  if (k === 'ice') r.push([wet ? 2 : 1, 'freezing rain']);
  if (k === 'snow') r.push([w.snow >= 0.3 && wet ? 2 : 1, w.snow >= 0.3 ? 'heavy snow' : 'snow']);
  if (k === 'storm') r.push([wet ? 2 : 1, 'thunderstorms']);
  if (k === 'fog') r.push([1, 'fog']);
  if (k === 'rain') { if (w.rain >= 0.3) r.push([2, 'heavy rain']); else if (w.t <= 33) r.push([1, 'rain near freezing']); else if (wet && w.rain >= 0.05) r.push([1, 'rain']); }
  if (w.gust >= 50) r.push([2, w.gust + ' mph gusts']); else if (w.gust >= 38) r.push([1, w.gust + ' mph gusts']);
  const m = w.vis;
  if (m != null && m < 0.25) r.push([2, 'very low visibility']); else if (m != null && m < 1 && !r.length) r.push([1, 'low visibility']);
  if (w.road) r.push([w.road.level, ROADS[w.road.kind]]);
  r.sort((a, b) => b[0] - a[0]);
  return r.length ? { level: r[0][0], why: r[0][1] } : { level: 0, why: '' };
}
export function worst(w) {
  let best = null;
  w.forEach((x, i) => { if (!x) return; const g = grade(x); if (!best || g.level > best.level) best = { ...g, i }; });
  return best;
}

// What moved since an earlier check, in words. '' if nothing worth saying.
export function change(now, old) {
  if (!now) return '';
  if (!old) return 'New: now in forecast range';
  const a = kind(old), b = kind(now), out = [], hard = k => ['ice', 'snow', 'storm', 'fog', 'rain'].includes(k);
  if (a !== b && (hard(a) || hard(b))) out.push(`was ${WORDS[a].toLowerCase()}`);
  if (now.pop != null && old.pop != null && Math.abs(now.pop - old.pop) >= 15) out.push(`chance was ${old.pop}%`);
  if (Math.abs(now.t - old.t) >= 6) out.push(`was ${old.t}°`);
  if (now.gust != null && old.gust != null && Math.abs(now.gust - old.gust) >= 12) out.push(`gusts were ${old.gust}`);
  // Forecasts saved before this check existed have no road at all: no news then
  if (old.road !== undefined && now.road && !old.road) out.push('road risk is new'); else if (old.road && !now.road) out.push(`had ${ROADS[old.road.kind]}`);
  return out.join(', ');
}
export function trend(w, old) { // 1 worse, -1 better, 0 same
  const sum = l => l.reduce((t, x) => t + (x ? grade(x).level : 0), 0);
  const both = w.map((x, i) => x && old[i] ? i : -1).filter(i => i >= 0);
  return Math.sign(sum(both.map(i => old[i].road === undefined ? { ...w[i], road: null } : w[i])) - sum(both.map(i => old[i])));
}

// WIDGET CODE. A trip in at most 100 characters, to paste into the Home Screen widget. The widget's parse() is the twin of this.
// "W", then for each drive: 4 characters of start (5 minute steps from 2026), 2 of length, 1 number of points, 5 for each point (0.01 degree). Last: a check.
const ABC = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_', STEP = 300;
const pack = (n, len) => { let s = ''; while (len--) { s = ABC[n % 64] + s; n = Math.floor(n / 64); } return s; };
export function widgetCode(legs) { // legs: [{unix, pts}], in order. The first 5 fit.
  const use = legs.slice(0, 5), room = Math.floor((98 - 7 * use.length) / 5), total = use.reduce((t, l) => t + l.pts.at(-1).off, 0);
  const n = use.map(l => Math.max(2, Math.min(9, Math.floor(room * l.pts.at(-1).off / total))));
  while (n.reduce((a, b) => a + b) > room) n[n.indexOf(Math.max(...n))]--;
  let s = 'W';
  use.forEach((l, i) => {
    s += pack(Math.round((l.unix - Date.UTC(2026, 0, 1) / 1000) / STEP), 4) + pack(Math.max(1, Math.round(l.pts.at(-1).off / STEP)), 2) + pack(n[i], 1);
    for (let k = 0; k < n[i]; k++) { // the saved points are evenly spaced in time, so a point between two is a share of the way
      const x = k * (l.pts.length - 1) / (n[i] - 1), a = l.pts[Math.floor(x)], b = l.pts[Math.ceil(x)], f = x % 1;
      s += pack(Math.round((a.lat + (b.lat - a.lat) * f + 90) * 100) * 36001 + Math.round((a.lng + (b.lng - a.lng) * f + 180) * 100), 5);
    }
  });
  return s + ABC[[...s].reduce((a, c) => (a * 7 + ABC.indexOf(c)) % 61, 0)];
}

// SHARE LINK. Only the plan goes in: names, places, times. It sits after the # of the link, which browsers do not send to any server.
// Kept short, as some messaging apps cut long links: no Google place ids, and a drive that starts where the last one ended leaves its start out.
// "2", then base64 of lines (id, name, then for each drive: minutes from 2026 and stops in base 36, from, to, vias, split by tabs), then a check.
const EPOCH26 = Date.UTC(2026, 0, 1), clean = (x, n = 200) => typeof x === 'string' ? x.replace(/[\x00-\x1f]+/g, ' ').trim().slice(0, n) : '';
const checkOf = s => { const n = [...s].reduce((a, c) => (a * 67 + ABC.indexOf(c) + 1) % 3719, 7); return ABC[Math.floor(n / 61)] + ABC[n % 61]; }; // 2 of them, always letters or digits: apps drop a "-" at the end of a link
const placeOut = (text, pos) => clean(text).replace(/^(.*, [A-Z]{2}( \d{5})?), USA$/, '$1') + (pos ? '\x01' + pack(Math.round((pos.lat + 90) * 1e4), 4) + pack(Math.round((pos.lng + 180) * 1e4), 4) : '');
export function shareCode(t) {
  let last = null;
  const lines = [t.id, clean(t.name, 60), ...t.legs.map(l => {
    const from = placeOut(l.from, l.fromPos), to = placeOut(l.to, l.toPos), same = from === last; last = to;
    return [Math.round((Date.parse(l.depart + ':00Z') - EPOCH26) / 6e4).toString(36), (l.stops || 0).toString(36), same ? '' : from, to, ...(l.vias || []).map(v => placeOut(v.text, v.pos))].join('\t');
  })];
  const s = '2' + btoa(String.fromCharCode(...new TextEncoder().encode(lines.join('\n')))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return s + checkOf(s);
}
const unbase = s => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0)));
// A link comes from someone else: keep only what is well formed. null = not a whole trip
export function readShare(code) {
  try {
    let id, name, legs;
    if (code[0] === '2') {
      if (checkOf(code.slice(0, -2)) !== code.slice(-2)) return null;
      const num = s => [...s].reduce((n, c) => n * 64 + ABC.indexOf(c), 0);
      const place = s => { const [text, p] = s.split('\x01'); return p?.length === 8 ? [text, num(p.slice(0, 4)) / 1e4 - 90, num(p.slice(4)) / 1e4 - 180] : [text]; };
      let lines, last; [id, name, ...lines] = unbase(code.slice(1, -2)).split('\n');
      legs = lines.map(x => { const [at, stops, from, to, ...vias] = x.split('\t'), start = from ? place(from) : last; last = place(to); return [start, last, new Date(EPOCH26 + parseInt(at, 36) * 6e4).toISOString().slice(0, 16), parseInt(stops, 36), vias.map(place)]; });
    } else { let v; [v, id, name, legs] = JSON.parse(unbase(code)); if (v !== 1) return null; } // links from the first version
    if (!/^[a-z0-9]{6,24}$/.test(id) || !Array.isArray(legs)) return null;
    const spot = p => { const o = { text: clean(p?.[0]) }; if (Number.isFinite(p?.[1]) && Number.isFinite(p?.[2]) && Math.abs(p[1]) <= 90 && Math.abs(p[2]) <= 180) o.pos = { lat: +p[1].toFixed(5), lng: +p[2].toFixed(5) }; else if (typeof p?.[1] === 'string') o.id = clean(p[1], 300); return o; };
    const good = legs.slice(0, 14).map((l, i) => { const a = spot(l[0]), b = spot(l[1]); return { id: id + i, from: a.text, fromId: a.id, fromPos: a.pos, to: b.text, toId: b.id, toPos: b.pos, depart: l[2], stops: Math.min(600, Math.max(0, Math.round(+l[3] || 0))), vias: (Array.isArray(l[4]) ? l[4] : []).slice(0, 5).map(spot).filter(v => v.text) }; })
      .filter(l => l.from && l.to && typeof l.depart === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(l.depart) && !isNaN(Date.parse(l.depart)));
    return good.length ? { id, name: clean(name, 60) || good[0].to.split(',')[0], legs: good } : null;
  } catch { return null; }
}
