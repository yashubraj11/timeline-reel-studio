import type { GeoBounds } from "../types/timeline";

const EARTH_RADIUS_KM = 6371.0088;

export function isValidCoord(lat: unknown, lng: unknown): boolean {
  if (typeof lat !== "number" || typeof lng !== "number") return false;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return false;
  if (Math.abs(lat) < 1e-6 && Math.abs(lng) < 1e-6) return false;
  return true;
}

export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = Math.PI / 180;
  const p1 = lat1 * toRad;
  const p2 = lat2 * toRad;
  const dp = (lat2 - lat1) * toRad;
  const dl = (lng2 - lng1) * toRad;
  const a =
    Math.sin(dp / 2) ** 2 +
    Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
  return EARTH_RADIUS_KM * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
}

export function pathDistanceKm(coords: Array<[number, number]>): number {
  if (coords.length < 2) return 0;
  let total = 0;
  for (let i = 1; i < coords.length; i++) {
    total += haversineKm(coords[i - 1][0], coords[i - 1][1], coords[i][0], coords[i][1]);
  }
  return total;
}

export function latLngToWorldPx(
  lat: number,
  lng: number,
  zoom: number,
  tileSize = 256
): [number, number] {
  const latC = Math.max(-85.05112878, Math.min(85.05112878, lat));
  const scale = tileSize * 2 ** zoom;
  const x = ((lng + 180) / 360) * scale;
  const sinLat = Math.sin((latC * Math.PI) / 180);
  const y = (0.5 - Math.log((1 + sinLat) / (1 - sinLat)) / (4 * Math.PI)) * scale;
  return [x, y];
}

export function computeBounds(
  points: Array<[number, number]>,
  paddingRatio = 0.16
): GeoBounds | null {
  if (!points.length) return null;
  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLng = Infinity;
  let maxLng = -Infinity;
  for (const [lat, lng] of points) {
    if (lat < minLat) minLat = lat;
    if (lat > maxLat) maxLat = lat;
    if (lng < minLng) minLng = lng;
    if (lng > maxLng) maxLng = lng;
  }
  const latSpan = Math.max(0.005, maxLat - minLat);
  const lngSpan = Math.max(0.005, maxLng - minLng);
  const padLat = latSpan * paddingRatio;
  const padLng = lngSpan * paddingRatio;
  return {
    min_lat: Math.max(-85, minLat - padLat),
    max_lat: Math.min(85, maxLat + padLat),
    min_lng: Math.max(-180, minLng - padLng),
    max_lng: Math.min(180, maxLng + padLng),
  };
}

export function boundsDiagKm(b: GeoBounds | null): number {
  if (!b) return 0;
  return haversineKm(b.min_lat, b.min_lng, b.max_lat, b.max_lng);
}

export function padBoundsMinSpan(b: GeoBounds | null, minSpanKm = 6.0): GeoBounds | null {
  if (!b) return null;
  const cLat = (b.min_lat + b.max_lat) * 0.5;
  const cLng = (b.min_lng + b.max_lng) * 0.5;
  const minDlat = minSpanKm / 111.0;
  const cosLat = Math.max(0.25, Math.abs(Math.cos((cLat * Math.PI) / 180)));
  const minDlng = minSpanKm / (111.0 * cosLat);
  const halfLat = Math.max((b.max_lat - b.min_lat) * 0.5, minDlat * 0.5);
  const halfLng = Math.max((b.max_lng - b.min_lng) * 0.5, minDlng * 0.5);
  return {
    min_lat: Math.max(-85, cLat - halfLat),
    max_lat: Math.min(85, cLat + halfLat),
    min_lng: Math.max(-180, cLng - halfLng),
    max_lng: Math.min(180, cLng + halfLng),
  };
}

export function formatDistance(km: number): string {
  if (km >= 1000) return `${Math.round(km).toLocaleString()} km`;
  if (km >= 100) return `${Math.round(km)} km`;
  if (km >= 10) return `${km.toFixed(1)} km`;
  return `${km.toFixed(2)} km`;
}

export function generalizedCoordLabel(lat: number, lng: number): string {
  const ns = lat >= 0 ? "N" : "S";
  const ew = lng >= 0 ? "E" : "W";
  return `${Math.abs(lat).toFixed(1)}°${ns}, ${Math.abs(lng).toFixed(1)}°${ew}`;
}

export function humanModeName(mode: string): string {
  const mapping: Record<string, string> = {
    FLYING: "Flight",
    POSSIBLE_FLIGHT: "Estimated Flight",
    IN_PASSENGER_VEHICLE: "Passenger Vehicle",
    IN_CAR: "Car",
    CAR: "Car",
    DRIVING: "Driving",
    IN_TRAIN: "Train",
    IN_SUBWAY: "Subway",
    IN_TRAM: "Tram",
    IN_BUS: "Bus",
    IN_FERRY: "Ferry",
    CYCLING: "Cycling",
    MOTORCYCLING: "Motorcycle",
    WALKING: "Walking",
    RUNNING: "Running",
    HIKING: "Hiking",
    IN_VEHICLE: "Vehicle",
    UNKNOWN: "Unknown",
  };
  return mapping[(mode || "UNKNOWN").toUpperCase()] || mode.replace(/_/g, " ");
}

export function greatCircleArc(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
  steps = 48
): Array<[number, number]> {
  const toRad = Math.PI / 180;
  const toDeg = 180 / Math.PI;
  const p1 = lat1 * toRad;
  const l1 = lng1 * toRad;
  const p2 = lat2 * toRad;
  const l2 = lng2 * toRad;
  const d =
    2 *
    Math.asin(
      Math.min(
        1,
        Math.sqrt(
          Math.sin((p2 - p1) / 2) ** 2 +
            Math.cos(p1) * Math.cos(p2) * Math.sin((l2 - l1) / 2) ** 2
        )
      )
    );
  if (d < 1e-6) return [[lat1, lng1], [lat2, lng2]];
  const sinD = Math.sin(d);
  const out: Array<[number, number]> = [];
  for (let i = 0; i <= steps; i++) {
    const f = i / steps;
    const a = Math.sin((1 - f) * d) / sinD;
    const b = Math.sin(f * d) / sinD;
    const x = a * Math.cos(p1) * Math.cos(l1) + b * Math.cos(p2) * Math.cos(l2);
    const y = a * Math.cos(p1) * Math.sin(l1) + b * Math.cos(p2) * Math.sin(l2);
    const z = a * Math.sin(p1) + b * Math.sin(p2);
    out.push([Math.atan2(z, Math.sqrt(x * x + y * y)) * toDeg, Math.atan2(y, x) * toDeg]);
  }
  return out;
}

export function chaikinSmooth(coords: Array<[number, number]>, iterations = 2): Array<[number, number]> {
  if (coords.length < 3) return coords;
  let pts = coords.slice();
  for (let it = 0; it < iterations; it++) {
    const next: Array<[number, number]> = [pts[0]];
    for (let i = 0; i < pts.length - 1; i++) {
      const p0 = pts[i];
      const p1 = pts[i + 1];
      next.push([0.75 * p0[0] + 0.25 * p1[0], 0.75 * p0[1] + 0.25 * p1[1]]);
      next.push([0.25 * p0[0] + 0.75 * p1[0], 0.25 * p0[1] + 0.75 * p1[1]]);
    }
    next.push(pts[pts.length - 1]);
    pts = next;
  }
  return pts;
}

export function resamplePolyline(coords: Array<[number, number]>, targetPoints = 88): Array<[number, number]> {
  if (coords.length < 2) return coords;
  const cum: number[] = [0];
  for (let i = 1; i < coords.length; i++) {
    cum.push(cum[i - 1] + haversineKm(coords[i - 1][0], coords[i - 1][1], coords[i][0], coords[i][1]));
  }
  const total = cum[cum.length - 1];
  if (total < 1e-6) return coords;
  const out: Array<[number, number]> = [];
  let segIdx = 0;
  for (let i = 0; i < targetPoints; i++) {
    const dist = (i / Math.max(1, targetPoints - 1)) * total;
    while (segIdx < cum.length - 2 && cum[segIdx + 1] < dist) segIdx++;
    const d0 = cum[segIdx];
    const d1 = cum[segIdx + 1];
    const t = (dist - d0) / Math.max(1e-9, d1 - d0);
    out.push([
      coords[segIdx][0] + t * (coords[segIdx + 1][0] - coords[segIdx][0]),
      coords[segIdx][1] + t * (coords[segIdx + 1][1] - coords[segIdx][1]),
    ]);
  }
  return out;
}
