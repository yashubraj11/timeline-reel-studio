from __future__ import annotations

import json
import threading
import uuid
from pathlib import Path
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, File, Form, Header, HTTPException, Query, UploadFile
from fastapi.responses import FileResponse

from app.models.schemas import (
    JobState,
    JobStatus,
    JobStatusResponse,
    PrivacyConfig,
    RenderConfig,
    VideoTheme,
    utc_now_iso,
)
from app.services.animation_engine import THEME_STYLES
from app.services.audio_processor import MUSIC_TRACKS
from app.services.journey_processor import filter_and_rank_journeys
from app.services.privacy_filter import apply_privacy_filter
from app.services.storyboard_generator import generate_storyboard
from app.services.timeline_normalizer import normalize_timeline
from app.services.timeline_parser import parse_google_timeline_json
from app.services.video_renderer import OUTPUT_DIR, TEMP_DIR, render_reel_video
from app.utils.job_store import job_store

BACKEND_DIR = Path(__file__).resolve().parents[2]
SAMPLES_DIR = BACKEND_DIR / "samples"
SAMPLES_DIR.mkdir(parents=True, exist_ok=True)

router = APIRouter(prefix="/api", tags=["timeline-reel"])


def _to_status_response(job: JobState) -> JobStatusResponse:
    return JobStatusResponse(
        job_id=job.job_id,
        status=job.status,
        progress=job.progress,
        stage_message=job.stage_message,
        current_frame=job.current_frame,
        total_frames=job.total_frames,
        fps_render=job.fps_render,
        eta_seconds=job.eta_seconds,
        source_filename=job.source_filename,
        source_deleted=job.source_deleted,
        error=job.error,
        stats=job.timeline.stats if job.timeline else None,
        storyboard=job.storyboard,
        output_video_url=job.output_video_url,
        output_size_bytes=job.output_size_bytes,
        created_at=job.created_at,
        updated_at=job.updated_at,
    )


def _safe_session(session_id: Optional[str]) -> str:
    raw = (session_id or "default").strip()
    cleaned = "".join(ch for ch in raw if ch.isalnum() or ch in ("-", "_"))
    return cleaned[:48] if cleaned else "default"


def _ingest_timeline_json(
    data: Any,
    filename: str,
    delete_temp_path: Optional[Path] = None,
    delete_source: bool = True,
    owner_session: str = "default",
) -> JobState:
    job_id = uuid.uuid4().hex[:10]
    now = utc_now_iso()
    job = JobState(
        job_id=job_id,
        owner_session=_safe_session(owner_session),
        status=JobStatus.UPLOADED,
        progress=0.0,
        stage_message="Upload validated. Parsing Timeline data…",
        created_at=now,
        updated_at=now,
        source_filename=filename,
    )
    job_store.create(job)

    try:
        job_store.update(job_id, status=JobStatus.PROCESSING, stage_message="Normalizing segments & deduplicating points…")
        parsed = parse_google_timeline_json(data)
        normalized = normalize_timeline(parsed)

        if not normalized.journeys and not normalized.visits:
            raise ValueError(
                "No valid journeys or visits were found in this JSON file. "
                "Supported Google Maps formats: semanticSegments, timelineObjects, rawSignals, locations, timelinePath."
            )

        default_privacy = PrivacyConfig(mask_home_work=True, delete_source_after_processing=delete_source)
        safe_timeline = apply_privacy_filter(normalized, default_privacy)
        ranked = filter_and_rank_journeys(safe_timeline)
        safe_timeline = safe_timeline.model_copy(update={"journeys": ranked})

        default_cfg = RenderConfig(
            theme=VideoTheme.DARK_MAP,
            duration_seconds=30,
            music_track="midnight-pulse",
            date_start=safe_timeline.stats.date_start,
            date_end=safe_timeline.stats.date_end,
            privacy=default_privacy,
        )
        storyboard = generate_storyboard(safe_timeline, ranked, default_cfg)

        deleted = False
        if delete_source and delete_temp_path and delete_temp_path.exists():
            try:
                delete_temp_path.unlink()
                deleted = True
            except Exception:
                deleted = False

        updated = job_store.update(
            job_id,
            status=JobStatus.STORYBOARD_READY,
            progress=0.0,
            stage_message=f"Ready — {len(ranked)} journeys across {safe_timeline.stats.active_days} days.",
            timeline=safe_timeline,
            storyboard=storyboard,
            render_config=default_cfg,
            source_deleted=deleted,
        )
        assert updated is not None
        return updated
    except Exception as exc:
        if delete_source and delete_temp_path and delete_temp_path.exists():
            try:
                delete_temp_path.unlink()
            except Exception:
                pass
        job_store.update(job_id, status=JobStatus.FAILED, error=str(exc), stage_message=f"Failed: {exc}")
        raise


@router.get("/health")
def health_check() -> Dict[str, Any]:
    return {"status": "ok", "service": "Timeline Reel Studio"}


@router.get("/themes")
def list_themes() -> List[Dict[str, Any]]:
    out = []
    for theme_id, style in THEME_STYLES.items():
        out.append(
            {
                "id": theme_id.value,
                "label": style.label,
                "description": style.description,
                "accent": f"rgb{style.accent}",
                "route_primary": f"rgb{style.route_primary}",
                "route_secondary": f"rgb{style.route_secondary}",
                "dark": style.dark_scrim,
            }
        )
    return out


@router.get("/music")
def list_music() -> List[Dict[str, str]]:
    return MUSIC_TRACKS


@router.get("/samples")
def list_samples() -> List[Dict[str, Any]]:
    items = []
    for p in sorted(SAMPLES_DIR.glob("*.json")):
        items.append(
            {
                "id": p.stem,
                "filename": p.name,
                "size_kb": round(p.stat().st_size / 1024.0, 1),
                "label": p.stem.replace("_", " ").title(),
            }
        )
    return items


@router.post("/samples/{sample_id}/load")
def load_sample(
    sample_id: str,
    x_session_id: Optional[str] = Header(default=None),
) -> Dict[str, Any]:
    safe_name = Path(sample_id).name
    sample_path = SAMPLES_DIR / f"{safe_name}.json"
    if not sample_path.exists():
        raise HTTPException(status_code=404, detail="Sample file not found.")
    try:
        data = json.loads(sample_path.read_text(encoding="utf-8"))
        job = _ingest_timeline_json(
            data,
            filename=sample_path.name,
            delete_source=False,
            owner_session=_safe_session(x_session_id),
        )
        return {
            "job": _to_status_response(job),
            "timeline": job.timeline,
        }
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.post("/upload")
async def upload_timeline(
    file: UploadFile = File(...),
    delete_source_after_processing: bool = Form(True),
    x_session_id: Optional[str] = Header(default=None),
) -> Dict[str, Any]:
    if not file.filename or not file.filename.lower().endswith(".json"):
        raise HTTPException(status_code=400, detail="Please upload a valid .json Google Maps Timeline export.")

    temp_path = TEMP_DIR / f"upload_{uuid.uuid4().hex[:8]}.json"
    try:
        raw_bytes = await file.read()
        if len(raw_bytes) == 0:
            raise HTTPException(status_code=400, detail="Uploaded file is empty.")
        if len(raw_bytes) > 150 * 1024 * 1024:
            raise HTTPException(status_code=413, detail="File exceeds 150 MB limit.")

        temp_path.write_bytes(raw_bytes)
        try:
            data = json.loads(raw_bytes.decode("utf-8"))
        except UnicodeDecodeError:
            data = json.loads(raw_bytes.decode("utf-8-sig"))
        except json.JSONDecodeError as exc:
            raise HTTPException(status_code=400, detail=f"Invalid JSON syntax: {exc}")

        job = _ingest_timeline_json(
            data,
            filename=file.filename,
            delete_temp_path=temp_path,
            delete_source=delete_source_after_processing,
            owner_session=_safe_session(x_session_id),
        )
        return {
            "job": _to_status_response(job),
            "timeline": job.timeline,
        }
    except HTTPException:
        if temp_path.exists():
            temp_path.unlink()
        raise
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.get("/jobs")
def list_jobs(x_session_id: Optional[str] = Header(default=None)) -> List[JobStatusResponse]:
    sid = _safe_session(x_session_id)
    return [_to_status_response(j) for j in job_store.list_jobs() if j.owner_session == sid]


@router.get("/jobs/{job_id}/status", response_model=JobStatusResponse)
def get_job_status(job_id: str) -> JobStatusResponse:
    job = job_store.get(job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Job not found.")
    return _to_status_response(job)


@router.get("/jobs/{job_id}/timeline")
def get_job_timeline(job_id: str):
    job = job_store.get(job_id)
    if not job or not job.timeline:
        raise HTTPException(status_code=404, detail="Timeline not found for this job.")
    return job.timeline


@router.post("/jobs/{job_id}/storyboard")
def preview_storyboard(job_id: str, config: RenderConfig) -> Dict[str, Any]:
    job = job_store.get(job_id)
    if not job or not job.timeline:
        raise HTTPException(status_code=404, detail="Job not found.")

    safe_tl = apply_privacy_filter(job.timeline, config.privacy)
    selected = filter_and_rank_journeys(
        safe_tl,
        date_start=config.date_start,
        date_end=config.date_end,
        included_ids=config.included_journey_ids,
        included_modes=config.included_modes,
    )
    if not selected:
        raise HTTPException(status_code=400, detail="No journeys match the selected filters.")

    sb = generate_storyboard(safe_tl, selected, config)
    job_store.update(
        job_id,
        storyboard=sb,
        render_config=config,
        status=JobStatus.STORYBOARD_READY if job.status != JobStatus.RENDERING else job.status,
    )
    return {"storyboard": sb, "selected_count": len(selected)}


@router.post("/jobs/{job_id}/audio")
async def upload_custom_audio(job_id: str, file: UploadFile = File(...)) -> Dict[str, str]:
    job = job_store.get(job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Job not found.")
    ext = Path(file.filename or "").suffix.lower()
    if ext not in (".mp3", ".wav", ".m4a", ".aac", ".ogg"):
        raise HTTPException(status_code=400, detail="Supported audio formats: MP3, WAV, M4A, AAC, OGG.")
    dest = TEMP_DIR / f"{job_id}_custom_audio{ext}"
    dest.write_bytes(await file.read())
    job_store.update(job_id, custom_audio_path=str(dest))
    return {"status": "ok", "filename": file.filename or dest.name}


def _render_worker(job_id: str, config: RenderConfig) -> None:
    try:
        job = job_store.get(job_id)
        if not job or not job.timeline:
            return

        safe_tl = apply_privacy_filter(job.timeline, config.privacy)
        selected = filter_and_rank_journeys(
            safe_tl,
            date_start=config.date_start,
            date_end=config.date_end,
            included_ids=config.included_journey_ids,
            included_modes=config.included_modes,
        )
        if not selected:
            raise ValueError("No journeys selected for rendering.")

        sb = generate_storyboard(safe_tl, selected, config)
        job_store.update(
            job_id,
            storyboard=sb,
            render_config=config,
            status=JobStatus.RENDERING,
            progress=1.0,
            stage_message="Initializing video renderer…",
            error=None,
        )

        custom_audio = Path(job.custom_audio_path) if job.custom_audio_path else None
        out_path = render_reel_video(job_id, sb, selected, config, custom_audio_path=custom_audio)

        # Cleanup custom audio temp file if configured
        if config.privacy.delete_source_after_processing and custom_audio and custom_audio.exists():
            try:
                custom_audio.unlink()
            except Exception:
                pass

        size_bytes = out_path.stat().st_size
        job_store.update(
            job_id,
            status=JobStatus.COMPLETED,
            progress=100.0,
            stage_message="Video rendered and verified — ready to preview and download.",
            output_video_path=str(out_path),
            output_video_url=f"/api/jobs/{job_id}/preview",
            output_size_bytes=size_bytes,
            eta_seconds=0.0,
        )
    except Exception as exc:
        job_store.update(
            job_id,
            status=JobStatus.FAILED,
            error=str(exc),
            stage_message=f"Render failed: {exc}",
        )


@router.post("/jobs/{job_id}/render", response_model=JobStatusResponse)
def start_render(job_id: str, config: RenderConfig) -> JobStatusResponse:
    job = job_store.get(job_id)
    if not job or not job.timeline:
        raise HTTPException(status_code=404, detail="Job not found.")
    if job.status == JobStatus.RENDERING:
        raise HTTPException(status_code=409, detail="A render is already in progress for this job.")

    job_store.update(
        job_id,
        status=JobStatus.RENDERING,
        progress=0.5,
        stage_message="Starting background render job…",
        current_frame=0,
        total_frames=0,
        error=None,
        output_video_path=None,
        output_video_url=None,
    )

    t = threading.Thread(target=_render_worker, args=(job_id, config), daemon=True)
    t.start()

    updated = job_store.get(job_id)
    assert updated is not None
    return _to_status_response(updated)


@router.api_route("/jobs/{job_id}/preview", methods=["GET", "HEAD"])
def preview_video(job_id: str):
    job = job_store.get(job_id)
    if not job or not job.output_video_path:
        raise HTTPException(status_code=404, detail="Rendered video not found.")
    p = Path(job.output_video_path)
    if not p.exists():
        raise HTTPException(status_code=404, detail="Rendered MP4 file missing on disk.")
    return FileResponse(p, media_type="video/mp4", headers={"Cache-Control": "no-transform"})


@router.api_route("/jobs/{job_id}/download", methods=["GET", "HEAD"])
def download_video(job_id: str):
    job = job_store.get(job_id)
    if not job or not job.output_video_path:
        raise HTTPException(status_code=404, detail="Rendered video not found.")
    p = Path(job.output_video_path)
    if not p.exists():
        raise HTTPException(status_code=404, detail="Rendered MP4 file missing on disk.")
    filename = f"timeline-reel-{job_id}.mp4"
    return FileResponse(
        p,
        media_type="video/mp4",
        filename=filename,
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@router.get("/videos")
def list_rendered_videos(
    x_session_id: Optional[str] = Header(default=None),
) -> List[Dict[str, Any]]:
    """
    Lists completed MP4 files scoped strictly to the requesting browser session so
    no user can see another user's generated videos when hosted publicly.
    """
    sid = _safe_session(x_session_id)
    owned_job_ids = {j.job_id for j in job_store.list_jobs() if j.owner_session == sid}
    show_all = sid == "default" or (len(owned_job_ids) == 0 and x_session_id is None)

    videos: List[Dict[str, Any]] = []
    if not OUTPUT_DIR.exists():
        return videos
    for p in sorted(OUTPUT_DIR.glob("*.mp4"), key=lambda x: x.stat().st_mtime, reverse=True):
        try:
            st = p.stat()
            if st.st_size < 10_000:
                continue
            # Match filename timeline_reel_<job_id>.mp4 against owned session jobs
            if not show_all:
                matched = any(jid in p.name for jid in owned_job_ids)
                if not matched:
                    continue
            videos.append(
                {
                    "filename": p.name,
                    "size_bytes": st.st_size,
                    "created_at": utc_now_iso(),
                    "modified_ts": st.st_mtime,
                    "preview_url": f"/api/videos/{p.name}/preview",
                    "download_url": f"/api/videos/{p.name}/download",
                }
            )
        except OSError:
            continue
    return videos


@router.api_route("/videos/{filename}/preview", methods=["GET", "HEAD"])
def preview_saved_video(filename: str):
    safe_name = Path(filename).name
    if not safe_name.lower().endswith(".mp4"):
        raise HTTPException(status_code=400, detail="Invalid video filename.")
    p = OUTPUT_DIR / safe_name
    if not p.exists() or p.stat().st_size < 10_000:
        raise HTTPException(status_code=404, detail="Video file not found or still rendering.")
    return FileResponse(p, media_type="video/mp4", headers={"Cache-Control": "no-transform"})


@router.api_route("/videos/{filename}/download", methods=["GET", "HEAD"])
def download_saved_video(filename: str):
    safe_name = Path(filename).name
    if not safe_name.lower().endswith(".mp4"):
        raise HTTPException(status_code=400, detail="Invalid video filename.")
    p = OUTPUT_DIR / safe_name
    if not p.exists() or p.stat().st_size < 10_000:
        raise HTTPException(status_code=404, detail="Video file not found.")
    return FileResponse(
        p,
        media_type="video/mp4",
        filename=safe_name,
        headers={"Content-Disposition": f'attachment; filename="{safe_name}"'},
    )


@router.delete("/videos/{filename}")
def delete_saved_video(
    filename: str,
    x_session_id: Optional[str] = Header(default=None),
) -> Dict[str, Any]:
    safe_name = Path(filename).name
    if not safe_name.lower().endswith(".mp4"):
        raise HTTPException(status_code=400, detail="Invalid video filename.")
    p = OUTPUT_DIR / safe_name
    if not p.exists():
        raise HTTPException(status_code=404, detail="Video file not found.")

    sid = _safe_session(x_session_id)
    # If this file belongs to an in-memory job of another session, block deletion
    matching_job = None
    for j in job_store.list_jobs():
        if j.output_video_path and Path(j.output_video_path).name == safe_name:
            matching_job = j
            break
    if matching_job and sid != "default" and matching_job.owner_session != sid:
        raise HTTPException(status_code=403, detail="You can only delete your own videos.")

    try:
        p.unlink()
    except OSError as exc:
        raise HTTPException(status_code=500, detail=f"Could not delete video: {exc}")

    if matching_job:
        job_store.update(
            matching_job.job_id,
            output_video_path=None,
            output_video_url=None,
            output_size_bytes=None,
        )
    return {"status": "deleted", "filename": safe_name}
