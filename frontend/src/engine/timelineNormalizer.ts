import type {
  DailySummary,
  JourneySegment,
  LatLng,
  NormalizedTimeline,
  RawParsedBundle,
  VisitSegment,
} from "../types/timeline";
import {
  computeBounds,
  generalizedCoordLabel,
  haversineKm,
  isValidCoord,
  pathDistanceKm,
} from "./geo";
import { classifySegmentMode, computeModeStatistics } from "./transportModeEngine";

function toMs(ts: string | null | undefined): number | null {
  if (!ts) return null;
  const v = Date.parse(ts);
  return Number.isNaN(v) ? null : v;
}

function durationMin(start: string | null | undefined, end: string | null | undefined): number {
  const s = toMs(start);
  const e = toMs(end);
  if (s === null || e === null || e < s) return 0;
  return (e - s) / 60000;
}

function dedupePoints(
  points: Array<{ lat: number; lng: number; timestamp: string | null }>,
  minSepKm = 0.03
): [LatLng[], number] {
  const cleaned: LatLng[] = [];
  let removed = 0;
  for (const pt of points) {
    if (!isValidCoord(pt.lat, pt.lng)) {
      removed++;
      continue;
    }
    if (cleaned.length) {
      const prev = cleaned[cleaned.length - 1];
      const d = haversineKm(prev.lat, prev.lng, pt.lat, pt.lng);
      if (d < minSepKm && (pt.timestamp === prev.timestamp || d < 0.01)) {
        removed++;
        continue;
      }
      // Drop impossible GPS jumps (> 1200 km/h over > 20 km)
      if (d > 20 && prev.timestamp && pt.timestamp) {
        const dtH = Math.abs(durationMin(prev.timestamp, pt.timestamp)) / 60;
        if (dtH > 0 && d / dtH > 1200) {
          removed++;
          continue;
        }
      }
    }
    cleaned.push({ lat: pt.lat, lng: pt.lng, timestamp: pt.timestamp });
  }
  return [cleaned, removed];
}

function downsample<T>(pts: T[], maxPoints: number): T[] {
  if (pts.length <= maxPoints) return pts;
  const out: T[] = [];
  const n = pts.length;
  for (let i = 0; i < maxPoints; i++) {
    out.push(pts[Math.round((i * (n - 1)) / Math.max(1, maxPoints - 1))]);
  }
  return out;
}

function attachRawWaypoints(
  startTime: string | null,
  endTime: string | null,
  sortedPts: Array<{ ms: number; pt: LatLng }>,
  maxPoints = 80
): LatLng[] {
  const ds = toMs(startTime);
  const de = toMs(endTime);
  if (ds === null || de === null || !sortedPts.length) return [];

  const query = (loMs: number, hiMs: number): LatLng[] => {
    let lo = 0;
    let hi = sortedPts.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (sortedPts[mid].ms < loMs) lo = mid + 1;
      else hi = mid;
    }
    const res: LatLng[] = [];
    for (let i = lo; i < sortedPts.length && sortedPts[i].ms <= hiMs; i++) {
      res.push(sortedPts[i].pt);
    }
    return res;
  };

  let matched = query(ds, de);
  if (matched.length < 2) {
    matched = query(ds - 60000, de + 60000);
  }
  return matched.length ? downsample(matched, maxPoints) : [];
}

function clusterRawPoints(points: LatLng[], prefix = "j_raw"): JourneySegment[] {
  if (points.length < 2) return [];
  const sorted = points.slice().sort((a, b) => (a.timestamp || "").localeCompare(b.timestamp || ""));
  const clusters: LatLng[][] = [[sorted[0]]];
  for (let i = 1; i < sorted.length; i++) {
    const p = sorted[i];
    const prev = clusters[clusters.length - 1][clusters[clusters.length - 1].length - 1];
    const dtMin = durationMin(prev.timestamp, p.timestamp);
    const d = haversineKm(prev.lat, prev.lng, p.lat, p.lng);
    if (dtMin >= 45 || (dtMin >= 20 && d < 0.35)) clusters.push([p]);
    else clusters[clusters.length - 1].push(p);
  }

  const out: JourneySegment[] = [];
  let idx = 1;
  for (const c of clusters) {
    if (c.length < 2) continue;
    const distKm = pathDistanceKm(c.map((p) => [p.lat, p.lng]));
    if (distKm < 0.45) continue;
    const s = c[0];
    const e = c[c.length - 1];
    const durMin = durationMin(s.timestamp, e.timestamp);
    const speed = durMin > 1 ? distKm / (durMin / 60) : 0;
    const meta = classifySegmentMode({
      rawActivityType: null,
      rawConfidence: null,
      startLat: s.lat,
      startLng: s.lng,
      endLat: e.lat,
      endLng: e.lng,
      distanceKm: distKm,
      durationMinutes: durMin,
      allowHeuristicEstimation: true,
      isRawUnlabeledCluster: true,
    });
    out.push({
      id: `${prefix}_${idx++}`,
      start_time: s.timestamp || null,
      end_time: e.timestamp || null,
      date: (s.timestamp || "").slice(0, 10) || null,
      duration_minutes: Math.round(durMin * 10) / 10,
      start_location: s,
      end_location: e,
      start_label: generalizedCoordLabel(s.lat, s.lng),
      end_label: generalizedCoordLabel(e.lat, e.lng),
      waypoints: downsample(c, 80),
      via_points: [],
      ...meta,
      distance_km: Math.round(distKm * 100) / 100,
      avg_speed_kmh: Math.round(speed * 10) / 10,
      source_format: "raw_clustered",
      score: 0,
      selected: true,
      is_highlight: false,
      is_sensitive_trimmed: false,
      trip_index: 1,
      trip_color: "#22D3EE",
    });
  }
  return out;
}

function findNearestVisitLabel(
  lat: number,
  lng: number,
  visits: VisitSegment[],
  maxKm = 1.2
): string | null {
  let best: string | null = null;
  let bestD = maxKm;
  for (const v of visits) {
    if (!v.name) continue;
    const d = haversineKm(lat, lng, v.location.lat, v.location.lng);
    if (d < bestD) {
      bestD = d;
      best = v.name;
    }
  }
  return best;
}

export function normalizeTimeline(parsed: RawParsedBundle): NormalizedTimeline {
  const [cleanedPoints, dupesRemoved] = dedupePoints(parsed.raw_points || []);
  const sortedIndex = cleanedPoints
    .map((pt) => ({ ms: toMs(pt.timestamp) ?? NaN, pt }))
    .filter((item) => Number.isFinite(item.ms))
    .sort((a, b) => a.ms - b.ms);

  const visits: VisitSegment[] = [];
  let vIdx = 1;
  for (const rv of parsed.raw_visits || []) {
    if (!isValidCoord(rv.lat, rv.lng)) continue;
    const sem = String(rv.semantic_type || "").toUpperCase();
    const isSens = sem.includes("HOME") || sem.includes("WORK") || sem.includes("RESIDENCE");
    let name: string | null = rv.name || null;
    if (!name && sem && sem !== "UNKNOWN" && sem !== "SEARCHED_ADDRESS") {
      name = sem.replace(/^TYPE_/, "").replace(/_/g, " ");
      name = name.replace(/\w\S*/g, (w) => w[0].toUpperCase() + w.slice(1).toLowerCase());
    }
    visits.push({
      id: `v_${vIdx++}`,
      start_time: rv.start_time || null,
      end_time: rv.end_time || null,
      duration_minutes: Math.round(durationMin(rv.start_time, rv.end_time) * 10) / 10,
      location: { lat: rv.lat, lng: rv.lng, timestamp: rv.start_time || null },
      name,
      address: rv.address || null,
      semantic_type: sem || null,
      place_id: rv.place_id || null,
      probability: typeof rv.probability === "number" ? rv.probability : null,
      is_sensitive: isSens,
      generalized: false,
    });
  }

  let journeys: JourneySegment[] = [];
  let jIdx = 1;
  for (const ra of parsed.raw_activities || []) {
    const [sLat, sLng] = ra.start || [];
    const [eLat, eLng] = ra.end || [];
    if (!isValidCoord(sLat, sLng) || !isValidCoord(eLat, eLng)) continue;
    const startLL: LatLng = { lat: sLat, lng: sLng, timestamp: ra.start_time || null };
    const endLL: LatLng = { lat: eLat, lng: eLng, timestamp: ra.end_time || null };

    let explicitWps: LatLng[] = (ra.waypoints || [])
      .filter((w: any) => isValidCoord(w.lat, w.lng))
      .map((w: any) => ({ lat: w.lat, lng: w.lng, timestamp: w.timestamp || null }));
    if (explicitWps.length < 2) {
      const matched = attachRawWaypoints(ra.start_time, ra.end_time, sortedIndex);
      if (matched.length) explicitWps = matched;
    }

    const rawWps = [startLL, ...explicitWps, endLL];
    const dedupWps: LatLng[] = [];
    for (let i = 0; i < rawWps.length; i++) {
      const wp = rawWps[i];
      const isLast = i === rawWps.length - 1;
      if (
        dedupWps.length &&
        haversineKm(dedupWps[dedupWps.length - 1].lat, dedupWps[dedupWps.length - 1].lng, wp.lat, wp.lng) < 0.015
      ) {
        if (isLast) dedupWps[dedupWps.length - 1] = wp;
        continue;
      }
      dedupWps.push(wp);
    }
    if (dedupWps.length < 2) dedupWps.splice(0, dedupWps.length, startLL, endLL);

    const geomDist = pathDistanceKm(dedupWps.map((p) => [p.lat, p.lng]));
    const reportedKm = ra.distance_meters ? Number(ra.distance_meters) / 1000 : 0;
    const distKm = reportedKm > 0.05 ? reportedKm : geomDist;
    if (distKm < 0.08) continue;

    const durMin = durationMin(ra.start_time, ra.end_time);
    const avgSpeed = durMin > 1 ? distKm / (durMin / 60) : 0;
    const meta = classifySegmentMode({
      rawActivityType: ra.raw_activity_type ?? ra.activity_type,
      rawConfidence: ra.confidence ?? null,
      startLat: sLat,
      startLng: sLng,
      endLat: eLat,
      endLng: eLng,
      distanceKm: distKm,
      durationMinutes: durMin,
      allowHeuristicEstimation: true,
      isRawUnlabeledCluster: false,
    });

    journeys.push({
      id: `j_${jIdx++}`,
      start_time: ra.start_time || null,
      end_time: ra.end_time || null,
      date: (ra.start_time || "").slice(0, 10) || null,
      duration_minutes: Math.round(durMin * 10) / 10,
      start_location: startLL,
      end_location: endLL,
      start_label: findNearestVisitLabel(sLat, sLng, visits) || generalizedCoordLabel(sLat, sLng),
      end_label: findNearestVisitLabel(eLat, eLng, visits) || generalizedCoordLabel(eLat, eLng),
      waypoints: dedupWps,
      via_points: [],
      ...meta,
      distance_km: Math.round(distKm * 100) / 100,
      avg_speed_kmh: Math.round(avgSpeed * 10) / 10,
      source_format: ra.source_format || "semantic",
      score: 0,
      selected: true,
      is_highlight: false,
      is_sensitive_trimmed: false,
      trip_index: 1,
      trip_color: "#22D3EE",
    });
  }

  // Recover uncovered timelinePath/rawSignals legs when explicit activities exist
  if (!journeys.length && cleanedPoints.length) {
    journeys = clusterRawPoints(cleanedPoints, "j_raw");
  } else if (journeys.length && sortedIndex.length) {
    const intervals: Array<[number, number]> = [];
    for (const j of journeys) {
      const ds = toMs(j.start_time);
      const de = toMs(j.end_time);
      if (ds !== null && de !== null && de >= ds) intervals.push([ds - 90000, de + 90000]);
    }
    intervals.sort((a, b) => a[0] - b[0]);
    const merged: Array<[number, number]> = [];
    for (const [s, e] of intervals) {
      if (merged.length && s <= merged[merged.length - 1][1]) {
        merged[merged.length - 1][1] = Math.max(merged[merged.length - 1][1], e);
      } else {
        merged.push([s, e]);
      }
    }
    const unmatched: LatLng[] = [];
    let mIdx = 0;
    for (const { ms, pt } of sortedIndex) {
      while (mIdx < merged.length && merged[mIdx][1] < ms) mIdx++;
      if (mIdx < merged.length && ms >= merged[mIdx][0] && ms <= merged[mIdx][1]) continue;
      unmatched.push(pt);
    }
    if (unmatched.length >= 3) {
      for (const rec of clusterRawPoints(unmatched, "j_gap")) {
        const maxDisp = Math.max(
          0,
          ...rec.waypoints.map((wp) => haversineKm(rec.start_location.lat, rec.start_location.lng, wp.lat, wp.lng))
        );
        if (rec.distance_km < 1.2 || maxDisp < 0.8 || rec.waypoints.length < 3) continue;
        journeys.push({
          ...rec,
          start_label: findNearestVisitLabel(rec.start_location.lat, rec.start_location.lng, visits) || rec.start_label,
          end_label: findNearestVisitLabel(rec.end_location.lat, rec.end_location.lng, visits) || rec.end_label,
          source_format: "recovered_path",
        });
      }
    }
  }

  journeys.sort((a, b) => (a.start_time || "").localeCompare(b.start_time || ""));

  // Stitch short consecutive GPS dropouts (<= 8 km)
  if (journeys.length >= 2) {
    const stitched: JourneySegment[] = [journeys[0]];
    for (let i = 1; i < journeys.length; i++) {
      let curr = journeys[i];
      const prev = stitched[stitched.length - 1];
      const gapKm = haversineKm(
        prev.end_location.lat,
        prev.end_location.lng,
        curr.start_location.lat,
        curr.start_location.lng
      );
      if (gapKm > 0.025 && gapKm <= 8.0) {
        const dtMin = durationMin(prev.end_time, curr.start_time);
        const speed = dtMin > 0 ? gapKm / Math.max(dtMin / 60, 0.05) : 0;
        if ((dtMin <= 45 && speed <= 160) || (dtMin <= 240 && gapKm <= 2.5)) {
          const gapPts = attachRawWaypoints(prev.end_time, curr.start_time, sortedIndex, 24);
          const bridged = [prev.end_location, ...gapPts, ...curr.waypoints];
          const newDist = Math.max(
            curr.distance_km,
            Math.round(pathDistanceKm(bridged.map((p) => [p.lat, p.lng])) * 100) / 100
          );
          curr = { ...curr, start_location: prev.end_location, waypoints: bridged, distance_km: newDist };
        }
      }
      stitched.push(curr);
    }
    journeys = stitched;
  }

  visits.sort((a, b) => (a.start_time || "").localeCompare(b.start_time || ""));

  const modeBreakdown: Record<string, number> = {};
  const modeCounts: Record<string, number> = {};
  const allDates = new Set<string>();
  const allCoords: Array<[number, number]> = [];
  let totalDist = 0;

  for (const j of journeys) {
    totalDist += j.distance_km;
    modeBreakdown[j.activity_type] = (modeBreakdown[j.activity_type] || 0) + j.distance_km;
    modeCounts[j.activity_type] = (modeCounts[j.activity_type] || 0) + 1;
    if (j.date) allDates.add(j.date);
    for (const p of j.waypoints) allCoords.push([p.lat, p.lng]);
  }
  for (const v of visits) {
    if (v.start_time) allDates.add(v.start_time.slice(0, 10));
    allCoords.push([v.location.lat, v.location.lng]);
  }

  const sortedDates = Array.from(allDates).filter((d) => d.length === 10).sort();

  const dailyMap = new Map<string, { journeys: number; visits: number; dist: number; modes: Set<string>; highlights: string[] }>();
  const ensureDay = (k: string) => {
    if (!dailyMap.has(k)) dailyMap.set(k, { journeys: 0, visits: 0, dist: 0, modes: new Set(), highlights: [] });
    return dailyMap.get(k)!;
  };
  for (const j of journeys) {
    if (!j.date) continue;
    const d = ensureDay(j.date);
    d.journeys++;
    d.dist += j.distance_km;
    d.modes.add(j.activity_type);
    if (j.end_label && d.highlights.length < 3 && !d.highlights.includes(j.end_label)) d.highlights.push(j.end_label);
  }
  for (const v of visits) {
    const dk = (v.start_time || "").slice(0, 10);
    if (dk.length !== 10) continue;
    const d = ensureDay(dk);
    d.visits++;
    if (v.name && !v.is_sensitive && d.highlights.length < 3 && !d.highlights.includes(v.name)) d.highlights.push(v.name);
  }
  const daily_summaries: DailySummary[] = Array.from(dailyMap.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, info]) => ({
      date,
      journey_count: info.journeys,
      visit_count: info.visits,
      distance_km: Math.round(info.dist * 100) / 100,
      modes: Array.from(info.modes).sort(),
      highlights: info.highlights,
    }));

  for (const k of Object.keys(modeBreakdown)) modeBreakdown[k] = Math.round(modeBreakdown[k] * 100) / 100;

  return {
    stats: {
      format_detected: parsed.format_detected || "unknown",
      total_raw_records: parsed.total_raw_records || 0,
      valid_points: cleanedPoints.length + visits.length,
      invalid_points_skipped: parsed.invalid_points_skipped || 0,
      duplicate_points_removed: dupesRemoved,
      incomplete_segments_skipped: parsed.incomplete_segments_skipped || 0,
      total_journeys: journeys.length,
      total_visits: visits.length,
      total_distance_km: Math.round(totalDist * 100) / 100,
      date_start: sortedDates[0] || null,
      date_end: sortedDates[sortedDates.length - 1] || null,
      active_days: sortedDates.length,
      mode_breakdown: modeBreakdown,
      mode_counts: modeCounts,
      mode_statistics: computeModeStatistics(journeys),
      detected_sensitive_zones: visits.filter((v) => v.is_sensitive).length,
    },
    journeys,
    visits,
    daily_summaries,
    bounds: computeBounds(allCoords),
  };
}
