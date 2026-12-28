// The free services, used when no Google key is saved. No account or key needed, all built on OpenStreetMap.
//   Map: OpenFreeMap, drawn by MapLibre. Routes: OSRM, run by FOSSGIS. Places: Photon, run by komoot.
// They are shared public servers: at most 1 route a second, places asked for one after another, names looked up once per route.
const STATES = Object.fromEntries('Alabama AL|Alaska AK|Arizona AZ|Arkansas AR|California CA|Colorado CO|Connecticut CT|Delaware DE|District of Columbia DC|Florida FL|Georgia GA|Hawaii HI|Idaho ID|Illinois IL|Indiana IN|Iowa IA|Kansas KS|Kentucky KY|Louisiana LA|Maine ME|Maryland MD|Massachusetts MA|Michigan MI|Minnesota MN|Mississippi MS|Missouri MO|Montana MT|Nebraska NE|Nevada NV|New Hampshire NH|New Jersey NJ|New Mexico NM|New York NY|North Carolina NC|North Dakota ND|Ohio OH|Oklahoma OK|Oregon OR|Pennsylvania PA|Rhode Island RI|South Carolina SC|South Dakota SD|Tennessee TN|Texas TX|Utah UT|Vermont VT|Virginia VA|Washington WA|West Virginia WV|Wisconsin WI|Wyoming WY'.split('|').map(s => [s.slice(0, -3), s.slice(-2)]));
const LIBRARY = 'https://cdn.jsdelivr.net/npm/maplibre-gl@5.24.0/dist/maplibre-gl';

// "1600 Main Street, Omaha, NE" from one Photon result
export function label(p) {
  const us = p.countrycode === 'US', street = p.street && [p.housenumber, p.street].filter(Boolean).join(' ');
  const parts = [p.name, street, p.city || (p.type === 'house' || p.type === 'street' ? p.county : ''), us ? STATES[p.state] || p.state : p.state, us ? '' : p.country];
  return parts.filter((x, i) => x && parts.indexOf(x) === i).join(', ');
}

async function get(url, who) {
  let r; try { r = await fetch(url); } catch { throw new Error(`Could not reach the free ${who} service. Check your connection, or try again in a few minutes.`); }
  const j = await r.json().catch(() => null);
  if (r.status === 429) throw new Error(`The free ${who} service is busy. Try again in a few minutes.`);
  if (!j || r.status >= 500) throw new Error(`The free ${who} service is having trouble (${r.status}). Try again later.`);
  return j;
}

// near: {lat, lng}, to prefer places close to it
export async function search(text, near, limit = 5) {
  const j = await get('https://photon.komoot.io/api/?' + new URLSearchParams({ q: text, limit, lang: 'en', ...(near && { lat: near.lat, lon: near.lng }) }), 'address search');
  const seen = new Set();
  return (j.features || []).map(f => ({ text: label(f.properties || {}), pos: { lat: +f.geometry.coordinates[1].toFixed(5), lng: +f.geometry.coordinates[0].toFixed(5) } })).filter(x => x.text && !seen.has(x.text) && seen.add(x.text));
}

export async function townAt(p) {
  const j = await get('https://photon.komoot.io/reverse?' + new URLSearchParams({ lat: p.lat, lon: p.lng, limit: 1, layer: 'city', radius: 40, lang: 'en' }), 'place name'), q = j.features?.[0]?.properties;
  return q && [q.name, q.countrycode === 'US' ? STATES[q.state] : q.state].filter(Boolean).join(', ');
}

let gate = Promise.resolve();
const wait = ms => new Promise(r => setTimeout(r, ms));
// stops: [{lat, lng}] from start to end, by way of the ones between
export function route(stops) {
  const go = () => get(`https://routing.openstreetmap.de/routed-car/route/v1/driving/${stops.map(p => p.lng + ',' + p.lat).join(';')}?overview=simplified&geometries=polyline&steps=true`, 'route');
  const mine = gate.then(go); gate = mine.catch(() => {}).then(() => wait(1100));
  return mine.then(j => {
    const r = j.code === 'Ok' && j.routes?.[0]; if (!r) return null;
    return { dist: r.distance, dur: r.duration, poly: r.geometry, steps: r.legs.flatMap(l => l.steps || []).map(s => ({ dist: s.distance, dur: s.duration })) };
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
  try { map = new G.Map({ container: host, style: 'https://tiles.openfreemap.org/styles/' + (matchMedia('(prefers-color-scheme:dark)').matches ? 'dark' : 'liberty'), bounds: box, fitBoundsOptions: { padding: 40 }, cooperativeGestures: true, dragRotate: false, pitchWithRotate: false,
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
