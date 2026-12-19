import { APP_CONFIG, isFirebaseConfigured } from "./config.js?v=6";
import {
  getBackendName,
  onAuthChange,
  publishIncident,
  publishVehicle,
  signInRider,
  signOutRider,
} from "./firebase-service.js?v=6";
import { detectTerminalDirection } from "./eta.js?v=6";

const state = {
  onDuty: false,
  direction: "to_sm",
  mode: "motorcycle",
  watchId: null,
  wakeLock: null,
  lastSentMs: 0,
  lastPingTimestamp: null,
  stops: [],
  routeToSm: null,
  isRecording: false,
  recordedCoords: [],
  simTimer: null,
  simProgressKm: 0,
  lastCoords: { lat: 15.1331, lng: 120.59 },
  lowSpeedSinceMs: null,
  trafficStatus: "clear",
};

const el = {
  unitLabel: document.getElementById("unitLabel"),
  gpsDot: document.getElementById("gpsDot"),
  gpsStatusText: document.getElementById("gpsStatusText"),
  wakeLockChip: document.getElementById("wakeLockChip"),
  syncChip: document.getElementById("syncChip"),
  authCard: document.getElementById("authCard"),
  cockpit: document.getElementById("cockpit"),
  emailInput: document.getElementById("emailInput"),
  passwordInput: document.getElementById("passwordInput"),
  loginBtn: document.getElementById("loginBtn"),
  testModeBtn: document.getElementById("testModeBtn"),
  authError: document.getElementById("authError"),
  logoutBtn: document.getElementById("logoutBtn"),
  dutyBtn: document.getElementById("dutyBtn"),
  dutyBtnTitle: document.getElementById("dutyBtnTitle"),
  dutyBtnSub: document.getElementById("dutyBtnSub"),
  gpsError: document.getElementById("gpsError"),
  speedReadout: document.getElementById("speedReadout"),
  pingReadout: document.getElementById("pingReadout"),
  dirReadout: document.getElementById("dirReadout"),
  switchDirBtn: document.getElementById("switchDirBtn"),
  recordRouteBtn: document.getElementById("recordRouteBtn"),
  modeToggleBtn: document.getElementById("modeToggleBtn"),
  simGpsBtn: document.getElementById("simGpsBtn"),
  trafficBadgeRider: document.getElementById("trafficBadgeRider"),
};

async function init() {
  el.unitLabel.textContent = APP_CONFIG.defaultUnitLabel;
  el.syncChip.textContent = getBackendName();

  try {
    const [stopsRes, routeRes] = await Promise.all([
      fetch("./data/stops.json"),
      fetch("./data/route_to_sm.geojson"),
    ]);
    const stopsJson = await stopsRes.json();
    state.stops = stopsJson.stops || [];
    state.routeToSm = await routeRes.json();
  } catch (err) {
    console.warn("Could not preload route files:", err);
  }

  await onAuthChange((user) => {
    const needsLogin = isFirebaseConfigured() && !user;
    el.authCard.classList.toggle("hidden", !needsLogin);
    el.cockpit.classList.toggle("hidden", needsLogin);
    el.logoutBtn.classList.toggle("hidden", !isFirebaseConfigured() || !user);
  });

  bindEvents();
  setInterval(updatePingTicker, 1000);
}

function bindEvents() {
  el.loginBtn.addEventListener("click", async () => {
    el.authError.classList.add("hidden");
    try {
      await signInRider(el.emailInput.value.trim(), el.passwordInput.value);
    } catch (err) {
      el.authError.textContent = err.message || "Sign-in failed.";
      el.authError.classList.remove("hidden");
    }
  });

  if (el.testModeBtn) {
    el.testModeBtn.addEventListener("click", () => {
      el.authCard.classList.add("hidden");
      el.cockpit.classList.remove("hidden");
      el.syncChip.textContent = "Firebase Test Mode";
    });
  }

  el.logoutBtn.addEventListener("click", async () => {
    stopTracking();
    await signOutRider();
  });

  el.dutyBtn.addEventListener("click", () => {
    if (state.onDuty) {
      stopTracking();
    } else {
      startTracking();
    }
  });

  el.switchDirBtn.addEventListener("click", () => {
    state.direction = state.direction === "to_sm" ? "from_sm" : "to_sm";
    el.dirReadout.textContent = state.direction === "to_sm" ? "To SM" : "From SM";
  });

  el.modeToggleBtn.addEventListener("click", () => {
    state.mode = state.mode === "motorcycle" ? "ejeep" : "motorcycle";
    el.modeToggleBtn.textContent = `Mode: ${state.mode === "motorcycle" ? "Motorcycle" : "E-Jeep"}`;
  });

  el.recordRouteBtn.addEventListener("click", toggleRouteRecording);
  el.simGpsBtn.addEventListener("click", toggleSimulatedGps);

  // 1-Tap Road Incident Reporting
  const incidentLabels = {
    heavy_traffic: "Heavy Traffic Jam",
    flood: "Flooding / Roadblock",
    accident: "Road Accident Ahead",
  };
  document.querySelectorAll(".incident-btn").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const type = btn.dataset.incident;
      document.querySelectorAll(".incident-btn").forEach((b) => b.classList.remove("active"));
      if (type === "clear") {
        await publishIncident(null);
        return;
      }
      btn.classList.add("active");
      await publishIncident({
        type,
        label: incidentLabels[type] || "Road Incident",
        lat: state.lastCoords.lat,
        lng: state.lastCoords.lng,
        reported_at: Date.now(),
      });
    });
  });

  // Re-acquire Wake Lock if screen comes back into focus while On Duty
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && state.onDuty) {
      requestWakeLock();
    }
  });
}

async function requestWakeLock() {
  if (!("wakeLock" in navigator)) {
    el.wakeLockChip.textContent = "Wake Lock N/A";
    return;
  }
  try {
    state.wakeLock = await navigator.wakeLock.request("screen");
    el.wakeLockChip.textContent = "Wake Lock ON";
    el.wakeLockChip.classList.add("ok");
  } catch {
    el.wakeLockChip.textContent = "Wake Lock Blocked";
  }
}

async function releaseWakeLock() {
  if (state.wakeLock) {
    try {
      await state.wakeLock.release();
    } catch {}
    state.wakeLock = null;
  }
  el.wakeLockChip.textContent = "Wake Lock OFF";
  el.wakeLockChip.classList.remove("ok");
}

function startTracking() {
  el.gpsError.classList.add("hidden");

  if (!("geolocation" in navigator)) {
    showGpsError("Geolocation is not supported in this browser. Try Simulate GPS Ride.");
    return;
  }

  state.onDuty = true;
  updateDutyButtonUI();
  requestWakeLock();

  el.gpsStatusText.textContent = "Acquiring GPS...";
  el.gpsDot.className = "live-dot stale";

  state.watchId = navigator.geolocation.watchPosition(
    (pos) => handlePosition(pos.coords),
    (err) => {
      showGpsError(
        err.code === 1
          ? "Location permission denied. Allow GPS in browser settings (requires HTTPS on phones)."
          : `GPS error: ${err.message}`
      );
    },
    {
      enableHighAccuracy: true,
      maximumAge: 3000,
      timeout: 15000,
    }
  );
}

async function stopTracking() {
  state.onDuty = false;
  if (state.watchId !== null) {
    navigator.geolocation.clearWatch(state.watchId);
    state.watchId = null;
  }
  if (state.simTimer) {
    clearInterval(state.simTimer);
    state.simTimer = null;
    el.simGpsBtn.textContent = "Simulate GPS Ride";
  }

  await releaseWakeLock();
  updateDutyButtonUI();

  el.gpsStatusText.textContent = "GPS Standby";
  el.gpsDot.className = "live-dot";
  el.speedReadout.textContent = "0 km/h";

  // Notify viewers that unit is off duty
  await publishVehicle(APP_CONFIG.defaultUnitId, {
    unit_id: APP_CONFIG.defaultUnitId,
    label: APP_CONFIG.defaultUnitLabel,
    lat: 15.1331,
    lng: 120.59,
    speed: 0,
    heading: 0,
    direction: state.direction,
    mode: state.mode,
    on_duty: false,
    last_updated: Date.now(),
  });
}

async function handlePosition(coords, bypassThrottle = false) {
  const now = Date.now();
  const lat = coords.latitude;
  const lng = coords.longitude;
  state.lastCoords = { lat, lng };
  const speedKmh = coords.speed != null && coords.speed >= 0 ? Math.round(coords.speed * 3.6) : 0;
  const heading = coords.heading != null && !Number.isNaN(coords.heading) ? Math.round(coords.heading) : 0;

  // Automatic real-time traffic detection from GPS speed
  if (speedKmh < 8) {
    if (!state.lowSpeedSinceMs) state.lowSpeedSinceMs = now;
    state.trafficStatus = now - state.lowSpeedSinceMs >= 20000 ? "heavy" : "moderate";
  } else if (speedKmh < 18) {
    state.lowSpeedSinceMs = null;
    state.trafficStatus = "moderate";
  } else {
    state.lowSpeedSinceMs = null;
    state.trafficStatus = "clear";
  }

  if (el.trafficBadgeRider) {
    const labelMap = { clear: "Traffic: Smooth", moderate: "Traffic: Moderate", heavy: "Traffic: Heavy" };
    el.trafficBadgeRider.textContent = labelMap[state.trafficStatus];
    el.trafficBadgeRider.className = `traffic-pill ${state.trafficStatus}`;
  }

  // Record route coordinates if recording is active
  if (state.isRecording) {
    state.recordedCoords.push([Number(lng.toFixed(6)), Number(lat.toFixed(6))]);
    el.recordRouteBtn.textContent = `Stop & Save (${state.recordedCoords.length} pts)`;
  }

  // Auto-switch direction when reaching either end terminal (within 50m)
  const autoDir = detectTerminalDirection(lat, lng, state.stops);
  if (autoDir && autoDir !== state.direction) {
    state.direction = autoDir;
    el.dirReadout.textContent = state.direction === "to_sm" ? "To SM" : "From SM";
  }

  el.gpsStatusText.textContent = "GPS Locked";
  el.gpsDot.className = "live-dot fresh";
  el.speedReadout.textContent = `${speedKmh} km/h`;

  if (!bypassThrottle && now - state.lastSentMs < APP_CONFIG.gpsUpdateIntervalMs) {
    return;
  }

  state.lastSentMs = now;
  state.lastPingTimestamp = now;
  updatePingTicker();

  await publishVehicle(APP_CONFIG.defaultUnitId, {
    unit_id: APP_CONFIG.defaultUnitId,
    label: APP_CONFIG.defaultUnitLabel,
    lat,
    lng,
    speed: speedKmh,
    heading,
    direction: state.direction,
    mode: state.mode,
    traffic_status: state.trafficStatus,
    on_duty: true,
    last_updated: now,
  });
}

function updateDutyButtonUI() {
  el.dutyBtn.classList.toggle("active", state.onDuty);
  el.dutyBtn.setAttribute("aria-pressed", String(state.onDuty));
  if (state.onDuty) {
    el.dutyBtnTitle.innerHTML = "ON DUTY •<br />TRACKING";
    el.dutyBtnSub.textContent = "Tap to Stop";
  } else {
    el.dutyBtnTitle.innerHTML = "START<br />TRACKING";
    el.dutyBtnSub.textContent = "Tap to go On Duty";
  }
}

function updatePingTicker() {
  if (!state.lastPingTimestamp) {
    el.pingReadout.textContent = "--";
    return;
  }
  const secs = Math.max(0, Math.floor((Date.now() - state.lastPingTimestamp) / 1000));
  el.pingReadout.textContent = secs < 2 ? "Just now" : `${secs}s ago`;
}

function showGpsError(msg) {
  el.gpsError.textContent = msg;
  el.gpsError.classList.remove("hidden");
}

/**
 * Record Route Path: lets the rider ride their motorcycle once along the real route
 * and export a ready-to-drop GeoJSON file.
 */
function toggleRouteRecording() {
  if (!state.isRecording) {
    state.isRecording = true;
    state.recordedCoords = [];
    el.recordRouteBtn.classList.add("recording");
    el.recordRouteBtn.textContent = "Stop & Save (0 pts)";
    if (!state.onDuty) startTracking();
    return;
  }

  state.isRecording = false;
  el.recordRouteBtn.classList.remove("recording");
  el.recordRouteBtn.textContent = "Record Route Path";

  if (state.recordedCoords.length < 2) {
    showGpsError("Need at least 2 GPS points to export a route.");
    return;
  }

  const geojson = {
    type: "FeatureCollection",
    features: [
      {
        type: "Feature",
        properties: {
          name: state.direction === "to_sm" ? "To SM Station" : "From SM Station",
          direction: state.direction,
          recordedAt: new Date().toISOString(),
        },
        geometry: {
          type: "LineString",
          coordinates: state.recordedCoords,
        },
      },
    ],
  };

  const blob = new Blob([JSON.stringify(geojson, null, 2)], { type: "application/geo+json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `route_${state.direction}.geojson`;
  a.click();
  URL.revokeObjectURL(url);
}

/**
 * Simulate GPS Ride from the Rider page (great for testing Live Map sync indoors).
 */
function toggleSimulatedGps() {
  if (state.simTimer) {
    stopTracking();
    return;
  }
  if (!state.routeToSm?.features?.length) {
    showGpsError("Route file not loaded yet.");
    return;
  }

  state.onDuty = true;
  state.simProgressKm = 0;
  updateDutyButtonUI();
  el.simGpsBtn.textContent = "Stop Sim GPS";
  el.gpsError.classList.add("hidden");

  const line = state.routeToSm.features[0];
  const totalKm = turf.length(line, { units: "kilometers" });

  const tick = () => {
    state.simProgressKm = (state.simProgressKm + 0.1) % totalKm;
    const pt = turf.along(line, state.simProgressKm, { units: "kilometers" });
    const [lng, lat] = pt.geometry.coordinates;
    handlePosition(
      {
        latitude: lat,
        longitude: lng,
        speed: state.mode === "motorcycle" ? 7.8 : 4.5, // m/s (~28 km/h or ~16 km/h)
        heading: 0,
      },
      true
    );
  };

  tick();
  state.simTimer = setInterval(tick, 1500);
}

init();
