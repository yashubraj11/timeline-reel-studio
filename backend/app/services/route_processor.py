from __future__ import annotations

import math
from typing import List, Tuple

from app.models.schemas import JourneySegment
from app.utils.geo import haversine_km


def great_circle_arc(
    lat1: float, lng1: float, lat2: float, lng2: float, steps: int = 48
) -> List[Tuple[float, float]]:
    """Generates a curved great-circle arc for flights / long journeys."""
    p1 = math.radians(lat1)
    l1 = math.radians(lng1)
    p2 = math.radians(lat2)
    l2 = math.radians(lng2)

    d = 2.0 * math.asin(
        min(
            1.0,
            math.sqrt(
                math.sin((p2 - p1) / 2.0) ** 2
                + math.cos(p1) * math.cos(p2) * math.sin((l2 - l1) / 2.0) ** 2
            ),
        )
    )
    if d < 1e-6:
        return [(lat1, lng1), (lat2, lng2)]

    pts: List[Tuple[float, float]] = []
    sin_d = math.sin(d)
    for i in range(steps + 1):
        f = i / float(steps)
        a = math.sin((1.0 - f) * d) / sin_d
        b = math.sin(f * d) / sin_d
        x = a * math.cos(p1) * math.cos(l1) + b * math.cos(p2) * math.cos(l2)
        y = a * math.cos(p1) * math.sin(l1) + b * math.cos(p2) * math.sin(l2)
        z = a * math.sin(p1) + b * math.sin(p2)
        lat = math.degrees(math.atan2(z, math.sqrt(x * x + y * y)))
        lng = math.degrees(math.atan2(y, x))
        pts.append((lat, lng))
    return pts


def chaikin_smooth(
    coords: List[Tuple[float, float]], iterations: int = 2
) -> List[Tuple[float, float]]:
    if len(coords) < 3:
        return coords
    pts = list(coords)
    for _ in range(iterations):
        new_pts = [pts[0]]
        for i in range(len(pts) - 1):
            p0 = pts[i]
            p1 = pts[i + 1]
            q = (0.75 * p0[0] + 0.25 * p1[0], 0.75 * p0[1] + 0.25 * p1[1])
            r = (0.25 * p0[0] + 0.75 * p1[0], 0.25 * p0[1] + 0.75 * p1[1])
            new_pts.extend([q, r])
        new_pts.append(pts[-1])
        pts = new_pts
    return pts


def resample_polyline(
    coords: List[Tuple[float, float]], target_points: int = 96
) -> List[Tuple[float, float]]:
    if len(coords) < 2:
        return coords
    cum = [0.0]
    for i in range(1, len(coords)):
        cum.append(cum[-1] + haversine_km(coords[i - 1][0], coords[i - 1][1], coords[i][0], coords[i][1]))
    total = cum[-1]
    if total < 1e-6:
        return coords

    out: List[Tuple[float, float]] = []
    seg_idx = 0
    for i in range(target_points):
        dist = (i / float(max(1, target_points - 1))) * total
        while seg_idx < len(cum) - 2 and cum[seg_idx + 1] < dist:
            seg_idx += 1
        d0, d1 = cum[seg_idx], cum[seg_idx + 1]
        t = (dist - d0) / max(1e-9, d1 - d0)
        lat = coords[seg_idx][0] + t * (coords[seg_idx + 1][0] - coords[seg_idx][0])
        lng = coords[seg_idx][1] + t * (coords[seg_idx + 1][1] - coords[seg_idx][1])
        out.append((lat, lng))
    return out


def prepare_journey_polyline(journey: JourneySegment, target_points: int = 90) -> List[Tuple[float, float]]:
    raw = [(p.lat, p.lng) for p in journey.waypoints]
    if len(raw) < 2:
        raw = [
            (journey.start_location.lat, journey.start_location.lng),
            (journey.end_location.lat, journey.end_location.lng),
        ]

    # Only render flights as elevated great-circle arcs (keep sparse road drives on ground polylines)
    if journey.activity_type in ("FLYING", "POSSIBLE_FLIGHT"):
        arc = great_circle_arc(raw[0][0], raw[0][1], raw[-1][0], raw[-1][1], steps=target_points)
        return arc

    smoothed = chaikin_smooth(raw, iterations=2)
    return resample_polyline(smoothed, target_points=target_points)
