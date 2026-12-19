import { APP_CONFIG, isFirebaseConfigured } from "./config.js";
import { getBackendName, publishVehicle, subscribeVehicles } from "./firebase-service.js";
import { calculateStopEta, formatFreshness, getAgeSeconds } from "./eta.js";

const state = {
  stopsData: null,
  routes: { to_sm: null, from_sm: null },
  selectedStopId: "sm-station",
  direction: "to_sm",
  vehicles: {},
  simTimer: null,
  simProgressKm: 0,
};

const el = {
  stopSelect: document.getElementById("stopSelect"),
  dirToSmBtn: document.getElementById("dirToSmBtn"),
  dirFromSmBtn: document.getElementById("dirFromSmBtn"),
  etaValue: document.getElementById("etaValue"),
  etaSub: document.getElementById("etaSub"),
  freshDot: document.getElementById("freshDot"),
  freshText: document.getElementById("freshText"),
  secondArrival: document.getElementById("secondArrival"),
  distanceVal: document.getElementById("distanceVal"),
  speedVal: document.getElementById("speedVal"),
  backendLabel: document.getElementById("backendLabel"),
  headerLiveDot: document.getElementById("headerLiveDot"),
  headerModeBadge: document.getElementById("headerModeBadge"),
  simToggleBtn: document.getElementById("simToggleBtn"),
};

let map = null;
const routeLayers = { to_sm: null, from_sm: null };
const stopMarkers = new Map();
const vehicleMarkers = new Map();

function buildVehicleIcon(mode = "motorcycle") {
  const svg =
    mode === "ejeep"
      ? `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="6" width="18" height="11" rx="3"/><path d="M3 11h18"/><circle cx="7.5" cy="17.5" r="1.5"/><circle cx="16.5" cy="17.5" r="1.5"/></svg>`
      : `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="5.5" cy="17.5" r="3"/><circle cx="18.5" cy="17.5" r="3"/><path d="M15 6h2l3 5.5"/><path d="M9 17.5h5l2-6.5H10l-2 4"/></svg>`;

  return L.divIcon({
    className: "",
    html: `<div class="moto-marker-wrap"><span class="moto-pulse"></span><span class="moto-core">${svg}</span></div>`,
    iconSize: [44, 44],
    iconAnchor: [22, 22],
  });
}

function buildStopIcon(isSelected) {
  return L.divIcon({
    className: "",
    html: `<div class="stop-pin ${isSelected ? "selected" : ""}"></div>`,
    iconSize: isSelected ? [20, 20] : [16, 16],
    iconAnchor: isSelected ? [10, 10] : [8, 8],
  });
}

async function init() {
  el.backendLabel.textContent = getBackendName();

  // Load route & stops data
  const [stopsRes, toSmRes, fromSmRes] = await Promise.all([
    fetch("./data/stops.json"),
    fetch("./data/route_to_sm.geojson"),
    fetch("./data/route_from_sm.geojson"),
  ]);
  state.stopsData = await stopsRes.json();
  state.routes.to_sm = await toSmRes.json();
  state.routes.from_sm = await fromSmRes.json();

  // Support QR code stop deep link (?stop=sm-station)
  const params = new URLSearchParams(window.location.search);
  const urlStop = params.get("stop");
  if (urlStop && state.stopsData.stops.some((s) => s.id === urlStop)) {
    state.selectedStopId = urlStop;
  }

  populateStopSelector();
  initMap();
  bindEvents();

  // Subscribe to real-time vehicle stream
  await subscribeVehicles((vehicles) => {
    state.vehicles = vehicles || {};
    renderVehiclesAndEta();
  });

  // Update "Updated X sec ago" freshness ticker every second
  setInterval(renderVehiclesAndEta, 1000);
}

function populateStopSelector() {
  el.stopSelect.innerHTML = "";
  for (const stop of state.stopsData.stops) {
    const opt = document.createElement("option");
    opt.value = stop.id;
    opt.textContent = stop.name;
    if (stop.id === state.selectedStopId) opt.selected = true;
    el.stopSelect.appendChild(opt);
  }
}

function initMap() {
  map = L.map("map", {
    zoomControl: true,
    attributionControl: true,
  }).setView(APP_CONFIG.defaultCenter, APP_CONFIG.defaultZoom);

  // Clean, free OSM-based CartoDB Voyager tiles (no API key)
  L.tileLayer("https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png", {
    maxZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
  }).addTo(map);

  // Draw both directions
  routeLayers.from_sm = L.geoJSON(state.routes.from_sm, {
    style: { color: "#bae6fd", weight: 5, dashArray: "8 8", opacity: 0.9 },
  }).addTo(map);

  routeLayers.to_sm = L.geoJSON(state.routes.to_sm, {
    style: { color: "#0ea5e9", weight: 6, opacity: 0.95 },
  }).addTo(map);

  // Draw stop markers
  for (const stop of state.stopsData.stops) {
    const marker = L.marker([stop.lat, stop.lng], {
      icon: buildStopIcon(stop.id === state.selectedStopId),
    }).addTo(map);

    marker.bindTooltip(stop.name, {
      permanent: true,
      direction: "right",
      offset: [10, 0],
      className: "stop-tooltip",
    });

    marker.on("click", () => {
      state.selectedStopId = stop.id;
      el.stopSelect.value = stop.id;
      updateStopPinStyles();
      renderVehiclesAndEta();
    });

    stopMarkers.set(stop.id, marker);
  }

  map.fitBounds(routeLayers.to_sm.getBounds(), { padding: [90, 90] });
}

function updateStopPinStyles() {
  for (const stop of state.stopsData.stops) {
    const marker = stopMarkers.get(stop.id);
    if (marker) {
      marker.setIcon(buildStopIcon(stop.id === state.selectedStopId));
    }
  }
}

function updateRouteStyles() {
  const activeStyle = { color: "#0ea5e9", weight: 6, dashArray: null, opacity: 0.95 };
  const inactiveStyle = { color: "#bae6fd", weight: 4, dashArray: "7 7", opacity: 0.8 };

  routeLayers.to_sm.setStyle(state.direction === "to_sm" ? activeStyle : inactiveStyle);
  routeLayers.from_sm.setStyle(state.direction === "from_sm" ? activeStyle : inactiveStyle);
  if (state.direction === "to_sm") {
    routeLayers.to_sm.bringToFront();
  } else {
    routeLayers.from_sm.bringToFront();
  }
}

function bindEvents() {
  el.stopSelect.addEventListener("change", (e) => {
    state.selectedStopId = e.target.value;
    updateStopPinStyles();
    renderVehiclesAndEta();
  });

  const setDirection = (dir) => {
    state.direction = dir;
    el.dirToSmBtn.classList.toggle("active", dir === "to_sm");
    el.dirFromSmBtn.classList.toggle("active", dir === "from_sm");
    updateRouteStyles();
    renderVehiclesAndEta();
  };

  el.dirToSmBtn.addEventListener("click", () => setDirection("to_sm"));
  el.dirFromSmBtn.addEventListener("click", () => setDirection("from_sm"));

  el.simToggleBtn.addEventListener("click", toggleSimulation);
}

function renderVehiclesAndEta() {
  const now = Date.now();
  const activeUnits = [];
  const seenIds = new Set();

  for (const [unitId, v] of Object.entries(state.vehicles)) {
    if (!v || !v.on_duty) continue;
    const age = getAgeSeconds(v.last_updated, now);
    if (age > APP_CONFIG.staleThresholdSeconds) continue;

    seenIds.add(unitId);
    activeUnits.push({ ...v, unit_id: unitId, age });

    // Create or update map marker
    if (!vehicleMarkers.has(unitId)) {
      const m = L.marker([v.lat, v.lng], {
        icon: buildVehicleIcon(v.mode),
        zIndexOffset: 500,
      }).addTo(map);
      m.bindPopup(`<strong>${v.label || unitId}</strong><br/>Mode: ${v.mode || "motorcycle"}`);
      vehicleMarkers.set(unitId, m);
    } else {
      const m = vehicleMarkers.get(unitId);
      m.setLatLng([v.lat, v.lng]);
      m.setIcon(buildVehicleIcon(v.mode));
    }
  }

  // Remove stale or off-duty markers
  for (const [unitId, marker] of vehicleMarkers.entries()) {
    if (!seenIds.has(unitId)) {
      map.removeLayer(marker);
      vehicleMarkers.delete(unitId);
    }
  }

  // Update header badge
  const primaryMode = activeUnits[0]?.mode === "ejeep" ? "E-Jeep Mode" : "Motorcycle Test";
  el.headerModeBadge.textContent = activeUnits.length > 0 ? `LIVE • ${primaryMode}` : "STANDBY • Motorcycle Test";
  el.headerLiveDot.className = `live-dot ${activeUnits.length > 0 ? "fresh" : ""}`;

  // Calculate ETAs for selected stop & direction
  const selectedStop = state.stopsData.stops.find((s) => s.id === state.selectedStopId);
  const routeGeo = state.routes[state.direction];

  const arrivals = activeUnits
    .filter((u) => u.direction === state.direction)
    .map((u) => calculateStopEta(u, selectedStop, routeGeo, state.stopsData.speedsKmh))
    .filter(Boolean)
    .sort((a, b) => a.remainingKm - b.remainingKm);

  if (arrivals.length === 0) {
    el.etaValue.textContent = activeUnits.length > 0 ? "No unit headed here" : "Waiting for GPS";
    el.etaSub.textContent =
      activeUnits.length > 0
        ? "Switch direction or wait for the return trip"
        : "Start Rider Mode or tap Demo Ride";
    el.freshDot.className = "live-dot";
    el.freshText.textContent = activeUnits.length > 0 ? "Active on opposite route" : "No signal yet";
    el.secondArrival.textContent = "";
    el.distanceVal.textContent = "--";
    el.speedVal.textContent = "--";
    return;
  }

  const next = arrivals[0];
  el.etaValue.textContent = next.label;
  el.etaSub.textContent = `Next arrival (${next.mode === "ejeep" ? "E-Jeep" : "Motorcycle"})`;
  el.freshDot.className = `live-dot ${next.ageSeconds <= 20 ? "fresh" : "stale"}`;
  el.freshText.textContent = formatFreshness(next.ageSeconds);
  el.secondArrival.textContent = arrivals[1] ? `After that: ${arrivals[1].label}` : "";
  el.distanceVal.textContent = `${next.remainingKm.toFixed(1)} km`;
  el.speedVal.textContent = `${next.avgSpeedKmh} km/h`;
}

/**
 * Built-in Demo Ride Simulator: moves a virtual motorcycle smoothly along the route
 * so anyone can preview the map. Uses local preview state when Firebase is active
 * (since public viewers don't have write access to Firebase).
 */
function toggleSimulation() {
  const publishDemo = (payload) => {
    if (isFirebaseConfigured()) {
      if (payload.on_duty) {
        state.vehicles = { ...state.vehicles, [payload.unit_id]: payload };
      } else {
        const next = { ...state.vehicles };
        delete next[payload.unit_id];
        state.vehicles = next;
      }
      renderVehiclesAndEta();
    } else {
      publishVehicle(payload.unit_id, payload);
    }
  };

  if (state.simTimer) {
    clearInterval(state.simTimer);
    state.simTimer = null;
    el.simToggleBtn.classList.remove("active");
    el.simToggleBtn.textContent = "Demo Ride";
    publishDemo({
      unit_id: APP_CONFIG.defaultUnitId,
      label: APP_CONFIG.defaultUnitLabel,
      lat: 15.1331,
      lng: 120.59,
      speed: 0,
      heading: 0,
      direction: state.direction,
      mode: "motorcycle",
      on_duty: false,
      last_updated: Date.now(),
    });
    return;
  }

  state.simProgressKm = 0;
  el.simToggleBtn.classList.add("active");
  el.simToggleBtn.textContent = "Stop Demo";

  const stepDemo = () => {
    const line = state.routes[state.direction].features[0];
    const totalKm = turf.length(line, { units: "kilometers" });
    state.simProgressKm = (state.simProgressKm + 0.08) % totalKm;
    const pt = turf.along(line, state.simProgressKm, { units: "kilometers" });
    const [lng, lat] = pt.geometry.coordinates;

    publishDemo({
      unit_id: APP_CONFIG.defaultUnitId,
      label: APP_CONFIG.defaultUnitLabel,
      lat,
      lng,
      speed: 26,
      heading: 0,
      direction: state.direction,
      mode: "motorcycle",
      on_duty: true,
      last_updated: Date.now(),
    });
  };

  stepDemo();
  state.simTimer = setInterval(stepDemo, 1500);
}

init().catch((err) => {
  console.error("Failed to initialize viewer:", err);
  el.etaValue.textContent = "Load Error";
  el.etaSub.textContent = "Run via a local web server (see README.md)";
});
