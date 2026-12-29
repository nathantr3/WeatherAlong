# WeatherAlong

Map a drive and see the forecast for each stretch at the hour you'll be there. Save trips and watch how the forecast changes as the day gets closer.

- Plain HTML, CSS and JavaScript. No build step, no server.
- Works with no key or account: map by [OpenFreeMap](https://openfreemap.org/), routes by [OSRM at FOSSGIS](https://routing.openstreetmap.de/about.html), address search by [Photon](https://photon.komoot.io/) with [Nominatim](https://nominatim.org/) as backup, data by OpenStreetMap contributors. These are shared public servers for light, personal use.
- Optional: save your own Google Maps key in the app to use Google's map, routes and address search instead.
- Weather: [Open-Meteo](https://open-meteo.com/) (free for non-commercial use, 16 days ahead).
- **Share trip** makes a link with the plan inside it. Opening it saves the trip in the friend's browser. No server is involved.
- **Compare start times:** a grid of the conditions 2 days either way, for every start hour. Shows the worst of the whole trip, or one drive at a time. From the whole trip or the first drive, a new day moves every drive. From a later drive, a later day moves it and those after it, and an earlier day moves only the drives before it that would overlap. It uses the forecast already loaded, so looking costs no extra request.
- Road advisories: looks at the 12 hours before you reach each point for ice, leftover snow, blowing snow or standing water. A rule of thumb, not an official warning.
- Trips are saved in your browser. Use **Settings > Export trips** to back them up.

## Run it

Hosted on GitHub Pages: **Settings > Pages > Deploy from a branch > main, / (root)**.

## The Google Maps key (optional)

**Never commit a key to this repo.** Paste it in the app under Settings, which keeps it in that browser only.

To get one: [Google Maps credentials](https://console.cloud.google.com/google/maps-apis/credentials). Turn on Maps JavaScript API, Places API (New), Routes API and Geocoding API. Restrict the key to those four, and to the website `https://YOURNAME.github.io/*`. Keep the restriction at the site level with no folder: browsers send Google only the site's address.

## Test

`node --test`
