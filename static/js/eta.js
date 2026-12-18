import { APP_CONFIG } from "./config.js";

export function isPeakHour(date = new Date()) {
  const hour = date.getHours();
  return APP_CONFIG.peakHours.some(([start, end]) => hour >= start && hour < end);
}

export function getAverageSpeedKmh(mode, speedsKmh) {
  const profile = speedsKmh?.[mode] || speedsKmh?.motorcycle || { peak: 22, offPeak: 30 };
  return isPeakHour() ? profile.peak : profile.offPeak;
}

export function getAgeSeconds(lastUpdatedMs, nowMs = Date.now()) {
  if (!lastUpdatedMs) return Infinity;
  return Math.max(0, Math.floor((nowMs - lastUpdatedMs) / 1000));
}

export function formatFreshness(ageSeconds) {
  if (!Number.isFinite(ageSeconds)) return "No signal";
  if (ageSeconds < 5) return "Updated just now";
  if (ageSeconds < 60) return `Updated ${ageSeconds} sec ago`;
  const mins = Math.floor(ageSeconds / 60);
  return `Updated ${mins} min ago`;
}

/**
 * Snap a vehicle onto the route GeoJSON line and compute road distance + ETA to a stop.
 * Uses Turf.js (global `turf` loaded in HTML).
 */
export function calculateStopEta(vehicle, stop, routeGeoJson, speedsKmh) {
  if (!vehicle || !stop || !routeGeoJson?.features?.length) return null;

  const line = routeGeoJson.features[0];
  const vehiclePt = turf.point([vehicle.lng, vehicle.lat]);
  const stopPt = turf.point([stop.lng, stop.lat]);

  const snappedVehicle = turf.nearestPointOnLine(line, vehiclePt, { units: "kilometers" });
  const snappedStop = turf.nearestPointOnLine(line, stopPt, { units: "kilometers" });

  const vehicleLocKm = snappedVehicle.properties.location;
  const stopLocKm = snappedStop.properties.location;
  const remainingKm = stopLocKm - vehicleLocKm;

  // Vehicle already passed this stop along this direction
  if (remainingKm < -0.08) {
    return null;
  }

  const clampedKm = Math.max(0, remainingKm);
  const avgSpeedKmh = getAverageSpeedKmh(vehicle.mode || "motorcycle", speedsKmh);
  const rawMinutes = (clampedKm / avgSpeedKmh) * 60;
  const roundedMinutes = Math.max(1, Math.round(rawMinutes));

  return {
    unitId: vehicle.unit_id || "moto-01",
    mode: vehicle.mode || "motorcycle",
    remainingKm: clampedKm,
    avgSpeedKmh,
    minutes: clampedKm < 0.12 ? 0 : roundedMinutes,
    label: clampedKm < 0.12 ? "Arriving now" : `About ${roundedMinutes} min`,
    ageSeconds: getAgeSeconds(vehicle.last_updated),
  };
}

/**
 * Check if a coordinate is within `radiusMeters` of a terminal stop.
 */
export function detectTerminalDirection(lat, lng, stops, radiusMeters = APP_CONFIG.terminalSwitchRadiusMeters) {
  if (!Array.isArray(stops)) return null;
  const current = turf.point([lng, lat]);
  for (const stop of stops) {
    if (!stop.isTerminal || !stop.terminalDirection) continue;
    const target = turf.point([stop.lng, stop.lat]);
    const distMeters = turf.distance(current, target, { units: "kilometers" }) * 1000;
    if (distMeters <= radiusMeters) {
      return stop.terminalDirection;
    }
  }
  return null;
}
