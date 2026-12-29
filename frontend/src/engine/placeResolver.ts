import type { JourneySegment } from "../types/timeline";
import { haversineKm } from "./geo";

export type PlaceEntry = [string, number, number]; // [name, lat, lng]

let _gazetteer: PlaceEntry[] | null = null;
let _loading: Promise<PlaceEntry[]> | null = null;

function isPlaceholderLabel(label: string | null | undefined): boolean {
  const s = (label || "").trim().toLowerCase().replace(/[_-]+/g, " ");
  if (!s || s.length < 2) return true;
  if (s.includes("°")) return true;
  if (
    s.includes("inferred ") ||
    s.includes("private area") ||
    s.includes("masked") ||
    s.includes("home area") ||
    s.includes("home address") ||
    s.includes("work area") ||
    s.includes("work address") ||
    s.includes("departure area") ||
    s.includes("arrival area") ||
    s.includes("sensitive area")
  ) {
    return true;
  }
  return ["home", "work", "office", "residence", "unknown", "stop", "start", "end"].includes(s);
}

export async function loadPlaceGazetteer(): Promise<PlaceEntry[]> {
  if (_gazetteer) return _gazetteer;
  if (_loading) return _loading;
  _loading = (async () => {
    try {
      const resp = await fetch("/data/places_gazetteer.json");
      if (!resp.ok) return [];
      const data = await resp.json();
      if (Array.isArray(data)) {
        _gazetteer = data;
        return data;
      }
      return [];
    } catch {
      return [];
    }
  })();
  return _loading;
}

export function resolveNearestPlace(
  lat: number,
  lng: number,
  places: PlaceEntry[],
  maxDistKm = 85
): string {
  if (!places?.length || !Number.isFinite(lat) || !Number.isFinite(lng)) return "";
  // Quick bounding-box pre-filter (~1 deg ~ 111 km)
  const latTol = maxDistKm / 100;
  const lngTol = maxDistKm / Math.max(25, 100 * Math.cos((lat * Math.PI) / 180));
  let bestName = "";
  let bestDist = maxDistKm;

  for (let i = 0; i < places.length; i++) {
    const p = places[i];
    const pLat = p[1];
    const pLng = p[2];
    if (Math.abs(pLat - lat) > latTol || Math.abs(pLng - lng) > lngTol) continue;
    const d = haversineKm(lat, lng, pLat, pLng);
    if (d < bestDist) {
      bestDist = d;
      bestName = p[0];
    }
  }
  return bestName;
}

export function enrichJourneysWithPlaces(
  journeys: JourneySegment[],
  places: PlaceEntry[]
): JourneySegment[] {
  if (!places?.length || !journeys?.length) return journeys;
  return journeys.map((j) => {
    const startLabel = isPlaceholderLabel(j.start_label)
      ? resolveNearestPlace(j.start_location.lat, j.start_location.lng, places, 85) || j.start_label
      : j.start_label;
    const endLabel = isPlaceholderLabel(j.end_label)
      ? resolveNearestPlace(j.end_location.lat, j.end_location.lng, places, 85) || j.end_label
      : j.end_label;

    // Populate major intermediate passing towns along longer routes (> 45 km)
    let viaPoints = j.via_points || [];
    if (!viaPoints.length && j.distance_km >= 45 && j.waypoints?.length >= 6) {
      const found: Array<{ lat: number; lng: number; label: string; frac: number }> = [];
      const seen = new Set<string>([
        (startLabel || "").toLowerCase(),
        (endLabel || "").toLowerCase(),
      ]);
      const sampleCount = Math.min(8, Math.max(3, Math.floor(j.distance_km / 65)));
      for (let s = 1; s < sampleCount; s++) {
        const frac = s / sampleCount;
        const idx = Math.min(j.waypoints.length - 1, Math.round(frac * (j.waypoints.length - 1)));
        const wp = j.waypoints[idx];
        const nm = resolveNearestPlace(wp.lat, wp.lng, places, 38);
        if (nm && !seen.has(nm.toLowerCase())) {
          seen.add(nm.toLowerCase());
          found.push({ lat: wp.lat, lng: wp.lng, label: nm, frac });
        }
      }
      if (found.length) viaPoints = found;
    }

    return {
      ...j,
      start_label: startLabel,
      end_label: endLabel,
      via_points: viaPoints,
    };
  });
}
