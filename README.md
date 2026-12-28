# WeatherAlong

Map a drive and see the forecast for each stretch at the hour you'll be there. Save trips and watch how the forecast changes as the day gets closer.

- Plain HTML, CSS and JavaScript. No build step, no server.
- Routes and map: Google Maps Platform. Weather: [Open-Meteo](https://open-meteo.com/) (free for non-commercial use, 16 days ahead).
- Trips are saved in your browser. Use **Settings > Export trips** to back them up.

## Run it

Hosted on GitHub Pages: **Settings > Pages > Deploy from a branch > main, / (root)**.

## The Google Maps key

**Never commit a key to this repo.** The app asks for it once under Settings and keeps it in that browser only.

To get one: [Google Maps credentials](https://console.cloud.google.com/google/maps-apis/credentials). Turn on Maps JavaScript API, Places API (New), Routes API and Geocoding API. Restrict the key to those four, and to the website `https://YOURNAME.github.io/*`. Keep the restriction at the site level with no folder: browsers send Google only the site's address.

## Test

`node --test`
