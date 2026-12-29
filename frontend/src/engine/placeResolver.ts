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
  maxDistKm = 25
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

const GEOCODE_CACHE_KEY = "trs_geocode_cache_v2";

function readGeoCache(): Record<string, string> {
  try {
    const raw = localStorage.getItem(GEOCODE_CACHE_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function writeGeoCache(cache: Record<string, string>): void {
  try {
    localStorage.setItem(GEOCODE_CACHE_KEY, JSON.stringify(cache));
  } catch {
    // ignore storage quota errors
  }
}

function extractBestAreaName(addr: Record<string, any> | undefined): string {
  if (!addr) return "";
  // Always prefer main town / taluk / city / district within a 10 km area (no tiny 2 km hamlets like Debbagatta)
  const candidates = [
    addr.town,
    addr.city,
    addr.municipality,
    addr.county,
    addr.state_district,
    addr.city_district,
    addr.village,
  ];
  for (const c of candidates) {
    if (typeof c === "string" && c.trim().length >= 2) {
      return c
        .replace(/\s+(Taluku|Taluka|Taluk|Tehsil|Hobli|District|Division)$/i, "")
        .trim();
    }
  }
  return "";
}

async function lookupRoundedArea(
  lat: number,
  lng: number,
  cache: Record<string, string>
): Promise<string> {
  // Group into ~10 km grid (0.1°) so one native area resolves consistently to its main town/taluk
  const rLat = Math.round(lat * 10) / 10;
  const rLng = Math.round(lng * 10) / 10;
  const key = `T10:${rLat.toFixed(1)},${rLng.toFixed(1)}`;
  if (key in cache) return cache[key];

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 3000);
  try {
    const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${rLat}&lon=${rLng}&zoom=10&addressdetails=1&accept-language=en`;
    const resp = await fetch(url, { signal: ctrl.signal });
    if (!resp.ok) return "";
    const data = await resp.json();
    const name = extractBestAreaName(data?.address);
    if (name) {
      cache[key] = name;
      writeGeoCache(cache);
    }
    return name;
  } catch {
    return "";
  } finally {
    clearTimeout(timer);
  }
}

export async function enrichJourneysWithPlaces(
  journeys: JourneySegment[],
  places: PlaceEntry[],
  options?: { offlineOnly?: boolean }
): Promise<JourneySegment[]> {
  if (!journeys?.length) return journeys;
  const cache = options?.offlineOnly ? {} : readGeoCache();
  let liveLookupsLeft = options?.offlineOnly ? 0 : 14;

  const resolveSmart = async (lat: number, lng: number, fallbackLabel: string): Promise<string> => {
    if (!isPlaceholderLabel(fallbackLabel)) return fallbackLabel;
    // Check ~10 km grid localStorage cache first
    const rLat = Math.round(lat * 10) / 10;
    const rLng = Math.round(lng * 10) / 10;
    const key = `T10:${rLat.toFixed(1)},${rLng.toFixed(1)}`;
    if (!options?.offlineOnly && cache[key]) return cache[key];

    if (!options?.offlineOnly && liveLookupsLeft > 0) {
      liveLookupsLeft--;
      const area = await lookupRoundedArea(lat, lng, cache);
      if (area) {
        await new Promise((r) => setTimeout(r, 150));
        return area;
      }
    }
    return resolveNearestPlace(lat, lng, places, 25) || fallbackLabel;
  };

  const out: JourneySegment[] = [];
  for (const j of journeys) {
    const startLabel = await resolveSmart(j.start_location.lat, j.start_location.lng, j.start_label);
    const endLabel = await resolveSmart(j.end_location.lat, j.end_location.lng, j.end_label);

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
        const nm = resolveNearestPlace(wp.lat, wp.lng, places, 18);
        if (nm && !seen.has(nm.toLowerCase())) {
          seen.add(nm.toLowerCase());
          found.push({ lat: wp.lat, lng: wp.lng, label: nm, frac });
        }
      }
      if (found.length) viaPoints = found;
    }

    out.push({
      ...j,
      start_label: startLabel,
      end_label: endLabel,
      via_points: viaPoints,
    });
  }
  return out;
}
