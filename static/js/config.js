/**
 * E-Jeep Tracker (Motorcycle Prototype) — App & Firebase Configuration
 *
 * 100% Free Stack:
 * - Leave firebaseConfig empty to run in instant Local Real-Time Sync mode
 *   (syncs live between index.html and rider.html on the same device/browser).
 * - Paste your free Firebase Spark Plan credentials below when ready to go live
 *   across phones over mobile data.
 */
export const APP_CONFIG = {
  appName: "E-Jeep Tracker",
  defaultUnitId: "moto-01",
  defaultUnitLabel: "Unit #1 (Moto)",
  gpsUpdateIntervalMs: 5000,
  staleThresholdSeconds: 120,
  terminalSwitchRadiusMeters: 50,
  defaultCenter: [15.1495, 120.5875],
  defaultZoom: 14,
  // Peak hours in local 24h time (7-9 AM and 5-8 PM)
  peakHours: [
    [7, 9],
    [17, 20],
  ],
  firebaseConfig: {
    apiKey: "AIzaSyC7Ha2b23BxEjR9abQLXpSAnSlCXkEIr0o",
    authDomain: "e-jeeptracker.firebaseapp.com",
    databaseURL: "https://e-jeeptracker-default-rtdb.asia-southeast1.firebasedatabase.app",
    projectId: "e-jeeptracker",
    storageBucket: "e-jeeptracker.firebasestorage.app",
    messagingSenderId: "70273822028",
    appId: "1:70273822028:web:11a063db4efe56b53273e9",
  },
};

export function isFirebaseConfigured() {
  const cfg = APP_CONFIG.firebaseConfig;
  return Boolean(cfg && cfg.apiKey && cfg.databaseURL && cfg.projectId);
}
