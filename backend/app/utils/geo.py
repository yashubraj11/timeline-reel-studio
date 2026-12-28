from __future__ import annotations

import math
from typing import Dict, Iterable, List, Optional, Tuple


EARTH_RADIUS_KM = 6371.0088


def is_valid_coord(lat: float, lng: float) -> bool:
    if lat is None or lng is None:
        return False
    if not (math.isfinite(lat) and math.isfinite(lng)):
        return False
    if abs(lat) > 90.0 or abs(lng) > 180.0:
        return False
    # Treat exact (0, 0) as invalid GPS null island
    if abs(lat) < 1e-6 and abs(lng) < 1e-6:
        return False
    return True


def haversine_km(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    p1 = math.radians(lat1)
    p2 = math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lng2 - lng1)
    a = (
        math.sin(dp / 2.0) ** 2
        + math.cos(p1) * math.cos(p2) * math.sin(dl / 2.0) ** 2
    )
    c = 2.0 * math.atan2(math.sqrt(a), math.sqrt(max(0.0, 1.0 - a)))
    return EARTH_RADIUS_KM * c


def path_distance_km(coords: List[Tuple[float, float]]) -> float:
    if len(coords) < 2:
        return 0.0
    total = 0.0
    for i in range(1, len(coords)):
        total += haversine_km(
            coords[i - 1][0], coords[i - 1][1], coords[i][0], coords[i][1]
        )
    return total


def bearing_deg(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    p1 = math.radians(lat1)
    p2 = math.radians(lat2)
    dl = math.radians(lng2 - lng1)
    y = math.sin(dl) * math.cos(p2)
    x = math.cos(p1) * math.sin(p2) - math.sin(p1) * math.cos(p2) * math.cos(dl)
    return (math.degrees(math.atan2(y, x)) + 360.0) % 360.0


def latlng_to_world_px(lat: float, lng: float, zoom: int, tile_size: int = 256) -> Tuple[float, float]:
    lat_c = max(-85.05112878, min(85.05112878, lat))
    scale = tile_size * (2 ** zoom)
    x = ((lng + 180.0) / 360.0) * scale
    sin_lat = math.sin(math.radians(lat_c))
    y = (0.5 - math.log((1.0 + sin_lat) / (1.0 - sin_lat)) / (4.0 * math.pi)) * scale
    return x, y


def compute_bounds(points: Iterable[Tuple[float, float]], padding_ratio: float = 0.16) -> Optional[Dict[str, float]]:
    pts = list(points)
    if not pts:
        return None
    lats = [p[0] for p in pts]
    lngs = [p[1] for p in pts]
    min_lat, max_lat = min(lats), max(lats)
    min_lng, max_lng = min(lngs), max(lngs)

    lat_span = max(0.005, max_lat - min_lat)
    lng_span = max(0.005, max_lng - min_lng)

    pad_lat = lat_span * padding_ratio
    pad_lng = lng_span * padding_ratio
    return {
        "min_lat": max(-85.0, min_lat - pad_lat),
        "max_lat": min(85.0, max_lat + pad_lat),
        "min_lng": max(-180.0, min_lng - pad_lng),
        "max_lng": min(180.0, max_lng + pad_lng),
    }


def choose_zoom_for_bounds(
    bounds: Dict[str, float],
    width: int = 1080,
    height: int = 1920,
    min_zoom: int = 3,
    max_zoom: int = 15,
    tile_size: int = 256,
) -> int:
    for z in range(max_zoom, min_zoom - 1, -1):
        x1, y1 = latlng_to_world_px(bounds["max_lat"], bounds["min_lng"], z, tile_size)
        x2, y2 = latlng_to_world_px(bounds["min_lat"], bounds["max_lng"], z, tile_size)
        if abs(x2 - x1) <= width * 0.92 and abs(y2 - y1) <= height * 0.78:
            return z
    return min_zoom


def format_distance(km: float) -> str:
    if km >= 1000:
        return f"{km:,.0f} km"
    if km >= 100:
        return f"{km:.0f} km"
    if km >= 10:
        return f"{km:.1f} km"
    return f"{km:.2f} km"


def format_duration(minutes: float) -> str:
    if minutes < 1:
        return "< 1 min"
    total_m = int(round(minutes))
    hours, mins = divmod(total_m, 60)
    if hours == 0:
        return f"{mins}m"
    if mins == 0:
        return f"{hours}h"
    return f"{hours}h {mins}m"


def generalized_coord_label(lat: float, lng: float) -> str:
    ns = "N" if lat >= 0 else "S"
    ew = "E" if lng >= 0 else "W"
    return f"{abs(lat):.1f}°{ns}, {abs(lng):.1f}°{ew}"


def human_mode_name(mode: str) -> str:
    mapping = {
        "FLYING": "Flight",
        "POSSIBLE_FLIGHT": "Estimated Flight",
        "IN_PASSENGER_VEHICLE": "Passenger Vehicle",
        "IN_CAR": "Car",
        "CAR": "Car",
        "DRIVING": "Driving",
        "IN_TRAIN": "Train",
        "IN_SUBWAY": "Subway",
        "IN_TRAM": "Tram",
        "IN_BUS": "Bus",
        "IN_FERRY": "Ferry",
        "CYCLING": "Cycling",
        "MOTORCYCLING": "Motorcycle",
        "WALKING": "Walking",
        "RUNNING": "Running",
        "HIKING": "Hiking",
        "IN_VEHICLE": "Vehicle",
        "UNKNOWN": "Unknown",
    }
    return mapping.get(mode.upper(), mode.replace("_", " ").title())
