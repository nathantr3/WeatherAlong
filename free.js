// The free services, used when no Google key is saved. No account or key needed, all built on OpenStreetMap.
//   Map: OpenFreeMap, drawn by MapLibre. Routes: OSRM, run by FOSSGIS. Places: Photon, run by komoot.
//   When Photon is down: suggestions from Open-Meteo's city search, whole addresses from Nominatim (which forbids search as you type),
//   then from the city search, and town names from the list in cities.js.
// They are shared public servers: at most 1 route and 1 Nominatim lookup a second, places asked for one after another, names looked up once per route.
import { nearCity } from './cities.js';
const STATES = Object.fromEntries('Alabama AL|Alaska AK|Arizona AZ|Arkansas AR|California CA|Colorado CO|Connecticut CT|Delaware DE|District of Columbia DC|Florida FL|Georgia GA|Hawaii HI|Idaho ID|Illinois IL|Indiana IN|Iowa IA|Kansas KS|Kentucky KY|Louisiana LA|Maine ME|Maryland MD|Massachusetts MA|Michigan MI|Minnesota MN|Mississippi MS|Missouri MO|Montana MT|Nebraska NE|Nevada NV|New Hampshire NH|New Jersey NJ|New Mexico NM|New York NY|North Carolina NC|North Dakota ND|Ohio OH|Oklahoma OK|Oregon OR|Pennsylvania PA|Rhode Island RI|South Carolina SC|South Dakota SD|Tennessee TN|Texas TX|Utah UT|Vermont VT|Virginia VA|Washington WA|West Virginia WV|Wisconsin WI|Wyoming WY'.split('|').map(s => [s.slice(0, -3), s.slice(-2)]));
const LIBRARY = 'https://cdn.jsdelivr.net/npm/maplibre-gl@5.24.0/dist/maplibre-gl';

// "1600 Main Street, Omaha, NE" from one Photon result
export function label(p) {
  const us = p.countrycode === 'US', street = p.street && [p.housenumber, p.street].filter(Boolean).join(' ');
  const parts = [p.name, street, p.city || (p.type === 'house' || p.type === 'street' ? p.county : ''), us ? STATES[p.state] || p.state : p.state, us ? '' : p.country];
  return parts.filter((x, i) => x && parts.indexOf(x) === i).join(', ');
}

async function get(url, who) {
  let r; try { r = await fetch(url, { signal: AbortSignal.timeout?.(12000) }); } catch { throw new Error(`Could not reach the free ${who} service. Check your connection, or try again in a few minutes.`); }
  const j = await r.json().catch(() => null);
  if (r.status === 429) throw new Error(`The free ${who} service is busy. Try again in a few minutes.`);
  if (!j || r.status >= 500) throw new Error(`The free ${who} service is having trouble (${r.status}). Try again later.`);
  return j;
}

const wait = ms => new Promise(r => setTimeout(r, ms));
// One at a time, with a pause after each
const queue = pause => { let last = Promise.resolve(); return job => { const mine = last.then(job); last = mine.catch(() => {}).then(() => wait(pause)); return mine; }; };
// OSRM plans at 80% of the speed limit, too slow for highways: Colorado Springs to Omaha came out at 10 h 22 min, Google says 8 h 39 min.
const PACE = 0.85;
const routes = queue(1100), nominatim = queue(1100);

let photonDown = 0; // after a failure, go straight to the backup for 5 minutes
async function photon(path, query, backup) {
  if (Date.now() - photonDown > 3e5) try { return await get(`https://photon.komoot.io/${path}?` + new URLSearchParams(query), 'address search'); } catch { photonDown = Date.now(); }
  return backup();
}
const spot = (lat, lng) => ({ lat: +(+lat).toFixed(5), lng: +(+lng).toFixed(5) });
const askNominatim = (path, query) => nominatim(() => get(`https://nominatim.openstreetmap.org/${path}?` + new URLSearchParams({ format: 'jsonv2', addressdetails: 1, 'accept-language': 'en', ...query }), 'address search'));
// Nominatim's address in Photon's words
export const fromNominatim = x => { const a = x.address || {}, city = a.city || a.town || a.village || a.hamlet; return { name: x.name && x.name !== a.road ? x.name : '', housenumber: a.house_number, street: a.road, city: city || a.county, state: a.state, country: a.country, countrycode: a.country_code?.toUpperCase() }; };

const unique = list => { const seen = new Set(); return list.filter(x => x.text && !seen.has(x.text) && seen.add(x.text)); };
const fromPhoton = j => unique((j.features || []).map(f => ({ text: label(f.properties || {}), pos: spot(f.geometry.coordinates[1], f.geometry.coordinates[0]) })));
const ask = (text, near, limit) => ({ q: text, limit, lang: 'en', ...(near && { lat: near.lat, lon: near.lng }) });

const cities = async (name, count) => unique(((await get('https://geocoding-api.open-meteo.com/v1/search?' + new URLSearchParams({ name, count, language: 'en' }), 'address search')).results || [])
  .map(c => ({ text: label({ name: c.name, state: c.admin1, country: c.country, countrycode: c.country_code }), pos: spot(c.latitude, c.longitude) })));

// Suggestions while typing. near: {lat, lng}, to prefer places close to it
export const suggest = (text, near) => photon('api/', ask(text, near, 5), async () => ({ list: await cities(text.split(',')[0], 5) })).then(j => j.list || fromPhoton(j));

// Of these cities, the one in the state or country that the text names. "Omaha, NE" -> Omaha, NE
export function rightCity(text, list) {
  const words = text.split(',').map(x => x.trim().toLowerCase().replace(/\s+\d{5}$/, '')).filter(x => x && !/^(usa?|united states)$/.test(x)), want = words.length > 1 && words.at(-1);
  const full = Object.fromEntries(Object.entries(STATES).map(([k, v]) => [k.toLowerCase(), v.toLowerCase()]));
  return want ? list.find(c => c.text.toLowerCase().split(', ').slice(1).includes(full[want] || want)) : list[0];
}
// The best match for a whole address
export const find = (text, near) => photon('api/', ask(text, near, 1), async () => {
  try { return { list: (await askNominatim('search', { q: text, limit: 1 })).map(x => ({ text: label(fromNominatim(x)), pos: spot(x.lat, x.lon) })) }; }
  catch (e) { // only the city, which the page then says: for a street address, the part after it
    const parts = text.split(',').map(x => x.trim()), street = /^\d/.test(parts[0]) && parts.length > 1, hit = rightCity((street ? parts.slice(1) : parts).join(', '), await cities(parts[street ? 1 : 0], 10));
    if (!hit) throw e;
    return { list: [hit] };
  }
}).then(j => (j.list || fromPhoton(j))[0]);

export async function townAt(p) {
  const j = await photon('reverse', { lat: p.lat, lon: p.lng, limit: 1, layer: 'city', radius: 40, lang: 'en' }, () => ({ near: nearCity(p) }));
  if ('near' in j) return j.near;
  const q = j.features?.[0]?.properties;
  return q ? [q.name, q.countrycode === 'US' ? STATES[q.state] : q.state].filter(Boolean).join(', ') : nearCity(p);
}

// stops: [{lat, lng}] from start to end, by way of the ones between
export function route(stops) {
  const go = () => get(`https://routing.openstreetmap.de/routed-car/route/v1/driving/${stops.map(p => p.lng + ',' + p.lat).join(';')}?overview=simplified&geometries=polyline&steps=true`, 'route');
  return routes(go).then(j => {
    const r = j.code === 'Ok' && j.routes?.[0]; if (!r) return null;
    return { dist: r.distance, dur: r.duration * PACE, poly: r.geometry, steps: r.legs.flatMap(l => l.steps || []).map(s => ({ dist: s.distance, dur: s.duration * PACE })) };
  });
}

let lib;
const library = () => lib ??= new Promise((ok, no) => {
  const css = Object.assign(document.createElement('link'), { rel: 'stylesheet', href: LIBRARY + '.css' }), js = Object.assign(document.createElement('script'), { src: LIBRARY + '.js' });
  js.onload = () => ok(window.maplibregl); js.onerror = () => { lib = null; js.remove(); no(new Error('Could not load the map. Check your connection.')); };
  document.head.append(css, js);
});

// lines: [{path: [{lat, lng}], color}], pins: [{lat, lng, el, rank}]. Returns {focus(p), remove()}
export async function draw(el, lines, pins, stillWanted) {
  const G = await library(); if (!stillWanted()) return null;
  const host = document.createElement('div'); host.style.cssText = 'position:absolute;inset:0'; el.replaceChildren(host);
  const box = new G.LngLatBounds(), xy = p => [p.lng, p.lat];
  lines.forEach(l => l.path.forEach(p => box.extend(xy(p))));
  let map;
  try { map = new G.Map({ container: host, style: 'https://tiles.openfreemap.org/styles/' + (matchMedia('(prefers-color-scheme:dark)').matches ? 'fiord' : 'liberty'), bounds: box, fitBoundsOptions: { padding: 40 }, cooperativeGestures: true, dragRotate: false, pitchWithRotate: false,
    attributionControl: { compact: true, customAttribution: '<a href="https://routing.openstreetmap.de/about.html" target="_blank" rel="noopener">Routes: OSRM, FOSSGIS</a>' } }); }
  catch { throw new Error('This browser cannot draw the map.'); }
  map.touchZoomRotate.disableRotation();
  map.addControl(new G.NavigationControl({ showCompass: false }));
  map.on('load', () => {
    map.addSource('way', { type: 'geojson', data: { type: 'FeatureCollection', features: lines.map(l => ({ type: 'Feature', properties: { color: l.color }, geometry: { type: 'LineString', coordinates: l.path.map(xy) } })) } });
    const layout = { 'line-cap': 'round', 'line-join': 'round' };
    map.addLayer({ id: 'edge', type: 'line', source: 'way', layout, paint: { 'line-color': '#16302a', 'line-width': 9 } });
    map.addLayer({ id: 'way', type: 'line', source: 'way', layout, paint: { 'line-color': ['get', 'color'], 'line-width': 5 } });
  });
  for (const p of pins) { p.el.style.zIndex = p.rank; new G.Marker({ element: p.el, anchor: 'bottom' }).setLngLat(xy(p)).addTo(map); }
  // Where pins overlap, the one that matters most stays
  const thin = () => { const kept = []; for (const p of [...pins].sort((a, b) => b.rank - a.rank)) { const q = map.project(xy(p)), hit = kept.some(k => Math.abs(k.x - q.x) < 62 && Math.abs(k.y - q.y) < 30); p.el.style.visibility = hit ? 'hidden' : 'visible'; if (!hit) kept.push(q); } };
  map.on('zoom', thin); map.on('resize', thin); thin();
  return { focus: p => map.easeTo({ center: xy(p), zoom: Math.max(9, map.getZoom()) }), remove: () => map.remove() };
}
