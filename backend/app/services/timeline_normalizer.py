from __future__ import annotations

from bisect import bisect_left, bisect_right
from collections import defaultdict
from datetime import datetime, timedelta
from functools import lru_cache
from typing import Any, Dict, List, Optional, Tuple

from app.models.schemas import (
    DailySummary,
    JourneySegment,
    LatLng,
    NormalizedTimeline,
    ParsedTimelineStats,
    VisitSegment,
)
from app.services.transport_mode_engine import classify_segment_mode, compute_mode_statistics
from app.utils.geo import (
    compute_bounds,
    generalized_coord_label,
    haversine_km,
    is_valid_coord,
    path_distance_km,
)


@lru_cache(maxsize=32768)
def _parse_iso(ts: Optional[str]) -> Optional[datetime]:
    if not ts:
        return None
    try:
        return datetime.fromisoformat(ts.replace("Z", "+00:00"))
    except ValueError:
        return None


def _duration_minutes(start: Optional[str], end: Optional[str]) -> float:
    ds, de = _parse_iso(start), _parse_iso(end)
    if not ds or not de:
        return 0.0
    return max(0.0, (de - ds).total_seconds() / 60.0)


def _dedupe_points(points: List[Dict[str, Any]], min_sep_km: float = 0.03) -> Tuple[List[LatLng], int]:
    """Removes duplicate/near-identical consecutive points."""
    cleaned: List[LatLng] = []
    removed = 0
    for pt in points:
        lat, lng = pt.get("lat"), pt.get("lng")
        if not is_valid_coord(lat, lng):
            removed += 1
            continue
        ts = pt.get("timestamp")
        if cleaned:
            prev = cleaned[-1]
            dist = haversine_km(prev.lat, prev.lng, lat, lng)
            if dist < min_sep_km and (ts == prev.timestamp or dist < 0.01):
                removed += 1
                continue
        cleaned.append(LatLng(lat=lat, lng=lng, timestamp=ts))
    return cleaned, removed


def _infer_mode_from_speed(distance_km: float, speed_kmh: float) -> str:
    if distance_km > 350 or speed_kmh > 220:
        return "FLYING"
    if speed_kmh > 55:
        return "IN_TRAIN" if distance_km > 90 else "DRIVING"
    if speed_kmh > 22:
        return "DRIVING"
    if speed_kmh > 9:
        return "CYCLING"
    return "WALKING"


def _downsample_waypoints(pts: List[LatLng], max_points: int) -> List[LatLng]:
    if len(pts) <= max_points:
        return pts
    n = len(pts)
    return [pts[int(round(i * (n - 1) / float(max_points - 1)))] for i in range(max_points)]


def _index_timestamped_points(points: List[LatLng]) -> Tuple[List[datetime], List[LatLng]]:
    paired: List[Tuple[datetime, LatLng]] = []
    for p in points:
        dp = _parse_iso(p.timestamp)
        if dp:
            paired.append((dp, p))
    paired.sort(key=lambda item: item[0])
    return [item[0] for item in paired], [item[1] for item in paired]


def _query_indexed_points(
    ds: datetime,
    de: datetime,
    point_index: Tuple[List[datetime], List[LatLng]],
) -> List[LatLng]:
    times, objs = point_index
    if not times or de < ds:
        return []
    lo = bisect_left(times, ds)
    hi = bisect_right(times, de)
    return objs[lo:hi]


def _attach_raw_waypoints(
    start_time: Optional[str],
    end_time: Optional[str],
    raw_points: List[LatLng],
    max_points: int = 80,
) -> List[LatLng]:
    ds, de = _parse_iso(start_time), _parse_iso(end_time)
    if not ds or not de or not raw_points:
        return []
    paired: List[Tuple[datetime, LatLng]] = []
    for p in raw_points:
        dp = _parse_iso(p.timestamp)
        if dp and ds <= dp <= de:
            paired.append((dp, p))
    if len(paired) < 2:
        pad = timedelta(seconds=60)
        paired = []
        for p in raw_points:
            dp = _parse_iso(p.timestamp)
            if dp and (ds - pad) <= dp <= (de + pad):
                paired.append((dp, p))
    if not paired:
        return []
    # Keep waypoints strictly chronological even when mixed from timelinePath + rawSignals
    paired.sort(key=lambda item: item[0])
    matched = [item[1] for item in paired]
    return _downsample_waypoints(matched, max_points)


def _recover_uncovered_journeys(
    cleaned_points: List[LatLng],
    existing_journeys: List[JourneySegment],
    visits: List[VisitSegment],
) -> List[JourneySegment]:
    """
    Recovers real travel legs recorded only in timelinePath/rawSignals outside explicit
    activity segments so mixed-format Timeline exports don't drop highway middles.
    """
    if not cleaned_points:
        return []

    raw_intervals: List[Tuple[datetime, datetime]] = []
    pad = timedelta(seconds=90)
    for j in existing_journeys:
        ds, de = _parse_iso(j.start_time), _parse_iso(j.end_time)
        if ds and de and de >= ds:
            raw_intervals.append((ds - pad, de + pad))

    merged: List[Tuple[datetime, datetime]] = []
    for s, e in sorted(raw_intervals, key=lambda x: x[0]):
        if merged and s <= merged[-1][1]:
            merged[-1] = (merged[-1][0], max(merged[-1][1], e))
        else:
            merged.append((s, e))

    m_starts = [iv[0] for iv in merged]
    unmatched: List[LatLng] = []
    for p in cleaned_points:
        dp = _parse_iso(p.timestamp)
        if not dp:
            continue
        if merged:
            idx = bisect_right(m_starts, dp) - 1
            if idx >= 0 and dp <= merged[idx][1]:
                continue
        unmatched.append(p)

    if len(unmatched) < 3:
        return []

    recovered: List[JourneySegment] = []
    for c_idx, j in enumerate(_cluster_raw_points_into_journeys(unmatched), start=1):
        # Require true displacement (>= 0.8 km from start) so indoor GPS drift isn't added
        max_disp = max(
            (haversine_km(j.start_location.lat, j.start_location.lng, wp.lat, wp.lng) for wp in j.waypoints),
            default=0.0,
        )
        if j.distance_km < 1.2 or max_disp < 0.8 or len(j.waypoints) < 3:
            continue
        s_lbl = _find_nearest_visit_label(j.start_location.lat, j.start_location.lng, visits)
        e_lbl = _find_nearest_visit_label(j.end_location.lat, j.end_location.lng, visits)
        recovered.append(
            j.model_copy(
                update={
                    "id": f"j_gap_{c_idx}",
                    "start_label": s_lbl,
                    "end_label": e_lbl,
                    "source_format": "recovered_path",
                }
            )
        )
    return recovered


def _stitch_route_breaks(
    journeys: List[JourneySegment],
    point_index: Tuple[List[datetime], List[LatLng]],
) -> List[JourneySegment]:
    """
    Smoothly bridges short consecutive GPS dropouts / off-road visit offsets (<= 8 km)
    between back-to-back chronological journeys so a single route doesn't break mid-way.
    """
    if len(journeys) < 2:
        return journeys

    stitched: List[JourneySegment] = [journeys[0]]
    for curr in journeys[1:]:
        prev = stitched[-1]
        gap_km = haversine_km(
            prev.end_location.lat,
            prev.end_location.lng,
            curr.start_location.lat,
            curr.start_location.lng,
        )
        if 0.025 < gap_km <= 8.0:
            dt_min = _duration_minutes(prev.end_time, curr.start_time)
            implied_speed = gap_km / max(dt_min / 60.0, 0.05) if dt_min > 0 else 0.0
            # Bridge only genuine continuity gaps (short GPS blackout or same-area stop offset)
            if (dt_min <= 45.0 and implied_speed <= 160.0) or (dt_min <= 240.0 and gap_km <= 2.5):
                gap_pts: List[LatLng] = []
                ds_gap = _parse_iso(prev.end_time)
                de_gap = _parse_iso(curr.start_time)
                if ds_gap and de_gap and de_gap >= ds_gap:
                    gap_pts = _downsample_waypoints(
                        _query_indexed_points(ds_gap, de_gap, point_index),
                        max_points=24,
                    )
                bridged_wps = [prev.end_location] + gap_pts + list(curr.waypoints)
                new_dist = max(
                    curr.distance_km,
                    round(path_distance_km([(p.lat, p.lng) for p in bridged_wps]), 2),
                )
                curr = curr.model_copy(
                    update={
                        "start_location": prev.end_location,
                        "waypoints": bridged_wps,
                        "distance_km": new_dist,
                    }
                )
        stitched.append(curr)
    return stitched


def _cluster_raw_points_into_journeys(points: List[LatLng]) -> List[JourneySegment]:
    """
    Never turns every raw GPS point into an independent trip.
    Groups chronologically ordered raw points into coherent journeys split by
    time gaps (>= 30 min) or spatial jumps after a stay.
    """
    if len(points) < 2:
        return []

    # Sort points with timestamps first
    pts = sorted(points, key=lambda p: p.timestamp or "")
    clusters: List[List[LatLng]] = [[pts[0]]]

    for p in pts[1:]:
        prev = clusters[-1][-1]
        dt_min = _duration_minutes(prev.timestamp, p.timestamp)
        dist = haversine_km(prev.lat, prev.lng, p.lat, p.lng)
        if dt_min >= 45.0 or (dt_min >= 20.0 and dist < 0.35):
            clusters.append([p])
        else:
            clusters[-1].append(p)

    journeys: List[JourneySegment] = []
    idx = 1
    for cluster in clusters:
        if len(cluster) < 2:
            continue
        coords = [(p.lat, p.lng) for p in cluster]
        dist_km = path_distance_km(coords)
        if dist_km < 0.45:
            continue
        start_p = cluster[0]
        end_p = cluster[-1]
        dur_min = _duration_minutes(start_p.timestamp, end_p.timestamp)
        speed = (dist_km / (dur_min / 60.0)) if dur_min > 1.0 else 0.0
        mode_meta = classify_segment_mode(
            raw_activity_type=None,
            raw_confidence=None,
            start_lat=start_p.lat,
            start_lng=start_p.lng,
            end_lat=end_p.lat,
            end_lng=end_p.lng,
            distance_km=dist_km,
            duration_minutes=dur_min,
            allow_heuristic_estimation=True,
            is_raw_unlabeled_cluster=True,
        )

        # Downsample waypoints if huge
        if len(cluster) > 80:
            step = len(cluster) / 80.0
            wps = [cluster[int(i * step)] for i in range(80)]
        else:
            wps = cluster

        journeys.append(
            JourneySegment(
                id=f"j_raw_{idx}",
                start_time=start_p.timestamp,
                end_time=end_p.timestamp,
                date=(start_p.timestamp or "")[:10] or None,
                duration_minutes=round(dur_min, 1),
                start_location=start_p,
                end_location=end_p,
                start_label=generalized_coord_label(start_p.lat, start_p.lng),
                end_label=generalized_coord_label(end_p.lat, end_p.lng),
                waypoints=wps,
                activity_type=mode_meta["activity_type"],
                raw_activity_type=mode_meta["raw_activity_type"],
                mode_category=mode_meta["mode_category"],
                mode_display=mode_meta["mode_display"],
                confidence=mode_meta["confidence"],
                confidence_raw=mode_meta["confidence_raw"],
                classification_status=mode_meta["classification_status"],
                route_style=mode_meta["route_style"],
                vehicle_icon=mode_meta["vehicle_icon"],
                distance_km=round(dist_km, 2),
                avg_speed_kmh=round(speed, 1),
                source_format="raw_clustered",
            )
        )
        idx += 1
    return journeys


def _find_nearest_visit_label(
    lat: float, lng: float, visits: List[VisitSegment], max_dist_km: float = 1.2
) -> Optional[str]:
    best_name = None
    best_dist = max_dist_km
    for v in visits:
        if not v.name:
            continue
        d = haversine_km(lat, lng, v.location.lat, v.location.lng)
        if d < best_dist:
            best_dist = d
            best_name = v.name
    return best_name


def normalize_timeline(parsed: Dict[str, Any]) -> NormalizedTimeline:
    raw_visits = parsed.get("raw_visits", [])
    raw_activities = parsed.get("raw_activities", [])
    raw_points_raw = parsed.get("raw_points", [])

    cleaned_points, dupes_removed = _dedupe_points(raw_points_raw)

    # Normalize visits
    visits: List[VisitSegment] = []
    for i, rv in enumerate(raw_visits, start=1):
        lat, lng = rv.get("lat"), rv.get("lng")
        if not is_valid_coord(lat, lng):
            continue
        sem_type = (rv.get("semantic_type") or "").upper()
        is_sens = any(k in sem_type for k in ("HOME", "WORK", "RESIDENCE"))
        name = rv.get("name")
        if not name and sem_type and sem_type not in ("UNKNOWN", "SEARCHED_ADDRESS"):
            name = sem_type.replace("TYPE_", "").replace("_", " ").title()
        visits.append(
            VisitSegment(
                id=f"v_{i}",
                start_time=rv.get("start_time"),
                end_time=rv.get("end_time"),
                duration_minutes=round(_duration_minutes(rv.get("start_time"), rv.get("end_time")), 1),
                location=LatLng(lat=lat, lng=lng, timestamp=rv.get("start_time")),
                name=name,
                address=rv.get("address"),
                semantic_type=sem_type or None,
                place_id=rv.get("place_id"),
                probability=rv.get("probability"),
                is_sensitive=is_sens,
            )
        )

    # Normalize explicit activity segments
    journeys: List[JourneySegment] = []
    for i, ra in enumerate(raw_activities, start=1):
        s_lat, s_lng = ra["start"]
        e_lat, e_lng = ra["end"]
        if not (is_valid_coord(s_lat, s_lng) and is_valid_coord(e_lat, e_lng)):
            continue
        start_ll = LatLng(lat=s_lat, lng=s_lng, timestamp=ra.get("start_time"))
        end_ll = LatLng(lat=e_lat, lng=e_lng, timestamp=ra.get("end_time"))

        explicit_wps = [
            LatLng(lat=w["lat"], lng=w["lng"], timestamp=w.get("timestamp"))
            for w in ra.get("waypoints", [])
            if is_valid_coord(w.get("lat"), w.get("lng"))
        ]
        if len(explicit_wps) < 2:
            matched_raw = _attach_raw_waypoints(ra.get("start_time"), ra.get("end_time"), cleaned_points)
            if matched_raw:
                explicit_wps = matched_raw

        waypoints = [start_ll] + explicit_wps + [end_ll]
        # Deduplicate consecutive identical points in journey path while preserving final endpoint
        dedup_wps: List[LatLng] = []
        for idx_wp, wp in enumerate(waypoints):
            is_last = idx_wp == len(waypoints) - 1
            if dedup_wps and haversine_km(dedup_wps[-1].lat, dedup_wps[-1].lng, wp.lat, wp.lng) < 0.015:
                if is_last:
                    dedup_wps[-1] = wp
                continue
            dedup_wps.append(wp)
        if len(dedup_wps) < 2:
            dedup_wps = [start_ll, end_ll]

        geom_dist = path_distance_km([(p.lat, p.lng) for p in dedup_wps])
        reported_km = (ra["distance_meters"] / 1000.0) if ra.get("distance_meters") else 0.0
        dist_km = reported_km if reported_km > 0.05 else geom_dist
        if dist_km < 0.08:
            continue

        dur_min = _duration_minutes(ra.get("start_time"), ra.get("end_time"))
        avg_speed = (dist_km / (dur_min / 60.0)) if dur_min > 1.0 else 0.0

        mode_meta = classify_segment_mode(
            raw_activity_type=ra.get("raw_activity_type") or ra.get("activity_type"),
            raw_confidence=ra.get("confidence"),
            start_lat=s_lat,
            start_lng=s_lng,
            end_lat=e_lat,
            end_lng=e_lng,
            distance_km=dist_km,
            duration_minutes=dur_min,
            allow_heuristic_estimation=True,
            is_raw_unlabeled_cluster=False,
        )

        s_label = _find_nearest_visit_label(s_lat, s_lng, visits) or generalized_coord_label(s_lat, s_lng)
        e_label = _find_nearest_visit_label(e_lat, e_lng, visits) or generalized_coord_label(e_lat, e_lng)

        journeys.append(
            JourneySegment(
                id=f"j_{i}",
                start_time=ra.get("start_time"),
                end_time=ra.get("end_time"),
                date=(ra.get("start_time") or "")[:10] or None,
                duration_minutes=round(dur_min, 1),
                start_location=start_ll,
                end_location=end_ll,
                start_label=s_label,
                end_label=e_label,
                waypoints=dedup_wps,
                activity_type=mode_meta["activity_type"],
                raw_activity_type=mode_meta["raw_activity_type"],
                mode_category=mode_meta["mode_category"],
                mode_display=mode_meta["mode_display"],
                confidence=mode_meta["confidence"],
                confidence_raw=mode_meta["confidence_raw"],
                classification_status=mode_meta["classification_status"],
                route_style=mode_meta["route_style"],
                vehicle_icon=mode_meta["vehicle_icon"],
                distance_km=round(dist_km, 2),
                avg_speed_kmh=round(avg_speed, 1),
                source_format=ra.get("source_format", "semantic"),
            )
        )

    point_index = _index_timestamped_points(cleaned_points)

    # If no explicit activities were found, cluster raw timelinePath/rawSignals into meaningful journeys.
    # When explicit activities DO exist alongside extra timelinePath/rawSignals points, recover uncovered legs too.
    if not journeys and cleaned_points:
        journeys = _cluster_raw_points_into_journeys(cleaned_points)
    elif journeys and cleaned_points:
        journeys.extend(_recover_uncovered_journeys(cleaned_points, journeys, visits))

    # Sort chronologically and stitch minor mid-route GPS dropout gaps cleanly
    journeys.sort(key=lambda j: j.start_time or "")
    journeys = _stitch_route_breaks(journeys, point_index)
    visits.sort(key=lambda v: v.start_time or "")

    # Mode breakdown & totals
    mode_breakdown: Dict[str, float] = defaultdict(float)
    mode_counts: Dict[str, int] = defaultdict(int)
    total_dist = 0.0
    all_dates = set()
    all_coords: List[Tuple[float, float]] = []

    for j in journeys:
        total_dist += j.distance_km
        mode_breakdown[j.activity_type] += j.distance_km
        mode_counts[j.activity_type] += 1
        if j.date:
            all_dates.add(j.date)
        for p in j.waypoints:
            all_coords.append((p.lat, p.lng))

    for v in visits:
        if v.start_time:
            all_dates.add(v.start_time[:10])
        all_coords.append((v.location.lat, v.location.lng))

    sorted_dates = sorted(d for d in all_dates if len(d) == 10)

    # Build daily summaries
    daily_map: Dict[str, Dict[str, Any]] = defaultdict(
        lambda: {"journeys": 0, "visits": 0, "dist": 0.0, "modes": set(), "highlights": []}
    )
    for j in journeys:
        if not j.date:
            continue
        d = daily_map[j.date]
        d["journeys"] += 1
        d["dist"] += j.distance_km
        d["modes"].add(j.activity_type)
        if j.end_label and len(d["highlights"]) < 3 and j.end_label not in d["highlights"]:
            d["highlights"].append(j.end_label)

    for v in visits:
        d_str = (v.start_time or "")[:10]
        if len(d_str) != 10:
            continue
        daily_map[d_str]["visits"] += 1
        if v.name and not v.is_sensitive and len(daily_map[d_str]["highlights"]) < 3:
            if v.name not in daily_map[d_str]["highlights"]:
                daily_map[d_str]["highlights"].append(v.name)

    daily_summaries = [
        DailySummary(
            date=date_k,
            journey_count=info["journeys"],
            visit_count=info["visits"],
            distance_km=round(info["dist"], 2),
            modes=sorted(info["modes"]),
            highlights=info["highlights"],
        )
        for date_k, info in sorted(daily_map.items())
    ]

    mode_statistics = compute_mode_statistics(journeys)

    stats = ParsedTimelineStats(
        format_detected=parsed.get("format_detected", "unknown"),
        total_raw_records=parsed.get("total_raw_records", 0),
        valid_points=len(cleaned_points) + len(visits),
        invalid_points_skipped=parsed.get("invalid_points_skipped", 0),
        duplicate_points_removed=dupes_removed,
        incomplete_segments_skipped=parsed.get("incomplete_segments_skipped", 0),
        total_journeys=len(journeys),
        total_visits=len(visits),
        total_distance_km=round(total_dist, 2),
        date_start=sorted_dates[0] if sorted_dates else None,
        date_end=sorted_dates[-1] if sorted_dates else None,
        active_days=len(sorted_dates),
        mode_breakdown={k: round(v, 2) for k, v in sorted(mode_breakdown.items(), key=lambda x: -x[1])},
        mode_counts=dict(sorted(mode_counts.items(), key=lambda x: -x[1])),
        mode_statistics=mode_statistics,
        detected_sensitive_zones=sum(1 for v in visits if v.is_sensitive),
    )

    return NormalizedTimeline(
        stats=stats,
        journeys=journeys,
        visits=visits,
        daily_summaries=daily_summaries,
        bounds=compute_bounds(all_coords),
    )
