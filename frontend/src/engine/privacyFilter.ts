import type { NormalizedTimeline, PrivacyConfig } from "../types/timeline";
import { generalizedCoordLabel, haversineKm } from "./geo";

type Zone = [number, number, number, string];

function inAnyZone(lat: number, lng: number, zones: Zone[]): [boolean, string] {
  for (const [zLat, zLng, radiusKm, label] of zones) {
    if (haversineKm(lat, lng, zLat, zLng) <= radiusKm) return [true, label];
  }
  return [false, ""];
}

function trimEndsByKm<T extends { lat: number; lng: number }>(wps: T[], trimKm: number): T[] {
  if (trimKm <= 0 || wps.length < 4) return wps;
  let total = 0;
  for (let i = 1; i < wps.length; i++) {
    total += haversineKm(wps[i - 1].lat, wps[i - 1].lng, wps[i].lat, wps[i].lng);
  }
  if (total <= trimKm * 2.5) return wps;

  let startIdx = 0;
  let acc = 0;
  while (startIdx < wps.length - 2 && acc < trimKm) {
    acc += haversineKm(wps[startIdx].lat, wps[startIdx].lng, wps[startIdx + 1].lat, wps[startIdx + 1].lng);
    startIdx++;
  }
  let endIdx = wps.length - 1;
  acc = 0;
  while (endIdx > startIdx + 1 && acc < trimKm) {
    acc += haversineKm(wps[endIdx].lat, wps[endIdx].lng, wps[endIdx - 1].lat, wps[endIdx - 1].lng);
    endIdx--;
  }
  const sliced = wps.slice(startIdx, endIdx + 1);
  return sliced.length >= 2 ? sliced : wps;
}

function fuzzCoord(lat: number, lng: number, precision = 2): [number, number] {
  const m = 10 ** precision;
  return [Math.round(lat * m) / m, Math.round(lng * m) / m];
}

export function applyPrivacyFilter(
  timeline: NormalizedTimeline,
  privacy: PrivacyConfig
): NormalizedTimeline {
  const autoZones: Zone[] = [];
  if (privacy.mask_home_work) {
    for (const v of timeline.visits) {
      if (!v.is_sensitive) continue;
      const sem = (v.semantic_type || "").toUpperCase();
      const label = sem.includes("HOME")
        ? "Home Area"
        : sem.includes("WORK")
        ? "Work Area"
        : "Private Area";
      if (autoZones.every(([la, ln]) => haversineKm(v.location.lat, v.location.lng, la, ln) > 0.6)) {
        autoZones.push([v.location.lat, v.location.lng, Math.max(0.3, privacy.generalize_radius_km), label]);
      }
    }
  }

  const manualZones: Zone[] = (privacy.excluded_zones || [])
    .filter((z) => Number.isFinite(Number(z.lat)) && Number.isFinite(Number(z.lng)))
    .map((z) => [
      Number(z.lat),
      Number(z.lng),
      Math.max(0.2, Number(z.radius_km ?? privacy.generalize_radius_km)),
      String(z.label || "Excluded Zone"),
    ]);

  const zones = [...autoZones, ...manualZones];

  const visits = timeline.visits.map((v) => {
    const [hit, label] = inAnyZone(v.location.lat, v.location.lng, zones);
    if (hit || (privacy.mask_home_work && v.is_sensitive)) {
      const [fLat, fLng] = fuzzCoord(v.location.lat, v.location.lng, 2);
      return {
        ...v,
        location: { lat: fLat, lng: fLng, timestamp: v.location.timestamp },
        name: label || "Private Area",
        address: null,
        is_sensitive: true,
        generalized: true,
      };
    }
    return v;
  });

  const journeys = timeline.journeys.map((j) => {
    const [sHit, sLabel] = inAnyZone(j.start_location.lat, j.start_location.lng, zones);
    const [eHit, eLabel] = inAnyZone(j.end_location.lat, j.end_location.lng, zones);
    let wps = j.waypoints.length ? j.waypoints.slice() : [j.start_location, j.end_location];
    let trimmedStart = false;
    let trimmedEnd = false;

    if (sHit && zones.length && wps.length > 2) {
      let idx = 0;
      while (idx < wps.length - 2 && inAnyZone(wps[idx].lat, wps[idx].lng, zones)[0]) idx++;
      if (idx > 0) {
        wps = wps.slice(idx);
        trimmedStart = true;
      }
    }
    if (eHit && zones.length && wps.length > 2) {
      let idx = wps.length - 1;
      while (idx > 1 && inAnyZone(wps[idx].lat, wps[idx].lng, zones)[0]) idx--;
      if (idx < wps.length - 1) {
        wps = wps.slice(0, idx + 1);
        trimmedEnd = true;
      }
    }
    if (manualZones.length && wps.length > 2) {
      const kept = wps.filter((p) => !inAnyZone(p.lat, p.lng, manualZones)[0]);
      if (kept.length >= 2) {
        if (kept.length !== wps.length) trimmedStart = true;
        wps = kept;
      }
    }

    const trimKm = Number(privacy.trim_route_ends_km || 0);
    if (trimKm > 0 && wps.length >= 4) {
      const before = wps.length;
      wps = trimEndsByKm(wps, trimKm);
      if (wps.length < before) {
        trimmedStart = true;
        trimmedEnd = true;
      }
    }

    let sLoc = j.start_location;
    let eLoc = j.end_location;
    let sName = j.start_label;
    let eName = j.end_label;
    let trimmed = trimmedStart || trimmedEnd;

    if (sHit) {
      if (trimmedStart && !inAnyZone(wps[0].lat, wps[0].lng, zones)[0]) {
        sLoc = wps[0];
      } else {
        const [fLat, fLng] = fuzzCoord(sLoc.lat, sLoc.lng, 2);
        sLoc = { lat: fLat, lng: fLng, timestamp: sLoc.timestamp };
        if (wps.length >= 2) wps[0] = sLoc;
      }
      sName = sLabel || generalizedCoordLabel(sLoc.lat, sLoc.lng);
      trimmed = true;
    }

    if (eHit) {
      if (trimmedEnd && !inAnyZone(wps[wps.length - 1].lat, wps[wps.length - 1].lng, zones)[0]) {
        eLoc = wps[wps.length - 1];
      } else {
        const [fLat, fLng] = fuzzCoord(eLoc.lat, eLoc.lng, 2);
        eLoc = { lat: fLat, lng: fLng, timestamp: eLoc.timestamp };
        if (wps.length >= 2) wps[wps.length - 1] = eLoc;
      }
      eName = eLabel || generalizedCoordLabel(eLoc.lat, eLoc.lng);
      trimmed = true;
    }

    if (privacy.hide_exact_coordinates) {
      if (sName && sName.includes("°")) sName = sHit ? sLabel : "";
      if (eName && eName.includes("°")) eName = eHit ? eLabel : "";
    }

    return {
      ...j,
      start_location: sLoc,
      end_location: eLoc,
      start_label: sName,
      end_label: eName,
      waypoints: wps,
      is_sensitive_trimmed: trimmed,
    };
  });

  return {
    ...timeline,
    stats: { ...timeline.stats, detected_sensitive_zones: zones.length },
    visits,
    journeys,
  };
}
