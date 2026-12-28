from __future__ import annotations

import re
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Tuple

from app.services.transport_mode_engine import normalize_google_activity_type
from app.utils.geo import is_valid_coord

_DEG_PATTERN = re.compile(r"(-?\d+(?:\.\d+)?)\s*°?\s*,\s*(-?\d+(?:\.\d+)?)\s*°?")
_GEO_URI_PATTERN = re.compile(r"geo:\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)", re.IGNORECASE)


def parse_timestamp(value: Any) -> Optional[str]:
    if value is None:
        return None
    if isinstance(value, (int, float)):
        # Handle milliseconds vs seconds
        ts = float(value)
        if ts > 1e12:
            ts /= 1000.0
        try:
            return datetime.fromtimestamp(ts, tz=timezone.utc).isoformat().replace("+00:00", "Z")
        except (ValueError, OSError, OverflowError):
            return None
    if isinstance(value, str):
        s = value.strip()
        if not s:
            return None
        if s.isdigit():
            return parse_timestamp(int(s))
        try:
            dt = datetime.fromisoformat(s.replace("Z", "+00:00"))
            return dt.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")
        except ValueError:
            return None
    return None


def parse_coord(value: Any) -> Optional[Tuple[float, float]]:
    if value is None:
        return None

    if isinstance(value, str):
        m = _GEO_URI_PATTERN.search(value) or _DEG_PATTERN.search(value)
        if not m:
            return None
        try:
            lat, lng = float(m.group(1)), float(m.group(2))
            return (lat, lng) if is_valid_coord(lat, lng) else None
        except ValueError:
            return None

    if isinstance(value, (list, tuple)) and len(value) >= 2:
        try:
            lat, lng = float(value[0]), float(value[1])
            return (lat, lng) if is_valid_coord(lat, lng) else None
        except (TypeError, ValueError):
            return None

    if isinstance(value, dict):
        # Nested latLng string or dict
        if "latLng" in value:
            res = parse_coord(value["latLng"])
            if res:
                return res
        if "point" in value:
            res = parse_coord(value["point"])
            if res:
                return res
        if "position" in value:
            res = parse_coord(value["position"])
            if res:
                return res
        if "location" in value and isinstance(value["location"], (dict, str, list)):
            res = parse_coord(value["location"])
            if res:
                return res

        # E7 format
        lat_e7 = value.get("latitudeE7") if "latitudeE7" in value else value.get("latE7")
        lng_e7 = value.get("longitudeE7") if "longitudeE7" in value else value.get("lngE7")
        if lat_e7 is not None and lng_e7 is not None:
            try:
                lat = float(lat_e7) / 1e7
                lng = float(lng_e7) / 1e7
                return (lat, lng) if is_valid_coord(lat, lng) else None
            except (TypeError, ValueError):
                return None

        # Decimal degrees
        lat_v = value.get("latitude") if "latitude" in value else value.get("lat")
        lng_v = (
            value.get("longitude")
            if "longitude" in value
            else value.get("lng", value.get("lon"))
        )
        if lat_v is not None and lng_v is not None:
            try:
                lat, lng = float(lat_v), float(lng_v)
                return (lat, lng) if is_valid_coord(lat, lng) else None
            except (TypeError, ValueError):
                return None

    return None


def normalize_activity_type(raw_type: Any) -> str:
    canonical, _ = normalize_google_activity_type(raw_type)
    return canonical


def parse_google_timeline_json(data: Any) -> Dict[str, Any]:
    """
    Parses multiple Google Maps Timeline JSON formats into a uniform raw bucket:
    - format_detected
    - raw_visits: list[dict]
    - raw_activities: list[dict]
    - raw_points: list[dict]
    - total_raw_records: int
    - invalid_points_skipped: int
    - incomplete_segments_skipped: int
    """
    raw_visits: List[Dict[str, Any]] = []
    raw_activities: List[Dict[str, Any]] = []
    raw_points: List[Dict[str, Any]] = []
    invalid_points = 0
    incomplete_segments = 0
    total_records = 0
    formats_found: List[str] = []

    if isinstance(data, list):
        # Could be a list of semanticSegments, timelineObjects, or raw location points
        if any(isinstance(x, dict) and ("visit" in x or "activity" in x or "timelinePath" in x) for x in data[:20]):
            data = {"semanticSegments": data}
        elif any(isinstance(x, dict) and ("activitySegment" in x or "placeVisit" in x) for x in data[:20]):
            data = {"timelineObjects": data}
        else:
            data = {"locations": data}

    if not isinstance(data, dict):
        return {
            "format_detected": "empty",
            "raw_visits": [],
            "raw_activities": [],
            "raw_points": [],
            "total_raw_records": 0,
            "invalid_points_skipped": 0,
            "incomplete_segments_skipped": 0,
        }

    # 1. Modern semanticSegments format
    semantic_segments = data.get("semanticSegments")
    if isinstance(semantic_segments, list) and semantic_segments:
        formats_found.append("semanticSegments")
        for seg in semantic_segments:
            if not isinstance(seg, dict):
                incomplete_segments += 1
                continue
            total_records += 1
            seg_start = parse_timestamp(seg.get("startTime"))
            seg_end = parse_timestamp(seg.get("endTime"))

            # visit inside semanticSegment
            if isinstance(seg.get("visit"), dict):
                visit = seg["visit"]
                top = visit.get("topCandidate") or {}
                coord = parse_coord(top.get("placeLocation")) or parse_coord(top) or parse_coord(visit)
                if coord:
                    raw_visits.append(
                        {
                            "start_time": seg_start,
                            "end_time": seg_end,
                            "lat": coord[0],
                            "lng": coord[1],
                            "name": top.get("name") or visit.get("name"),
                            "address": top.get("address"),
                            "semantic_type": top.get("semanticType"),
                            "place_id": top.get("placeId"),
                            "probability": top.get("probability") or visit.get("probability"),
                        }
                    )
                else:
                    invalid_points += 1
                    incomplete_segments += 1

            # activity inside semanticSegment
            if isinstance(seg.get("activity"), dict):
                act = seg["activity"]
                start_c = parse_coord(act.get("start")) or parse_coord(act.get("startLocation"))
                end_c = parse_coord(act.get("end")) or parse_coord(act.get("endLocation"))
                top = act.get("topCandidate") or {}
                raw_type = top.get("type") or act.get("activityType")
                mode = normalize_activity_type(raw_type)
                raw_conf = top.get("probability")
                if raw_conf is None:
                    raw_conf = act.get("probability") if act.get("probability") is not None else act.get("confidence")
                dist_m = act.get("distanceMeters")
                waypoints = []
                if isinstance(act.get("waypointPath"), dict):
                    for wp in act["waypointPath"].get("waypoints", []):
                        c = parse_coord(wp)
                        if c:
                            waypoints.append({"lat": c[0], "lng": c[1], "timestamp": None})
                        else:
                            invalid_points += 1
                if start_c and end_c:
                    raw_activities.append(
                        {
                            "start_time": seg_start,
                            "end_time": seg_end,
                            "start": start_c,
                            "end": end_c,
                            "waypoints": waypoints,
                            "activity_type": mode,
                            "raw_activity_type": raw_type,
                            "confidence": raw_conf,
                            "distance_meters": float(dist_m) if isinstance(dist_m, (int, float)) else None,
                            "source_format": "semanticSegments",
                        }
                    )
                else:
                    incomplete_segments += 1

            # timelinePath inside semanticSegment
            if isinstance(seg.get("timelinePath"), list):
                path_pts = []
                for pt in seg["timelinePath"]:
                    if not isinstance(pt, dict):
                        invalid_points += 1
                        continue
                    c = parse_coord(pt.get("point") or pt)
                    if not c:
                        invalid_points += 1
                        continue
                    ts = parse_timestamp(pt.get("time") or pt.get("timestamp"))
                    if not ts and seg_start and pt.get("durationMinutesOffsetFromStartTime") is not None:
                        try:
                            base = datetime.fromisoformat(seg_start.replace("Z", "+00:00"))
                            offset = float(pt["durationMinutesOffsetFromStartTime"])
                            ts = datetime.fromtimestamp(
                                base.timestamp() + offset * 60.0, tz=timezone.utc
                            ).isoformat().replace("+00:00", "Z")
                        except (ValueError, TypeError):
                            ts = seg_start
                    path_pts.append({"lat": c[0], "lng": c[1], "timestamp": ts or seg_start})
                raw_points.extend(path_pts)

    # 2. Legacy Google Takeout timelineObjects
    timeline_objects = data.get("timelineObjects")
    if isinstance(timeline_objects, list) and timeline_objects:
        formats_found.append("timelineObjects")
        for obj in timeline_objects:
            if not isinstance(obj, dict):
                incomplete_segments += 1
                continue
            total_records += 1

            if isinstance(obj.get("placeVisit"), dict):
                pv = obj["placeVisit"]
                loc = pv.get("location") or {}
                dur = pv.get("duration") or {}
                coord = parse_coord(loc)
                if coord:
                    raw_visits.append(
                        {
                            "start_time": parse_timestamp(dur.get("startTimestamp") or dur.get("startTimestampMs")),
                            "end_time": parse_timestamp(dur.get("endTimestamp") or dur.get("endTimestampMs")),
                            "lat": coord[0],
                            "lng": coord[1],
                            "name": loc.get("name"),
                            "address": loc.get("address"),
                            "semantic_type": loc.get("semanticType"),
                            "place_id": loc.get("placeId"),
                            "probability": pv.get("visitConfidence"),
                        }
                    )
                else:
                    invalid_points += 1
                    incomplete_segments += 1

            if isinstance(obj.get("activitySegment"), dict):
                seg = obj["activitySegment"]
                dur = seg.get("duration") or {}
                start_c = parse_coord(seg.get("startLocation"))
                end_c = parse_coord(seg.get("endLocation"))
                raw_type = seg.get("activityType")
                mode = normalize_activity_type(raw_type)
                raw_conf = seg.get("confidence")
                if raw_conf is None and isinstance(seg.get("activities"), list) and seg["activities"]:
                    first_act = seg["activities"][0]
                    if isinstance(first_act, dict):
                        raw_conf = first_act.get("probability")
                dist_m = seg.get("distance")
                waypoints = []
                if isinstance(seg.get("waypointPath"), dict):
                    for wp in seg["waypointPath"].get("waypoints", []):
                        c = parse_coord(wp)
                        if c:
                            waypoints.append({"lat": c[0], "lng": c[1], "timestamp": None})
                        else:
                            invalid_points += 1
                if isinstance(seg.get("simplifiedRawPath"), dict):
                    for wp in seg["simplifiedRawPath"].get("points", []):
                        c = parse_coord(wp)
                        if c:
                            waypoints.append(
                                {
                                    "lat": c[0],
                                    "lng": c[1],
                                    "timestamp": parse_timestamp(wp.get("timestamp") or wp.get("timestampMs")),
                                }
                            )
                if start_c and end_c:
                    raw_activities.append(
                        {
                            "start_time": parse_timestamp(dur.get("startTimestamp") or dur.get("startTimestampMs")),
                            "end_time": parse_timestamp(dur.get("endTimestamp") or dur.get("endTimestampMs")),
                            "start": start_c,
                            "end": end_c,
                            "waypoints": waypoints,
                            "activity_type": mode,
                            "raw_activity_type": raw_type,
                            "confidence": raw_conf,
                            "distance_meters": float(dist_m) if isinstance(dist_m, (int, float)) else None,
                            "source_format": "timelineObjects",
                        }
                    )
                else:
                    incomplete_segments += 1

    # 3. Modern rawSignals format
    raw_signals = data.get("rawSignals")
    if isinstance(raw_signals, list) and raw_signals:
        formats_found.append("rawSignals")
        for sig in raw_signals:
            if not isinstance(sig, dict):
                invalid_points += 1
                continue
            total_records += 1
            pos = sig.get("position")
            if isinstance(pos, dict):
                c = parse_coord(pos)
                ts = parse_timestamp(pos.get("timestamp") or sig.get("timestamp"))
                if c:
                    raw_points.append({"lat": c[0], "lng": c[1], "timestamp": ts})
                else:
                    invalid_points += 1
            elif isinstance(sig.get("activityRecord"), dict) or any(
                isinstance(sig.get(k), dict)
                for k in ("wifiScan", "bluetoothScan", "bleScan", "cellScan", "sensorData")
            ):
                # Activity confidence or Wi-Fi/BLE scan telemetry without GPS coordinates
                continue
            else:
                c = parse_coord(sig)
                if c:
                    raw_points.append(
                        {
                            "lat": c[0],
                            "lng": c[1],
                            "timestamp": parse_timestamp(sig.get("timestamp")),
                        }
                    )
                elif any(k in sig for k in ("latLng", "point", "position", "latitude", "latitudeE7", "lat")):
                    invalid_points += 1

    # 4. Legacy Records.json `locations` array
    locations = data.get("locations")
    if isinstance(locations, list) and locations:
        formats_found.append("locations")
        for loc in locations:
            if not isinstance(loc, dict):
                invalid_points += 1
                continue
            total_records += 1
            c = parse_coord(loc)
            if c:
                raw_points.append(
                    {
                        "lat": c[0],
                        "lng": c[1],
                        "timestamp": parse_timestamp(loc.get("timestamp") or loc.get("timestampMs")),
                    }
                )
            else:
                invalid_points += 1

    # 5. Standalone timelinePath key
    tp = data.get("timelinePath")
    if isinstance(tp, list) and tp:
        formats_found.append("timelinePath")
        for pt in tp:
            total_records += 1
            c = parse_coord(pt)
            if c:
                raw_points.append(
                    {
                        "lat": c[0],
                        "lng": c[1],
                        "timestamp": parse_timestamp(pt.get("time") or pt.get("timestamp")) if isinstance(pt, dict) else None,
                    }
                )
            else:
                invalid_points += 1

    return {
        "format_detected": " + ".join(formats_found) if formats_found else "empty",
        "raw_visits": raw_visits,
        "raw_activities": raw_activities,
        "raw_points": raw_points,
        "total_raw_records": total_records,
        "invalid_points_skipped": invalid_points,
        "incomplete_segments_skipped": incomplete_segments,
    }
