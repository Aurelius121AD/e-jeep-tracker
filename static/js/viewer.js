import { APP_CONFIG, isFirebaseConfigured } from "./config.js?v=6";
import { getBackendName, publishVehicle, subscribeIncident, subscribeVehicles } from "./firebase-service.js?v=6";
import { calculateStopEta, formatFreshness, getAgeSeconds } from "./eta.js?v=6";

const SATELLITE_STYLE = {
  version: 8,
  sources: {
    "esri-satellite": {
      type: "raster",
      tiles: [
        "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
      ],
      tileSize: 256,
      maxzoom: 19,
      attribution: "Imagery &copy; Esri, Maxar, Earthstar Geographics",
    },
    "esri-labels": {
      type: "raster",
      tiles: [
        "https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Transportation/MapServer/tile/{z}/{y}/{x}",
      ],
      tileSize: 256,
      maxzoom: 19,
    },
    "esri-places": {
      type: "raster",
      tiles: [
        "https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}",
      ],
      tileSize: 256,
      maxzoom: 19,
    },
  },
  layers: [
    { id: "satellite-base", type: "raster", source: "esri-satellite" },
    { id: "satellite-roads", type: "raster", source: "esri-labels", paint: { "raster-opacity": 0.85 } },
    { id: "satellite-places", type: "raster", source: "esri-places", paint: { "raster-opacity": 0.95 } },
  ],
};

// 100% Free 3D OpenFreeMap Liberty Vector Style (with 3D extruded buildings, zero API key)
const STREETS_3D_STYLE = "https://tiles.openfreemap.org/styles/liberty";

const state = {
  stopsData: null,
  routes: { to_sm: null, from_sm: null },
  selectedStopId: "sm-station",
  direction: "to_sm",
  vehicles: {},
  simTimer: null,
  simProgressKm: 0,
  mapStyle: "satellite",
  is3D: true,
  hasAutoFocusedLive: false,
  activeIncident: null,
  incidentDismissedAt: 0,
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
  trafficPillViewer: document.getElementById("trafficPillViewer"),
  backendLabel: document.getElementById("backendLabel"),
  incidentBanner: document.getElementById("incidentBanner"),
  incidentBannerText: document.getElementById("incidentBannerText"),
  incidentDismissBtn: document.getElementById("incidentDismissBtn"),
  headerLiveDot: document.getElementById("headerLiveDot"),
  headerModeBadge: document.getElementById("headerModeBadge"),
  simToggleBtn: document.getElementById("simToggleBtn"),
  layerSatelliteBtn: document.getElementById("layerSatelliteBtn"),
  layerStreetsBtn: document.getElementById("layerStreetsBtn"),
  toggle3dBtn: document.getElementById("toggle3dBtn"),
  followMotoBtn: document.getElementById("followMotoBtn"),
  bottomSheet: document.getElementById("bottomSheet"),
  sheetToggleArea: document.getElementById("sheetToggleArea"),
  sheetChevron: document.getElementById("sheetChevron"),
  collapsedSummary: document.getElementById("collapsedSummary"),
};

let map = null;
const stopMarkers = new Map();
const vehicleMarkers = new Map();
let incidentMarker = null;

function createVehicleElement(mode = "motorcycle") {
  const wrap = document.createElement("div");
  wrap.className = "moto-marker-wrap";
  const svg =
    mode === "ejeep"
      ? `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="6" width="18" height="11" rx="3"/><path d="M3 11h18"/><circle cx="7.5" cy="17.5" r="1.5"/><circle cx="16.5" cy="17.5" r="1.5"/></svg>`
      : `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="5.5" cy="17.5" r="3"/><circle cx="18.5" cy="17.5" r="3"/><path d="M15 6h2l3 5.5"/><path d="M9 17.5h5l2-6.5H10l-2 4"/></svg>`;
  wrap.innerHTML = `<span class="moto-pulse"></span><span class="moto-core">${svg}</span>`;
  return wrap;
}

function createStopElement(stop, isSelected) {
  const wrap = document.createElement("div");
  wrap.className = "stop-marker-wrap";
  wrap.innerHTML = `<div class="stop-pin ${isSelected ? "selected" : ""}"></div><span class="stop-name-tag">${stop.name}</span>`;
  wrap.addEventListener("click", (e) => {
    e.stopPropagation();
    state.selectedStopId = stop.id;
    el.stopSelect.value = stop.id;
    updateStopPinStyles();
    renderVehiclesAndEta();
  });
  return wrap;
}

async function init() {
  el.backendLabel.textContent = getBackendName();

  const [stopsRes, toSmRes, fromSmRes] = await Promise.all([
    fetch("./data/stops.json?v=3"),
    fetch("./data/route_to_sm.geojson?v=3"),
    fetch("./data/route_from_sm.geojson?v=3"),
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

  await subscribeVehicles((vehicles) => {
    state.vehicles = vehicles || {};
    renderVehiclesAndEta();
  });

  await subscribeIncident((inc) => {
    state.activeIncident = inc;
    renderIncident();
  });

  setInterval(() => {
    renderVehiclesAndEta();
    renderIncident();
  }, 1000);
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
  map = new maplibregl.Map({
    container: "map",
    style: SATELLITE_STYLE,
    center: [APP_CONFIG.defaultCenter[1], APP_CONFIG.defaultCenter[0]],
    zoom: 14.5,
    pitch: 55,
    bearing: -12,
    antialias: true,
    maxPitch: 75,
  });

  map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), "top-right");

  map.on("style.load", () => {
    addRouteLayers();
    updateRouteStyles();
  });

  // Add Stop Pins
  for (const stop of state.stopsData.stops) {
    const markerEl = createStopElement(stop, stop.id === state.selectedStopId);
    const marker = new maplibregl.Marker({ element: markerEl, anchor: "left" })
      .setLngLat([stop.lng, stop.lat])
      .addTo(map);
    stopMarkers.set(stop.id, { marker, el: markerEl });
  }
}

function addRouteLayers() {
  if (!map.getSource("route-to-sm")) {
    map.addSource("route-to-sm", { type: "geojson", data: state.routes.to_sm });
    map.addLayer({
      id: "route-to-sm-casing",
      type: "line",
      source: "route-to-sm",
      layout: { "line-join": "round", "line-cap": "round" },
      paint: { "line-color": "#ffffff", "line-width": 9, "line-opacity": 0.9 },
    });
    map.addLayer({
      id: "route-to-sm-line",
      type: "line",
      source: "route-to-sm",
      layout: { "line-join": "round", "line-cap": "round" },
      paint: { "line-color": "#0ea5e9", "line-width": 5.5, "line-opacity": 0.98 },
    });
  }

  if (!map.getSource("route-from-sm")) {
    map.addSource("route-from-sm", { type: "geojson", data: state.routes.from_sm });
    map.addLayer({
      id: "route-from-sm-line",
      type: "line",
      source: "route-from-sm",
      layout: { "line-join": "round", "line-cap": "round" },
      paint: {
        "line-color": "#7dd3fc",
        "line-width": 4,
        "line-dasharray": [2, 2],
        "line-opacity": 0.85,
      },
    });
  }
}

function updateRouteStyles() {
  if (!map || !map.getLayer("route-to-sm-line") || !map.getLayer("route-from-sm-line")) return;
  const toSmActive = state.direction === "to_sm";
  map.setPaintProperty("route-to-sm-line", "line-color", toSmActive ? "#0ea5e9" : "#7dd3fc");
  map.setPaintProperty("route-to-sm-line", "line-width", toSmActive ? 6 : 3.5);
  map.setPaintProperty("route-from-sm-line", "line-color", toSmActive ? "#7dd3fc" : "#0ea5e9");
  map.setPaintProperty("route-from-sm-line", "line-width", toSmActive ? 3.5 : 6);
}

function updateStopPinStyles() {
  for (const stop of state.stopsData.stops) {
    const item = stopMarkers.get(stop.id);
    if (!item) continue;
    const pin = item.el.querySelector(".stop-pin");
    if (pin) pin.classList.toggle("selected", stop.id === state.selectedStopId);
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

  // Collapsible / swipeable bottom ETA sheet
  const setSheetCollapsed = (collapsed) => {
    el.bottomSheet.classList.toggle("collapsed", collapsed);
    el.sheetToggleArea.setAttribute("aria-expanded", String(!collapsed));
    el.sheetChevron.textContent = collapsed ? "Show ▴" : "Hide ▾";
  };

  el.sheetToggleArea.addEventListener("click", () => {
    setSheetCollapsed(!el.bottomSheet.classList.contains("collapsed"));
  });

  let touchStartY = null;
  el.sheetToggleArea.addEventListener("touchstart", (e) => {
    touchStartY = e.touches[0].clientY;
  }, { passive: true });

  el.sheetToggleArea.addEventListener("touchend", (e) => {
    if (touchStartY === null) return;
    const dy = e.changedTouches[0].clientY - touchStartY;
    touchStartY = null;
    if (dy > 24) setSheetCollapsed(true);
    else if (dy < -24) setSheetCollapsed(false);
  }, { passive: true });

  if (el.incidentDismissBtn) {
    el.incidentDismissBtn.addEventListener("click", () => {
      state.incidentDismissedAt = state.activeIncident?.reported_at || Date.now();
      el.incidentBanner.classList.add("hidden");
    });
  }

  el.layerSatelliteBtn.addEventListener("click", () => {
    if (state.mapStyle === "satellite") return;
    state.mapStyle = "satellite";
    el.layerSatelliteBtn.classList.add("active");
    el.layerStreetsBtn.classList.remove("active");
    map.setStyle(SATELLITE_STYLE);
  });

  el.layerStreetsBtn.addEventListener("click", () => {
    if (state.mapStyle === "streets") return;
    state.mapStyle = "streets";
    el.layerStreetsBtn.classList.add("active");
    el.layerSatelliteBtn.classList.remove("active");
    map.setStyle(STREETS_3D_STYLE);
  });

  el.toggle3dBtn.addEventListener("click", () => {
    state.is3D = !state.is3D;
    el.toggle3dBtn.classList.toggle("active", state.is3D);
    map.easeTo({
      pitch: state.is3D ? 55 : 0,
      bearing: state.is3D ? -12 : 0,
      duration: 600,
    });
  });

  el.followMotoBtn.addEventListener("click", () => {
    const active = Object.values(state.vehicles).find((v) => v && v.on_duty);
    if (active) {
      map.flyTo({
        center: [active.lng, active.lat],
        zoom: 16.5,
        pitch: state.is3D ? 60 : 0,
        duration: 900,
      });
    } else {
      map.flyTo({
        center: [APP_CONFIG.defaultCenter[1], APP_CONFIG.defaultCenter[0]],
        zoom: 14.5,
        pitch: state.is3D ? 55 : 0,
        duration: 800,
      });
    }
  });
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

    if (!vehicleMarkers.has(unitId)) {
      const markerEl = createVehicleElement(v.mode);
      const popup = new maplibregl.Popup({ offset: 24 }).setHTML(
        `<strong>${v.label || unitId}</strong><br/>Speed: ${v.speed || 0} km/h`
      );
      const m = new maplibregl.Marker({ element: markerEl })
        .setLngLat([v.lng, v.lat])
        .setPopup(popup)
        .addTo(map);
      vehicleMarkers.set(unitId, { marker: m, mode: v.mode, popup });

      if (!state.hasAutoFocusedLive && map) {
        state.hasAutoFocusedLive = true;
        map.flyTo({
          center: [v.lng, v.lat],
          zoom: 16,
          pitch: state.is3D ? 58 : 0,
          duration: 1000,
        });
      }
    } else {
      const item = vehicleMarkers.get(unitId);
      item.marker.setLngLat([v.lng, v.lat]);
      item.popup.setHTML(`<strong>${v.label || unitId}</strong><br/>Speed: ${v.speed || 0} km/h`);
    }
  }

  for (const [unitId, item] of vehicleMarkers.entries()) {
    if (!seenIds.has(unitId)) {
      item.marker.remove();
      vehicleMarkers.delete(unitId);
    }
  }

  const primaryMode = activeUnits[0]?.mode === "ejeep" ? "E-Jeep Mode" : "Motorcycle Test";
  el.headerModeBadge.textContent =
    activeUnits.length > 0 ? `LIVE • ${primaryMode}` : "STANDBY • Motorcycle Test";
  el.headerLiveDot.className = `live-dot ${activeUnits.length > 0 ? "fresh" : ""}`;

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
        ? "Switch direction or tap Locate Moto"
        : "Start Rider Mode or tap Demo Ride";
    el.collapsedSummary.textContent = `${selectedStop?.name || "SM Station"} • ${el.etaValue.textContent}`;
    el.freshDot.className = "live-dot";
    el.freshText.textContent = activeUnits.length > 0 ? "Active on opposite route" : "No signal yet";
    el.secondArrival.textContent = "";
    el.distanceVal.textContent = "--";
    if (el.trafficPillViewer) {
      el.trafficPillViewer.textContent = "Traffic: --";
      el.trafficPillViewer.className = "traffic-pill clear";
    }
    return;
  }

  const next = arrivals[0];
  const activeUnitObj = activeUnits.find((u) => u.unit_id === next.unitId) || activeUnits[0];
  const traffic = activeUnitObj?.traffic_status || "clear";
  const trafficLabels = { clear: "Traffic: Smooth", moderate: "Traffic: Moderate", heavy: "Traffic: Heavy" };

  el.etaValue.textContent = next.label;
  el.etaSub.textContent = `Next arrival (${next.mode === "ejeep" ? "E-Jeep" : "Motorcycle"})`;
  el.collapsedSummary.textContent = `${selectedStop?.name || "SM Station"} • ${next.label}`;
  el.freshDot.className = `live-dot ${next.ageSeconds <= 20 ? "fresh" : "stale"}`;
  el.freshText.textContent = formatFreshness(next.ageSeconds);
  el.secondArrival.textContent = arrivals[1] ? `After that: ${arrivals[1].label}` : "";
  el.distanceVal.textContent = `${next.remainingKm.toFixed(1)} km`;
  if (el.trafficPillViewer) {
    el.trafficPillViewer.textContent = trafficLabels[traffic] || "Traffic: Smooth";
    el.trafficPillViewer.className = `traffic-pill ${traffic}`;
  }
}

function renderIncident() {
  const inc = state.activeIncident;
  const maxAgeMs = 30 * 60 * 1000; // Auto-expire alerts after 30 minutes
  const isValid = inc && inc.reported_at && Date.now() - inc.reported_at < maxAgeMs;

  if (!isValid) {
    el.incidentBanner?.classList.add("hidden");
    if (incidentMarker) {
      incidentMarker.remove();
      incidentMarker = null;
    }
    return;
  }

  const minsAgo = Math.max(1, Math.floor((Date.now() - inc.reported_at) / 60000));
  const timeText = Date.now() - inc.reported_at < 60000 ? "just now" : `${minsAgo} min ago`;
  if (state.incidentDismissedAt !== inc.reported_at) {
    el.incidentBannerText.textContent = `⚠ Road Alert: ${inc.label} (${timeText})`;
    el.incidentBanner.classList.remove("hidden");
  }

  if (map && typeof inc.lat === "number" && typeof inc.lng === "number") {
    if (!incidentMarker) {
      const pinEl = document.createElement("div");
      pinEl.className = "incident-map-pin";
      pinEl.textContent = "!";
      const popup = new maplibregl.Popup({ offset: 18 }).setHTML(
        `<strong>⚠ ${inc.label}</strong><br/>Reported ${timeText}`
      );
      incidentMarker = new maplibregl.Marker({ element: pinEl })
        .setLngLat([inc.lng, inc.lat])
        .setPopup(popup)
        .addTo(map);
    } else {
      incidentMarker.setLngLat([inc.lng, inc.lat]);
    }
  }
}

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
  el.etaSub.textContent = "Could not load map data";
});
