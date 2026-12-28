from __future__ import annotations

import subprocess
import time
from pathlib import Path
from typing import Dict, List, Optional

import numpy as np

from app.models.schemas import JobStatus, JourneySegment, RenderConfig, Storyboard
from app.services.animation_engine import CinematicFrameRenderer
from app.services.audio_processor import prepare_custom_audio_wav, synthesize_soundtrack_wav
from app.services.geocoder import enrich_journey_place_names
from app.services.map_renderer import SceneMapCanvas, render_map_canvas
from app.utils.job_store import job_store

BACKEND_DIR = Path(__file__).resolve().parents[2]
OUTPUT_DIR = BACKEND_DIR / "output"
TEMP_DIR = BACKEND_DIR / "temp"
OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
TEMP_DIR.mkdir(parents=True, exist_ok=True)


def _bounds_differ(b1: Optional[Dict[str, float]], b2: Optional[Dict[str, float]], tol: float = 0.002) -> bool:
    if not b1 or not b2:
        return b1 != b2
    return any(
        abs(b1.get(k, 0.0) - b2.get(k, 0.0)) > tol
        for k in ("min_lat", "max_lat", "min_lng", "max_lng")
    )


def _parse_resolution(res: str) -> tuple[int, int]:
    try:
        parts = res.lower().split("x")
        w, h = int(parts[0]), int(parts[1])
        # Ensure even dimensions for libx264 yuv420p
        w = max(360, (w // 2) * 2)
        h = max(640, (h // 2) * 2)
        return w, h
    except Exception:
        return 1080, 1920


def render_reel_video(
    job_id: str,
    storyboard: Storyboard,
    journeys: List[JourneySegment],
    config: RenderConfig,
    custom_audio_path: Optional[Path] = None,
) -> Path:
    width, height = _parse_resolution(config.resolution)
    fps = max(15, min(60, config.fps))
    scenes = storyboard.scenes
    total_duration = sum(s.duration_seconds for s in scenes)
    total_frames = max(1, int(round(total_duration * fps)))

    job_store.update(
        job_id,
        status=JobStatus.RENDERING,
        progress=2.0,
        stage_message="Preparing cinematic map canvases…",
        current_frame=0,
        total_frames=total_frames,
        fps_render=0.0,
        eta_seconds=None,
    )

    offline_only = bool(config.privacy.offline_map_only)
    if not offline_only:
        job_store.update(
            job_id,
            stage_message="Resolving real city & place names for your stops…",
            progress=3.0,
        )
        journeys = enrich_journey_place_names(journeys, offline_only=False, max_lookups=250)

    journey_map: Dict[str, JourneySegment] = {j.id: j for j in journeys}

    # Pre-fetch / render map canvases for unique scene bounds
    scene_canvases: List[SceneMapCanvas] = []
    canvas_cache: Dict[str, SceneMapCanvas] = {}

    for idx, scene in enumerate(scenes):
        b = scene.camera_bounds or {"min_lat": 12.8, "max_lat": 13.2, "min_lng": 77.4, "max_lng": 77.8}
        cache_key = f"{b['min_lat']:.3f}_{b['max_lat']:.3f}_{b['min_lng']:.3f}_{b['max_lng']:.3f}_{config.theme.value}_{config.map_layer}_{offline_only}"
        if cache_key in canvas_cache:
            scene_canvases.append(canvas_cache[cache_key])
        else:
            job_store.update(
                job_id,
                stage_message=f"Loading map imagery for scene {idx + 1}/{len(scenes)}…",
                progress=round(2.0 + (idx / max(1, len(scenes))) * 8.0, 1),
            )
            c = render_map_canvas(
                bounds=b,
                theme=config.theme,
                target_w=width,
                target_h=height,
                offline_only=offline_only,
                map_layer_override=config.map_layer,
            )
            canvas_cache[cache_key] = c
            scene_canvases.append(c)

    # Generate / prepare audio track
    job_store.update(job_id, stage_message="Mastering soundtrack with fade-in & fade-out…", progress=11.0)
    audio_wav_path = TEMP_DIR / f"{job_id}_audio.wav"
    if custom_audio_path and custom_audio_path.exists():
        res = prepare_custom_audio_wav(custom_audio_path, total_duration, audio_wav_path)
        if res is None:
            synthesize_soundtrack_wav(config.music_track, total_duration, audio_wav_path)
    else:
        synthesize_soundtrack_wav(config.music_track, total_duration, audio_wav_path)

    # Prepare frame renderer (disable expensive film grain on fast draft previews!)
    is_draft = width <= 600
    renderer = CinematicFrameRenderer(
        width=width,
        height=height,
        theme=config.theme,
        film_grain=(False if is_draft else config.film_grain),
        motion_blur=(False if is_draft else config.motion_blur),
    )
    renderer._total_chapters = max(1, len(scenes))
    from app.services.animation_engine import _hex_to_rgb
    renderer._chapter_colors = [
        _hex_to_rgb(sc.trip_color, renderer.style.accent) for sc in scenes
    ]

    prepared_scene_paths = []
    prepared_prev_paths = []
    for scene, canvas in zip(scenes, scene_canvases):
        s_journeys = [journey_map[jid] for jid in scene.journey_ids if jid in journey_map]
        p_journeys = [journey_map[jid] for jid in scene.previous_journey_ids if jid in journey_map]
        prepared_scene_paths.append(renderer.prepare_scene_paths(canvas, s_journeys))
        prepared_prev_paths.append(renderer.prepare_scene_paths(canvas, p_journeys))

    # Launch FFmpeg pipe (Web-optimized H.264 yuv420p + 1s GOP keyframes + AAC + faststart)
    output_mp4 = OUTPUT_DIR / f"timeline_reel_{job_id}.mp4"
    ffmpeg_cmd = [
        "ffmpeg",
        "-y",
        "-f",
        "rawvideo",
        "-vcodec",
        "rawvideo",
        "-pix_fmt",
        "rgb24",
        "-s",
        f"{width}x{height}",
        "-r",
        str(fps),
        "-i",
        "-",
        "-i",
        str(audio_wav_path),
        "-c:v",
        "libx264",
        "-profile:v",
        "main",
        "-level",
        "4.0",
        "-preset",
        "superfast",
        "-crf",
        "23" if is_draft else "20",
        "-maxrate",
        "2000k" if is_draft else "5500k",
        "-bufsize",
        "4000k" if is_draft else "11000k",
        "-g",
        str(fps),
        "-keyint_min",
        str(fps),
        "-sc_threshold",
        "0",
        "-pix_fmt",
        "yuv420p",
        "-c:a",
        "aac",
        "-b:a",
        "128k" if is_draft else "192k",
        "-shortest",
        "-movflags",
        "+faststart",
        str(output_mp4),
    ]

    ffmpeg_log_path = TEMP_DIR / f"{job_id}_ffmpeg.log"
    stderr_file = open(ffmpeg_log_path, "wb")
    proc = subprocess.Popen(
        ffmpeg_cmd,
        stdin=subprocess.PIPE,
        stdout=subprocess.DEVNULL,
        stderr=stderr_file,
    )

    assert proc.stdin is not None
    start_wall = time.time()
    frames_written = 0
    transition_frames = max(6, int(fps * 0.45))

    try:
        prev_scene_last_frame: Optional[np.ndarray] = None

        for s_idx, scene in enumerate(scenes):
            n_frames = max(1, int(round(scene.duration_seconds * fps)))
            # Keep total aligned
            if s_idx == len(scenes) - 1:
                n_frames = max(1, total_frames - frames_written)

            canvas = scene_canvases[s_idx]
            s_paths = prepared_scene_paths[s_idx]
            p_paths = prepared_prev_paths[s_idx]
            prior_tail = prev_scene_last_frame
            bounds_changed = (
                s_idx > 0
                and prior_tail is not None
                and _bounds_differ(scenes[s_idx - 1].camera_bounds, scene.camera_bounds)
            )
            blend_len = min(transition_frames, max(4, n_frames // 5)) if bounds_changed else 0

            for f_local in range(n_frames):
                local_t = f_local / float(max(1, n_frames - 1))
                global_t = frames_written / float(max(1, total_frames - 1))

                frame = renderer.render_frame(
                    scene=scene,
                    canvas=canvas,
                    scene_paths=s_paths,
                    local_t=local_t,
                    global_t=global_t,
                    frame_idx=frames_written,
                    prev_paths=p_paths,
                )

                # Smooth cross-zoom dissolve ONLY when switching zoom scale/area (no flash!)
                if blend_len > 0 and f_local < blend_len and prior_tail is not None:
                    t_b = (f_local + 1) / float(blend_len + 1)
                    alpha = t_b * t_b * (3.0 - 2.0 * t_b)
                    blended = (
                        prior_tail.astype(np.float32) * (1.0 - alpha)
                        + frame.astype(np.float32) * alpha
                    )
                    frame = np.clip(blended, 0, 255).astype(np.uint8)

                if f_local == n_frames - 1:
                    prev_scene_last_frame = frame

                proc.stdin.write(frame.tobytes())
                frames_written += 1

                # Real progress reporting every 6 frames
                if frames_written % 6 == 0 or frames_written == total_frames:
                    elapsed = max(0.05, time.time() - start_wall)
                    render_fps = frames_written / elapsed
                    remaining = max(0, total_frames - frames_written)
                    eta = remaining / max(0.1, render_fps)
                    pct = 12.0 + (frames_written / float(total_frames)) * 85.0
                    job_store.update(
                        job_id,
                        status=JobStatus.RENDERING,
                        progress=round(min(97.0, pct), 1),
                        stage_message=f"Rendering scene {s_idx + 1}/{len(scenes)}: {scene.title} ({frames_written}/{total_frames} frames)",
                        current_frame=frames_written,
                        total_frames=total_frames,
                        fps_render=round(render_fps, 1),
                        eta_seconds=round(eta, 1),
                    )

        proc.stdin.close()
        ret = proc.wait()
        stderr_file.close()
        stderr_out = ""
        if ffmpeg_log_path.exists():
            stderr_out = ffmpeg_log_path.read_text(encoding="utf-8", errors="ignore")
        if ret != 0:
            raise RuntimeError(f"FFmpeg encoding failed (exit {ret}): {stderr_out[-400:]}")
    except Exception:
        try:
            proc.kill()
        except Exception:
            pass
        try:
            stderr_file.close()
        except Exception:
            pass
        raise
    finally:
        # Clean up temporary synthesized audio & log
        for tmp in (audio_wav_path, ffmpeg_log_path):
            try:
                if tmp.exists():
                    tmp.unlink()
            except Exception:
                pass

    if not output_mp4.exists() or output_mp4.stat().st_size < 10_000:
        raise RuntimeError("Rendered MP4 file is missing or unexpectedly empty.")

    return output_mp4
