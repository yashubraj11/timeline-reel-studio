"""Generates realistic sample Google Maps Timeline JSON exports for Timeline Reel Studio."""
import json
import math
from datetime import datetime, timedelta, timezone
from pathlib import Path

SAMPLES_DIR = Path(__file__).resolve().parents[1] / "samples"
SAMPLES_DIR.mkdir(parents=True, exist_ok=True)


def lerp_path(lat1, lng1, lat2, lng2, n=10, jitter=0.015):
    pts = []
    for i in range(n):
        t = i / float(max(1, n - 1))
        wave = math.sin(t * math.pi * 2.0) * jitter
        pts.append(
            {
                "lat": round(lat1 + (lat2 - lat1) * t + wave, 6),
                "lng": round(lng1 + (lng2 - lng1) * t - wave * 0.6, 6),
            }
        )
    return pts


def build_india_semantic():
    base = datetime(2026, 11, 14, 7, 30, tzinfo=timezone.utc)
    def ts(hours_offset):
        return (base + timedelta(hours=hours_offset)).isoformat().replace("+00:00", "Z")

    def geo(lat, lng):
        return f"{lat:.6f}°, {lng:.6f}°"

    segments = [
        # Home visit (will be detected & masked by privacy filter)
        {
            "startTime": ts(0),
            "endTime": ts(1),
            "visit": {
                "probability": 0.96,
                "topCandidate": {
                    "semanticType": "TYPE_HOME",
                    "name": "Home Residence",
                    "placeLocation": {"latLng": geo(12.9716, 77.5946)},
                },
            },
        },
        # Drive: Bengaluru -> Mysuru
        {
            "startTime": ts(1),
            "endTime": ts(4),
            "activity": {
                "start": {"latLng": geo(12.9716, 77.5946)},
                "end": {"latLng": geo(12.2958, 76.6394)},
                "distanceMeters": 144500,
                "topCandidate": {"type": "IN_PASSENGER_VEHICLE", "probability": 0.94},
                "waypointPath": {
                    "waypoints": [
                        {"latLng": geo(p["lat"], p["lng"])}
                        for p in lerp_path(12.9716, 77.5946, 12.2958, 76.6394, 12, 0.025)
                    ]
                },
            },
        },
        # Visit Mysuru Palace
        {
            "startTime": ts(4),
            "endTime": ts(7),
            "visit": {
                "probability": 0.93,
                "topCandidate": {
                    "semanticType": "UNKNOWN",
                    "name": "Mysuru Heritage District",
                    "placeLocation": {"latLng": geo(12.3052, 76.6552)},
                },
            },
        },
        # Walking exploration
        {
            "startTime": ts(7),
            "endTime": ts(8.5),
            "activity": {
                "start": {"latLng": geo(12.3052, 76.6552)},
                "end": {"latLng": geo(12.3135, 76.6480)},
                "distanceMeters": 3800,
                "topCandidate": {"type": "WALKING", "probability": 0.91},
            },
        },
        # Day 2 Drive: Mysuru -> Coorg (Madikeri)
        {
            "startTime": ts(25),
            "endTime": ts(28),
            "activity": {
                "start": {"latLng": geo(12.2958, 76.6394)},
                "end": {"latLng": geo(12.4244, 75.7382)},
                "distanceMeters": 118400,
                "topCandidate": {"type": "IN_PASSENGER_VEHICLE", "probability": 0.95},
                "waypointPath": {
                    "waypoints": [
                        {"latLng": geo(p["lat"], p["lng"])}
                        for p in lerp_path(12.2958, 76.6394, 12.4244, 75.7382, 12, 0.03)
                    ]
                },
            },
        },
        {
            "startTime": ts(28),
            "endTime": ts(34),
            "visit": {
                "probability": 0.89,
                "topCandidate": {
                    "name": "Madikeri Hill Viewpoint",
                    "placeLocation": {"latLng": geo(12.4244, 75.7382)},
                },
            },
        },
        # Day 3 Train: Mangaluru -> Kochi
        {
            "startTime": ts(49),
            "endTime": ts(52),
            "activity": {
                "start": {"latLng": geo(12.4244, 75.7382)},
                "end": {"latLng": geo(12.9141, 74.8560)},
                "distanceMeters": 135000,
                "topCandidate": {"type": "IN_BUS", "probability": 0.88},
                "waypointPath": {
                    "waypoints": [
                        {"latLng": geo(p["lat"], p["lng"])}
                        for p in lerp_path(12.4244, 75.7382, 12.9141, 74.8560, 10, 0.025)
                    ]
                },
            },
        },
        {
            "startTime": ts(53),
            "endTime": ts(61),
            "activity": {
                "start": {"latLng": geo(12.9141, 74.8560)},
                "end": {"latLng": geo(9.9312, 76.2673)},
                "distanceMeters": 412000,
                "topCandidate": {"type": "IN_TRAIN", "probability": 0.94},
                "waypointPath": {
                    "waypoints": [
                        {"latLng": geo(p["lat"], p["lng"])}
                        for p in lerp_path(12.9141, 74.8560, 9.9312, 76.2673, 16, 0.05)
                    ]
                },
            },
        },
        {
            "startTime": ts(61),
            "endTime": ts(66),
            "visit": {
                "probability": 0.92,
                "topCandidate": {
                    "name": "Fort Kochi Waterfront",
                    "placeLocation": {"latLng": geo(9.9658, 76.2421)},
                },
            },
        },
        # Day 4 Flight back: Kochi -> Bengaluru
        {
            "startTime": ts(74),
            "endTime": ts(75.3),
            "activity": {
                "start": {"latLng": geo(10.1520, 76.4019)},
                "end": {"latLng": geo(13.1986, 77.7066)},
                "distanceMeters": 368000,
                "topCandidate": {"type": "FLYING", "probability": 0.98},
            },
        },
        # timelinePath sample points + duplicate point for parser dedup check
        {
            "startTime": ts(1),
            "endTime": ts(2),
            "timelinePath": [
                {"point": geo(12.9716, 77.5946), "durationMinutesOffsetFromStartTime": "0"},
                {"point": geo(12.9716, 77.5946), "durationMinutesOffsetFromStartTime": "1"},
                {"point": geo(12.8200, 77.3100), "durationMinutesOffsetFromStartTime": "25"},
            ],
        },
    ]
    return {"semanticSegments": segments}


def build_europe_legacy():
    def e7(v):
        return int(round(v * 1e7))

    base = datetime(2026, 9, 5, 8, 0, tzinfo=timezone.utc)
    def ts(h):
        return (base + timedelta(hours=h)).isoformat().replace("+00:00", "Z")

    objects = [
        {
            "placeVisit": {
                "location": {
                    "latitudeE7": e7(48.8566),
                    "longitudeE7": e7(2.3522),
                    "name": "Paris Central",
                },
                "duration": {"startTimestamp": ts(0), "endTimestamp": ts(3)},
                "visitConfidence": 95,
            }
        },
        {
            "activitySegment": {
                "startLocation": {"latitudeE7": e7(48.8566), "longitudeE7": e7(2.3522)},
                "endLocation": {"latitudeE7": e7(45.7640), "longitudeE7": e7(4.8357)},
                "duration": {"startTimestamp": ts(3), "endTimestamp": ts(5.1)},
                "distance": 465000,
                "activityType": "IN_TRAIN",
                "waypointPath": {
                    "waypoints": [
                        {"latE7": e7(p["lat"]), "lngE7": e7(p["lng"])}
                        for p in lerp_path(48.8566, 2.3522, 45.7640, 4.8357, 12, 0.06)
                    ]
                },
            }
        },
        {
            "placeVisit": {
                "location": {
                    "latitudeE7": e7(45.7640),
                    "longitudeE7": e7(4.8357),
                    "name": "Lyon Old Town",
                },
                "duration": {"startTimestamp": ts(5.1), "endTimestamp": ts(12)},
                "visitConfidence": 92,
            }
        },
        {
            "activitySegment": {
                "startLocation": {"latitudeE7": e7(45.7640), "longitudeE7": e7(4.8357)},
                "endLocation": {"latitudeE7": e7(46.2044), "longitudeE7": e7(6.1432)},
                "duration": {"startTimestamp": ts(26), "endTimestamp": ts(28)},
                "distance": 148000,
                "activityType": "IN_TRAIN",
            }
        },
        {
            "placeVisit": {
                "location": {
                    "latitudeE7": e7(46.2044),
                    "longitudeE7": e7(6.1432),
                    "name": "Geneva Lakefront",
                },
                "duration": {"startTimestamp": ts(28), "endTimestamp": ts(35)},
                "visitConfidence": 94,
            }
        },
        {
            "activitySegment": {
                "startLocation": {"latitudeE7": e7(46.2044), "longitudeE7": e7(6.1432)},
                "endLocation": {"latitudeE7": e7(47.3769), "longitudeE7": e7(8.5417)},
                "duration": {"startTimestamp": ts(50), "endTimestamp": ts(53)},
                "distance": 278000,
                "activityType": "IN_PASSENGER_VEHICLE",
                "waypointPath": {
                    "waypoints": [
                        {"latE7": e7(p["lat"]), "lngE7": e7(p["lng"])}
                        for p in lerp_path(46.2044, 6.1432, 47.3769, 8.5417, 12, 0.04)
                    ]
                },
            }
        },
        {
            "placeVisit": {
                "location": {
                    "latitudeE7": e7(47.3769),
                    "longitudeE7": e7(8.5417),
                    "name": "Zurich Riverside",
                },
                "duration": {"startTimestamp": ts(53), "endTimestamp": ts(60)},
                "visitConfidence": 90,
            }
        },
    ]
    return {"timelineObjects": objects}


def build_raw_signals():
    base = datetime(2026, 12, 1, 8, 0, tzinfo=timezone.utc)
    signals = []
    # Cluster 1: morning drive across San Francisco Bay
    pts1 = lerp_path(37.7749, -122.4194, 37.8044, -122.2712, 14, 0.006)
    for i, p in enumerate(pts1):
        signals.append(
            {
                "position": {
                    "LatLng": f"{p['lat']}°, {p['lng']}°",
                    "latLng": f"{p['lat']}°, {p['lng']}°",
                    "timestamp": (base + timedelta(minutes=i * 3)).isoformat().replace("+00:00", "Z"),
                }
            }
        )
    # Cluster 2 (2 hours later): drive down to Palo Alto
    pts2 = lerp_path(37.7749, -122.4194, 37.4419, -122.1430, 18, 0.008)
    for i, p in enumerate(pts2):
        signals.append(
            {
                "position": {
                    "latLng": f"{p['lat']}°, {p['lng']}°",
                    "timestamp": (base + timedelta(minutes=160 + i * 3)).isoformat().replace("+00:00", "Z"),
                }
            }
        )
    return {"rawSignals": signals}


if __name__ == "__main__":
    (SAMPLES_DIR / "south_india_roadtrip.json").write_text(
        json.dumps(build_india_semantic(), indent=2), encoding="utf-8"
    )
    (SAMPLES_DIR / "europe_rail_legacy.json").write_text(
        json.dumps(build_europe_legacy(), indent=2), encoding="utf-8"
    )
    (SAMPLES_DIR / "sf_bay_raw_signals.json").write_text(
        json.dumps(build_raw_signals(), indent=2), encoding="utf-8"
    )
    print(f"Generated 3 sample files in {SAMPLES_DIR}")
