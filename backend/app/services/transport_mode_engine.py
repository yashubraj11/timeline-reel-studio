from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass
from typing import Any, Dict, Iterable, List, Optional, Tuple

from app.models.schemas import JourneySegment, ModeStatistics
from app.utils.geo import haversine_km


@dataclass(frozen=True)
class ModeDescriptor:
    canonical_type: str
    display_name: str
    filter_group: str
    vehicle_icon: str
    route_style: str


# Preserves original Google activity classifications while mapping icons, styles & UI filter groups.
MODE_DESCRIPTORS: Dict[str, ModeDescriptor] = {
    "MOTORCYCLING": ModeDescriptor("MOTORCYCLING", "Motorcycle", "motorcycle", "motorcycle", "motorcycle"),
    "IN_PASSENGER_VEHICLE": ModeDescriptor(
        "IN_PASSENGER_VEHICLE", "Passenger Vehicle", "car", "car", "passenger_vehicle"
    ),
    "IN_CAR": ModeDescriptor("IN_CAR", "Car", "car", "car", "car"),
    "CAR": ModeDescriptor("IN_CAR", "Car", "car", "car", "car"),
    "DRIVING": ModeDescriptor("DRIVING", "Driving", "car", "car", "car"),
    "IN_VEHICLE": ModeDescriptor("IN_VEHICLE", "Vehicle", "car", "car", "car"),
    "IN_TAXI": ModeDescriptor("IN_TAXI", "Taxi", "car", "car", "car"),
    "IN_BUS": ModeDescriptor("IN_BUS", "Bus", "bus", "bus", "bus"),
    "IN_TRAIN": ModeDescriptor("IN_TRAIN", "Train", "train", "train", "rail"),
    "IN_SUBWAY": ModeDescriptor("IN_SUBWAY", "Subway", "train", "subway", "rail"),
    "IN_TRAM": ModeDescriptor("IN_TRAM", "Tram", "train", "train", "rail"),
    "FLYING": ModeDescriptor("FLYING", "Flight", "flight", "plane", "flight_arc"),
    "POSSIBLE_FLIGHT": ModeDescriptor(
        "POSSIBLE_FLIGHT", "Estimated Flight", "flight", "plane", "flight_arc_dashed"
    ),
    "IN_FERRY": ModeDescriptor("IN_FERRY", "Ferry", "ferry", "ferry", "ferry"),
    "BOATING": ModeDescriptor("BOATING", "Boat", "ferry", "ferry", "ferry"),
    "SAILING": ModeDescriptor("SAILING", "Sailing", "ferry", "ferry", "ferry"),
    "WALKING": ModeDescriptor("WALKING", "Walking", "walking", "walk", "footpath"),
    "ON_FOOT": ModeDescriptor("WALKING", "Walking", "walking", "walk", "footpath"),
    "HIKING": ModeDescriptor("HIKING", "Hiking", "walking", "walk", "footpath"),
    "CYCLING": ModeDescriptor("CYCLING", "Cycling", "cycling", "cycle", "cycle"),
    "ON_BICYCLE": ModeDescriptor("CYCLING", "Cycling", "cycling", "cycle", "cycle"),
    "RUNNING": ModeDescriptor("RUNNING", "Running", "running", "run", "footpath"),
    "SKIING": ModeDescriptor("SKIING", "Skiing", "other", "other", "other"),
    "IN_GONDOLA_LIFT": ModeDescriptor("IN_GONDOLA_LIFT", "Cable Car", "other", "other", "rail"),
    "IN_FUNICULAR": ModeDescriptor("IN_FUNICULAR", "Funicular", "train", "train", "rail"),
    "IN_CABLECAR": ModeDescriptor("IN_CABLECAR", "Cable Car", "other", "other", "rail"),
    "IN_WHEELCHAIR": ModeDescriptor("IN_WHEELCHAIR", "Wheelchair", "walking", "walk", "footpath"),
    "KITESURFING": ModeDescriptor("KITESURFING", "Kitesurfing", "other", "other", "ferry"),
    "UNKNOWN": ModeDescriptor("UNKNOWN", "Unknown", "unknown", "pin", "unknown"),
}

_RAW_ALIASES: Dict[str, str] = {
    "UNKNOWN_ACTIVITY_TYPE": "UNKNOWN",
    "STILL": "UNKNOWN",
    "TILTING": "UNKNOWN",
    "EXITING_VEHICLE": "UNKNOWN",
    "FLY": "FLYING",
    "AIRPLANE": "FLYING",
    "FLIGHT": "FLYING",
    "ON_FOOT": "WALKING",
    "WALK": "WALKING",
    "RUN": "RUNNING",
    "ON_BICYCLE": "CYCLING",
    "BICYCLE": "CYCLING",
    "BIKE": "CYCLING",
    "HIKE": "HIKING",
    "MOTORCYCLE": "MOTORCYCLING",
    "SUBWAY": "IN_SUBWAY",
    "METRO": "IN_SUBWAY",
    "TRAIN": "IN_TRAIN",
    "RAIL": "IN_TRAIN",
    "BUS": "IN_BUS",
    "TRAM": "IN_TRAM",
    "FERRY": "IN_FERRY",
    "BOAT": "IN_FERRY",
    # Distinguish CAR vs IN_PASSENGER_VEHICLE when source supports it: never fold IN_PASSENGER_VEHICLE into CAR!
    "CAR": "IN_CAR",
    "IN_CAR": "IN_CAR",
    "DRIVE": "DRIVING",
}

LOW_CONFIDENCE_THRESHOLD = 0.45


def normalize_google_activity_type(raw_type: Any) -> Tuple[str, Optional[str]]:
    """
    Preserves Google's original activityType classification (never folding
    IN_PASSENGER_VEHICLE into CAR unless source data specifies CAR).
    Returns (canonical_type, preserved_raw_string).
    """
    if not raw_type or not isinstance(raw_type, str):
        return "UNKNOWN", None
    raw_clean = raw_type.strip()
    if not raw_clean:
        return "UNKNOWN", None
    upper = raw_clean.upper().replace(" ", "_")
    canonical = _RAW_ALIASES.get(upper, upper)
    return canonical, raw_clean


def parse_confidence_score(raw_conf: Any) -> Tuple[Optional[float], Optional[str]]:
    """Converts numeric probabilities (0..1 or 0..100) or HIGH/MEDIUM/LOW labels."""
    if raw_conf is None:
        return None, None
    if isinstance(raw_conf, (int, float)):
        val = float(raw_conf)
        if val > 1.0:
            val /= 100.0
        val = max(0.0, min(1.0, val))
        return round(val, 3), str(raw_conf)
    if isinstance(raw_conf, str):
        s = raw_conf.strip().upper()
        if not s:
            return None, None
        named = {
            "HIGH": 0.90,
            "MEDIUM": 0.65,
            "LOW": 0.25,
            "UNKNOWN": None,
        }
        if s in named:
            return named[s], s
        try:
            val = float(s)
            if val > 1.0:
                val /= 100.0
            return round(max(0.0, min(1.0, val)), 3), raw_conf.strip()
        except ValueError:
            return None, raw_conf.strip()
    return None, None


def get_mode_descriptor(canonical_type: str) -> ModeDescriptor:
    t = (canonical_type or "UNKNOWN").upper().strip()
    if t in MODE_DESCRIPTORS:
        return MODE_DESCRIPTORS[t]
    # Any OTHER detected Google activityType preserved cleanly
    pretty = t.replace("IN_", "").replace("_", " ").strip().title() or "Other"
    return ModeDescriptor(
        canonical_type=t,
        display_name=pretty,
        filter_group="other",
        vehicle_icon="other",
        route_style="other",
    )


def _estimate_flight_from_heuristics(
    distance_km: float,
    straight_km: float,
    duration_minutes: float,
) -> bool:
    """
    Identifies POSSIBLE flights strictly from geographic + temporal plausibility —
    NEVER from a long-distance instant GPS jump!
    Requires:
    - Real positive elapsed duration (>= 25 min, NOT a 0-min GPS jump)
    - Long corridor (>= 250 km path & >= 220 km great-circle separation)
    - Realistic commercial aviation cruise speed (280..1050 km/h straight speed)
    """
    if duration_minutes < 25.0:
        return False
    if distance_km < 250.0 or straight_km < 220.0:
        return False
    straight_speed = straight_km / (duration_minutes / 60.0)
    return 280.0 <= straight_speed <= 1050.0


def _estimate_land_mode_from_speed(distance_km: float, speed_kmh: float) -> str:
    """
    Conservative ground speed fallback used ONLY when source lacked an activityType
    (e.g. rawSignals/timelinePath clusters). Never emits FLYING from distance alone.
    """
    if speed_kmh > 60.0 and distance_km > 85.0:
        return "IN_TRAIN"
    if speed_kmh > 22.0:
        return "DRIVING"
    if speed_kmh > 9.0:
        return "CYCLING"
    return "WALKING"


def classify_segment_mode(
    raw_activity_type: Any,
    raw_confidence: Any,
    start_lat: float,
    start_lng: float,
    end_lat: float,
    end_lng: float,
    distance_km: float,
    duration_minutes: float,
    allow_heuristic_estimation: bool = True,
    is_raw_unlabeled_cluster: bool = False,
) -> Dict[str, Any]:
    """
    Core Transport Mode Detection classification:
    1. Preserves original Google classifications (IN_PASSENGER_VEHICLE vs IN_CAR vs MOTORCYCLING etc.).
    2. Uses FLYING only when explicitly present in source data.
    3. Optionally detects POSSIBLE_FLIGHT via time + geo plausibility, strictly labeled 'estimated'.
    4. Tracks low-confidence and unknown classifications separately.
    """
    canonical, preserved_raw = normalize_google_activity_type(raw_activity_type)
    conf_score, conf_raw = parse_confidence_score(raw_confidence)
    straight_km = haversine_km(start_lat, start_lng, end_lat, end_lng)

    # Case 1: Explicit source classification (FLYING, MOTORCYCLING, IN_PASSENGER_VEHICLE, etc.)
    if canonical != "UNKNOWN":
        desc = get_mode_descriptor(canonical)
        if conf_score is not None and conf_score < LOW_CONFIDENCE_THRESHOLD:
            status = "low_confidence"
        else:
            status = "confirmed"
        return {
            "activity_type": desc.canonical_type,
            "raw_activity_type": preserved_raw or canonical,
            "mode_category": desc.filter_group,
            "mode_display": desc.display_name,
            "confidence": conf_score,
            "confidence_raw": conf_raw,
            "classification_status": status,
            "vehicle_icon": desc.vehicle_icon,
            "route_style": desc.route_style,
        }

    # Case 2: Source activity was missing or UNKNOWN
    if allow_heuristic_estimation and _estimate_flight_from_heuristics(
        distance_km=distance_km,
        straight_km=straight_km,
        duration_minutes=duration_minutes,
    ):
        desc = get_mode_descriptor("POSSIBLE_FLIGHT")
        return {
            "activity_type": desc.canonical_type,
            "raw_activity_type": preserved_raw,
            "mode_category": desc.filter_group,
            "mode_display": desc.display_name,
            "confidence": conf_score,
            "confidence_raw": conf_raw,
            "classification_status": "estimated",
            "vehicle_icon": desc.vehicle_icon,
            "route_style": desc.route_style,
        }

    # Pure raw GPS signal / path clusters (no Google activity block existed at all)
    if is_raw_unlabeled_cluster and duration_minutes > 1.0 and distance_km > 0.1:
        speed = distance_km / (duration_minutes / 60.0)
        est_type = _estimate_land_mode_from_speed(distance_km, speed)
        desc = get_mode_descriptor(est_type)
        return {
            "activity_type": desc.canonical_type,
            "raw_activity_type": preserved_raw,
            "mode_category": desc.filter_group,
            "mode_display": f"{desc.display_name} (Est.)",
            "confidence": conf_score,
            "confidence_raw": conf_raw,
            "classification_status": "estimated",
            "vehicle_icon": desc.vehicle_icon,
            "route_style": desc.route_style,
        }

    # Explicit semantic activity with UNKNOWN / low confidence preserved distinctly as Unknown!
    desc = get_mode_descriptor("UNKNOWN")
    status = "low_confidence" if (conf_score is not None and conf_score < LOW_CONFIDENCE_THRESHOLD) else "unknown"
    return {
        "activity_type": "UNKNOWN",
        "raw_activity_type": preserved_raw,
        "mode_category": "low_confidence" if status == "low_confidence" else "unknown",
        "mode_display": "Low Confidence" if status == "low_confidence" else "Unknown",
        "confidence": conf_score,
        "confidence_raw": conf_raw,
        "classification_status": status,
        "vehicle_icon": desc.vehicle_icon,
        "route_style": desc.route_style,
    }


def matches_mode_filter(journey: JourneySegment, selected_modes: Optional[Iterable[str]]) -> bool:
    """
    Matches dashboard mode filters cleanly (e.g. 'motorcycle', 'car', 'flight', 'train',
    'bus', 'walking', 'estimated', 'low_confidence', 'unknown', or exact activity_type).
    """
    if not selected_modes:
        return True
    wanted = {str(m).strip().lower() for m in selected_modes if str(m).strip()}
    if not wanted or "all" in wanted:
        return True

    cat = (journey.mode_category or "").lower()
    atype = (journey.activity_type or "").lower()
    status = (journey.classification_status or "").lower()

    if cat in wanted or atype in wanted or status in wanted:
        return True
    # Map 'car' filter cleanly to driving/passenger vehicle unless user filters exact subtype
    if "car" in wanted and (atype in ("in_car", "car", "driving", "in_passenger_vehicle", "in_taxi", "in_vehicle") or cat == "car"):
        return True
    if "train" in wanted and atype in ("in_train", "in_subway", "in_tram"):
        return True
    if "walking" in wanted and atype in ("walking", "hiking"):
        return True
    if "low_confidence" in wanted and status == "low_confidence":
        return True
    return False


def compute_mode_statistics(journeys: List[JourneySegment]) -> List[ModeStatistics]:
    """
    Builds per-mode analytics separating confirmed modes, estimated modes,
    low-confidence activities, and unknown activities.
    """
    grouped: Dict[Tuple[str, str], List[JourneySegment]] = defaultdict(list)
    for j in journeys:
        status = j.classification_status or "unknown"
        if status == "low_confidence":
            bucket_key = (j.activity_type or "UNKNOWN", "low_confidence")
        elif status == "unknown" or (j.activity_type or "UNKNOWN") == "UNKNOWN":
            bucket_key = ("UNKNOWN", "unknown")
        else:
            bucket_key = (j.activity_type or "UNKNOWN", status)
        grouped[bucket_key].append(j)

    stats_list: List[ModeStatistics] = []
    for (mode_key, status), items in grouped.items():
        desc = get_mode_descriptor(mode_key)
        total_segments = len(items)
        total_dist = round(sum(x.distance_km for x in items), 2)
        total_dur = round(sum(x.duration_minutes for x in items), 1)
        avg_dist = round(total_dist / float(max(1, total_segments)), 2)
        days = len({x.date for x in items if x.date})
        raw_types = sorted({x.raw_activity_type for x in items if x.raw_activity_type})

        if status == "low_confidence":
            display = f"{desc.display_name} (Low Conf.)" if mode_key != "UNKNOWN" else "Low Confidence"
            f_group = "low_confidence"
        elif status == "estimated" and "Est" not in desc.display_name:
            display = f"{desc.display_name} (Estimated)"
            f_group = desc.filter_group
        else:
            display = desc.display_name
            f_group = desc.filter_group

        history = [
            {
                "id": x.id,
                "date": x.date,
                "start_time": x.start_time,
                "end_time": x.end_time,
                "start_label": x.start_label,
                "end_label": x.end_label,
                "distance_km": x.distance_km,
                "duration_minutes": x.duration_minutes,
                "confidence": x.confidence,
                "classification_status": x.classification_status,
                "raw_activity_type": x.raw_activity_type,
            }
            for x in sorted(items, key=lambda it: (it.start_time or "", it.id))
        ]

        stats_list.append(
            ModeStatistics(
                mode_key=f"{mode_key}__{status}" if status == "low_confidence" else mode_key,
                raw_activity_types=raw_types,
                display_name=display,
                filter_group=f_group,
                classification_status=status,
                vehicle_icon=desc.vehicle_icon,
                route_style=desc.route_style,
                total_segments=total_segments,
                total_distance_km=total_dist,
                total_duration_minutes=total_dur,
                average_distance_km=avg_dist,
                travel_days=days,
                journey_ids=[x.id for x in items],
                history=history,
            )
        )

    stats_list.sort(key=lambda s: (-s.total_distance_km, -s.total_segments, s.display_name))
    return stats_list
