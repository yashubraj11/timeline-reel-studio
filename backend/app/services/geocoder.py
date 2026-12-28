from __future__ import annotations

import json
import threading
import time
from pathlib import Path
from typing import Dict, List, Optional

import requests

from app.models.schemas import JourneySegment

BACKEND_DIR = Path(__file__).resolve().parents[2]
CACHE_PATH = BACKEND_DIR / "cache" / "geocode_cache.json"
CACHE_PATH.parent.mkdir(parents=True, exist_ok=True)

_LOCK = threading.Lock()
_CACHE: Optional[Dict[str, str]] = None
_USER_AGENT = "TimelineReelStudio/1.0 (local-travel-reel-generator)"


def _load_cache() -> Dict[str, str]:
    global _CACHE
    if _CACHE is not None:
        return _CACHE
    if CACHE_PATH.exists():
        try:
            _CACHE = json.loads(CACHE_PATH.read_text(encoding="utf-8"))
        except Exception:
            _CACHE = {}
    else:
        _CACHE = {}
    return _CACHE


def _save_cache(cache: Dict[str, str]) -> None:
    try:
        CACHE_PATH.write_text(json.dumps(cache, ensure_ascii=False, indent=2), encoding="utf-8")
    except Exception:
        pass


def _grid_key(lat: float, lng: float) -> str:
    # Rounded to ~1km grid for both privacy & high cache reuse
    return f"{round(lat, 2):.2f},{round(lng, 2):.2f}"


def _needs_place_name(label: Optional[str]) -> bool:
    if not label:
        return True
    t = label.strip()
    if not t or "°" in t:
        return True
    low = t.lower()
    placeholders = (
        "departure area",
        "arrival area",
        "private area",
        "home area",
        "work area",
        "excluded zone",
        "departure",
        "arrival",
    )
    return any(p in low for p in placeholders)


def reverse_geocode_place(lat: float, lng: float, allow_network: bool = True) -> Optional[str]:
    key = _grid_key(lat, lng)
    with _LOCK:
        cache = _load_cache()
        if key in cache:
            return cache[key] or None

    if not allow_network:
        return None

    name: Optional[str] = None
    try:
        resp = requests.get(
            "https://nominatim.openstreetmap.org/reverse",
            params={
                "lat": f"{round(lat, 2):.2f}",
                "lon": f"{round(lng, 2):.2f}",
                "format": "jsonv2",
                "zoom": 10,
                "addressdetails": 1,
            },
            headers={"User-Agent": _USER_AGENT},
            timeout=3.5,
        )
        if resp.status_code == 200:
            data = resp.json()
            addr = data.get("address") or {}
            # Prefer crisp recognizable city/town/village/suburb name (never generic country "India")
            name = (
                addr.get("city")
                or addr.get("town")
                or addr.get("village")
                or addr.get("municipality")
                or addr.get("suburb")
                or addr.get("state_district")
                or addr.get("county")
                or addr.get("state")
            )
            if name:
                name = str(name).strip()
                if name.lower() in ("india", "united states", "unknown"):
                    name = None
        # Polite rate limit for public Nominatim
        time.sleep(0.25)
    except Exception:
        return None

    with _LOCK:
        cache = _load_cache()
        cache[key] = name or ""
        _save_cache(cache)
    return name


def enrich_journey_place_names(
    journeys: List[JourneySegment],
    offline_only: bool = False,
    max_lookups: int = 120,
) -> List[JourneySegment]:
    """
    Replaces missing/generic/coordinate-only labels on journey endpoints AND resolves
    intermediate highway/crossed towns (`via_points`) using cached reverse geocoding.
    ALWAYS prioritizes the LONGEST trips first so major roadtrips (e.g. Chitradurga ->
    Davangere -> Hubballi -> Goa -> Kumta -> Honnavar) never lose quota to short commutes!
    """
    if not journeys:
        return journeys

    lookups_done = 0
    allow_net = not offline_only
    updated_map: Dict[str, JourneySegment] = {}

    prioritized = sorted(journeys, key=lambda x: x.distance_km, reverse=True)

    for j in prioritized:
        s_label = j.start_label
        e_label = j.end_label

        if _needs_place_name(s_label) and lookups_done < max_lookups:
            found = reverse_geocode_place(j.start_location.lat, j.start_location.lng, allow_network=allow_net)
            if found:
                s_label = found
            if allow_net:
                lookups_done += 1

        if _needs_place_name(e_label) and lookups_done < max_lookups:
            found = reverse_geocode_place(j.end_location.lat, j.end_location.lng, allow_network=allow_net)
            if found:
                e_label = found
            if allow_net:
                lookups_done += 1

        # Resolve 1 to 4 intermediate crossed towns depending on trip distance!
        via_points = list(j.via_points or [])
        if not via_points and j.distance_km >= 25.0 and len(j.waypoints) >= 4 and lookups_done < max_lookups:
            if j.distance_km < 120.0:
                fracs = [0.5]
            elif j.distance_km < 260.0:
                fracs = [0.33, 0.67]
            elif j.distance_km < 450.0:
                fracs = [0.25, 0.5, 0.75]
            else:
                fracs = [0.2, 0.4, 0.6, 0.8]

            seen_names = {s_label.lower().strip(), e_label.lower().strip()}
            for frac in fracs:
                if lookups_done >= max_lookups:
                    break
                wp_idx = min(len(j.waypoints) - 2, max(1, int(round(frac * (len(j.waypoints) - 1)))))
                wp = j.waypoints[wp_idx]
                v_name = reverse_geocode_place(wp.lat, wp.lng, allow_network=allow_net)
                if allow_net:
                    lookups_done += 1
                if v_name and v_name.lower().strip() not in seen_names:
                    seen_names.add(v_name.lower().strip())
                    via_points.append({"lat": wp.lat, "lng": wp.lng, "label": v_name, "frac": frac})

        updated_map[j.id] = j.model_copy(
            update={
                "start_label": s_label,
                "end_label": e_label,
                "via_points": via_points,
            }
        )

    return [updated_map.get(j.id, j) for j in journeys]
