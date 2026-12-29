import * as L from './lib.js';
import * as Free from './free.js';

/* ---------- storage: this browser only. The Google key is never in the code or in backups. ---------- */
const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { toast('Could not save: this browser is blocking storage or it is full.'); return false; } },
};
let trips = store.get('wa.trips', []);
const save = () => store.set('wa.trips', trips);
const key = () => store.get('wa.key', '');
const service = () => key() ? 'google' : 'free'; // no key: free OpenStreetMap services. A key: Google
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

/* ---------- small helpers ---------- */
const $ = (s, r = document) => r.querySelector(s), view = $('#view');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
let toastT; function toast(m) { const t = $('#toast'); t.textContent = m; t.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => t.hidden = true, 6000); }
const short = a => String(a).split(',')[0].trim();
const miles = m => Math.round(m / 1609.34) + ' mi';
const span = s => { const m = Math.round(s / 60); return m < 60 ? m + ' min' : Math.floor(m / 60) + ' h ' + (m % 60 ? m % 60 + ' min' : ''); };
const localYmd = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const dayName = ymd => new Date(ymd + 'T12:00').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
const clock = wall => new Date(wall).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
const at = (unix, tz, o) => new Date(unix * 1000).toLocaleString('en-US', { timeZone: tz, ...o });
const legEnd = l => Date.parse(l.depart) / 1000 + (l.route ? l.route.pts.at(-1).off : 6 * L.HOUR);
const over = l => legEnd(l) + 6 * L.HOUR < Date.now() / 1000;
const lastSnap = l => l.snaps?.at(-1);
const olderSnap = l => { const s = lastSnap(l); return s && l.snaps.findLast(x => x.day < s.day); };
const LEVEL = ['No trouble expected', 'Take care', 'Rough'];

const S = 'fill="none" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"';
const CLOUD = y => `<path d="M7 ${y}a4 4 0 0 1 .5-8 5.5 5.5 0 0 1 10.4 1.4A3.4 3.4 0 0 1 17.5 ${y}z" fill="#8d9a9f"/>`;
const drops = (c, d) => `<path d="${d}" stroke="${c}" ${S}/>`;
const ICONS = {
  sun: `<circle cx="12" cy="12" r="5" fill="#f5b400"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.4 1.4M17.6 17.6 19 19M19 5l-1.4 1.4M6.4 17.6 5 19" stroke="#f5b400" ${S}/>`,
  moon: `<path d="M19 14.5A8 8 0 0 1 9.5 5a8 8 0 1 0 9.500 9.500z" fill="#7d8fd6"/>`,
  cloud: CLOUD(18), partly: `<circle cx="16" cy="8" r="4.500" fill="#f5b400"/>` + CLOUD(19), partlynight: `<circle cx="16" cy="8" r="4.500" fill="#7d8fd6"/>` + CLOUD(19),
  rain: CLOUD(14) + drops('#1f7fc4', 'M8 17l-1 4M12.500 17l-1 4M17 17l-1 4'),
  snow: CLOUD(14) + drops('#4aa8dc', 'M8 17.500v0M12 17.500v0M16 17.500v0M10 21v0M14 21v0').replace('stroke-width="2"', 'stroke-width="3"'),
  ice: CLOUD(14) + drops('#b03fc0', 'M8 17v4M12 17v4M16 17v4'),
  storm: CLOUD(14) + `<path d="M13 13l-4 5h3l-1 4 4-5h-3z" fill="#f5b400"/>`,
  wind: drops('#5f8fa8', 'M3 9h11a3 3 0 1 0-3-3M3 13h15a3 3 0 1 1-3 3M3 17h7'),
  fog: CLOUD(13) + drops('#8d9a9f', 'M5 17h14M7 21h10'),
};
const icon = k => `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[k]}</svg>`;

/* ---------- Google: route, place names, suggestions ---------- */
async function google(url, mask, body) {
  let r;
  try {
    r = await fetch(url, { method: body ? 'POST' : 'GET', headers: { 'X-Goog-Api-Key': key(), 'X-Goog-FieldMask': mask, ...(body && { 'Content-Type': 'application/json' }) }, body: body && JSON.stringify(body) });
  } catch { throw new Error('Could not reach Google. Check your connection.'); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    const e = new Error(r.status === 429 ? 'Your Google key has hit its limit for now. Try again tomorrow.' : `Google refused the request (${r.status}): ${j.error?.message || 'no reason given'} To use the free map instead, remove the key in Settings.`);
    e.status = r.status; throw e;
  }
  return j;
}

// One route, from Google or the free service, in one shape. src says whose it is: Google's may only be shown on Google's map.
async function findRoute(leg) {
  const src = service(), none = () => new Error(`No driving route found from ${short(leg.from)} to ${short(leg.to)}. Check ${leg.vias?.length ? 'the addresses and via points' : 'both addresses'}.`);
  const r = await (src === 'google' ? googleRoute : freeRoute)(leg);
  if (!r?.poly) throw none();
  return { at: Date.now(), src, dist: Math.round(r.dist), dur: Math.round(r.dur), poly: r.poly, pts: L.samplePoints(L.decodePolyline(r.poly), r.steps, r.dist, r.dur, leg.stops || 0) };
}
async function googleRoute(leg) {
  const place = (text, id, pos) => id ? { placeId: id } : pos ? { location: { latLng: { latitude: pos.lat, longitude: pos.lng } } } : { address: text };
  const j = await google('https://routes.googleapis.com/directions/v2:computeRoutes',
    'routes.distanceMeters,routes.duration,routes.polyline.encodedPolyline,routes.legs.steps.distanceMeters,routes.legs.steps.staticDuration',
    { origin: place(leg.from, leg.fromId, leg.fromPos), destination: place(leg.to, leg.toId, leg.toPos), travelMode: 'DRIVE', routingPreference: 'TRAFFIC_UNAWARE',
      ...(leg.vias?.length && { intermediates: leg.vias.map(v => ({ ...place(v.text, v.id, v.pos), via: true })) }) }); // pass through, no stop: still one drive
  const r = j.routes?.[0], sec = s => parseFloat(s) || 0; leg.found = '';
  return r?.polyline && { dist: r.distanceMeters || 0, dur: sec(r.duration), poly: r.polyline.encodedPolyline, steps: (r.legs || []).flatMap(l => l.steps || []).map(s => ({ dist: s.distanceMeters || 0, dur: sec(s.staticDuration) })) };
}
async function freeRoute(leg) {
  const guessed = [];
  const locate = async (text, pos, near) => { // text that was not picked from the list: take the best match, and say which
    if (pos) return pos;
    const hit = await Free.find(text, near);
    if (!hit) throw new Error(`Could not find "${text}". Try the town, or pick a suggestion as you type.`);
    if (hit.text.toLowerCase() !== text.toLowerCase()) guessed.push(`${short(text)}: ${hit.text}`);
    return hit.pos;
  };
  const from = await locate(leg.from, leg.fromPos), stops = [from];
  for (const v of leg.vias || []) stops.push(await locate(v.text, v.pos, from));
  stops.push(await locate(leg.to, leg.toPos, from));
  leg.found = guessed.join('. ');
  return Free.route(stops);
}

async function googleTown(p) {
  const pick = (parts, t, f) => parts.find(c => c.types?.includes(t))?.[f];
  const name = (results, long, sh) => {
    for (const t of ['locality', 'postal_town', 'administrative_area_level_3', 'administrative_area_level_2'])
      for (const x of results) { const parts = x.addressComponents || x.address_components || [], town = pick(parts, t, long); if (town) return [town, pick(parts, 'administrative_area_level_1', sh)].filter(Boolean).join(', '); }
  };
  try {
    return name((await google(`https://geocode.googleapis.com/v4/geocode/location/${p.lat},${p.lng}`, 'results.addressComponents')).results || [], 'longText', 'shortText');
  } catch {
    try { const { Geocoder } = await (await maps()).importLibrary('geocoding'); return name((await new Geocoder().geocode({ location: { lat: p.lat, lng: p.lng } })).results, 'long_name', 'short_name'); } catch { return; }
  }
}
// Names are a nicety: without them a row says how far along you are.
async function nameTowns(leg) {
  const r = leg.route; if (!r || r.named) return;
  const between = r.pts.slice(1, -1).filter(p => !p.name);
  if (r.src === 'free') { try { for (const p of between) { const n = await Free.townAt(p); if (n) p.name = n; } } catch { return; } } // the rest at the next check
  else await Promise.all(between.map(async p => { const n = await googleTown(p); if (n) p.name = n; }));
  r.named = true;
}

let mapsReady;
function maps() {
  return mapsReady ??= new Promise((ok, no) => {
    window.gm_authFailure = () => { mapProblem = 'Google did not accept this key for maps. Check it in Settings, or remove it to use the free map.'; const m = $('#map'); if (m) m.innerHTML = `<p class="err">${mapProblem}</p>`; };
    window.waMaps = () => ok(google_());
    const s = document.createElement('script');
    s.src = 'https://maps.googleapis.com/maps/api/js?' + new URLSearchParams({ key: key(), v: 'weekly', loading: 'async', callback: 'waMaps' });
    s.onerror = () => { mapsReady = null; no(new Error('Could not load Google Maps. Check your connection.')); };
    document.head.append(s);
  });
}
const google_ = () => window.google.maps;
let mapProblem = '';

let suggestOff = false, token;
async function googleSuggest(text) {
  const P = await (await maps()).importLibrary('places');
  token ??= new P.AutocompleteSessionToken();
  const { suggestions } = await P.AutocompleteSuggestion.fetchAutocompleteSuggestions({ input: text, sessionToken: token });
  return suggestions.map(s => s.placePrediction).filter(Boolean).slice(0, 5).map(p => ({ text: p.text.toString(), id: p.placeId }));
}
// onPick gets {text, id} from Google, {text, pos} from the free search, or {} once the text is typed over
function suggest(input, near, onPick) {
  const box = document.createElement('ul'); box.hidden = true; input.after(box);
  let timer, turn = 0;
  const close = () => { box.hidden = true; box.replaceChildren(); };
  input.addEventListener('input', () => {
    onPick({}); clearTimeout(timer); const my = ++turn, text = input.value.trim(), g = service() === 'google';
    if ((g && suggestOff) || text.length < 3) return close();
    timer = setTimeout(async () => {
      try {
        const list = await (g ? googleSuggest(text) : Free.suggest(text, near()));
        if (my !== turn) return;
        box.replaceChildren(...list.map(p => {
          const li = document.createElement('li'), b = document.createElement('button');
          b.type = 'button'; b.textContent = p.text;
          b.addEventListener('click', () => { input.value = p.text; onPick(p); token = null; turn++; close(); });
          li.append(b); return li;
        }));
        box.hidden = !list.length;
      } catch { if (g) suggestOff = true; close(); } // typing a full address still works
    }, g ? 300 : 450);
  });
  input.addEventListener('keydown', e => { if (e.key === 'Escape') close(); });
  input.parentElement.addEventListener('focusout', e => { if (!input.parentElement.contains(e.relatedTarget)) setTimeout(close, 250); });
}

/* ---------- checking a trip ---------- */
const otherService = l => (l.route.src || 'google') !== service();
async function checkLeg(leg) {
  if (over(leg)) return;
  let routeProblem;
  if (!leg.route || otherService(leg) || Date.now() - leg.route.at > 28 * 864e5) { // look the route up again monthly, or when the service changed
    try {
      const fresh = await findRoute(leg), was = leg.route?.pts;
      if (was && !(was.length === fresh.pts.length && was.every((p, i) => L.metersBetween(p, fresh.pts[i]) < 25000))) leg.snaps = []; // other places: no fair comparison
      leg.route = fresh;
    } catch (e) { if (!leg.route) throw e; routeProblem = e; } // the old route still tells the weather
  }
  const url = L.weatherUrl(leg.route.pts, leg.depart);
  leg.checked = Date.now();
  if (url) {
    let r; try { r = await fetch(url); } catch { throw new Error('Could not reach the forecast service. Showing the last saved forecast.'); }
    const j = await r.json().catch(() => null);
    if (!r.ok || !j) throw new Error(r.status === 429 ? 'The free forecast service is over its limit. Try again later.' : `Forecast failed: ${j?.reason || r.status}`);
    const { depart, zones, w, grid } = L.readWeather(j, leg.route.pts, leg.depart);
    leg.unix = depart; leg.zones = zones; leg.grid = grid;
    if (w.some(Boolean)) {
      const day = localYmd(); // one snapshot a day: a later check the same day replaces it
      leg.snaps = [...(leg.snaps || []).filter(s => s.day !== day), { day, at: Date.now(), w }].slice(-21);
    }
  }
  else if (!leg.unix) { // too early for a forecast: still learn the time zones, for the clock times and the widget code
    try {
      const p = leg.route.pts, z = await (await fetch('https://api.open-meteo.com/v1/forecast?' + new URLSearchParams({ latitude: p.map(x => x.lat).join(), longitude: p.map(x => x.lng).join(), daily: 'weather_code', forecast_days: 1, timezone: 'auto' }))).json();
      if (Array.isArray(z) && z.length === p.length) { leg.zones = z.map(x => x.timezone); leg.unix = L.wallToUnix(leg.depart, leg.zones[0]); }
    } catch { /* tried again at the next check */ }
  }
  if (routeProblem) throw routeProblem;
}
const running = new Map();
function checkTrip(trip, force) {
  if (running.has(trip)) return running.get(trip);
  const due = trip.legs.filter(l => !over(l) && (force || !l.checked || (l.route && otherService(l)) || (lastSnap(l) && !l.grid) || Date.now() - l.checked > 36e5));
  if (!due.length) return Promise.resolve();
  const p = (async () => {
    trip.error = '';
    for (const l of due) try { await checkLeg(l); } catch (e) { l.checked = 0; trip.error = e.message; }
    if (trips.includes(trip)) save();
    Promise.all(due.map(nameTowns)).then(() => { // names can take a while: the forecast does not wait for them
      if (!trips.includes(trip)) return;
      save(); if (location.hash === '#trip-' + trip.id && $('#legs') && !running.has(trip)) fillTrip(trip); else if (location.hash === '#trips' || !location.hash) showTrips();
    });
  })().finally(() => running.delete(trip));
  running.set(trip, p); return p;
}

/* ---------- pages ---------- */
const spotWords = (l, i) => { const p = l.route.pts[i]; return i === 0 ? 'at the start' : i === l.route.pts.length - 1 ? 'on arrival' : /^(Near| ?\d)/.test(p.name || '') ? p.name.replace(/^Near/, 'near') : p.name ? 'near ' + p.name : miles(p.dist) + ' along'; };
function legVerdict(l) {
  if (over(l)) return { level: -1, text: 'This drive is over' };
  const s = lastSnap(l);
  if (!s) return l.depart.slice(0, 10) > L.lastForecastDay() ? { level: -1, text: `Too early: first forecast ${dayName(L.addDays(l.depart.slice(0, 10), 1 - L.FORECAST_DAYS))}` } : { level: -1, text: 'Not checked yet' };
  const b = L.worst(s.w);
  const where = spotWords(l, b.i);
  const gaps = s.w.some(x => !x) ? ' (end of the drive is past the forecast range)' : '';
  return { level: b.level, text: (b.level ? `${LEVEL[b.level]}: ${b.why} ${where}` : LEVEL[0]) + gaps };
}
const dot = l => `<span class="dot ${l >= 0 ? 'l' + l : ''}"></span>`;
const tripStart = t => t.legs.map(l => l.depart).sort()[0];
const tripOver = t => t.legs.every(over);

function showTrips() {
  const sorted = [...trips].sort((a, b) => tripOver(a) - tripOver(b) || (tripStart(a) < tripStart(b) ? -1 : 1));
  const card = t => {
    const start = tripStart(t).slice(0, 10), days = Math.round((Date.parse(start) - Date.parse(localYmd())) / 864e5);
    const vs = t.legs.filter(l => !over(l)).map(legVerdict), v = vs.reduce((a, b) => b.level > a.level ? b : a, vs[0] || { level: -1, text: 'Trip over' });
    const moves = t.legs.filter(l => !over(l) && olderSnap(l)).map(l => L.trend(lastSnap(l).w, olderSnap(l).w));
    const tr = moves.some(x => x > 0) ? 'Worse than the last check' : moves.some(x => x < 0) ? 'Better than the last check' : '';
    const count = tripOver(t) ? '<span class="count">Done</span>' : days > 0 ? `<span class="count">${days}<small>day${days > 1 ? 's' : ''}</small></span>` : `<span class="count"><small>${days === 0 ? 'Today' : 'On trip'}</small></span>`;
    return `<a class="card" href="#trip-${esc(t.id)}">${count}<b>${esc(t.name)}</b><span class="soft small">${dayName(start)}${t.legs.length > 1 ? `, ${t.legs.length} drives` : ''}${tr ? `. ${tr}` : ''}</span><span class="state small">${dot(v.level)}<span>${esc(v.text)}</span></span></a>`;
  };
  view.innerHTML = `<h1>Your trips</h1>${sorted.length ? sorted.map(card).join('') : '<p class="empty">Plan a drive to see the forecast for each stretch at the hour you\'ll be there. Saved trips are checked again each time you open the app.</p>'}<div class="row"><a class="btn main" href="#new">Plan a trip</a><a class="btn" href="#open">Open a shared link</a></div>`;
}

function showTrip(t) {
  view.innerHTML = `<div class="split"><div id="map"><p class="soft">Loading map</p></div><div><h1>${esc(t.name)}</h1><p id="status" class="soft small"></p><div id="undo"></div><div id="legs"></div><div class="row"><button id="again" class="main">Check forecast now</button><button id="share">Share trip</button><button id="wid">Copy for widget</button><a class="btn" href="#edit-${esc(t.id)}">Edit trip</a><button id="del" class="danger">Delete</button></div><p class="soft small">Drive times are without traffic. Forecasts more than a week out often change. Check road conditions before you leave. A shared link holds this trip's addresses and times, so send it only to people you trust with them.</p></div></div>`;
  fillTrip(t); drawMap(t);
  $('#again').onclick = () => refresh(t, true);
  $('#share').onclick = async () => {
    const url = location.origin + location.pathname + '#share-' + L.shareCode(t);
    if (navigator.share) try { return await navigator.share({ url }); } catch (e) { if (e.name === 'AbortError') return; }
    try { await navigator.clipboard.writeText(url); toast('Link copied. Paste it in a message to a friend.'); } catch { toast(url); }
  };
  $('#wid').onclick = async () => {
    const legs = t.legs.filter(l => !over(l));
    if (!legs.length) return toast('This trip is over.');
    if (legs.some(l => !l.route || !l.unix)) return toast('Check the forecast first, then copy the code.');
    const code = L.widgetCode(legs.map(l => ({ unix: l.unix, pts: l.route.pts })));
    try { await navigator.clipboard.writeText(code); toast(`Copied. Hold the widget, tap Edit Widget and paste it into Text.${legs.length > 5 ? ' It holds the next 5 drives.' : ''}`); }
    catch { toast('Copy this code: ' + code); }
  };
  $('#del').onclick = e => {
    if (e.target.dataset.sure) { trips = trips.filter(x => x !== t); save(); location.hash = '#trips'; return; }
    e.target.dataset.sure = 1; e.target.textContent = 'Tap again to delete';
    setTimeout(() => { delete e.target.dataset.sure; e.target.textContent = 'Delete'; }, 4000);
  };
  refresh(t);
}
async function refresh(t, force) {
  const p = checkTrip(t, force), here = () => location.hash === '#trip-' + t.id && $('#status');
  if (running.has(t) && here()) { $('#status').textContent = 'Checking the route and forecast'; $('#again').disabled = true; }
  await p;
  if (here()) { $('#again').disabled = false; fillTrip(t); drawMap(t); }
}

// "9 AM", or "Fri 9 AM" when that was another day than the one you pass on
const roadClock = (tz, pass) => t => at(t, tz, { hour: 'numeric', ...(at(t, tz, { day: 'numeric' }) !== at(pass, tz, { day: 'numeric' }) && { weekday: 'short' }) });
// One line for each stretch with the same trouble left on the road
function advisories(l) {
  const s = lastSnap(l), pts = l.route?.pts, out = []; if (!s || !l.zones || over(l)) return '';
  const where = i => i === 0 ? short(l.from) : i === pts.length - 1 ? short(l.to) : (pts[i].name || miles(pts[i].dist) + ' along').replace(/, [A-Z]{2}$/, '');
  s.w.forEach((w, i) => { const r = w?.road, p = out.at(-1); if (!r) return; if (p && p.kind === r.kind && p.end === i - 1) { p.end = i; p.level = Math.max(p.level, r.level); } else out.push({ kind: r.kind, level: r.level, start: i, end: i }); });
  if (!out.length) return '';
  const hour = i => at(Math.round((l.unix + pts[i].off) / 3600) * 3600, l.zones[i], { hour: 'numeric' });
  return `<div class="advice"><b>Road advisory</b><ul>${out.map(a => `<li>${dot(a.level)}<span>${esc(L.ROADS[a.kind][0].toUpperCase() + L.ROADS[a.kind].slice(1))}: ${esc(where(a.start))}${a.end > a.start && where(a.end) !== where(a.start) ? ' to ' + esc(where(a.end)) : ''}, ${hour(a.start)}${hour(a.end) !== hour(a.start) ? ' to ' + hour(a.end) : ''}</span></li>`).join('')}</ul><p class="small">From the weather in the 12 hours before you get there, assuming normal plowing and salting. Check local road reports.</p></div>`;
}
// GRID OF START TIMES, like the date grid of a flight search. All of it was worked out from the last forecast: looking costs no request.
// Two views. Whole trip: a square is the worst of all drives, and the hour is when the trip starts. One drive: only that drive, and its own hour.
// Whole trip or the first drive: a new day moves every drive. A later drive: see moveDrives in lib.js.
let gridOpen = null, picked = null, everyHour = false, undo = null; // gridOpen: 'trip' or a drive's id. picked: "day,hour". undo: {trip, legs, label}
const gridDrives = t => t.legs.filter(l => !over(l) && l.grid && l.zones && l.route);
const gridLeg = t => { const can = gridDrives(t); return gridOpen === 'trip' ? can[0] : can.find(x => x.id === gridOpen); }; // the drive that the hours are for
const wallOf = (l, d, h) => `${l.grid.days[d]}T${String(h).padStart(2, '0')}:${l.grid.min}`;
const cellWords = (l, c) => c[0] ? `${LEVEL[c[0]]}: ${c[1]} ${spotWords(l, c[2])}` : LEVEL[0];
const daysMoved = by => `${Math.abs(by)} day${Math.abs(by) > 1 ? 's' : ''} ${by < 0 ? 'earlier' : 'later'}`;
// The trip with day column d, and hour h for drive l: the new starts, how many days each drive moves, its cell, and the reason if it cannot be
function plan(t, l, d, h) {
  const now = Date.now() / 1000, k = t.legs.indexOf(l);
  const next = L.moveDrives(t.legs.map(x => ({ depart: x.depart, zone: x.zones?.[0], secs: x.route ? x.route.pts.at(-1).off : 0, done: over(x) })), k, wallOf(l, d, h));
  const by = next.map((w, i) => L.daysBetween(t.legs[i].depart, w));
  const cells = t.legs.map((x, i) => over(x) ? null : x.grid?.cells[x.grid.days.indexOf(next[i].slice(0, 10))]?.[+next[i].slice(11, 13)] ?? null);
  const span = t.legs.map((x, i) => { const a = x.zones ? L.wallToUnix(next[i], x.zones[0]) : Date.parse(next[i]) / 1000; return [a, a + (x.route ? x.route.pts.at(-1).off : 0)]; });
  const changed = next.map((n, i) => n !== t.legs[i].depart), late = span.findIndex((s, i) => changed[i] && s[0] < now), clash = span.findIndex((s, i) => i && changed.some(Boolean) && span[i - 1][1] > s[0]);
  return { by, next, cells, span, changed, no: late >= 0 ? late === k ? 'Already past' : `Drive ${late + 1} would have to start in the past` : clash > 0 ? `Drive ${clash} would not be finished before drive ${clash + 1} starts` : '' };
}
// What a switch does, in words: for the button, and for the note after it
function moveWords(t, l, p) {
  const k = t.legs.indexOf(l), live = t.legs.filter(x => !over(x)).length, n = p.changed.filter(Boolean).length;
  if (live < 2 || (n === 1 && !p.by[k])) return null;
  if (n === 1) return ['this drive', daysMoved(p.by[k])];
  return new Set(p.by.filter((_, i) => p.changed[i])).size > 1 ? [`${n} drives`, ''] : [n === live ? 'whole trip' : `${n} drives`, daysMoved(p.by[k])];
}
function gridPanel(t) {
  const live = t.legs.filter(l => !over(l)), can = gridDrives(t); if (!can.length) return '';
  const l = gridLeg(t), whole = gridOpen === 'trip', toggle = `<button class="when-btn" data-grid="${l ? '' : 'trip'}" aria-expanded="${!!l}">${l ? 'Close start times' : 'Compare start times'}</button>`;
  if (!l) return toggle;
  const many = live.length > 1, today = localYmd(), mine = +l.depart.slice(11, 13), days = l.grid.days.map((day, d) => ({ day, d })).filter(x => x.day >= today || x.day === l.depart.slice(0, 10));
  const hours = [...Array(24).keys()].filter(h => everyHour || h === mine || (h >= 4 && h <= 22 && (h - mine) % 2 === 0));
  // How rough a whole start is: the worst level first, then how much of the trip has trouble
  const rough = p => { let level = 0, bad = 0, all = 0; p.cells.forEach((c, i) => { if (c && (whole || t.legs[i] === l)) { level = Math.max(level, c[0]); bad += c[3]; all += t.legs[i].route.pts.length; } }); return { level, share: all ? bad / all : 0 }; };
  let best = null, here = null;
  const cell = (d, h) => {
    const p = plan(t, l, d, h), wall = p.next[t.legs.indexOf(l)], cur = wall === l.depart, id = d + ',' + h, name = `${dayName(wall.slice(0, 10))}, ${clock(wall)}`, own = p.cells[t.legs.indexOf(l)];
    if (!own || (p.no && !cur)) return `<td><span class="gone" role="img" aria-label="${esc(name)}: ${own ? esc(p.no) : 'no forecast yet'}">${own ? '–' : '?'}</span></td>`;
    const q = rough(p), score = q.level * 10 + q.share, far = Math.abs(p.by[t.legs.indexOf(l)]) * 24 + Math.abs(h - mine);
    if (cur) here = score; if (!best || score < best.score - 0.001 || (score < best.score + 0.001 && far < best.far)) best = { score, far, id, name };
    const i = !whole ? t.legs.indexOf(l) : p.cells.reduce((a, c, i) => c && (a < 0 || c[0] > p.cells[a][0]) ? i : a, -1), c = p.cells[i][0] ? p.cells[i] : own;
    return `<td><button class="g${c[0]}${cur ? ' cur' : ''}" data-pick="${id}" aria-pressed="${picked === id}" aria-label="${esc(name)}: ${esc(cellWords(c === own ? l : t.legs[i], c))}${cur ? '. Your start now' : ''}">${icon(c[6])}<span>${L.shortWhy(c[1])}</span><i><b style="width:${Math.round(q.share * 100)}%"></b></i></button></td>`;
  };
  const head = days.map(x => { const dt = new Date(x.day + 'T12:00'); return `<th scope="col">${dt.toLocaleDateString('en-US', { weekday: 'short' })}<small>${dt.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}</small></th>`; }).join('');
  const table = `<table class="grid"><thead><tr><td></td>${head}</tr></thead><tbody>${hours.map(h => `<tr><th scope="row">${clock(`2027-01-01T${String(h).padStart(2, '0')}:${l.grid.min}`).replace(':00', '')}</th>${days.map(x => cell(x.d, h)).join('')}</tr>`).join('')}</tbody></table>`;
  const tip = best && here != null ? best.score < here - 0.001 ? `<p class="small">Smoothest ${!many ? 'start here' : whole ? 'start for the whole trip' : 'start for this drive'}: <button class="link" data-pick="${best.id}">${esc(best.name)}</button></p>` : `<p class="small">Your start now is as smooth as any here${many ? whole ? ' for the whole trip' : ' for this drive' : ''}.</p>` : '';
  const tabs = many ? `<div class="tabs" role="group" aria-label="What the grid shows"><button data-hours-of="trip" aria-pressed="${whole}">Whole trip</button>${can.map(x => `<button data-hours-of="${esc(x.id)}" aria-pressed="${!whole && x === l}">${new Date(x.depart).toLocaleDateString('en-US', { weekday: 'short' })}: ${esc(short(x.from))} to ${esc(short(x.to))}</button>`).join('')}</div>` : '';
  const about = !many ? 'Each square shows the roughest weather or road for that start.' : whole ? 'Each square shows the worst of <b>all drives</b> if the trip starts then. Every drive moves to its new day; later drives keep their start time.' : `Each square shows <b>only ${esc(short(l.from))} to ${esc(short(l.to))}</b> for that start. ${l === live[0] ? 'Another day moves the whole trip.' : `A later day moves this drive${l === live.at(-1) ? ' only' : ' and those after it'}. An earlier day also moves drives before it, but only if they would overlap.`}`;
  return `${toggle}<div class="gridbox">${tabs}<p class="small soft">${about} The bar shows how much of the way has trouble. Your start now is outlined.</p>${whole && live.some(x => !x.grid) ? '<p class="small">Drives past the forecast range are not counted yet.</p>' : ''}${tip}${picked ? choice(t, l) : '<p><b>Tap a square to see more or switch.</b></p>'}${table}<button data-hours="1">${everyHour ? 'Show fewer hours' : 'Show every hour'}</button></div>`;
}
function choice(t, l) {
  const [d, h] = picked.split(',').map(Number), p = plan(t, l, d, h), k = t.legs.indexOf(l), wall = p.next[k];
  const drives = t.legs.map((x, i) => { if (over(x)) return ''; const c = p.cells[i], w = p.next[i];
    const tag = t.legs.filter(x => !over(x)).length > 1 && p.changed.some(Boolean) ? ` <span class="moves${p.changed[i] ? ' on' : ''}">${p.by[i] ? daysMoved(p.by[i]) : p.changed[i] ? 'New time' : 'Stays'}</span>` : '', line = `${dayName(w.slice(0, 10))}, ${clock(w)}`, arrive = x.zones && x.route ? `Arrive ${at(p.span[i][1], x.zones.at(-1), { weekday: 'short', hour: 'numeric', minute: '2-digit' })}. ` : '';
    return `<li>${dot(c ? c[0] : -1)}<span><b>${esc(short(x.from))} to ${esc(short(x.to))}</b>${tag}<br>${line}. ${arrive}<br>${c ? `${esc(cellWords(x, c))}. ${c[3] ? `Trouble at ${c[3]} of ${x.route.pts.length} stops. ` : ''}${c[4]}° to ${c[5]}°.` : p.changed[i] && x.grid ? 'The forecast loads when you switch.' : 'No forecast yet.'}</span></li>`; }).join(''), m = moveWords(t, l, p);
  const act = wall === l.depart ? '<p class="small"><b>This is your start now.</b></p>' : p.no ? `<p class="small">${p.no}.</p>` : `<div class="row"><button class="main" data-use="1">${m ? `Move ${m.join(' ').trim()}` : 'Use this start'}</button></div>`;
  return `<div class="advice" id="choice"><ul>${drives}</ul>${act}</div>`;
}
// Move to another start. The route stays: it is not looked up again
async function useStart(t, l) {
  const [d, h] = picked.split(',').map(Number), p = plan(t, l, d, h); if (p.no) return;
  undo = { trip: t, legs: t.legs, label: `${dayName(l.depart.slice(0, 10))}, ${clock(l.depart)}` };
  const m = moveWords(t, l, p), text = m ? `${m[0][0].toUpperCase() + m[0].slice(1)} moved${m[1] ? ' ' + m[1] : ''}.` : 'Start changed.';
  t.legs = t.legs.map((x, i) => p.next[i] === x.depart ? x : { ...structuredClone(x), depart: p.next[i], snaps: [], checked: 0, grid: null, unix: x.zones ? L.wallToUnix(p.next[i], x.zones[0]) : null });
  gridOpen = picked = null; save(); fillTrip(t); toast(text + ' If you use the widget, copy a new code for it.');
  await running.get(t); refresh(t);
}
function fillTrip(t) {
  const checks = t.legs.map(l => l.checked).filter(Boolean);
  $('#status').innerHTML = t.error ? `<span class="err">${esc(t.error)}</span>` : checks.length ? 'Checked ' + new Date(Math.max(...checks)).toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit' }) : '';
  $('#undo').innerHTML = undo?.trip === t ? `<button>Undo: back to ${esc(undo.label)}</button>` : '';
  $('#undo').onclick = async e => { if (!e.target.closest('button')) return; t.legs = undo.legs; undo = null; $('#toast').hidden = true; save(); fillTrip(t); await running.get(t); refresh(t); };
  $('#legs').innerHTML = gridPanel(t) + t.legs.map((l, n) => {
    const v = legVerdict(l), s = lastSnap(l), old = olderSnap(l), r = l.route;
    const rows = r ? r.pts.map((p, i) => {
      const w = s?.w[i], tz = l.zones?.[i], u = l.unix + p.off, prev = i && l.zones?.[i - 1] !== tz;
      const when = tz ? `${at(u, tz, { hour: 'numeric', minute: '2-digit' })}<small>${at(u, tz, { weekday: 'short' })}${prev ? ' ' + at(u, tz, { timeZoneName: 'short' }).split(' ').pop() : ''}</small>` : `+${span(p.off)}`;
      const where = i === 0 ? short(l.from) : i === r.pts.length - 1 ? short(l.to) : p.name || miles(p.dist) + ' along';
      if (!w) return `<li><button data-leg="${n}" data-i="${i}"><span class="when">${when}</span><span></span><span class="where">${esc(where)}<span class="what">${s ? 'Past the forecast range' : 'No forecast yet'}</span></span><span></span></button></li>`;
      const g = L.grade(w), k = L.kind(w), c = old ? L.change(w, old.w[i]) : '';
      const bits = [L.WORDS[k] + (w.pop != null && (w.pop >= 10 || ['rain', 'snow', 'ice', 'storm'].includes(k)) ? ` ${w.pop}%` : ''), k === 'snow' && w.snow >= 0.05 && `${w.snow.toFixed(1)} in/h`, w.gust >= 25 && `gusts ${w.gust} mph`, w.vis != null && w.vis < 2 && `visibility ${w.vis.toFixed(1)} mi`].filter(Boolean).join(', ');
      const road = w.road && tz ? `<span class="road r${w.road.level}">${esc(L.roadWords(w.road, roadClock(tz, u)))}</span>` : '';
      return `<li><button data-leg="${n}" data-i="${i}"><span class="when">${when}</span>${icon(k)}<span class="where">${g.level ? `<span class="dot lv l${g.level}" role="img" aria-label="${LEVEL[g.level]}"></span>` : ''}${esc(where)}<span class="what">${bits}</span>${road}${c ? `<span class="chg">${esc(c)}</span>` : ''}</span><span class="temp">${w.t}°</span></button></li>`;
    }).join('') : '';
    const hist = l.snaps?.length > 1 ? `<h3 class="small">How this forecast has moved</h3><div class="hist">${l.snaps.map(x => { const b = L.worst(x.w); return `<div><b>${dot(b.level)}${dayName(x.day)}</b>${b.level ? esc(b.why) : 'no trouble'}</div>`; }).join('')}</div>` : '';
    return `<section><h2>${esc(short(l.from))} to ${esc(short(l.to))}</h2><div class="leghead"><span>${dayName(l.depart.slice(0, 10))}, ${clock(l.depart)}</span>${r ? `<span>${miles(r.dist)}</span><span>${span(r.dur)}${l.stops ? ` + ${span(l.stops * 60)} of stops` : ''}</span>` : ''}${l.vias?.length ? `<span>Via ${esc(l.vias.map(v => short(v.text)).join(', '))}</span>` : ''}${over(l) ? '' : `<a href="#edit-${esc(t.id)}" data-via="${n}">Change route</a>`}</div><div class="verdict">${dot(v.level)}<span>${esc(v.text)}</span></div>${advisories(l)}${l.found ? `<p class="soft small">Best match for ${esc(l.found)}</p>` : ''}${hist}<ul class="pts">${rows}</ul></section>`;
  }).join('');
  $('#legs').onclick = e => { const c = e.target.closest('a[data-via]'); if (c) { openVia = +c.dataset.via; return; }
    const g = e.target.closest('[data-grid],[data-pick],[data-hours],[data-hours-of],[data-use]');
    if (g) {
      const s = g.dataset;
      if (s.use) return useStart(t, gridLeg(t));
      if (s.grid != null) { gridOpen = s.grid || null; picked = null; } else if (s.hoursOf) { gridOpen = s.hoursOf; picked = null; } else if (s.pick) picked = s.pick; else everyHour = !everyHour;
      fillTrip(t);
      if (s.pick) $('#choice')?.scrollIntoView({ block: 'nearest' });
      $(s.pick ? `.grid [data-pick="${s.pick}"]` : s.grid != null ? '[data-grid]' : s.hoursOf ? `[data-hours-of="${s.hoursOf}"]` : '[data-hours]')?.focus({ preventScroll: true });
      return;
    }
    const b = e.target.closest('button[data-i]'); if (b && map) { map.focus(t.legs[b.dataset.leg].route.pts[b.dataset.i]); if (innerWidth < 900) scrollTo({ top: 0, behavior: matchMedia('(prefers-reduced-motion:reduce)').matches ? 'auto' : 'smooth' }); } };
}

let map, drawTurn = 0; // map: {focus(point), remove()}
const dropMap = () => { map?.remove(); map = null; };
async function drawMap(t) {
  const el = $('#map'), my = ++drawTurn, wanted = () => my === drawTurn && el.isConnected && !mapProblem;
  const say = m => { dropMap(); el.innerHTML = `<p class="soft">${esc(m)}</p>`; };
  const legs = t.legs.filter(l => l.route && !otherService(l));
  if (mapProblem) return say(mapProblem);
  if (!legs.length) return say(t.error ? 'The map shows once the route is found.' : tripOver(t) ? 'This trip is over.' : 'Finding your route');
  const lines = [], pins = [], colors = ['#1f7fc4', '#f5b400', '#d3222a'];
  for (const l of legs) {
    const path = L.decodePolyline(l.route.poly), s = lastSnap(l), pts = l.route.pts;
    // Colour each part of the road by the nearest forecast point
    let from = 0, j = 0; const near = path.map(p => { while (j < pts.length - 1 && L.metersBetween(p, pts[j + 1]) < L.metersBetween(p, pts[j])) j++; return j; });
    for (let i = 1; i <= path.length; i++) if (i === path.length || near[i] !== near[from]) {
      const w = s?.w[near[from]], part = path.slice(from, i + 1); if (part.length > 1) lines.push({ path: part, color: w ? colors[L.grade(w).level] : '#9aa5a1' }); from = i;
    }
    pts.forEach((p, i) => {
      const w = s?.w[i], end = i === 0 || i === pts.length - 1; if (!w && !end) return;
      const d = document.createElement('div'), lv = w ? L.grade(w).level : 0;
      d.className = 'pin ' + (w ? 'p' + lv : 'pn'); d.innerHTML = w ? icon(L.kind(w)) + w.t + '°' : i ? 'End' : 'Start';
      d.title = p.name || short(i === 0 ? l.from : i === pts.length - 1 ? l.to : '');
      pins.push({ lat: p.lat, lng: p.lng, el: d, rank: lv * 10 + (end ? 5 : 0), keep: end || lv > 0 });
    });
  }
  try {
    const old = map, made = await (service() === 'google' ? drawGoogle : Free.draw)(el, lines, pins, wanted);
    if (!made) return;
    if (!wanted()) return made.remove();
    if (old === map) old?.remove();
    map = made;
  } catch (e) { if (my === drawTurn && el.isConnected) say(e.message); }
}
async function drawGoogle(el, lines, pins, wanted) {
  const g = await maps(), [{ Map: GMap, Polyline }, { AdvancedMarkerElement }, { LatLngBounds }] = await Promise.all([g.importLibrary('maps'), g.importLibrary('marker'), g.importLibrary('core')]);
  if (!wanted()) return null;
  el.replaceChildren();
  const m = new GMap(el, { center: lines[0].path[0], zoom: 6, mapId: 'DEMO_MAP_ID', colorScheme: 'FOLLOW_SYSTEM', streetViewControl: false, mapTypeControl: false, fullscreenControl: false, gestureHandling: 'cooperative' });
  const box = new LatLngBounds();
  for (const l of lines) {
    l.path.forEach(p => box.extend(p));
    new Polyline({ map: m, path: l.path, strokeColor: '#16302a', strokeWeight: 9, strokeOpacity: .9 });
    new Polyline({ map: m, path: l.path, strokeColor: l.color, strokeWeight: 5, strokeOpacity: 1, zIndex: 2 });
  }
  for (const p of pins) new AdvancedMarkerElement({ map: m, position: { lat: p.lat, lng: p.lng }, content: p.el, zIndex: p.rank, title: p.el.title, collisionBehavior: p.keep ? 'REQUIRED' : 'OPTIONAL_AND_HIDES_LOWER_PRIORITY' });
  m.fitBounds(box, 36);
  return { focus: p => { m.panTo({ lat: p.lat, lng: p.lng }); if (m.getZoom() < 9) m.setZoom(9); }, remove() {} };
}

// A link from a friend: save the trip and show it. If a different version is already here, ask.
function receive(code) {
  const t = L.readShare(code), go = id => location.replace('#trip-' + id);
  if (!t) { toast('This link was cut off on its way to you, so the trip is missing. Ask your friend to send it another way, such as email.'); return location.replace('#trips'); }
  const mine = trips.find(x => x.id === t.id);
  if (mine && L.shareCode(mine) === L.shareCode(t)) return go(t.id);
  if (!mine) { trips.push(t); if (save()) toast('Saved to your trips.'); return go(t.id); }
  view.innerHTML = `<h1>${esc(t.name)}</h1><p>You already have this trip, and the link has different places or times.</p><div class="row"><button id="take" class="main">Update my trip</button><a class="btn" href="#trip-${esc(t.id)}">Keep mine</a></div>`;
  $('#take').onclick = () => { trips = trips.map(x => x === mine ? t : x); if (save()) go(t.id); };
}
// The Home Screen app cannot be opened by a link, so a link can be pasted in
function showOpen() {
  view.innerHTML = `<form class="trip"><h1>Open a shared link</h1><label for="link">Paste the link your friend sent</label><input id="link" required autocomplete="off" autocapitalize="off" spellcheck="false" inputmode="url"><div class="row"><button class="main">Save trip</button><a class="btn" href="#trips">Cancel</a></div></form>`;
  $('form').onsubmit = e => { e.preventDefault(); receive($('#link').value.replace(/\s+/g, '').match(/#share-([\w-]+)/)?.[1] || ''); };
}

const MAX_VIAS = 5;
let openVia = null; // set by "Change route" on the trip page: the drive that gets a new via field
const viaText = l => (l.vias || []).map(v => v.text).join('|');
function showEditor(t) {
  const tomorrow = L.addDays(localYmd(), 1) + 'T08:00';
  const draft = t ? structuredClone(t) : { id: uid(), name: '', legs: [{ id: uid(), from: '', to: '', depart: tomorrow, stops: 0 }] };
  const read = () => { draft.name = $('#name').value; draft.legs.forEach((l, i) => { l.from = $('#from' + i).value.trim(); l.to = $('#to' + i).value.trim(); (l.vias || []).forEach((v, k) => v.text = $(`#via${i}-${k}`).value.trim()); l.depart = $('#depart' + i).value; l.stops = Math.min(600, Math.max(0, Math.round(+$('#stops' + i).value || 0))); }); };
  const paint = () => {
    view.innerHTML = `<form class="trip"><h1>${t ? 'Edit trip' : 'Plan a trip'}</h1><label for="name">Trip name (optional)</label><input id="name" maxlength="60" autocomplete="off" value="${esc(draft.name)}">
    ${draft.legs.map((l, i) => `<fieldset><legend>${draft.legs.length > 1 ? 'Drive ' + (i + 1) : 'The drive'}${draft.legs.length > 1 ? `<button type="button" class="danger" data-rm="${i}">Remove</button>` : ''}</legend>
      <label for="from${i}">From</label><div class="ac"><input id="from${i}" required maxlength="200" autocomplete="off" placeholder="Address or city" value="${esc(l.from)}"></div>
      ${(l.vias || []).map((v, k) => `<label for="via${i}-${k}">Via</label><div class="viarow"><div class="ac"><input id="via${i}-${k}" maxlength="200" autocomplete="off" placeholder="Town or place to drive through" value="${esc(v.text)}"></div><button type="button" class="danger" data-rmvia="${i}-${k}" aria-label="Remove via ${k + 1}">Remove</button></div>`).join('')}
      ${(l.vias || []).length < MAX_VIAS ? `<button type="button" class="addvia" data-addvia="${i}">${l.vias?.length ? 'Add another via' : 'Add a via'}</button>` : ''}
      <label for="to${i}">To</label><div class="ac"><input id="to${i}" required maxlength="200" autocomplete="off" placeholder="Address or city" value="${esc(l.to)}"></div>
      <div class="two"><div><label for="depart${i}">Leave at (local time there)</label><input id="depart${i}" type="datetime-local" required value="${esc(l.depart)}"></div><div><label for="stops${i}">Stops (minutes)</label><input id="stops${i}" type="number" inputmode="numeric" min="0" max="600" value="${l.stops || 0}"></div></div></fieldset>`).join('')}
    <div class="row"><button type="button" id="add">Add another day</button></div><div class="row"><button class="main">Save and check weather</button><a class="btn" href="${t ? '#trip-' + esc(t.id) : '#trips'}">Cancel</a></div></form>`;
    draft.legs.forEach((l, i) => { const near = () => l.fromPos; suggest($('#from' + i), () => null, p => { l.fromId = p.id; l.fromPos = p.pos; }); suggest($('#to' + i), near, p => { l.toId = p.id; l.toPos = p.pos; }); (l.vias || []).forEach((v, k) => suggest($(`#via${i}-${k}`), near, p => { v.id = p.id; v.pos = p.pos; })); });
    const addVia = i => { const l = draft.legs[i]; (l.vias ??= []).push({ text: '', id: '' }); paint(); $(`#via${i}-${l.vias.length - 1}`).focus(); };
    view.querySelectorAll('[data-addvia]').forEach(b => b.onclick = () => { read(); addVia(+b.dataset.addvia); });
    view.querySelectorAll('[data-rmvia]').forEach(b => b.onclick = () => { read(); const [i, k] = b.dataset.rmvia.split('-'); draft.legs[i].vias.splice(k, 1); paint(); });
    if (openVia != null) { const i = openVia; openVia = null; if (draft.legs[i] && (draft.legs[i].vias || []).length < MAX_VIAS) addVia(i); }
    $('#add').onclick = () => { read(); const p = draft.legs.at(-1), d = p.depart || tomorrow; draft.legs.push({ id: uid(), from: p.to, fromId: p.toId, fromPos: p.toPos, to: '', depart: L.addDays(d.slice(0, 10), 1) + d.slice(10), stops: 0 }); paint(); $('#to' + (draft.legs.length - 1)).focus(); };
    view.querySelectorAll('[data-rm]').forEach(b => b.onclick = () => { read(); draft.legs.splice(b.dataset.rm, 1); paint(); });
    $('form').onsubmit = e => {
      e.preventDefault(); read();
      draft.legs.sort((a, b) => a.depart < b.depart ? -1 : 1);
      for (const l of draft.legs) l.vias = (l.vias || []).filter(v => v.text);
      for (const l of draft.legs) { // a changed drive starts its forecast history again
        const o = t?.legs.find(x => x.id === l.id), moved = !o || o.from !== l.from || o.to !== l.to || o.stops !== l.stops || viaText(o) !== viaText(l);
        if (moved) { l.route = null; l.found = ''; }
        if (moved || o.depart !== l.depart) { l.snaps = []; l.checked = 0; l.unix = l.zones = l.grid = null; }
      }
      draft.name = draft.name.trim() || (draft.legs.length > 1 ? `${short(draft.legs[0].from)} to ${short(draft.legs.at(-1).to)}` : short(draft.legs[0].to));
      if (t) trips = trips.map(x => x === t ? draft : x); else trips.push(draft);
      if (save()) location.hash = '#trip-' + draft.id;
    };
  };
  paint();
}

function showSettings() {
  const has = !!key();
  view.innerHTML = `<div class="setup"><h1>Settings</h1><h2>Maps and routes</h2><p>${has ? '<b>Using Google Maps</b> with the key saved on this device.' : '<b>Using the free map.</b> It needs no key and no account.'}</p><p>${has ? 'Remove the key to go back to the free map.' : 'With your own Google Maps key, the app uses Google\'s map, routes and address suggestions. Those are better at finding exact street addresses.'} The key stays in this browser and is sent only to Google. Saved trips get a new route when you switch.</p>
  <form id="kf"><label for="gkey">${has ? 'Replace the Google key' : 'Google Maps key (optional)'}</label><input id="gkey" type="password" autocomplete="off" autocapitalize="off" spellcheck="false" required><div class="row"><button class="main">${has ? 'Save key' : 'Save key and use Google'}</button>${has ? '<button type="button" id="rm" class="danger">Remove key</button>' : ''}</div></form>
  <details><summary>How to get a Google key</summary><ol><li>Open <a href="https://console.cloud.google.com/google/maps-apis/credentials" target="_blank" rel="noopener">Google Maps credentials</a>, make a project and turn on billing.</li><li>Turn on these APIs: Maps JavaScript, Places (New), Routes and Geocoding.</li><li>Create an API key and open it.</li><li>Under Application restrictions choose Websites and add <b>${esc(location.origin)}/*</b></li><li>Under API restrictions, allow only those four.</li><li>Paste the key above.</li></ol></details>
  <h2>Back up your trips</h2><p>Trips live only in this browser. A backup holds your trips and their forecast history, never your key.</p><div class="row"><button id="out">Export trips</button><button id="in">Import trips</button><input id="file" type="file" accept=".json,application/json" hidden></div>
  <h2>What the colors mean</h2><ul class="plain" style="list-style:none;padding:0"><li class="state">${dot(0)}<span>No trouble expected.</span></li><li class="state">${dot(1)}<span>Take care: snow, fog, steady rain, rain near freezing, gusts of 38 mph or more, or a road that may still be icy, snowy or flooded from earlier weather.</span></li><li class="state">${dot(2)}<span>Rough: likely freezing rain or thunderstorms, heavy snow or rain, gusts of 50 mph or more, or visibility under a quarter mile.</span></li></ul>
  <p class="soft small">These are this app's own rules of thumb, not official warnings. Weather data by <a href="https://open-meteo.com/" target="_blank" rel="noopener">Open-Meteo.com</a>.</p>
  <p class="soft small">The free map uses <a href="https://openfreemap.org/" target="_blank" rel="noopener">OpenFreeMap</a>, routes from <a href="https://routing.openstreetmap.de/about.html" target="_blank" rel="noopener">OSRM by FOSSGIS</a> and address search by <a href="https://photon.komoot.io/" target="_blank" rel="noopener">Photon</a>, with <a href="https://nominatim.org/" target="_blank" rel="noopener">Nominatim</a> and Open-Meteo as backups, all with data &copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap contributors</a>. These services see the places you look up. They are shared and run for free, so please go easy on them.</p></div>`;
  $('#kf').onsubmit = e => { e.preventDefault(); if (store.set('wa.key', $('#gkey').value.trim())) { trips.forEach(t => t.error = ''); location.hash = '#trips'; location.reload(); } };
  if (has) $('#rm').onclick = () => { localStorage.removeItem('wa.key'); location.reload(); };
  $('#out').onclick = async () => {
    const f = new File([JSON.stringify({ app: 'WeatherAlong', v: 1, trips }, null, 1)], `weatheralong-${localYmd()}.json`, { type: 'application/json' });
    if (navigator.canShare?.({ files: [f] })) try { return await navigator.share({ files: [f] }); } catch (e) { if (e.name === 'AbortError') return; }
    const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(f), download: f.name }); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 6e4);
  };
  $('#in').onclick = () => $('#file').click();
  $('#file').onchange = async e => {
    try {
      const j = JSON.parse(await e.target.files[0].text()), str = x => String(x ?? '').slice(0, 200);
      if (j.app !== 'WeatherAlong' || !Array.isArray(j.trips)) throw 0;
      // Take only the plan itself from a file, then look everything up fresh, unless the saved results are well formed
      const good = j.trips.map(t => ({ id: /^[a-z0-9]+$/.test(t.id) ? t.id : uid(), name: str(t.name), legs: t.legs.filter(l => /^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(l.depart)).map(l => ({ id: str(l.id), from: str(l.from), fromId: str(l.fromId), to: str(l.to), toId: str(l.toId), fromPos: posOf(l.fromPos), toPos: posOf(l.toPos), vias: (Array.isArray(l.vias) ? l.vias : []).slice(0, MAX_VIAS).map(v => ({ text: str(v?.text), id: str(v?.id), pos: posOf(v?.pos) })).filter(v => v.text), depart: l.depart, stops: +l.stops || 0, ...history(l) })) })).filter(t => t.legs.length);
      const ids = new Set(good.map(t => t.id)); trips = [...trips.filter(t => !ids.has(t.id)), ...good];
      if (save()) { toast(`Imported ${good.length} trip${good.length === 1 ? '' : 's'}.`); location.hash = '#trips'; }
    } catch { toast('That file is not a WeatherAlong backup.'); }
  };
}
const posOf = p => p && Number.isFinite(p.lat) && Number.isFinite(p.lng) ? { lat: p.lat, lng: p.lng } : undefined;
function history(l) {
  const n = x => typeof x === 'number' && isFinite(x), r = l.route;
  if (!r || typeof r.poly !== 'string' || !Array.isArray(r.pts) || r.pts.length < 2 || ![r.at, r.dist, r.dur].every(n) || !r.pts.every(p => [p.lat, p.lng, p.off, p.dist].every(n))) return {};
  const okW = w => w === null || (w && [w.t, w.rain, w.snow, w.code].every(n) && [w.pop, w.gust, w.vis].every(x => x === null || n(x)) && (w.road == null || (L.ROADS[w.road.kind] && [w.road.level, w.road.at, w.road.amount, w.road.low].every(n) && [1, 2].includes(w.road.level))));
  const snaps = (Array.isArray(l.snaps) ? l.snaps : []).filter(s => /^\d{4}-\d\d-\d\d$/.test(s.day) && Array.isArray(s.w) && s.w.length === r.pts.length && s.w.every(okW) && s.w.some(Boolean)).slice(-21);
  const zone = z => { try { new Intl.DateTimeFormat('en', { timeZone: z }); return typeof z === 'string'; } catch { return false; } };
  const timed = n(l.unix) && Array.isArray(l.zones) && l.zones.length === r.pts.length && l.zones.every(zone);
  return { route: r, snaps, ...(timed && { unix: l.unix, zones: l.zones }) };
}

/* ---------- navigation ---------- */
function show() {
  drawTurn++; dropMap(); gridOpen = picked = undo = null;
  const h = location.hash.slice(1), find = p => h.startsWith(p) && trips.find(t => t.id === h.slice(p.length));
  let t;
  if (h === 'settings') showSettings();
  else if (h.startsWith('share')) receive(h.slice(6));
  else if (h === 'open') showOpen();
  else if (h === 'new') showEditor();
  else if (t = find('edit-')) showEditor(t);
  else if (t = find('trip-')) showTrip(t);
  else { showTrips(); checkAll(); }
  scrollTo(0, 0);
}
async function checkAll() {
  await Promise.all(trips.map(t => checkTrip(t)));
  if (!location.hash || location.hash === '#trips') showTrips();
}
addEventListener('hashchange', show);
document.addEventListener('visibilitychange', () => { // reopened from the background: check again if an hour old
  if (document.hidden) return;
  const t = trips.find(x => location.hash === '#trip-' + x.id);
  if (t) refresh(t); else if (!location.hash || location.hash === '#trips') checkAll();
});
addEventListener('storage', e => { if (e.key === 'wa.trips') { trips = store.get('wa.trips', []); if (!/^#(new|edit-|settings|open|share-)/.test(location.hash)) show(); } });
navigator.storage?.persist?.().catch(() => {});
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
show();
