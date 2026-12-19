import { APP_CONFIG } from "./config.js?v=7";
import { getBackendName, subscribeIncident, subscribeVehicles } from "./firebase-service.js?v=7";
import { formatFreshness, getAgeSeconds } from "./eta.js?v=7";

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

// 100% Free 3D OpenFreeMap Liberty Vector Style (3D buildings, zero API key)
const STREETS_3D_STYLE = "https://tiles.openfreemap.org/styles/liberty";

const state = {
  vehicles: {},
  jeepneyData: null,
  mapStyle: "satellite",
  is3D: true,
  hasAutoFocusedLive: false,
  activeIncident: null,
  incidentDismissedAt: 0,
};

const el = {
  etaValue: document.getElementById("etaValue"),
  etaSub: document.getElementById("etaSub"),
  freshDot: document.getElementById("freshDot"),
  freshText: document.getElementById("freshText"),
  secondArrival: document.getElementById("secondArrival"),
  speedVal: document.getElementById("speedVal"),
  trafficPillViewer: document.getElementById("trafficPillViewer"),
  backendLabel: document.getElementById("backendLabel"),
  headerLiveDot: document.getElementById("headerLiveDot"),
  headerModeBadge: document.getElementById("headerModeBadge"),
  layerSatelliteBtn: document.getElementById("layerSatelliteBtn"),
  layerStreetsBtn: document.getElementById("layerStreetsBtn"),
  toggle3dBtn: document.getElementById("toggle3dBtn"),
  followMotoBtn: document.getElementById("followMotoBtn"),
  bottomSheet: document.getElementById("bottomSheet"),
  sheetToggleArea: document.getElementById("sheetToggleArea"),
  sheetChevron: document.getElementById("sheetChevron"),
  collapsedSummary: document.getElementById("collapsedSummary"),
  incidentBanner: document.getElementById("incidentBanner"),
  incidentBannerText: document.getElementById("incidentBannerText"),
  incidentDismissBtn: document.getElementById("incidentDismissBtn"),
  openGuideBtn: document.getElementById("openGuideBtn"),
  closeGuideBtn: document.getElementById("closeGuideBtn"),
  guideDrawer: document.getElementById("guideDrawer"),
  guideSearchInput: document.getElementById("guideSearchInput"),
  guideList: document.getElementById("guideList"),
};

let map = null;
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

async function init() {
  el.backendLabel.textContent = getBackendName();

  try {
    const res = await fetch("./data/pampanga_jeepneys.json?v=7");
    state.jeepneyData = await res.json();
    renderJeepneyGuide("");
  } catch (err) {
    console.warn("Could not load Pampanga jeepney guide:", err);
  }

  initMap();
  bindEvents();

  await subscribeVehicles((vehicles) => {
    state.vehicles = vehicles || {};
    renderVehicles();
  });

  await subscribeIncident((inc) => {
    state.activeIncident = inc;
    renderIncident();
  });

  setInterval(() => {
    renderVehicles();
    renderIncident();
  }, 1000);
}

function initMap() {
  map = new maplibregl.Map({
    container: "map",
    style: SATELLITE_STYLE,
    // Centered cleanly on Pampanga (Angeles / Porac / San Fernando corridor)
    center: [120.585, 15.135],
    zoom: 13.2,
    pitch: 55,
    bearing: -12,
    antialias: true,
    maxPitch: 75,
  });

  map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), "top-right");
}

function bindEvents() {
  // Smooth 60fps bottom sheet toggle & swipe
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

  // Guide Drawer toggle + live search
  const setGuideOpen = (open) => {
    el.guideDrawer.classList.toggle("open", open);
    el.guideDrawer.setAttribute("aria-hidden", String(!open));
  };
  el.openGuideBtn.addEventListener("click", () => setGuideOpen(true));
  el.closeGuideBtn.addEventListener("click", () => setGuideOpen(false));
  el.guideSearchInput.addEventListener("input", (e) => renderJeepneyGuide(e.target.value));

  // Dismiss incident banner
  if (el.incidentDismissBtn) {
    el.incidentDismissBtn.addEventListener("click", () => {
      state.incidentDismissedAt = state.activeIncident?.reported_at || Date.now();
      el.incidentBanner.classList.add("hidden");
    });
  }

  // Satellite / 3D Streets / 3D Tilt / Locate Live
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
      duration: 500,
    });
  });

  el.followMotoBtn.addEventListener("click", () => {
    const active = Object.values(state.vehicles).find((v) => v && v.on_duty);
    if (active) {
      map.flyTo({
        center: [active.lng, active.lat],
        zoom: 16.5,
        pitch: state.is3D ? 60 : 0,
        duration: 850,
      });
    } else {
      map.flyTo({
        center: [120.585, 15.135],
        zoom: 13.2,
        pitch: state.is3D ? 55 : 0,
        duration: 750,
      });
    }
  });
}

function renderJeepneyGuide(query) {
  if (!state.jeepneyData || !el.guideList) return;
  const q = (query || "").trim().toLowerCase();
  el.guideList.innerHTML = "";

  const angelesMatches = (state.jeepneyData.angelesColorCoded || []).filter((item) => {
    if (!q) return true;
    const hay = `${item.color} ${item.route} ${(item.keyAreas || []).join(" ")}`.toLowerCase();
    return hay.includes(q);
  });

  const provMatches = (state.jeepneyData.provincialAndInterTown || []).filter((item) => {
    if (!q) return true;
    const hay = `${item.area} ${item.colorSystem} ${(item.routes || []).join(" ")} ${(item.hubs || []).join(" ")}`.toLowerCase();
    return hay.includes(q);
  });

  if (angelesMatches.length > 0) {
    const h = document.createElement("div");
    h.className = "guide-section-title";
    h.textContent = "Angeles City — Color-Coded Jeepneys";
    el.guideList.appendChild(h);

    for (const item of angelesMatches) {
      const card = document.createElement("div");
      card.className = "jeep-card";
      card.innerHTML = `
        <div class="jeep-card-top">
          <span class="jeep-swatch" style="background:${item.hex}"></span>
          <span class="jeep-title">${item.color} — ${item.route}</span>
        </div>
        <div class="jeep-meta">Key areas: ${(item.keyAreas || []).join(" • ")}</div>
      `;
      el.guideList.appendChild(card);
    }
  }

  if (provMatches.length > 0) {
    const h = document.createElement("div");
    h.className = "guide-section-title";
    h.textContent = "Pampanga Provincial & Inter-Town Routes";
    el.guideList.appendChild(h);

    for (const item of provMatches) {
      const card = document.createElement("div");
      card.className = "jeep-card";
      const routesHtml = (item.routes || []).map((r) => `<li>${r}</li>`).join("");
      card.innerHTML = `
        <div class="jeep-title">${item.area}</div>
        <div class="jeep-meta"><strong>Color / ID:</strong> ${item.colorSystem}</div>
        <ul class="jeep-route-list">${routesHtml}</ul>
      `;
      el.guideList.appendChild(card);
    }
  }

  if (angelesMatches.length === 0 && provMatches.length === 0) {
    const empty = document.createElement("div");
    empty.className = "jeep-meta";
    empty.textContent = `No Pampanga jeepney routes matched "${query}".`;
    el.guideList.appendChild(empty);
  }
}

function renderVehicles() {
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
      vehicleMarkers.set(unitId, { marker: m, popup });

      if (!state.hasAutoFocusedLive && map) {
        state.hasAutoFocusedLive = true;
        map.flyTo({
          center: [v.lng, v.lat],
          zoom: 16,
          pitch: state.is3D ? 58 : 0,
          duration: 900,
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

  const primary = activeUnits[0];
  const trafficLabels = { clear: "Traffic: Smooth", moderate: "Traffic: Moderate", heavy: "Traffic: Heavy" };

  if (!primary) {
    el.headerModeBadge.textContent = "STANDBY • Pampanga Map";
    el.headerLiveDot.className = "live-dot";
    el.etaValue.textContent = "Waiting for GPS";
    el.etaSub.textContent = "Open Rider Mode on your phone to broadcast live";
    el.collapsedSummary.textContent = "Pampanga Live • Waiting for GPS";
    el.freshDot.className = "live-dot";
    el.freshText.textContent = "No signal yet";
    el.secondArrival.textContent = "";
    el.speedVal.textContent = "0 km/h";
    el.trafficPillViewer.textContent = "Traffic: --";
    el.trafficPillViewer.className = "traffic-pill clear";
    return;
  }

  const traffic = primary.traffic_status || "clear";
  const modeLabel = primary.mode === "ejeep" ? "E-Jeep" : "Motorcycle";
  el.headerModeBadge.textContent = `LIVE • ${activeUnits.length} Active (${modeLabel})`;
  el.headerLiveDot.className = "live-dot fresh";
  el.etaValue.textContent = `${primary.label || primary.unit_id}`;
  el.etaSub.textContent = `Live GPS • ${primary.lat.toFixed(4)}, ${primary.lng.toFixed(4)}`;
  el.collapsedSummary.textContent = `${primary.label || primary.unit_id} • ${primary.speed || 0} km/h`;
  el.freshDot.className = `live-dot ${primary.age <= 20 ? "fresh" : "stale"}`;
  el.freshText.textContent = formatFreshness(primary.age);
  el.secondArrival.textContent = activeUnits.length > 1 ? `+${activeUnits.length - 1} more active` : "";
  el.speedVal.textContent = `${primary.speed || 0} km/h`;
  el.trafficPillViewer.textContent = trafficLabels[traffic] || "Traffic: Smooth";
  el.trafficPillViewer.className = `traffic-pill ${traffic}`;
}

function renderIncident() {
  const inc = state.activeIncident;
  const maxAgeMs = 30 * 60 * 1000;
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

init().catch((err) => {
  console.error("Failed to initialize viewer:", err);
  el.etaValue.textContent = "Load Error";
  el.etaSub.textContent = "Could not load map";
});
