import type { ClassificationStatus, JourneySegment, ModeStatistics } from "../types/timeline";
import { haversineKm } from "./geo";

export interface ModeDescriptor {
  canonical_type: string;
  display_name: string;
  filter_group: string;
  vehicle_icon: string;
  route_style: string;
}

const MODE_DESCRIPTORS: Record<string, ModeDescriptor> = {
  MOTORCYCLING: { canonical_type: "MOTORCYCLING", display_name: "Motorcycle", filter_group: "motorcycle", vehicle_icon: "motorcycle", route_style: "motorcycle" },
  IN_PASSENGER_VEHICLE: { canonical_type: "IN_PASSENGER_VEHICLE", display_name: "Passenger Vehicle", filter_group: "car", vehicle_icon: "car", route_style: "passenger_vehicle" },
  IN_CAR: { canonical_type: "IN_CAR", display_name: "Car", filter_group: "car", vehicle_icon: "car", route_style: "car" },
  CAR: { canonical_type: "IN_CAR", display_name: "Car", filter_group: "car", vehicle_icon: "car", route_style: "car" },
  DRIVING: { canonical_type: "DRIVING", display_name: "Driving", filter_group: "car", vehicle_icon: "car", route_style: "car" },
  IN_VEHICLE: { canonical_type: "IN_VEHICLE", display_name: "Vehicle", filter_group: "car", vehicle_icon: "car", route_style: "car" },
  IN_TAXI: { canonical_type: "IN_TAXI", display_name: "Taxi", filter_group: "car", vehicle_icon: "car", route_style: "car" },
  IN_BUS: { canonical_type: "IN_BUS", display_name: "Bus", filter_group: "bus", vehicle_icon: "bus", route_style: "bus" },
  IN_TRAIN: { canonical_type: "IN_TRAIN", display_name: "Train", filter_group: "train", vehicle_icon: "train", route_style: "rail" },
  IN_SUBWAY: { canonical_type: "IN_SUBWAY", display_name: "Subway", filter_group: "train", vehicle_icon: "subway", route_style: "rail" },
  IN_TRAM: { canonical_type: "IN_TRAM", display_name: "Tram", filter_group: "train", vehicle_icon: "train", route_style: "rail" },
  FLYING: { canonical_type: "FLYING", display_name: "Flight", filter_group: "flight", vehicle_icon: "plane", route_style: "flight_arc" },
  POSSIBLE_FLIGHT: { canonical_type: "POSSIBLE_FLIGHT", display_name: "Estimated Flight", filter_group: "flight", vehicle_icon: "plane", route_style: "flight_arc_dashed" },
  IN_FERRY: { canonical_type: "IN_FERRY", display_name: "Ferry", filter_group: "ferry", vehicle_icon: "ferry", route_style: "ferry" },
  BOATING: { canonical_type: "BOATING", display_name: "Boat", filter_group: "ferry", vehicle_icon: "ferry", route_style: "ferry" },
  SAILING: { canonical_type: "SAILING", display_name: "Sailing", filter_group: "ferry", vehicle_icon: "ferry", route_style: "ferry" },
  WALKING: { canonical_type: "WALKING", display_name: "Walking", filter_group: "walking", vehicle_icon: "walk", route_style: "footpath" },
  ON_FOOT: { canonical_type: "WALKING", display_name: "Walking", filter_group: "walking", vehicle_icon: "walk", route_style: "footpath" },
  HIKING: { canonical_type: "HIKING", display_name: "Hiking", filter_group: "walking", vehicle_icon: "walk", route_style: "footpath" },
  CYCLING: { canonical_type: "CYCLING", display_name: "Cycling", filter_group: "cycling", vehicle_icon: "cycle", route_style: "cycle" },
  ON_BICYCLE: { canonical_type: "CYCLING", display_name: "Cycling", filter_group: "cycling", vehicle_icon: "cycle", route_style: "cycle" },
  RUNNING: { canonical_type: "RUNNING", display_name: "Running", filter_group: "running", vehicle_icon: "run", route_style: "footpath" },
  UNKNOWN: { canonical_type: "UNKNOWN", display_name: "Unknown", filter_group: "unknown", vehicle_icon: "pin", route_style: "unknown" },
};

const RAW_ALIASES: Record<string, string> = {
  UNKNOWN_ACTIVITY_TYPE: "UNKNOWN",
  STILL: "UNKNOWN",
  TILTING: "UNKNOWN",
  EXITING_VEHICLE: "UNKNOWN",
  FLY: "FLYING",
  AIRPLANE: "FLYING",
  FLIGHT: "FLYING",
  ON_FOOT: "WALKING",
  WALK: "WALKING",
  RUN: "RUNNING",
  ON_BICYCLE: "CYCLING",
  BICYCLE: "CYCLING",
  BIKE: "CYCLING",
  HIKE: "HIKING",
  MOTORCYCLE: "MOTORCYCLING",
  SUBWAY: "IN_SUBWAY",
  METRO: "IN_SUBWAY",
  TRAIN: "IN_TRAIN",
  RAIL: "IN_TRAIN",
  BUS: "IN_BUS",
  TRAM: "IN_TRAM",
  FERRY: "IN_FERRY",
  BOAT: "IN_FERRY",
  CAR: "IN_CAR",
  IN_CAR: "IN_CAR",
  DRIVE: "DRIVING",
};

const LOW_CONFIDENCE_THRESHOLD = 0.45;

export function normalizeGoogleActivityType(rawType: unknown): [string, string | null] {
  if (!rawType || typeof rawType !== "string") return ["UNKNOWN", null];
  const clean = rawType.trim();
  if (!clean) return ["UNKNOWN", null];
  const upper = clean.toUpperCase().replace(/\s+/g, "_");
  return [RAW_ALIASES[upper] || upper, clean];
}

export function parseConfidenceScore(rawConf: unknown): [number | null, string | null] {
  if (rawConf === null || rawConf === undefined) return [null, null];
  if (typeof rawConf === "number" && Number.isFinite(rawConf)) {
    const v = rawConf > 1 ? rawConf / 100 : rawConf;
    return [Math.round(Math.max(0, Math.min(1, v)) * 1000) / 1000, String(rawConf)];
  }
  if (typeof rawConf === "string") {
    const s = rawConf.trim().toUpperCase();
    if (!s) return [null, null];
    if (s === "HIGH") return [0.9, s];
    if (s === "MEDIUM") return [0.65, s];
    if (s === "LOW") return [0.25, s];
    if (s === "UNKNOWN") return [null, s];
    const parsed = Number(s);
    if (Number.isFinite(parsed)) {
      const v = parsed > 1 ? parsed / 100 : parsed;
      return [Math.round(Math.max(0, Math.min(1, v)) * 1000) / 1000, rawConf.trim()];
    }
    return [null, rawConf.trim()];
  }
  return [null, null];
}

export function getModeDescriptor(canonical: string): ModeDescriptor {
  const key = (canonical || "UNKNOWN").toUpperCase().trim();
  if (MODE_DESCRIPTORS[key]) return MODE_DESCRIPTORS[key];
  const pretty = key.replace(/^IN_/, "").replace(/_/g, " ").trim() || "Other";
  const titled = pretty.replace(/\w\S*/g, (w) => w[0].toUpperCase() + w.slice(1).toLowerCase());
  return {
    canonical_type: key,
    display_name: titled,
    filter_group: "other",
    vehicle_icon: "other",
    route_style: "other",
  };
}

function estimateFlight(distanceKm: number, straightKm: number, durationMin: number): boolean {
  if (durationMin < 25 || distanceKm < 250 || straightKm < 220) return false;
  const straightSpeed = straightKm / (durationMin / 60);
  return straightSpeed >= 280 && straightSpeed <= 1050;
}

function estimateLandMode(distanceKm: number, speedKmh: number): string {
  if (speedKmh > 60 && distanceKm > 85) return "IN_TRAIN";
  if (speedKmh > 22) return "DRIVING";
  if (speedKmh > 9) return "CYCLING";
  return "WALKING";
}

export function classifySegmentMode(params: {
  rawActivityType: unknown;
  rawConfidence: unknown;
  startLat: number;
  startLng: number;
  endLat: number;
  endLng: number;
  distanceKm: number;
  durationMinutes: number;
  allowHeuristicEstimation?: boolean;
  isRawUnlabeledCluster?: boolean;
}): {
  activity_type: string;
  raw_activity_type: string | null;
  mode_category: string;
  mode_display: string;
  confidence: number | null;
  confidence_raw: string | null;
  classification_status: ClassificationStatus;
  vehicle_icon: string;
  route_style: string;
} {
  const [canonical, preservedRaw] = normalizeGoogleActivityType(params.rawActivityType);
  const [confScore, confRaw] = parseConfidenceScore(params.rawConfidence);
  const straightKm = haversineKm(params.startLat, params.startLng, params.endLat, params.endLng);

  if (canonical !== "UNKNOWN") {
    const desc = getModeDescriptor(canonical);
    const status: ClassificationStatus =
      confScore !== null && confScore < LOW_CONFIDENCE_THRESHOLD ? "low_confidence" : "confirmed";
    return {
      activity_type: desc.canonical_type,
      raw_activity_type: preservedRaw || canonical,
      mode_category: desc.filter_group,
      mode_display: desc.display_name,
      confidence: confScore,
      confidence_raw: confRaw,
      classification_status: status,
      vehicle_icon: desc.vehicle_icon,
      route_style: desc.route_style,
    };
  }

  if (
    params.allowHeuristicEstimation !== false &&
    estimateFlight(params.distanceKm, straightKm, params.durationMinutes)
  ) {
    const desc = getModeDescriptor("POSSIBLE_FLIGHT");
    return {
      activity_type: desc.canonical_type,
      raw_activity_type: preservedRaw,
      mode_category: desc.filter_group,
      mode_display: desc.display_name,
      confidence: confScore,
      confidence_raw: confRaw,
      classification_status: "estimated",
      vehicle_icon: desc.vehicle_icon,
      route_style: desc.route_style,
    };
  }

  if (params.isRawUnlabeledCluster && params.durationMinutes > 1 && params.distanceKm > 0.1) {
    const speed = params.distanceKm / (params.durationMinutes / 60);
    const desc = getModeDescriptor(estimateLandMode(params.distanceKm, speed));
    return {
      activity_type: desc.canonical_type,
      raw_activity_type: preservedRaw,
      mode_category: desc.filter_group,
      mode_display: `${desc.display_name} (Est.)`,
      confidence: confScore,
      confidence_raw: confRaw,
      classification_status: "estimated",
      vehicle_icon: desc.vehicle_icon,
      route_style: desc.route_style,
    };
  }

  const isLow = confScore !== null && confScore < LOW_CONFIDENCE_THRESHOLD;
  return {
    activity_type: "UNKNOWN",
    raw_activity_type: preservedRaw,
    mode_category: isLow ? "low_confidence" : "unknown",
    mode_display: isLow ? "Low Confidence" : "Unknown",
    confidence: confScore,
    confidence_raw: confRaw,
    classification_status: isLow ? "low_confidence" : "unknown",
    vehicle_icon: "pin",
    route_style: "unknown",
  };
}

export function computeModeStatistics(journeys: JourneySegment[]): ModeStatistics[] {
  const buckets = new Map<string, { modeKey: string; status: ClassificationStatus; items: JourneySegment[] }>();
  for (const j of journeys) {
    const status = j.classification_status || "unknown";
    const modeKey = status === "unknown" || j.activity_type === "UNKNOWN" ? "UNKNOWN" : j.activity_type;
    const key = `${modeKey}__${status}`;
    if (!buckets.has(key)) buckets.set(key, { modeKey, status, items: [] });
    buckets.get(key)!.items.push(j);
  }

  const out: ModeStatistics[] = [];
  for (const { modeKey, status, items } of buckets.values()) {
    const desc = getModeDescriptor(modeKey);
    const totalSegments = items.length;
    const totalDist = Math.round(items.reduce((s, x) => s + x.distance_km, 0) * 100) / 100;
    const totalDur = Math.round(items.reduce((s, x) => s + x.duration_minutes, 0) * 10) / 10;
    const avgDist = Math.round((totalDist / Math.max(1, totalSegments)) * 100) / 100;
    const days = new Set(items.map((x) => x.date).filter(Boolean)).size;
    const rawTypes = Array.from(new Set(items.map((x) => x.raw_activity_type).filter(Boolean) as string[])).sort();

    let display = desc.display_name;
    let fGroup = desc.filter_group;
    if (status === "low_confidence") {
      display = modeKey === "UNKNOWN" ? "Low Confidence" : `${desc.display_name} (Low Conf.)`;
      fGroup = "low_confidence";
    } else if (status === "estimated" && !display.includes("Est")) {
      display = `${desc.display_name} (Estimated)`;
    }

    const sortedItems = items.slice().sort((a, b) => (a.start_time || "").localeCompare(b.start_time || ""));
    out.push({
      mode_key: status === "low_confidence" ? `${modeKey}__low_confidence` : modeKey,
      raw_activity_types: rawTypes,
      display_name: display,
      filter_group: fGroup,
      classification_status: status,
      vehicle_icon: desc.vehicle_icon,
      route_style: desc.route_style,
      total_segments: totalSegments,
      total_distance_km: totalDist,
      total_duration_minutes: totalDur,
      average_distance_km: avgDist,
      travel_days: days,
      journey_ids: items.map((x) => x.id),
      history: sortedItems.map((x) => ({
        id: x.id,
        date: x.date,
        start_time: x.start_time,
        end_time: x.end_time,
        start_label: x.start_label,
        end_label: x.end_label,
        distance_km: x.distance_km,
        duration_minutes: x.duration_minutes,
        confidence: x.confidence,
        classification_status: x.classification_status,
        raw_activity_type: x.raw_activity_type,
      })),
    });
  }

  out.sort((a, b) => b.total_distance_km - a.total_distance_km || b.total_segments - a.total_segments);
  return out;
}
