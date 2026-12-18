# E-Jeep Tracker — Motorcycle Prototype

A **$0/month, real-time transit tracker** adapted from `ejeep-tracker-proposal-v2.pdf` to test on a single **motorcycle** first before scaling to an e-jeep fleet.

## Stack (100% Free Tier)
- **Map & ETA:** Leaflet.js + OpenStreetMap (CartoDB Voyager tiles) + Turf.js (route-snapped distance & ETA)
- **Real-Time Backend:** Firebase Realtime Database (Spark Plan, $0/month) — with automatic **Local Real-Time Sync** fallback (`BroadcastChannel` + `localStorage`) so you can test immediately with zero setup
- **Hosting:** Vercel, Netlify, or Firebase Hosting (free HTTPS required for mobile GPS)
- **Design:** Sky Blue & White mobile-first commuter map (`index.html`) + handlebar-mount rider cockpit (`rider.html`)

## Project Structure
- `index.html` — Passenger / Viewer live map, stop selector, `To SM / From SM` toggle, rounded ETA, freshness indicator, and **Demo Ride** button
- `rider.html` — Rider GPS tracker cockpit with giant **Start / On Duty** button, **Wake Lock API**, 5s GPS updates, auto-direction switch at terminals, **Record Route Path** (exports `.geojson`), and **Motorcycle / E-Jeep** speed mode
- `static/css/styles.css` — Sky Blue & White design system
- `static/js/config.js` — App settings & Firebase Spark Plan config
- `static/js/firebase-service.js` — Real-time sync layer (Firebase RTDB + Auth, or automatic Local Sync)
- `static/js/eta.js` — Turf.js route-snapping & ETA calculator
- `static/js/viewer.js` — Live map & commuter bottom sheet controller
- `static/js/rider.js` — Rider GPS tracker, Wake Lock, route recorder, and GPS simulator
- `data/stops.json`, `data/route_to_sm.geojson`, `data/route_from_sm.geojson` — Pampanga (HAU Gate → Nepo → Balibago → SM Station) route & stops
- `config/firebase.rules.json` — Firebase Realtime Database security rules (public read, authenticated rider write, Pampanga geofence bounds)
- `scripts/start_local.ps1` — One-click local dev server (`http://localhost:8080`)

## Quick Start (Instant Local Test — No Account Needed)
1. Run `.\scripts\start_local.ps1` (or `python -m http.server 8080`).
2. Open `http://localhost:8080/index.html` in one tab (Live Map) and `http://localhost:8080/rider.html` in a second tab (Rider Tracker).
3. On `rider.html`, tap **Simulate GPS Ride** (or **Demo Ride** on `index.html`) to watch real-time live updates and ETA calculations sync between tabs.

## Going Live on Your Motorcycle (100% Free)
1. Create a free Firebase project (Spark Plan) → enable **Authentication (Email/Password)** and **Realtime Database**.
2. Paste your Firebase web config into `static/js/config.js`.
3. Paste `config/firebase.rules.json` into your Firebase Realtime Database Rules, and add your rider UID under `/drivers/{uid}/unitId = "moto-01"`.
4. Deploy this folder free on **Vercel**, **Netlify**, or **Firebase Hosting** (gives you HTTPS, which phone browsers require for `watchPosition` GPS).
5. Mount your phone on your motorcycle, open `https://<your-site>/rider.html`, tap **START TRACKING** (and optionally **Record Route Path** once to export your exact road path as `route_to_sm.geojson`).
