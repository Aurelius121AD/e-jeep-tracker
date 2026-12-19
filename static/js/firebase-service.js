import { APP_CONFIG, isFirebaseConfigured } from "./config.js";

const LOCAL_STORAGE_KEY = "ejeep_tracker_vehicles_v1";
const CHANNEL_NAME = "ejeep-tracker-live";

let fbInitialized = false;
let fbDb = null;
let fbAuth = null;
let fbModules = null;

async function ensureFirebase() {
  if (fbInitialized) return;
  const [appMod, dbMod, authMod] = await Promise.all([
    import("https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js"),
    import("https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js"),
    import("https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js"),
  ]);
  const app = appMod.initializeApp(APP_CONFIG.firebaseConfig);
  fbDb = dbMod.getDatabase(app);
  fbAuth = authMod.getAuth(app);
  fbModules = { dbMod, authMod };
  fbInitialized = true;
}

function readLocalVehicles() {
  try {
    const raw = localStorage.getItem(LOCAL_STORAGE_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function writeLocalVehicle(unitId, data) {
  const all = readLocalVehicles();
  if (data === null) {
    delete all[unitId];
  } else {
    all[unitId] = data;
  }
  localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(all));
  return all;
}

export function getBackendName() {
  return isFirebaseConfigured() ? "Firebase Live" : "Local Sync";
}

export async function subscribeVehicles(onUpdate) {
  if (isFirebaseConfigured()) {
    await ensureFirebase();
    const { ref, onValue } = fbModules.dbMod;
    const vehiclesRef = ref(fbDb, "vehicles");
    const unsub = onValue(vehiclesRef, (snap) => {
      onUpdate(snap.val() || {});
    });
    return () => unsub();
  }

  // Local real-time sync (BroadcastChannel + localStorage across tabs)
  const channel = "BroadcastChannel" in window ? new BroadcastChannel(CHANNEL_NAME) : null;
  const emit = () => onUpdate(readLocalVehicles());

  const onStorage = (e) => {
    if (e.key === LOCAL_STORAGE_KEY) emit();
  };
  window.addEventListener("storage", onStorage);
  if (channel) {
    channel.onmessage = () => emit();
  }

  emit();
  return () => {
    window.removeEventListener("storage", onStorage);
    if (channel) channel.close();
  };
}

export async function publishVehicle(unitId, payload) {
  if (isFirebaseConfigured()) {
    await ensureFirebase();
    const { ref, set } = fbModules.dbMod;
    await set(ref(fbDb, `vehicles/${unitId}`), payload);
    return;
  }

  writeLocalVehicle(unitId, payload);
  if ("BroadcastChannel" in window) {
    const ch = new BroadcastChannel(CHANNEL_NAME);
    ch.postMessage({ type: "vehicle-update", unitId });
    ch.close();
  }
}

const LOCAL_INCIDENT_KEY = "ejeep_tracker_incident_v1";

export async function subscribeIncident(onUpdate) {
  if (isFirebaseConfigured()) {
    await ensureFirebase();
    const { ref, onValue } = fbModules.dbMod;
    const incRef = ref(fbDb, "incidents/active");
    const unsub = onValue(incRef, (snap) => onUpdate(snap.val() || null));
    return () => unsub();
  }

  const channel = "BroadcastChannel" in window ? new BroadcastChannel(CHANNEL_NAME) : null;
  const readLocal = () => {
    try {
      return JSON.parse(localStorage.getItem(LOCAL_INCIDENT_KEY) || "null");
    } catch {
      return null;
    }
  };
  const emit = () => onUpdate(readLocal());
  const onStorage = (e) => {
    if (e.key === LOCAL_INCIDENT_KEY) emit();
  };
  window.addEventListener("storage", onStorage);
  if (channel) channel.onmessage = () => emit();
  emit();
  return () => {
    window.removeEventListener("storage", onStorage);
    if (channel) channel.close();
  };
}

export async function publishIncident(incidentPayload) {
  if (isFirebaseConfigured()) {
    await ensureFirebase();
    const { ref, set } = fbModules.dbMod;
    await set(ref(fbDb, "incidents/active"), incidentPayload);
    return;
  }

  if (incidentPayload === null) {
    localStorage.removeItem(LOCAL_INCIDENT_KEY);
  } else {
    localStorage.setItem(LOCAL_INCIDENT_KEY, JSON.stringify(incidentPayload));
  }
  if ("BroadcastChannel" in window) {
    const ch = new BroadcastChannel(CHANNEL_NAME);
    ch.postMessage({ type: "incident-update" });
    ch.close();
  }
}

export async function onAuthChange(callback) {
  if (!isFirebaseConfigured()) {
    callback({ uid: "local-rider", email: "prototype@local" });
    return () => {};
  }
  await ensureFirebase();
  return fbModules.authMod.onAuthStateChanged(fbAuth, callback);
}

export async function signInRider(email, password) {
  if (!isFirebaseConfigured()) {
    return { uid: "local-rider", email };
  }
  await ensureFirebase();
  const cred = await fbModules.authMod.signInWithEmailAndPassword(fbAuth, email, password);
  return cred.user;
}

export async function signOutRider() {
  if (!isFirebaseConfigured()) return;
  await ensureFirebase();
  await fbModules.authMod.signOut(fbAuth);
}
