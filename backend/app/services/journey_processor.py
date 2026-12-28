from __future__ import annotations

import math
from typing import Dict, List, Optional, Set, Tuple

from app.models.schemas import JourneySegment, NormalizedTimeline
from app.services.transport_mode_engine import matches_mode_filter
from app.utils.geo import haversine_km


TRIP_COLORS: List[str] = [
    "#22D3EE",  # Electric Cyan
    "#FBBF24",  # Warm Amber
    "#00F5A0",  # Neon Emerald
    "#FB7185",  # Coral Rose
    "#A78BFA",  # Violet
    "#60A5FA",  # Sky Blue
    "#FB923C",  # Sunset Orange
    "#E879F9",  # Magenta
    "#34D399",  # Mint
    "#F87171",  # Crimson Light
]


def assign_home_to_home_trips(
    journeys: List[JourneySegment],
    timeline: NormalizedTimeline,
    home_radius_km: float = 3.0,
) -> List[JourneySegment]:
    """
    Groups chronologically sorted journeys into distinct Home → Away → Back Home Trips.
    Whenever a journey returns near Home, the next departing journey automatically starts
    a new Trip with a distinct vibrant color!
    """
    if not journeys:
        return []

    ordered = sorted(
        journeys,
        key=lambda j: (j.date or "9999-99-99", j.start_time or "", j.id),
    )

    # Identify Home anchor: prefer explicit HOME visit, otherwise first journey's start
    home_lat, home_lng = ordered[0].start_location.lat, ordered[0].start_location.lng
    for v in timeline.visits:
        if v.semantic_type and "HOME" in v.semantic_type.upper():
            home_lat, home_lng = v.location.lat, v.location.lng
            break

    trip_idx = 1
    left_home = False
    out: List[JourneySegment] = []

    for j in ordered:
        start_near_home = (
            haversine_km(j.start_location.lat, j.start_location.lng, home_lat, home_lng)
            <= home_radius_km
            or "HOME" in (j.start_label or "").upper()
        )
        end_near_home = (
            haversine_km(j.end_location.lat, j.end_location.lng, home_lat, home_lng)
            <= home_radius_km
            or "HOME" in (j.end_label or "").upper()
        )

        # Start a brand new Trip color whenever you leave Home again after being away
        # (handles both direct returns home and airport/station gaps where you arrived home in between)
        if start_near_home and len(out) > 0:
            trip_idx += 1
            left_home = False

        color = TRIP_COLORS[(trip_idx - 1) % len(TRIP_COLORS)]
        out.append(j.model_copy(update={"trip_index": trip_idx, "trip_color": color}))

        if not end_near_home:
            left_home = True
        elif end_near_home and left_home:
            # Returned back home! Next departure gets a brand new color
            left_home = False

    return out


MODE_INTEREST_WEIGHT: Dict[str, float] = {
    "FLYING": 2.4,
    "POSSIBLE_FLIGHT": 2.1,
    "IN_FERRY": 2.1,
    "IN_TRAIN": 1.85,
    "HIKING": 1.75,
    "MOTORCYCLING": 1.65,
    "CYCLING": 1.5,
    "IN_PASSENGER_VEHICLE": 1.3,
    "IN_CAR": 1.3,
    "DRIVING": 1.3,
    "IN_BUS": 1.15,
    "IN_TRAM": 1.25,
    "IN_SUBWAY": 1.0,
    "RUNNING": 1.45,
    "WALKING": 1.1,
    "IN_VEHICLE": 1.1,
    "UNKNOWN": 0.9,
}


def _route_signature(j: JourneySegment) -> Tuple[int, int, int, int]:
    """Coarse grid bucket (~5km) to detect repetitive commute routes."""
    return (
        round(j.start_location.lat * 20),
        round(j.start_location.lng * 20),
        round(j.end_location.lat * 20),
        round(j.end_location.lng * 20),
    )


def _reverse_signature(sig: Tuple[int, int, int, int]) -> Tuple[int, int, int, int]:
    return (sig[2], sig[3], sig[0], sig[1])


def filter_and_rank_journeys(
    timeline: NormalizedTimeline,
    date_start: Optional[str] = None,
    date_end: Optional[str] = None,
    included_ids: Optional[List[str]] = None,
    included_modes: Optional[List[str]] = None,
    max_highlights: int = 8,
) -> List[JourneySegment]:
    candidates = list(timeline.journeys)

    if date_start:
        candidates = [j for j in candidates if not j.date or j.date >= date_start]
    if date_end:
        candidates = [j for j in candidates if not j.date or j.date <= date_end]

    if included_ids is not None:
        id_set = set(included_ids)
        candidates = [j for j in candidates if j.id in id_set]

    if included_modes:
        candidates = [j for j in candidates if matches_mode_filter(j, included_modes)]

    if not candidates:
        return []

    # Score raw distance + mode interest + named endpoint bonus
    seen_sigs: Dict[Tuple[int, int, int, int], int] = {}
    for j in candidates:
        sig = _route_signature(j)
        rev = _reverse_signature(sig)
        key = min(sig, rev)
        seen_sigs[key] = seen_sigs.get(key, 0) + 1

    scored: List[JourneySegment] = []
    for j in candidates:
        sig = _route_signature(j)
        rev = _reverse_signature(sig)
        repeat_count = seen_sigs.get(min(sig, rev), 1)

        dist_score = math.log1p(max(0.0, j.distance_km)) * 18.0
        mode_w = MODE_INTEREST_WEIGHT.get(j.activity_type.upper(), 1.0)
        novelty_penalty = 1.0 / (1.0 + 0.55 * (repeat_count - 1))

        # Slight bonus for having descriptive labels that aren't private/generic
        label_bonus = 0.0
        if j.start_label and "Area" not in j.start_label and "°" not in j.start_label:
            label_bonus += 6.0
        if j.end_label and "Area" not in j.end_label and "°" not in j.end_label:
            label_bonus += 6.0

        # Geographic spread bonus (straight line distance)
        straight_km = haversine_km(
            j.start_location.lat,
            j.start_location.lng,
            j.end_location.lat,
            j.end_location.lng,
        )
        spread_bonus = min(20.0, math.log1p(straight_km) * 3.5)

        total_score = (dist_score * mode_w + label_bonus + spread_bonus) * novelty_penalty
        scored.append(j.model_copy(update={"score": round(total_score, 2)}))

    # Select highlights enforcing route uniqueness, mode variety & chronological distribution
    by_score = sorted(scored, key=lambda x: x.score, reverse=True)
    highlight_ids: Set[str] = set()
    used_sigs: Set[Tuple[int, int, int, int]] = set()
    used_dates: Dict[str, int] = {}

    for j in by_score:
        if len(highlight_ids) >= max_highlights:
            break
        sig = min(_route_signature(j), _reverse_signature(_route_signature(j)))
        if sig in used_sigs and len(by_score) > max_highlights:
            continue
        date_key = j.date or "unknown"
        if used_dates.get(date_key, 0) >= 2 and len(by_score) > max_highlights * 2:
            continue
        highlight_ids.add(j.id)
        used_sigs.add(sig)
        used_dates[date_key] = used_dates.get(date_key, 0) + 1

    # Fallback if uniqueness filter was too strict
    if len(highlight_ids) < min(max_highlights, len(by_score)):
        for j in by_score:
            if j.id not in highlight_ids:
                highlight_ids.add(j.id)
            if len(highlight_ids) >= min(max_highlights, len(by_score)):
                break

    final = [
        j.model_copy(update={"is_highlight": j.id in highlight_ids})
        for j in sorted(scored, key=lambda x: x.start_time or "")
    ]
    return assign_home_to_home_trips(final, timeline)
