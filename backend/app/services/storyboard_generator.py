from __future__ import annotations

import math
from collections import defaultdict
from datetime import datetime
from typing import Dict, List, Optional, Tuple

from app.models.schemas import (
    JourneySegment,
    NormalizedTimeline,
    RenderConfig,
    Storyboard,
    StoryboardScene,
)
from app.utils.geo import compute_bounds, format_distance, haversine_km, human_mode_name


def _pretty_date(date_str: Optional[str]) -> str:
    if not date_str or len(date_str) < 10:
        return ""
    try:
        dt = datetime.strptime(date_str[:10], "%Y-%m-%d")
        return dt.strftime("%b %d, %Y")
    except ValueError:
        return date_str[:10]


def _pretty_short_date(date_str: Optional[str]) -> str:
    if not date_str or len(date_str) < 10:
        return ""
    try:
        dt = datetime.strptime(date_str[:10], "%Y-%m-%d")
        return dt.strftime("%b %d")
    except ValueError:
        return date_str[:10]


def _pretty_date_range(start: Optional[str], end: Optional[str]) -> str:
    if not start and not end:
        return "Timeline Recap"
    if start and not end:
        return _pretty_date(start)
    if end and not start:
        return _pretty_date(end)
    if start[:10] == end[:10]:
        return _pretty_date(start)
    return f"{_pretty_date(start)} — {_pretty_date(end)}"


def _coords_for_journeys(journeys: List[JourneySegment]) -> List[Tuple[float, float]]:
    pts: List[Tuple[float, float]] = []
    for j in journeys:
        pts.append((j.start_location.lat, j.start_location.lng))
        pts.append((j.end_location.lat, j.end_location.lng))
        for p in j.waypoints:
            pts.append((p.lat, p.lng))
    return pts


def _bounds_diag_km(bounds: Optional[Dict[str, float]]) -> float:
    if not bounds:
        return 0.0
    return haversine_km(
        bounds["min_lat"],
        bounds["min_lng"],
        bounds["max_lat"],
        bounds["max_lng"],
    )


def _pad_bounds_min_span(bounds: Optional[Dict[str, float]], min_span_km: float = 6.0) -> Optional[Dict[str, float]]:
    if not bounds:
        return None
    min_lat, max_lat = bounds["min_lat"], bounds["max_lat"]
    min_lng, max_lng = bounds["min_lng"], bounds["max_lng"]
    c_lat = (min_lat + max_lat) * 0.5
    c_lng = (min_lng + max_lng) * 0.5
    min_dlat = min_span_km / 111.0
    cos_lat = max(0.25, abs(math.cos(math.radians(c_lat))))
    min_dlng = min_span_km / (111.0 * cos_lat)
    half_lat = max((max_lat - min_lat) * 0.5, min_dlat * 0.5)
    half_lng = max((max_lng - min_lng) * 0.5, min_dlng * 0.5)
    return {
        "min_lat": max(-85.0, c_lat - half_lat),
        "max_lat": min(85.0, c_lat + half_lat),
        "min_lng": max(-180.0, c_lng - half_lng),
        "max_lng": min(180.0, c_lng + half_lng),
    }


def _group_dates_chronologically(
    ordered_journeys: List[JourneySegment], max_chapters: int
) -> List[Tuple[List[str], List[JourneySegment]]]:
    """
    Groups journeys strictly in ascending chronological order while keeping compact
    local days (5-30 km radius) separated from long highway/outstation days whenever
    possible so local trips get zoomed framing cleanly.
    """
    by_date: Dict[str, List[JourneySegment]] = defaultdict(list)
    for j in ordered_journeys:
        key = j.date or (j.start_time[:10] if j.start_time and len(j.start_time) >= 10 else "undated")
        by_date[key].append(j)

    sorted_keys = sorted(by_date.keys())
    if not sorted_keys:
        return []

    groups: List[Tuple[List[str], List[JourneySegment]]] = [([k], list(by_date[k])) for k in sorted_keys]
    if len(groups) <= max_chapters:
        return groups

    # Repeatedly merge adjacent groups with lowest spatial scale distortion
    while len(groups) > max_chapters:
        best_idx = 0
        best_cost = float("inf")
        for i in range(len(groups) - 1):
            js_a = groups[i][1]
            js_b = groups[i + 1][1]
            b_a = compute_bounds(_coords_for_journeys(js_a), padding_ratio=0.18)
            b_b = compute_bounds(_coords_for_journeys(js_b), padding_ratio=0.18)
            b_comb = compute_bounds(_coords_for_journeys(js_a + js_b), padding_ratio=0.18)
            d_a = _bounds_diag_km(b_a)
            d_b = _bounds_diag_km(b_b)
            d_c = _bounds_diag_km(b_comb)

            # Avoid swallowing a compact 5-45 km local day into a >65 km highway day
            mismatch_penalty = 0.0
            if min(d_a, d_b) <= 45.0 < 65.0 < max(d_a, d_b):
                mismatch_penalty = 5000.0

            growth = max(0.0, d_c - max(d_a, d_b))
            cost = mismatch_penalty + growth + 0.25 * d_c + 2.5 * (len(js_a) + len(js_b))
            if cost < best_cost:
                best_cost = cost
                best_idx = i

        keys_m = groups[best_idx][0] + groups[best_idx + 1][0]
        js_m = groups[best_idx][1] + groups[best_idx + 1][1]
        groups[best_idx : best_idx + 2] = [(keys_m, js_m)]

    return groups


def generate_storyboard(
    timeline: NormalizedTimeline,
    selected_journeys: List[JourneySegment],
    config: RenderConfig,
) -> Storyboard:
    total_dur = float(max(15, min(60, config.duration_seconds)))

    # Strict chronological ordering by visit date and timestamp
    ordered_journeys = sorted(
        selected_journeys,
        key=lambda j: (j.date or "9999-99-99", j.start_time or "", j.id),
    )

    dates = sorted(set(j.date for j in ordered_journeys if j.date))
    date_start = dates[0] if dates else timeline.stats.date_start
    date_end = dates[-1] if dates else timeline.stats.date_end
    date_range_label = _pretty_date_range(date_start, date_end)

    total_dist = sum(j.distance_km for j in ordered_journeys)
    title = (config.title or "").strip() or "My Travel Reel"
    subtitle = (config.subtitle or "").strip() or date_range_label
    all_bounds = _pad_bounds_min_span(
        compute_bounds(_coords_for_journeys(ordered_journeys), padding_ratio=0.20) or timeline.bounds,
        min_span_km=6.0,
    )
    all_diag_km = _bounds_diag_km(all_bounds)

    # Pick ideal number of day chapters for the selected reel length
    max_chapters = 4 if total_dur <= 18 else (6 if total_dur <= 32 else (8 if total_dur <= 48 else 10))
    day_chapters = _group_dates_chronologically(ordered_journeys, max_chapters=max_chapters)

    # Compute smart per-chapter camera bounds: zoom tightly into compact 5-30 km local chapters,
    # share bounds between consecutive same-metro local days to avoid camera jumps, and use
    # full regional bounds for long outstation corridors + finale.
    raw_chap_bounds: List[Optional[Dict[str, float]]] = []
    for _, cj in day_chapters:
        cb = _pad_bounds_min_span(compute_bounds(_coords_for_journeys(cj), padding_ratio=0.28), min_span_km=6.0)
        cb_diag = _bounds_diag_km(cb)
        if cb and (cb_diag <= 55.0 or (all_diag_km > 0 and cb_diag < all_diag_km * 0.48)):
            raw_chap_bounds.append(cb)
        else:
            raw_chap_bounds.append(all_bounds)

    chapter_bounds: List[Optional[Dict[str, float]]] = list(raw_chap_bounds)
    idx_c = 0
    while idx_c < len(day_chapters):
        b_i = raw_chap_bounds[idx_c]
        if b_i is not all_bounds and _bounds_diag_km(b_i) <= 55.0:
            run_end = idx_c
            combined_js = list(day_chapters[idx_c][1])
            while run_end + 1 < len(day_chapters) and raw_chap_bounds[run_end + 1] is not all_bounds:
                cand_js = combined_js + list(day_chapters[run_end + 1][1])
                cand_b = _pad_bounds_min_span(compute_bounds(_coords_for_journeys(cand_js), padding_ratio=0.26), min_span_km=6.0)
                if _bounds_diag_km(cand_b) <= 55.0:
                    combined_js = cand_js
                    run_end += 1
                else:
                    break
            if run_end > idx_c:
                shared_b = _pad_bounds_min_span(compute_bounds(_coords_for_journeys(combined_js), padding_ratio=0.26), min_span_km=6.0)
                for k in range(idx_c, run_end + 1):
                    chapter_bounds[k] = shared_b
            idx_c = run_end + 1
        else:
            idx_c += 1

    specs: List[Dict] = []

    # Start immediately with chronological trip motion (NO slow 2-second idle opening!)
    body_weight = 0.84
    day_raw_weights = [max(1.0, min(3.2, 1.0 + len(cj) * 0.45 + (sum(j.distance_km for j in cj) / 300.0))) for _, cj in day_chapters]
    day_w_sum = sum(day_raw_weights) or 1.0

    cumulative_ids: List[str] = []
    cumulative_km = 0.0

    for c_idx, (chunk_dates, cj) in enumerate(day_chapters, start=1):
        day_dist = sum(j.distance_km for j in cj)
        modes = list(dict.fromkeys(human_mode_name(j.activity_type) for j in cj))
        first_j = cj[0]
        last_j = cj[-1]
        active_color = first_j.trip_color or "#22D3EE"
        trip_nums = sorted(set(j.trip_index for j in cj))
        trip_tag = f"TRIP {trip_nums[0]}" if len(trip_nums) == 1 else f"TRIPS {trip_nums[0]}–{trip_nums[-1]}"

        valid_dates = [d for d in chunk_dates if d != "undated"]
        if len(valid_dates) == 1:
            date_pill = f"{trip_tag} · {_pretty_date(valid_dates[0])}"
            scene_title = f"Day {c_idx} · {_pretty_short_date(valid_dates[0])}"
        elif len(valid_dates) > 1:
            date_pill = f"{trip_tag} · {_pretty_short_date(valid_dates[0])} — {_pretty_short_date(valid_dates[-1])}"
            scene_title = f"{_pretty_short_date(valid_dates[0])} — {_pretty_short_date(valid_dates[-1])}"
        else:
            date_pill = trip_tag
            scene_title = f"Chapter {c_idx}"

        if first_j.start_label == last_j.end_label:
            scene_sub = f"Round trip · {first_j.end_label}"
        else:
            scene_sub = f"{first_j.start_label} → {last_j.end_label}"

        specs.append(
            {
                "scene_type": "day_chapter",
                "title": scene_title,
                "subtitle": scene_sub,
                "weight": body_weight * (day_raw_weights[c_idx - 1] / day_w_sum),
                "journey_ids": [j.id for j in cj],
                "previous_journey_ids": list(cumulative_ids),
                "prior_distance_km": round(cumulative_km, 2),
                "trip_color": active_color,
                "stats_chips": [
                    f"+{format_distance(day_dist)}",
                    f"Total {format_distance(cumulative_km + day_dist)}",
                    modes[0] if modes else "Travel",
                ],
                "camera_bounds": chapter_bounds[c_idx - 1] or all_bounds,
                "date_label": date_pill,
                "mode_label": trip_tag,
            }
        )
        cumulative_ids.extend(j.id for j in cj)
        cumulative_km += day_dist

    # 3. Closing Grand Finale — Zoom out to show ALL multi-color trips at once!
    specs.append(
        {
            "scene_type": "closing",
            "title": title,
            "subtitle": f"{len(ordered_journeys)} trips · {date_range_label}",
            "weight": 0.16,
            "journey_ids": [j.id for j in ordered_journeys],
            "previous_journey_ids": [j.id for j in ordered_journeys],
            "prior_distance_km": round(total_dist, 2),
            "stats_chips": [
                f"{len(ordered_journeys)} trips",
                date_range_label,
            ],
            "camera_bounds": all_bounds,
            "date_label": f"{len(ordered_journeys)} trips · {date_range_label}",
            "mode_label": None,
        }
    )

    # Normalize weights to match exact total_dur
    w_sum = sum(s["weight"] for s in specs)
    scenes: List[StoryboardScene] = []
    cursor = 0.0
    for i, spec in enumerate(specs):
        if i == len(specs) - 1:
            dur = round(max(1.5, total_dur - cursor), 2)
        else:
            dur = round((spec["weight"] / w_sum) * total_dur, 2)
        scenes.append(
            StoryboardScene(
                id=f"scene_{i + 1}",
                index=i + 1,
                scene_type=spec["scene_type"],
                title=spec["title"],
                subtitle=spec["subtitle"],
                duration_seconds=dur,
                start_seconds=round(cursor, 2),
                end_seconds=round(cursor + dur, 2),
                journey_ids=spec["journey_ids"],
                previous_journey_ids=spec.get("previous_journey_ids", []),
                stats_chips=spec["stats_chips"],
                camera_bounds=spec["camera_bounds"],
                date_label=spec["date_label"],
                mode_label=spec["mode_label"],
                trip_color=spec.get("trip_color"),
                prior_distance_km=spec.get("prior_distance_km", 0.0),
            )
        )
        cursor += dur

    return Storyboard(
        title=title,
        subtitle=subtitle,
        theme=config.theme,
        total_duration_seconds=round(cursor, 2),
        scenes=scenes,
    )
