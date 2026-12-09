import type { GeoPoint, GeoValidationResult, ProjectLocation } from "./types";

const EARTH_RADIUS_M = 6371008.8;

const toRad = (deg: number) => (deg * Math.PI) / 180;

/** Haversine great-circle distance in meters. */
export function haversineMeters(a: { latitude: number; longitude: number }, b: { latitude: number; longitude: number }): number {
  const dLat = toRad(b.latitude - a.latitude);
  const dLon = toRad(b.longitude - a.longitude);
  const lat1 = toRad(a.latitude);
  const lat2 = toRad(b.latitude);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function formatDistance(m: number): string {
  if (m < 1000) return `${m.toFixed(0)} m`;
  return `${(m / 1000).toFixed(2)} km`;
}

/**
 * Browser GPS cannot guarantee perfect fake-GPS detection (this is a documented
 * limitation, not a promise). We therefore compute a *risk score* from signals
 * that are observable in the browser and let the backend decide. Signals used:
 *  - accuracy == 0 or absurdly small/high
 *  - stale fix (position taken long before submission)
 *  - frozen coordinates across consecutive fixes (replayed fixture)
 *  - coordinates snapped to an exact grid / too round
 *  - impossible travel speed between the last two fixes
 *  - manual/injected source or missing altitude on a GPS-sourced fix
 */
export interface GeoHistoryEntry {
  latitude: number;
  longitude: number;
  accuracy: number;
  timestamp: number;
}

export interface GeoContext {
  history: GeoHistoryEntry[];
  lastFixAgeMs: number;
}

export function analyseGeoSignals(point: GeoPoint, ctx: GeoContext): { flags: string[]; score: number } {
  const flags: string[] = [];
  let score = 0;

  if (!Number.isFinite(point.latitude) || !Number.isFinite(point.longitude)) {
    flags.push("COORD_INVALID");
    score += 60;
  }
  if (Math.abs(point.latitude) > 90 || Math.abs(point.longitude) > 180) {
    flags.push("COORD_OUT_OF_RANGE");
    score += 60;
  }

  if (!Number.isFinite(point.accuracy) || point.accuracy <= 0) {
    flags.push("ACCURACY_MISSING");
    score += 35;
  } else if (point.accuracy < 0.5) {
    flags.push("ACCURACY_IMPOSSIBLY_PERFECT");
    score += 30;
  } else if (point.accuracy > 500) {
    flags.push("ACCURACY_VERY_LOW");
    score += 20;
  }

  if (ctx.lastFixAgeMs > 90_000) {
    flags.push("STALE_FIX");
    score += 15;
  }

  if (point.source === "MANUAL") {
    flags.push("MANUAL_COORDINATE");
    score += 55;
  }
  if (point.source === "NETWORK") {
    flags.push("NETWORK_LOCATION_ONLY");
    score += 12;
  }
  if (point.source === "GPS" && (point.altitude === null || point.altitude === undefined) && point.accuracy < 30) {
    flags.push("NO_ALTITUDE_FROM_GPS");
    score += 8;
  }

  const roundLat = Number(point.latitude.toFixed(3));
  const roundLon = Number(point.longitude.toFixed(3));
  if (roundLat === point.latitude && roundLon === point.longitude) {
    flags.push("SNAPPED_GRID_COORDS");
    score += 25;
  }

  const hist = ctx.history.filter((h) => h.timestamp < (point.timestamp ?? Date.now()));
  const prev = hist[hist.length - 1];
  if (prev) {
    const dt = ((point.timestamp ?? Date.now()) - prev.timestamp) / 1000;
    if (dt > 1 && dt < 3600) {
      const dist = haversineMeters(prev, point);
      const speed = dist / dt; // m/s
      if (speed > 62) {
        flags.push("IMPOSSIBLE_TRAVEL");
        score += 45;
      }
    }
    if (
      Math.abs(prev.latitude - point.latitude) < 1e-7 &&
      Math.abs(prev.longitude - point.longitude) < 1e-7 &&
      prev.accuracy === point.accuracy
    ) {
      flags.push("FROZEN_FIX");
      score += 25;
    }
  }

  if (point.speed !== null && point.speed !== undefined && point.speed > 62) {
    flags.push("REPORTED_SPEED_TOO_HIGH");
    score += 30;
  }

  return { flags, score: Math.min(100, score) };
}

export function validateGeofence(
  point: GeoPoint,
  location: Pick<ProjectLocation, "latitude" | "longitude" | "geofence_radius_m" | "max_gps_accuracy_m" | "name">,
  ctx: GeoContext
): GeoValidationResult {
  const distance_m = haversineMeters(point, location);
  const radius_m = location.geofence_radius_m;
  const accuracy_required_m = Math.max(5, location.max_gps_accuracy_m);
  const within = distance_m <= radius_m;
  const accuracy_ok = point.accuracy > 0 && point.accuracy <= accuracy_required_m;
  const { flags, score } = analyseGeoSignals(point, ctx);

  let reason = "Lokasi valid di dalam radius geofence.";
  let ok = within && accuracy_ok;

  if (!within) {
    reason = `Anda berada ${formatDistance(distance_m)} dari ${location.name} (radius ${formatDistance(radius_m)}). Absensi normal ditolak, gunakan pengajuan manual.`;
  } else if (!accuracy_ok) {
    reason = `Akurasi GPS ${point.accuracy.toFixed(0)} m melebihi batas ${accuracy_required_m} m. Ambil ulang lokasi di area terbuka, lokasi belum dinyatakan valid.`;
  } else if (score >= 60) {
    ok = false;
    reason = "Sinyal lokasi tidak konsisten (indikasi lokasi palsu/disimulasikan). Absensi ditolak untuk review manual.";
  } else if (flags.length) {
    reason = "Lokasi valid dengan beberapa peringatan integritas (dicatat untuk audit).";
  }

  return {
    ok,
    distance_m,
    radius_m,
    accuracy_m: point.accuracy,
    within,
    accuracy_ok,
    accuracy_required_m,
    risk_flags: flags,
    risk_score: score,
    reason,
  };
}

export function getCurrentPosition(opts?: { timeout?: number; highAccuracy?: boolean }): Promise<GeoPoint> {
  return new Promise((resolve, reject) => {
    if (!("geolocation" in navigator)) {
      reject(new Error("Browser tidak mendukung Geolocation API."));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const c = pos.coords;
        resolve({
          latitude: c.latitude,
          longitude: c.longitude,
          accuracy: c.accuracy,
          altitude: c.altitude ?? null,
          heading: c.heading ?? null,
          speed: c.speed ?? null,
          timestamp: pos.timestamp,
          age_ms: Date.now() - pos.timestamp,
          source: /android.*chrome|chrome/i.test(navigator.userAgent) ? "GPS" : "GPS",
        });
      },
      (err) => reject(new Error(geoErrorText(err))),
      {
        enableHighAccuracy: opts?.highAccuracy ?? true,
        timeout: opts?.timeout ?? 20000,
        maximumAge: 0,
      }
    );
  });
}

function geoErrorText(err: GeolocationPositionError): string {
  switch (err.code) {
    case 1:
      return "Izin lokasi ditolak. Aktifkan izin GPS untuk browser ini.";
    case 2:
      return "Posisi tidak tersedia. Coba pindah ke area dengan sinyal GPS lebih baik.";
    case 3:
      return "Waktu pengambilan lokasi habis (timeout). Coba lagi.";
    default:
      return err.message || "Gagal mengambil lokasi.";
  }
}

export async function waitForAccurateFix(params: {
  targetAccuracy: number;
  attempts?: number;
  onProgress?: (p: GeoPoint, attempt: number) => void;
}): Promise<GeoPoint> {
  const attempts = params.attempts ?? 4;
  let best: GeoPoint | null = null;
  for (let i = 0; i < attempts; i++) {
    try {
      const p = await getCurrentPosition({ timeout: 15000 });
      params.onProgress?.(p, i + 1);
      if (!best || p.accuracy < best.accuracy) best = p;
      if (p.accuracy <= params.targetAccuracy) return p;
    } catch (e) {
      if (i === attempts - 1) throw e;
    }
    await new Promise((r) => setTimeout(r, 1200));
  }
  if (!best) throw new Error("Tidak dapat memperoleh lokasi dari perangkat.");
  return best;
}
