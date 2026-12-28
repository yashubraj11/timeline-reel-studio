import type { RawParsedBundle } from "../types/timeline";
import { isValidCoord } from "./geo";
import { normalizeGoogleActivityType } from "./transportModeEngine";

const GEO_URI_RE = /geo:\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)/i;
const DEG_RE = /(-?\d+(?:\.\d+)?)\s*°?\s*,\s*(-?\d+(?:\.\d+)?)\s*°?/;

export function parseTimestamp(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "number" && Number.isFinite(value)) {
    const ms = value > 1e12 ? value : value * 1000;
    const d = new Date(ms);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  if (typeof value === "string") {
    const s = value.trim();
    if (!s) return null;
    if (/^\d+$/.test(s)) return parseTimestamp(Number(s));
    const d = new Date(s);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  return null;
}

export function parseCoord(value: unknown): [number, number] | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "string") {
    const m = GEO_URI_RE.exec(value) || DEG_RE.exec(value);
    if (!m) return null;
    const lat = Number(m[1]);
    const lng = Number(m[2]);
    return isValidCoord(lat, lng) ? [lat, lng] : null;
  }
  if (Array.isArray(value) && value.length >= 2) {
    const lat = Number(value[0]);
    const lng = Number(value[1]);
    return isValidCoord(lat, lng) ? [lat, lng] : null;
  }
  if (typeof value === "object") {
    const obj = value as Record<string, any>;
    for (const k of ["latLng", "point", "position", "location"]) {
      if (obj[k] !== undefined) {
        const res = parseCoord(obj[k]);
        if (res) return res;
      }
    }
    const latE7 = obj.latitudeE7 ?? obj.latE7;
    const lngE7 = obj.longitudeE7 ?? obj.lngE7;
    if (latE7 !== undefined && lngE7 !== undefined) {
      const lat = Number(latE7) / 1e7;
      const lng = Number(lngE7) / 1e7;
      return isValidCoord(lat, lng) ? [lat, lng] : null;
    }
    const latV = obj.latitude ?? obj.lat;
    const lngV = obj.longitude ?? obj.lng ?? obj.lon;
    if (latV !== undefined && lngV !== undefined) {
      const lat = Number(latV);
      const lng = Number(lngV);
      return isValidCoord(lat, lng) ? [lat, lng] : null;
    }
  }
  return null;
}

export function parseGoogleTimelineJson(input: unknown): RawParsedBundle {
  const raw_visits: Array<Record<string, any>> = [];
  const raw_activities: Array<Record<string, any>> = [];
  const raw_points: Array<{ lat: number; lng: number; timestamp: string | null }> = [];
  let invalid_points_skipped = 0;
  let incomplete_segments_skipped = 0;
  let total_raw_records = 0;
  const formats: string[] = [];

  let data: any = input;
  if (Array.isArray(input)) {
    const sample = input.slice(0, 20);
    if (sample.some((x) => x && typeof x === "object" && ("visit" in x || "activity" in x || "timelinePath" in x))) {
      data = { semanticSegments: input };
    } else if (sample.some((x) => x && typeof x === "object" && ("activitySegment" in x || "placeVisit" in x))) {
      data = { timelineObjects: input };
    } else {
      data = { locations: input };
    }
  }

  if (!data || typeof data !== "object") {
    return {
      format_detected: "empty",
      raw_visits,
      raw_activities,
      raw_points,
      total_raw_records: 0,
      invalid_points_skipped: 0,
      incomplete_segments_skipped: 0,
    };
  }

  // 1. semanticSegments
  if (Array.isArray(data.semanticSegments) && data.semanticSegments.length) {
    formats.push("semanticSegments");
    for (const seg of data.semanticSegments) {
      if (!seg || typeof seg !== "object") {
        incomplete_segments_skipped++;
        continue;
      }
      total_raw_records++;
      const segStart = parseTimestamp(seg.startTime);
      const segEnd = parseTimestamp(seg.endTime);

      if (seg.visit && typeof seg.visit === "object") {
        const visit = seg.visit;
        const top = visit.topCandidate || {};
        const coord = parseCoord(top.placeLocation) || parseCoord(top) || parseCoord(visit);
        if (coord) {
          raw_visits.push({
            start_time: segStart,
            end_time: segEnd,
            lat: coord[0],
            lng: coord[1],
            name: top.name || visit.name || null,
            address: top.address || null,
            semantic_type: top.semanticType || null,
            place_id: top.placeId || null,
            probability: top.probability ?? visit.probability ?? null,
          });
        } else {
          invalid_points_skipped++;
          incomplete_segments_skipped++;
        }
      }

      if (seg.activity && typeof seg.activity === "object") {
        const act = seg.activity;
        const startC = parseCoord(act.start) || parseCoord(act.startLocation);
        const endC = parseCoord(act.end) || parseCoord(act.endLocation);
        const top = act.topCandidate || {};
        const rawType = top.type ?? act.activityType ?? null;
        const [canonical] = normalizeGoogleActivityType(rawType);
        const rawConf = top.probability ?? act.probability ?? act.confidence ?? null;
        const wps: Array<{ lat: number; lng: number; timestamp: string | null }> = [];
        if (Array.isArray(act.waypointPath?.waypoints)) {
          for (const wp of act.waypointPath.waypoints) {
            const c = parseCoord(wp);
            if (c) wps.push({ lat: c[0], lng: c[1], timestamp: null });
            else invalid_points_skipped++;
          }
        }
        if (startC && endC) {
          raw_activities.push({
            start_time: segStart,
            end_time: segEnd,
            start: startC,
            end: endC,
            waypoints: wps,
            activity_type: canonical,
            raw_activity_type: rawType,
            confidence: rawConf,
            distance_meters: typeof act.distanceMeters === "number" ? act.distanceMeters : null,
            source_format: "semanticSegments",
          });
        } else {
          incomplete_segments_skipped++;
        }
      }

      if (Array.isArray(seg.timelinePath)) {
        for (const pt of seg.timelinePath) {
          if (!pt || typeof pt !== "object") {
            invalid_points_skipped++;
            continue;
          }
          const c = parseCoord(pt.point ?? pt);
          if (!c) {
            invalid_points_skipped++;
            continue;
          }
          let ts = parseTimestamp(pt.time ?? pt.timestamp);
          if (!ts && segStart && pt.durationMinutesOffsetFromStartTime !== undefined) {
            const baseMs = Date.parse(segStart);
            const offset = Number(pt.durationMinutesOffsetFromStartTime);
            if (Number.isFinite(baseMs) && Number.isFinite(offset)) {
              ts = new Date(baseMs + offset * 60000).toISOString();
            }
          }
          raw_points.push({ lat: c[0], lng: c[1], timestamp: ts || segStart });
        }
      }
    }
  }

  // 2. Legacy timelineObjects
  if (Array.isArray(data.timelineObjects) && data.timelineObjects.length) {
    formats.push("timelineObjects");
    for (const obj of data.timelineObjects) {
      if (!obj || typeof obj !== "object") {
        incomplete_segments_skipped++;
        continue;
      }
      total_raw_records++;
      if (obj.placeVisit && typeof obj.placeVisit === "object") {
        const pv = obj.placeVisit;
        const loc = pv.location || {};
        const dur = pv.duration || {};
        const coord = parseCoord(loc);
        if (coord) {
          raw_visits.push({
            start_time: parseTimestamp(dur.startTimestamp ?? dur.startTimestampMs),
            end_time: parseTimestamp(dur.endTimestamp ?? dur.endTimestampMs),
            lat: coord[0],
            lng: coord[1],
            name: loc.name || null,
            address: loc.address || null,
            semantic_type: loc.semanticType || null,
            place_id: loc.placeId || null,
            probability: pv.visitConfidence ?? null,
          });
        } else {
          invalid_points_skipped++;
          incomplete_segments_skipped++;
        }
      }
      if (obj.activitySegment && typeof obj.activitySegment === "object") {
        const seg = obj.activitySegment;
        const dur = seg.duration || {};
        const startC = parseCoord(seg.startLocation);
        const endC = parseCoord(seg.endLocation);
        const rawType = seg.activityType ?? null;
        const [canonical] = normalizeGoogleActivityType(rawType);
        const rawConf = seg.confidence ?? seg.activities?.[0]?.probability ?? null;
        const wps: Array<{ lat: number; lng: number; timestamp: string | null }> = [];
        if (Array.isArray(seg.waypointPath?.waypoints)) {
          for (const wp of seg.waypointPath.waypoints) {
            const c = parseCoord(wp);
            if (c) wps.push({ lat: c[0], lng: c[1], timestamp: null });
            else invalid_points_skipped++;
          }
        }
        if (Array.isArray(seg.simplifiedRawPath?.points)) {
          for (const wp of seg.simplifiedRawPath.points) {
            const c = parseCoord(wp);
            if (c) {
              wps.push({
                lat: c[0],
                lng: c[1],
                timestamp: parseTimestamp(wp.timestamp ?? wp.timestampMs),
              });
            }
          }
        }
        if (startC && endC) {
          raw_activities.push({
            start_time: parseTimestamp(dur.startTimestamp ?? dur.startTimestampMs),
            end_time: parseTimestamp(dur.endTimestamp ?? dur.endTimestampMs),
            start: startC,
            end: endC,
            waypoints: wps,
            activity_type: canonical,
            raw_activity_type: rawType,
            confidence: rawConf,
            distance_meters: typeof seg.distance === "number" ? seg.distance : null,
            source_format: "timelineObjects",
          });
        } else {
          incomplete_segments_skipped++;
        }
      }
    }
  }

  // 3. rawSignals (ignore wifiScan/BLE/activityRecord telemetry cleanly!)
  if (Array.isArray(data.rawSignals) && data.rawSignals.length) {
    formats.push("rawSignals");
    for (const sig of data.rawSignals) {
      if (!sig || typeof sig !== "object") {
        invalid_points_skipped++;
        continue;
      }
      total_raw_records++;
      if (sig.position && typeof sig.position === "object") {
        const c = parseCoord(sig.position);
        const ts = parseTimestamp(sig.position.timestamp ?? sig.timestamp);
        if (c) raw_points.push({ lat: c[0], lng: c[1], timestamp: ts });
        else invalid_points_skipped++;
      } else if (
        sig.activityRecord ||
        sig.wifiScan ||
        sig.bluetoothScan ||
        sig.bleScan ||
        sig.cellScan ||
        sig.sensorData
      ) {
        continue;
      } else {
        const c = parseCoord(sig);
        if (c) {
          raw_points.push({ lat: c[0], lng: c[1], timestamp: parseTimestamp(sig.timestamp) });
        } else if (
          "latLng" in sig ||
          "point" in sig ||
          "position" in sig ||
          "latitude" in sig ||
          "latitudeE7" in sig ||
          "lat" in sig
        ) {
          invalid_points_skipped++;
        }
      }
    }
  }

  // 4. Legacy Records.json `locations`
  if (Array.isArray(data.locations) && data.locations.length) {
    formats.push("locations");
    for (const loc of data.locations) {
      if (!loc || typeof loc !== "object") {
        invalid_points_skipped++;
        continue;
      }
      total_raw_records++;
      const c = parseCoord(loc);
      if (c) {
        raw_points.push({
          lat: c[0],
          lng: c[1],
          timestamp: parseTimestamp(loc.timestamp ?? loc.timestampMs),
        });
      } else {
        invalid_points_skipped++;
      }
    }
  }

  return {
    format_detected: formats.length ? formats.join(" + ") : "empty",
    raw_visits,
    raw_activities,
    raw_points,
    total_raw_records,
    invalid_points_skipped,
    incomplete_segments_skipped,
  };
}
