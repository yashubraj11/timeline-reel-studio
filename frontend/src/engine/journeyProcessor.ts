import type { JourneySegment, NormalizedTimeline } from "../types/timeline";
import { haversineKm } from "./geo";

export const TRIP_COLORS = [
  "#22D3EE",
  "#FBBF24",
  "#00F5A0",
  "#FB7185",
  "#A78BFA",
  "#60A5FA",
  "#FB923C",
  "#E879F9",
  "#34D399",
  "#F87171",
];

const MODE_WEIGHT: Record<string, number> = {
  FLYING: 2.4,
  POSSIBLE_FLIGHT: 2.1,
  IN_FERRY: 2.1,
  IN_TRAIN: 1.85,
  HIKING: 1.75,
  MOTORCYCLING: 1.65,
  CYCLING: 1.5,
  IN_PASSENGER_VEHICLE: 1.3,
  IN_CAR: 1.3,
  DRIVING: 1.3,
  IN_BUS: 1.15,
  IN_TRAM: 1.25,
  IN_SUBWAY: 1.0,
  RUNNING: 1.45,
  WALKING: 1.1,
  IN_VEHICLE: 1.1,
  UNKNOWN: 0.9,
};

function routeSig(j: JourneySegment): string {
  const a = [Math.round(j.start_location.lat * 20), Math.round(j.start_location.lng * 20)];
  const b = [Math.round(j.end_location.lat * 20), Math.round(j.end_location.lng * 20)];
  const s1 = `${a[0]}:${a[1]}-${b[0]}:${b[1]}`;
  const s2 = `${b[0]}:${b[1]}-${a[0]}:${a[1]}`;
  return s1 < s2 ? s1 : s2;
}

export function assignHomeToHomeTrips(
  journeys: JourneySegment[],
  timeline: NormalizedTimeline,
  homeRadiusKm = 3.0
): JourneySegment[] {
  if (!journeys.length) return [];
  const ordered = journeys.slice().sort((a, b) =>
    (a.date || "9999-99-99").localeCompare(b.date || "9999-99-99") ||
    (a.start_time || "").localeCompare(b.start_time || "")
  );

  let homeLat = ordered[0].start_location.lat;
  let homeLng = ordered[0].start_location.lng;
  for (const v of timeline.visits) {
    if (v.semantic_type && v.semantic_type.toUpperCase().includes("HOME")) {
      homeLat = v.location.lat;
      homeLng = v.location.lng;
      break;
    }
  }

  let tripIdx = 1;
  let leftHome = false;
  return ordered.map((j, idx) => {
    const startNear =
      haversineKm(j.start_location.lat, j.start_location.lng, homeLat, homeLng) <= homeRadiusKm ||
      (j.start_label || "").toUpperCase().includes("HOME");
    const endNear =
      haversineKm(j.end_location.lat, j.end_location.lng, homeLat, homeLng) <= homeRadiusKm ||
      (j.end_label || "").toUpperCase().includes("HOME");

    if (startNear && idx > 0) {
      tripIdx++;
      leftHome = false;
    }
    const color = TRIP_COLORS[(tripIdx - 1) % TRIP_COLORS.length];
    if (!endNear) leftHome = true;
    else if (endNear && leftHome) leftHome = false;
    return { ...j, trip_index: tripIdx, trip_color: color };
  });
}

export function rankAndFilterJourneys(
  timeline: NormalizedTimeline,
  options?: {
    dateStart?: string | null;
    dateEnd?: string | null;
    includedIds?: string[] | null;
    maxHighlights?: number;
  }
): JourneySegment[] {
  let candidates = timeline.journeys.slice();
  if (options?.dateStart) candidates = candidates.filter((j) => !j.date || j.date >= options.dateStart!);
  if (options?.dateEnd) candidates = candidates.filter((j) => !j.date || j.date <= options.dateEnd!);
  if (options?.includedIds) {
    const set = new Set(options.includedIds);
    candidates = candidates.filter((j) => set.has(j.id));
  }
  if (!candidates.length) return [];

  const counts = new Map<string, number>();
  for (const j of candidates) {
    const k = routeSig(j);
    counts.set(k, (counts.get(k) || 0) + 1);
  }

  const scored = candidates.map((j) => {
    const rep = counts.get(routeSig(j)) || 1;
    const distScore = Math.log1p(Math.max(0, j.distance_km)) * 18;
    const mw = MODE_WEIGHT[j.activity_type.toUpperCase()] || 1.0;
    const novelty = 1 / (1 + 0.55 * (rep - 1));
    let labelBonus = 0;
    if (j.start_label && !j.start_label.includes("Area") && !j.start_label.includes("°")) labelBonus += 6;
    if (j.end_label && !j.end_label.includes("Area") && !j.end_label.includes("°")) labelBonus += 6;
    const straight = haversineKm(j.start_location.lat, j.start_location.lng, j.end_location.lat, j.end_location.lng);
    const spread = Math.min(20, Math.log1p(straight) * 3.5);
    return { ...j, score: Math.round((distScore * mw + labelBonus + spread) * novelty * 100) / 100 };
  });

  const maxHl = options?.maxHighlights ?? 8;
  const byScore = scored.slice().sort((a, b) => b.score - a.score);
  const hlIds = new Set<string>();
  const usedSigs = new Set<string>();
  const usedDates = new Map<string, number>();

  for (const j of byScore) {
    if (hlIds.size >= maxHl) break;
    const sig = routeSig(j);
    if (usedSigs.has(sig) && byScore.length > maxHl) continue;
    const dk = j.date || "unknown";
    if ((usedDates.get(dk) || 0) >= 2 && byScore.length > maxHl * 2) continue;
    hlIds.add(j.id);
    usedSigs.add(sig);
    usedDates.set(dk, (usedDates.get(dk) || 0) + 1);
  }
  for (const j of byScore) {
    if (hlIds.size >= Math.min(maxHl, byScore.length)) break;
    hlIds.add(j.id);
  }

  const ordered = scored
    .map((j) => ({ ...j, is_highlight: hlIds.has(j.id) }))
    .sort((a, b) => (a.start_time || "").localeCompare(b.start_time || ""));
  return assignHomeToHomeTrips(ordered, timeline);
}
