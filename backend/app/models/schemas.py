from __future__ import annotations

from datetime import datetime
from enum import Enum
from typing import Any, Dict, List, Optional

from pydantic import BaseModel, Field


class JobStatus(str, Enum):
    UPLOADED = "Uploaded"
    PROCESSING = "Processing"
    STORYBOARD_READY = "Storyboard ready"
    RENDERING = "Rendering"
    COMPLETED = "Completed"
    FAILED = "Failed"


class VideoTheme(str, Enum):
    DARK_MAP = "dark_map"
    SATELLITE = "satellite"
    MINIMAL = "minimal"
    MEMORIES = "memories"


class LatLng(BaseModel):
    lat: float
    lng: float
    timestamp: Optional[str] = None


class VisitSegment(BaseModel):
    id: str
    start_time: Optional[str] = None
    end_time: Optional[str] = None
    duration_minutes: float = 0.0
    location: LatLng
    name: Optional[str] = None
    address: Optional[str] = None
    semantic_type: Optional[str] = None
    place_id: Optional[str] = None
    probability: Optional[float] = None
    is_sensitive: bool = False
    generalized: bool = False


class JourneySegment(BaseModel):
    id: str
    start_time: Optional[str] = None
    end_time: Optional[str] = None
    date: Optional[str] = None
    duration_minutes: float = 0.0
    start_location: LatLng
    end_location: LatLng
    start_label: str = "Departure"
    end_label: str = "Arrival"
    waypoints: List[LatLng] = Field(default_factory=list)
    via_points: List[Dict[str, Any]] = Field(default_factory=list)
    activity_type: str = "UNKNOWN"
    raw_activity_type: Optional[str] = None
    mode_category: str = "unknown"
    mode_display: str = "Unknown"
    confidence: Optional[float] = None
    confidence_raw: Optional[str] = None
    classification_status: str = "unknown"
    route_style: str = "unknown"
    vehicle_icon: str = "pin"
    distance_km: float = 0.0
    avg_speed_kmh: float = 0.0
    source_format: str = "semantic"
    score: float = 0.0
    selected: bool = True
    is_highlight: bool = False
    is_sensitive_trimmed: bool = False
    trip_index: int = 1
    trip_color: str = "#22D3EE"


class ModeStatistics(BaseModel):
    mode_key: str
    raw_activity_types: List[str] = Field(default_factory=list)
    display_name: str
    filter_group: str
    classification_status: str = "confirmed"
    vehicle_icon: str = "pin"
    route_style: str = "unknown"
    total_segments: int = 0
    total_distance_km: float = 0.0
    total_duration_minutes: float = 0.0
    average_distance_km: float = 0.0
    travel_days: int = 0
    journey_ids: List[str] = Field(default_factory=list)
    history: List[Dict[str, Any]] = Field(default_factory=list)


class DailySummary(BaseModel):
    date: str
    journey_count: int = 0
    visit_count: int = 0
    distance_km: float = 0.0
    modes: List[str] = Field(default_factory=list)
    highlights: List[str] = Field(default_factory=list)


class ParsedTimelineStats(BaseModel):
    format_detected: str
    total_raw_records: int = 0
    valid_points: int = 0
    invalid_points_skipped: int = 0
    duplicate_points_removed: int = 0
    incomplete_segments_skipped: int = 0
    total_journeys: int = 0
    total_visits: int = 0
    total_distance_km: float = 0.0
    date_start: Optional[str] = None
    date_end: Optional[str] = None
    active_days: int = 0
    mode_breakdown: Dict[str, float] = Field(default_factory=dict)
    mode_counts: Dict[str, int] = Field(default_factory=dict)
    mode_statistics: List[ModeStatistics] = Field(default_factory=list)
    detected_sensitive_zones: int = 0


class NormalizedTimeline(BaseModel):
    stats: ParsedTimelineStats
    journeys: List[JourneySegment] = Field(default_factory=list)
    visits: List[VisitSegment] = Field(default_factory=list)
    daily_summaries: List[DailySummary] = Field(default_factory=list)
    bounds: Optional[Dict[str, float]] = None


class PrivacyConfig(BaseModel):
    mask_home_work: bool = True
    generalize_radius_km: float = Field(default=0.8, ge=0.0, le=10.0)
    excluded_zones: List[Dict[str, Any]] = Field(default_factory=list)
    offline_map_only: bool = False
    delete_source_after_processing: bool = True
    hide_exact_coordinates: bool = True


class RenderConfig(BaseModel):
    theme: VideoTheme = VideoTheme.DARK_MAP
    duration_seconds: int = Field(default=30, ge=15, le=60)
    music_track: str = "midnight-pulse"
    date_start: Optional[str] = None
    date_end: Optional[str] = None
    title: Optional[str] = None
    subtitle: Optional[str] = None
    included_journey_ids: Optional[List[str]] = None
    included_modes: Optional[List[str]] = None
    privacy: PrivacyConfig = Field(default_factory=PrivacyConfig)
    resolution: str = "1080x1920"
    fps: int = 30
    film_grain: bool = True
    motion_blur: bool = True
    map_layer: Optional[str] = None


class StoryboardScene(BaseModel):
    id: str
    index: int
    scene_type: str
    title: str
    subtitle: str
    duration_seconds: float
    start_seconds: float
    end_seconds: float
    journey_ids: List[str] = Field(default_factory=list)
    previous_journey_ids: List[str] = Field(default_factory=list)
    stats_chips: List[str] = Field(default_factory=list)
    camera_bounds: Optional[Dict[str, float]] = None
    date_label: Optional[str] = None
    mode_label: Optional[str] = None
    trip_color: Optional[str] = None
    prior_distance_km: float = 0.0


class Storyboard(BaseModel):
    title: str
    subtitle: str
    theme: VideoTheme
    total_duration_seconds: float
    scenes: List[StoryboardScene] = Field(default_factory=list)


class JobState(BaseModel):
    job_id: str
    owner_session: str = "default"
    status: JobStatus = JobStatus.UPLOADED
    progress: float = 0.0
    stage_message: str = "Waiting for processing"
    current_frame: int = 0
    total_frames: int = 0
    fps_render: float = 0.0
    eta_seconds: Optional[float] = None
    created_at: str
    updated_at: str
    source_filename: Optional[str] = None
    source_deleted: bool = False
    error: Optional[str] = None
    timeline: Optional[NormalizedTimeline] = None
    storyboard: Optional[Storyboard] = None
    output_video_path: Optional[str] = None
    output_video_url: Optional[str] = None
    output_size_bytes: Optional[int] = None
    render_config: Optional[RenderConfig] = None
    custom_audio_path: Optional[str] = None


class JobStatusResponse(BaseModel):
    job_id: str
    status: JobStatus
    progress: float
    stage_message: str
    current_frame: int
    total_frames: int
    fps_render: float
    eta_seconds: Optional[float] = None
    source_filename: Optional[str] = None
    source_deleted: bool = False
    error: Optional[str] = None
    stats: Optional[ParsedTimelineStats] = None
    storyboard: Optional[Storyboard] = None
    output_video_url: Optional[str] = None
    output_size_bytes: Optional[int] = None
    created_at: str
    updated_at: str


def utc_now_iso() -> str:
    return datetime.utcnow().isoformat() + "Z"
