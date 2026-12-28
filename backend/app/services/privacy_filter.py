from __future__ import annotations

from typing import Dict, List, Tuple

from app.models.schemas import (
    JourneySegment,
    LatLng,
    NormalizedTimeline,
    PrivacyConfig,
    VisitSegment,
)
from app.utils.geo import generalized_coord_label, haversine_km


def _detect_sensitive_centers(visits: List[VisitSegment]) -> List[Tuple[float, float, float, str]]:
    """Returns list of (lat, lng, radius_km, label) for detected Home/Work locations."""
    centers: List[Tuple[float, float, float, str]] = []
    for v in visits:
        if v.is_sensitive:
            label = "Private Area"
            if v.semantic_type:
                if "HOME" in v.semantic_type:
                    label = "Home Area"
                elif "WORK" in v.semantic_type:
                    label = "Work Area"
            centers.append((v.location.lat, v.location.lng, 0.8, label))

    # Deduplicate overlapping centers
    deduped: List[Tuple[float, float, float, str]] = []
    for c in centers:
        if all(haversine_km(c[0], c[1], d[0], d[1]) > 0.6 for d in deduped):
            deduped.append(c)
    return deduped


def _fuzz_coord(lat: float, lng: float, precision: int = 2) -> Tuple[float, float]:
    return round(lat, precision), round(lng, precision)


def _in_any_zone(
    lat: float, lng: float, zones: List[Tuple[float, float, float, str]]
) -> Tuple[bool, str]:
    for z_lat, z_lng, radius_km, label in zones:
        if haversine_km(lat, lng, z_lat, z_lng) <= radius_km:
            return True, label
    return False, ""


def apply_privacy_filter(
    timeline: NormalizedTimeline, privacy: PrivacyConfig
) -> NormalizedTimeline:
    auto_zones: List[Tuple[float, float, float, str]] = []
    if privacy.mask_home_work:
        detected = _detect_sensitive_centers(timeline.visits)
        for lat, lng, _, label in detected:
            auto_zones.append((lat, lng, max(0.3, privacy.generalize_radius_km), label))

    manual_zones: List[Tuple[float, float, float, str]] = []
    for ez in privacy.excluded_zones:
        try:
            manual_zones.append(
                (
                    float(ez["lat"]),
                    float(ez["lng"]),
                    max(0.2, float(ez.get("radius_km", privacy.generalize_radius_km))),
                    str(ez.get("label", "Excluded Zone")),
                )
            )
        except (KeyError, TypeError, ValueError):
            continue

    zones = auto_zones + manual_zones

    # Generalize sensitive visits
    filtered_visits: List[VisitSegment] = []
    for v in timeline.visits:
        hit, label = _in_any_zone(v.location.lat, v.location.lng, zones)
        if hit or (privacy.mask_home_work and v.is_sensitive):
            f_lat, f_lng = _fuzz_coord(v.location.lat, v.location.lng, precision=2)
            filtered_visits.append(
                v.model_copy(
                    update={
                        "location": LatLng(lat=f_lat, lng=f_lng, timestamp=v.location.timestamp),
                        "name": label or "Private Area",
                        "address": None,
                        "is_sensitive": True,
                        "generalized": True,
                    }
                )
            )
        else:
            filtered_visits.append(v)

    # Trim / mask journey endpoints inside sensitive zones WITHOUT punching mid-route holes
    filtered_journeys: List[JourneySegment] = []
    for j in timeline.journeys:
        s_hit, s_label = _in_any_zone(j.start_location.lat, j.start_location.lng, zones)
        e_hit, e_label = _in_any_zone(j.end_location.lat, j.end_location.lng, zones)

        wps = list(j.waypoints) if j.waypoints else [j.start_location, j.end_location]
        trimmed_start = False
        trimmed_end = False

        if s_hit and zones and len(wps) > 2:
            idx = 0
            while idx < len(wps) - 2 and _in_any_zone(wps[idx].lat, wps[idx].lng, zones)[0]:
                idx += 1
            if idx > 0:
                wps = wps[idx:]
                trimmed_start = True

        if e_hit and zones and len(wps) > 2:
            idx = len(wps) - 1
            while idx > 1 and _in_any_zone(wps[idx].lat, wps[idx].lng, zones)[0]:
                idx -= 1
            if idx < len(wps) - 1:
                wps = wps[: idx + 1]
                trimmed_end = True

        # User-specified manual exclusion zones still scrub matching interior waypoints
        if manual_zones and len(wps) > 2:
            kept = [p for p in wps if not _in_any_zone(p.lat, p.lng, manual_zones)[0]]
            if len(kept) >= 2:
                if len(kept) != len(wps):
                    trimmed_start = True
                wps = kept

        s_loc = j.start_location
        e_loc = j.end_location
        s_name = j.start_label
        e_name = j.end_label
        trimmed = trimmed_start or trimmed_end

        if s_hit:
            if trimmed_start and not _in_any_zone(wps[0].lat, wps[0].lng, zones)[0]:
                # Anchor start cleanly at the perimeter exit point so the route stays flush!
                s_loc = wps[0]
            else:
                f_lat, f_lng = _fuzz_coord(s_loc.lat, s_loc.lng, precision=2)
                s_loc = LatLng(lat=f_lat, lng=f_lng, timestamp=s_loc.timestamp)
                if len(wps) >= 2:
                    wps[0] = s_loc
            s_name = s_label or generalized_coord_label(s_loc.lat, s_loc.lng)
            trimmed = True

        if e_hit:
            if trimmed_end and not _in_any_zone(wps[-1].lat, wps[-1].lng, zones)[0]:
                e_loc = wps[-1]
            else:
                f_lat, f_lng = _fuzz_coord(e_loc.lat, e_loc.lng, precision=2)
                e_loc = LatLng(lat=f_lat, lng=f_lng, timestamp=e_loc.timestamp)
                if len(wps) >= 2:
                    wps[-1] = e_loc
            e_name = e_label or generalized_coord_label(e_loc.lat, e_loc.lng)
            trimmed = True

        if privacy.hide_exact_coordinates:
            if s_name and "°" in s_name:
                s_name = s_label if s_hit else ""
            if e_name and "°" in e_name:
                e_name = e_label if e_hit else ""

        filtered_journeys.append(
            j.model_copy(
                update={
                    "start_location": s_loc,
                    "end_location": e_loc,
                    "start_label": s_name,
                    "end_label": e_name,
                    "waypoints": wps,
                    "is_sensitive_trimmed": trimmed,
                }
            )
        )

    new_stats = timeline.stats.model_copy(
        update={"detected_sensitive_zones": len(zones)}
    )
    return timeline.model_copy(
        update={
            "stats": new_stats,
            "visits": filtered_visits,
            "journeys": filtered_journeys,
        }
    )
