"""Comprehensive tests for Timeline Reel Studio parser, privacy, storyboard & real MP4 rendering."""
import json
import subprocess
import sys
import unittest
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(BACKEND_DIR))

from app.models.schemas import PrivacyConfig, RenderConfig, VideoTheme
from app.services.journey_processor import filter_and_rank_journeys
from app.services.privacy_filter import apply_privacy_filter
from app.services.storyboard_generator import generate_storyboard
from app.services.timeline_normalizer import normalize_timeline
from app.services.timeline_parser import parse_google_timeline_json
from app.services.video_renderer import render_reel_video
from app.utils.job_store import job_store
from app.models.schemas import JobState, utc_now_iso


class TestTimelinePipeline(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.samples_dir = BACKEND_DIR / "samples"
        cls.india = json.loads((cls.samples_dir / "south_india_roadtrip.json").read_text(encoding="utf-8"))
        cls.europe = json.loads((cls.samples_dir / "europe_rail_legacy.json").read_text(encoding="utf-8"))
        cls.raw = json.loads((cls.samples_dir / "sf_bay_raw_signals.json").read_text(encoding="utf-8"))

    def test_valid_semantic_segments(self):
        parsed = parse_google_timeline_json(self.india)
        self.assertIn("semanticSegments", parsed["format_detected"])
        norm = normalize_timeline(parsed)
        self.assertGreaterEqual(norm.stats.total_journeys, 4)
        self.assertGreaterEqual(norm.stats.total_visits, 3)
        self.assertGreater(norm.stats.total_distance_km, 1000.0)
        self.assertGreaterEqual(norm.stats.active_days, 3)
        self.assertGreaterEqual(norm.stats.duplicate_points_removed, 1)

    def test_legacy_takeout_format(self):
        parsed = parse_google_timeline_json(self.europe)
        self.assertIn("timelineObjects", parsed["format_detected"])
        norm = normalize_timeline(parsed)
        self.assertEqual(norm.stats.total_journeys, 3)
        self.assertEqual(norm.stats.total_visits, 4)
        self.assertIn("IN_TRAIN", norm.stats.mode_counts)

    def test_raw_signals_clustered_not_exploded(self):
        parsed = parse_google_timeline_json(self.raw)
        self.assertIn("rawSignals", parsed["format_detected"])
        norm = normalize_timeline(parsed)
        # 32 raw points must cluster into ~2 journeys, NEVER 32!
        self.assertLessEqual(norm.stats.total_journeys, 4)
        self.assertGreaterEqual(norm.stats.total_journeys, 2)

    def test_empty_json(self):
        parsed = parse_google_timeline_json({})
        norm = normalize_timeline(parsed)
        self.assertEqual(norm.stats.total_journeys, 0)
        self.assertEqual(norm.stats.total_visits, 0)

    def test_missing_and_invalid_coordinates(self):
        bad = {
            "semanticSegments": [
                {"startTime": "2026-01-01T10:00:00Z", "endTime": "2026-01-01T11:00:00Z", "visit": {"topCandidate": {}}},
                {"startTime": "2026-01-01T11:00:00Z", "endTime": "2026-01-01T12:00:00Z", "activity": {"start": {"latLng": "999, 999"}, "end": {"latLng": "0, 0"}}},
                {"startTime": "2026-01-01T12:00:00Z", "endTime": "2026-01-01T13:00:00Z", "activity": {"start": {"latLng": "bad"}, "end": None}},
            ]
        }
        parsed = parse_google_timeline_json(bad)
        norm = normalize_timeline(parsed)
        self.assertEqual(norm.stats.total_journeys, 0)
        self.assertGreaterEqual(parsed["incomplete_segments_skipped"], 2)

    def test_privacy_masks_home_work(self):
        parsed = parse_google_timeline_json(self.india)
        norm = normalize_timeline(parsed)
        safe = apply_privacy_filter(norm, PrivacyConfig(mask_home_work=True, generalize_radius_km=1.0))
        home_visits = [v for v in safe.visits if v.is_sensitive]
        self.assertGreaterEqual(len(home_visits), 1)
        self.assertTrue(all(v.generalized for v in home_visits))
        self.assertTrue(any(j.is_sensitive_trimmed for j in safe.journeys))

    def test_storyboard_duration_allocation(self):
        parsed = parse_google_timeline_json(self.india)
        norm = normalize_timeline(parsed)
        ranked = filter_and_rank_journeys(norm)
        for target in (15, 30, 45, 60):
            cfg = RenderConfig(theme=VideoTheme.DARK_MAP, duration_seconds=target)
            sb = generate_storyboard(norm, ranked, cfg)
            self.assertAlmostEqual(sb.total_duration_seconds, float(target), delta=0.5)
            self.assertGreaterEqual(len(sb.scenes), 5)

    def test_large_json_export(self):
        # 5000 raw signals must normalize quickly without exploding into 5000 trips
        sigs = []
        for i in range(5000):
            sigs.append({
                "position": {
                    "latLng": f"{12.90 + (i % 200) * 0.001:.5f}°, {77.50 + (i % 200) * 0.001:.5f}°",
                    "timestamp": f"2026-10-01T{(8 + i // 600) % 24:02d}:{(i % 60):02d}:00Z",
                }
            })
        parsed = parse_google_timeline_json({"rawSignals": sigs})
        norm = normalize_timeline(parsed)
        self.assertLess(norm.stats.total_journeys, 150)

    def test_real_mp4_render_and_ffprobe_verify(self):
        parsed = parse_google_timeline_json(self.india)
        norm = normalize_timeline(parsed)
        safe = apply_privacy_filter(norm, PrivacyConfig(mask_home_work=True, offline_map_only=True))
        ranked = filter_and_rank_journeys(safe)
        cfg = RenderConfig(
            theme=VideoTheme.DARK_MAP,
            duration_seconds=15,
            music_track="midnight-pulse",
            resolution="540x960",
            fps=15,
            privacy=PrivacyConfig(mask_home_work=True, offline_map_only=True),
        )
        sb = generate_storyboard(safe, ranked, cfg)

        job_id = "test_verify"
        job_store.create(JobState(job_id=job_id, created_at=utc_now_iso(), updated_at=utc_now_iso()))
        out_mp4 = render_reel_video(job_id, sb, ranked, cfg)

        self.assertTrue(out_mp4.exists())
        self.assertGreater(out_mp4.stat().st_size, 50_000)

        # Verify actual MP4 streams with ffprobe
        probe = subprocess.run(
            [
                "ffprobe", "-v", "error",
                "-show_entries", "stream=codec_name,codec_type,width,height",
                "-show_entries", "format=duration,format_name",
                "-of", "json",
                str(out_mp4),
            ],
            capture_output=True,
            text=True,
            check=True,
        )
        meta = json.loads(probe.stdout)
        codecs = {s["codec_type"]: s["codec_name"] for s in meta["streams"]}
        self.assertEqual(codecs.get("video"), "h264")
        self.assertEqual(codecs.get("audio"), "aac")
        dur = float(meta["format"]["duration"])
        self.assertGreaterEqual(dur, 14.0)
        self.assertLessEqual(dur, 16.5)

    def test_route_continuity_fixes(self):
        # 1. Mixed semanticSegments + rawSignals: wifiScan not invalid, orphan path recovered, short gap stitched
        mixed = {
            "semanticSegments": [
                {
                    "startTime": "2026-11-10T06:00:00Z",
                    "endTime": "2026-11-10T07:00:00Z",
                    "visit": {
                        "topCandidate": {
                            "semanticType": "TYPE_HOME",
                            "placeLocation": {"latLng": "12.971600°, 77.594600°"},
                        }
                    },
                },
                {
                    "startTime": "2026-11-10T10:00:00Z",
                    "endTime": "2026-11-10T11:00:00Z",
                    "visit": {
                        "topCandidate": {
                            "semanticType": "TYPE_WORK",
                            "placeLocation": {"latLng": "13.050000°, 77.600000°"},
                        }
                    },
                },
                {
                    "startTime": "2026-11-10T07:00:00Z",
                    "endTime": "2026-11-10T08:00:00Z",
                    "activity": {
                        "start": {"latLng": "12.971600°, 77.594600°"},
                        "end": {"latLng": "13.100000°, 77.580000°"},
                        "topCandidate": {"type": "DRIVING"},
                        "waypointPath": {
                            "waypoints": [
                                {"latLng": "12.971600°, 77.594600°"},
                                {"latLng": "13.010000°, 77.590000°"},
                                {"latLng": "13.050200°, 77.599800°"},
                                {"latLng": "13.100000°, 77.580000°"},
                            ]
                        },
                    },
                },
                # 1.8 km GPS dropout gap between 08:00 (13.100) and 08:05 (13.116)
                {
                    "startTime": "2026-11-10T08:05:00Z",
                    "endTime": "2026-11-10T09:00:00Z",
                    "activity": {
                        "start": {"latLng": "13.116000°, 77.580000°"},
                        "end": {"latLng": "13.300000°, 77.580000°"},
                        "topCandidate": {"type": "DRIVING"},
                    },
                },
            ],
            "rawSignals": [
                {"wifiScan": {"deliveryTime": "2026-11-10T07:10:00Z", "devicesRecords": []}},
                {"position": {"latLng": "13.300000°, 77.580000°", "timestamp": "2026-11-10T09:05:00Z"}},
                {"position": {"latLng": "13.360000°, 77.580000°", "timestamp": "2026-11-10T09:20:00Z"}},
                {"position": {"latLng": "13.420000°, 77.580000°", "timestamp": "2026-11-10T09:35:00Z"}},
            ],
        }
        parsed = parse_google_timeline_json(mixed)
        # wifiScan must NOT increment invalid_points_skipped
        self.assertEqual(parsed["invalid_points_skipped"], 0)

        norm = normalize_timeline(parsed)
        # Uncovered rawSignals trip (09:05 -> 09:35) recovered alongside explicit activities
        self.assertGreaterEqual(len(norm.journeys), 3)
        # 1.8 km gap between journey 1 end (13.100) and journey 2 start must be stitched continuously
        self.assertAlmostEqual(norm.journeys[1].start_location.lat, norm.journeys[0].end_location.lat, places=4)

        # Privacy filter trims Home start cleanly without deleting mid-route highway pass near Work (13.0502)
        safe = apply_privacy_filter(norm, PrivacyConfig(mask_home_work=True, generalize_radius_km=0.8))
        j0 = safe.journeys[0]
        self.assertAlmostEqual(j0.start_location.lat, j0.waypoints[0].lat, places=5)
        self.assertTrue(any(abs(w.lat - 13.0502) < 1e-4 for w in j0.waypoints))

    def test_local_zoom_bounds_for_short_trips(self):
        from app.models.schemas import JourneySegment, LatLng, NormalizedTimeline, ParsedTimelineStats
        from app.utils.geo import haversine_km

        # Day 1: short 6 km city loop around Bengaluru; Day 2: 500 km highway trip to Goa
        local_day = JourneySegment(
            id="j_local",
            start_time="2026-11-11T09:00:00Z",
            end_time="2026-11-11T09:30:00Z",
            date="2026-11-11",
            duration_minutes=30.0,
            start_location=LatLng(lat=12.9716, lng=77.5946),
            end_location=LatLng(lat=13.0250, lng=77.6150),
            waypoints=[
                LatLng(lat=12.9716, lng=77.5946),
                LatLng(lat=12.9980, lng=77.6050),
                LatLng(lat=13.0250, lng=77.6150),
            ],
            activity_type="DRIVING",
            distance_km=6.3,
        )
        highway_day = JourneySegment(
            id="j_hwy",
            start_time="2026-11-12T06:00:00Z",
            end_time="2026-11-12T16:00:00Z",
            date="2026-11-12",
            duration_minutes=600.0,
            start_location=LatLng(lat=12.9716, lng=77.5946),
            end_location=LatLng(lat=15.2993, lng=74.1240),
            waypoints=[
                LatLng(lat=12.9716, lng=77.5946),
                LatLng(lat=15.2993, lng=74.1240),
            ],
            activity_type="DRIVING",
            distance_km=520.0,
        )
        tl = NormalizedTimeline(
            stats=ParsedTimelineStats(format_detected="semanticSegments"),
            journeys=[local_day, highway_day],
        )
        sb = generate_storyboard(tl, [local_day, highway_day], RenderConfig(duration_seconds=30))
        b_local = sb.scenes[0].camera_bounds
        b_hwy = sb.scenes[1].camera_bounds
        self.assertIsNotNone(b_local)
        self.assertIsNotNone(b_hwy)
        diag_local = haversine_km(b_local["min_lat"], b_local["min_lng"], b_local["max_lat"], b_local["max_lng"])
        diag_hwy = haversine_km(b_hwy["min_lat"], b_hwy["min_lng"], b_hwy["max_lat"], b_hwy["max_lng"])
        # 6 km city trip MUST stay tightly zoomed (<= 30 km diagonal), NOT swallowed into 520 km highway view!
        self.assertLessEqual(diag_local, 30.0)
        self.assertGreater(diag_hwy, 300.0)

        # Verify that on a 1080x1920 offline/raster canvas for scene 0, the 6 km local route spans >= 400 px
        import math
        from app.services.map_renderer import render_map_canvas
        from app.services.animation_engine import CinematicFrameRenderer

        c_local = render_map_canvas(b_local, VideoTheme.DARK_MAP, 1080, 1920, offline_only=True)
        r = CinematicFrameRenderer(1080, 1920, VideoTheme.DARK_MAP, False, False)
        paths = r.prepare_scene_paths(c_local, [local_day])
        pts = paths[0]["pts"]
        px_len = sum(math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]) for i in range(1, len(pts)))
        self.assertGreaterEqual(px_len, 400.0)

    def test_transport_mode_engine_and_minimal_icons(self):
        from app.services.transport_mode_engine import matches_mode_filter
        from app.services.map_renderer import render_map_canvas
        from app.services.animation_engine import CinematicFrameRenderer

        payload = {
            "semanticSegments": [
                {
                    "startTime": "2026-11-15T07:00:00Z",
                    "endTime": "2026-11-15T08:00:00Z",
                    "activity": {
                        "start": {"latLng": "12.971600°, 77.594600°"},
                        "end": {"latLng": "13.100000°, 77.620000°"},
                        "distanceMeters": 18000,
                        "topCandidate": {"type": "MOTORCYCLING", "probability": 0.92},
                    },
                },
                {
                    "startTime": "2026-11-15T09:00:00Z",
                    "endTime": "2026-11-15T10:30:00Z",
                    "activity": {
                        "start": {"latLng": "13.100000°, 77.620000°"},
                        "end": {"latLng": "12.305200°, 76.655200°"},
                        "distanceMeters": 145000,
                        "topCandidate": {"type": "IN_PASSENGER_VEHICLE", "probability": 0.88},
                    },
                },
                {
                    "startTime": "2026-11-16T08:00:00Z",
                    "endTime": "2026-11-16T08:02:00Z",
                    "activity": {
                        "start": {"latLng": "12.305200°, 76.655200°"},
                        "end": {"latLng": "15.490900°, 73.827800°"},
                        "topCandidate": {"type": "UNKNOWN_ACTIVITY_TYPE", "probability": 0.50},
                    },
                },
                {
                    "startTime": "2026-11-16T12:00:00Z",
                    "endTime": "2026-11-16T13:10:00Z",
                    "activity": {
                        "start": {"latLng": "15.490900°, 73.827800°"},
                        "end": {"latLng": "19.076000°, 72.877700°"},
                        "topCandidate": {"type": "UNKNOWN_ACTIVITY_TYPE", "probability": 0.60},
                    },
                },
                {
                    "startTime": "2026-11-17T10:00:00Z",
                    "endTime": "2026-11-17T11:30:00Z",
                    "activity": {
                        "start": {"latLng": "19.076000°, 72.877700°"},
                        "end": {"latLng": "28.613900°, 77.209000°"},
                        "topCandidate": {"type": "FLYING", "probability": 0.99},
                    },
                },
                {
                    "startTime": "2026-11-18T08:00:00Z",
                    "endTime": "2026-11-18T08:40:00Z",
                    "activity": {
                        "start": {"latLng": "28.613900°, 77.209000°"},
                        "end": {"latLng": "28.650000°, 77.230000°"},
                        "topCandidate": {"type": "IN_BUS", "probability": 0.25},
                    },
                },
            ]
        }
        parsed = parse_google_timeline_json(payload)
        norm = normalize_timeline(parsed)

        # 1. Preserves MOTORCYCLING and IN_PASSENGER_VEHICLE distinctly (never collapses into generic CAR)
        types = [j.activity_type for j in norm.journeys]
        self.assertIn("MOTORCYCLING", types)
        self.assertIn("IN_PASSENGER_VEHICLE", types)

        # 2. 2-min 460km GPS jump must NEVER be classified as a flight
        j_jump = next(j for j in norm.journeys if j.duration_minutes <= 3.0)
        self.assertEqual(j_jump.activity_type, "UNKNOWN")
        self.assertEqual(j_jump.classification_status, "unknown")

        # 3. Missing-type 70-min 460km leg is labeled POSSIBLE_FLIGHT + 'estimated', never 'confirmed'
        j_est = next(j for j in norm.journeys if j.activity_type == "POSSIBLE_FLIGHT")
        self.assertEqual(j_est.classification_status, "estimated")

        # 4. Explicit FLYING is 'confirmed'
        j_fly = next(j for j in norm.journeys if j.activity_type == "FLYING")
        self.assertEqual(j_fly.classification_status, "confirmed")

        # 5. Low-confidence BUS (0.25) separated from confirmed stats
        low_stats = [m for m in norm.stats.mode_statistics if m.classification_status == "low_confidence"]
        self.assertEqual(len(low_stats), 1)
        self.assertEqual(low_stats[0].total_segments, 1)

        # 6. Dashboard filter helpers match accurately
        bikes = [j for j in norm.journeys if matches_mode_filter(j, ["motorcycle"])]
        cars = [j for j in norm.journeys if matches_mode_filter(j, ["car"])]
        flights = [j for j in norm.journeys if matches_mode_filter(j, ["flight"])]
        self.assertEqual(len(bikes), 1)
        self.assertEqual(len(cars), 1)
        self.assertEqual(len(flights), 2)

        # 7. Minimal Travel theme uses Satellite starfield + draws mode icons cleanly
        sb = generate_storyboard(norm, norm.journeys, RenderConfig(theme=VideoTheme.MINIMAL, duration_seconds=30))
        b = sb.scenes[0].camera_bounds
        c = render_map_canvas(b, VideoTheme.MINIMAL, 360, 640, offline_only=True)
        r = CinematicFrameRenderer(360, 640, VideoTheme.MINIMAL, False, False)
        self.assertIsNotNone(r._star_layer)
        self.assertTrue(r.style.dark_scrim)
        sp = r.prepare_scene_paths(c, norm.journeys[:2])
        frame = r.render_frame(sb.scenes[0], c, sp, 0.5, 0.25, 1)
        self.assertEqual(frame.shape, (640, 360, 3))


if __name__ == "__main__":
    unittest.main(verbosity=2)
