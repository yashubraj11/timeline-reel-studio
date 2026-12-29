export type VideoTheme = "dark_map" | "satellite" | "minimal" | "memories";

export type MapLayerId = "dark" | "satellite" | "roadmap" | "terrain" | "natural_earth";

export type ClassificationStatus =
  | "confirmed"
  | "estimated"
  | "low_confidence"
  | "unknown";

export type ExportOrientation = "portrait" | "landscape";

export type ExportResolutionId =
  | "preview_540p"
  | "hd_1080p"
  | "uhd_4k";

export interface ResolutionSpec {
  id: ExportResolutionId;
  label: string;
  width: number;
  height: number;
  fps: number;
  videoBitrate: number;
  audioBitrate: number;
}

export interface LatLng {
  lat: number;
  lng: number;
  timestamp?: string | null;
}

export interface GeoBounds {
  min_lat: number;
  max_lat: number;
  min_lng: number;
  max_lng: number;
}

export interface VisitSegment {
  id: string;
  start_time: string | null;
  end_time: string | null;
  duration_minutes: number;
  location: LatLng;
  name: string | null;
  address: string | null;
  semantic_type: string | null;
  place_id: string | null;
  probability: number | null;
  is_sensitive: boolean;
  generalized: boolean;
}

export interface JourneySegment {
  id: string;
  start_time: string | null;
  end_time: string | null;
  date: string | null;
  duration_minutes: number;
  start_location: LatLng;
  end_location: LatLng;
  start_label: string;
  end_label: string;
  waypoints: LatLng[];
  via_points: Array<{ lat: number; lng: number; label: string; frac: number }>;
  activity_type: string;
  raw_activity_type: string | null;
  mode_category: string;
  mode_display: string;
  confidence: number | null;
  confidence_raw: string | null;
  classification_status: ClassificationStatus;
  route_style: string;
  vehicle_icon: string;
  distance_km: number;
  avg_speed_kmh: number;
  source_format: string;
  score: number;
  selected: boolean;
  is_highlight: boolean;
  is_sensitive_trimmed: boolean;
  trip_index: number;
  trip_color: string;
}

export interface ModeHistoryEntry {
  id: string;
  date: string | null;
  start_time: string | null;
  end_time: string | null;
  start_label: string;
  end_label: string;
  distance_km: number;
  duration_minutes: number;
  confidence: number | null;
  classification_status: ClassificationStatus;
  raw_activity_type: string | null;
}

export interface ModeStatistics {
  mode_key: string;
  raw_activity_types: string[];
  display_name: string;
  filter_group: string;
  classification_status: ClassificationStatus;
  vehicle_icon: string;
  route_style: string;
  total_segments: number;
  total_distance_km: number;
  total_duration_minutes: number;
  average_distance_km: number;
  travel_days: number;
  journey_ids: string[];
  history: ModeHistoryEntry[];
}

export interface DailySummary {
  date: string;
  journey_count: number;
  visit_count: number;
  distance_km: number;
  modes: string[];
  highlights: string[];
}

export interface ParsedTimelineStats {
  format_detected: string;
  total_raw_records: number;
  valid_points: number;
  invalid_points_skipped: number;
  duplicate_points_removed: number;
  incomplete_segments_skipped: number;
  total_journeys: number;
  total_visits: number;
  total_distance_km: number;
  date_start: string | null;
  date_end: string | null;
  active_days: number;
  mode_breakdown: Record<string, number>;
  mode_counts: Record<string, number>;
  mode_statistics: ModeStatistics[];
  detected_sensitive_zones: number;
}

export interface NormalizedTimeline {
  stats: ParsedTimelineStats;
  journeys: JourneySegment[];
  visits: VisitSegment[];
  daily_summaries: DailySummary[];
  bounds: GeoBounds | null;
}

export interface PrivacyConfig {
  mask_home_work: boolean;
  generalize_radius_km: number;
  trim_route_ends_km?: number;
  excluded_zones: Array<{ lat: number; lng: number; radius_km?: number; label?: string }>;
  offline_map_only: boolean;
  delete_source_after_processing: boolean;
  hide_exact_coordinates: boolean;
}

export interface StoryboardScene {
  id: string;
  index: number;
  scene_type: "opening" | "day_chapter" | "closing";
  title: string;
  subtitle: string;
  duration_seconds: number;
  start_seconds: number;
  end_seconds: number;
  journey_ids: string[];
  previous_journey_ids: string[];
  stats_chips: string[];
  camera_bounds: GeoBounds | null;
  date_label: string | null;
  mode_label: string | null;
  trip_color: string | null;
  prior_distance_km: number;
}

export interface Storyboard {
  title: string;
  subtitle: string;
  theme: VideoTheme;
  total_duration_seconds: number;
  scenes: StoryboardScene[];
}

export interface ClientRenderConfig {
  theme: VideoTheme;
  duration_seconds: 15 | 30 | 45 | 60;
  orientation: ExportOrientation;
  resolution_id: ExportResolutionId;
  music_track: string;
  date_start: string | null;
  date_end: string | null;
  title: string;
  subtitle: string | null;
  included_journey_ids: string[];
  included_modes: string[] | null;
  privacy: PrivacyConfig;
  fps: number;
  film_grain: boolean;
  motion_blur: boolean;
  map_layer: MapLayerId;
}

export interface CompatibilityReport {
  checkedAt: string;
  browserName: string;
  isMobile: boolean;
  webCodecsAvailable: boolean;
  audioEncoderAvailable: boolean;
  supportedVideoCodecs: string[];
  supportedAudioCodecs: string[];
  maxWidth: number;
  maxHeight: number;
  canAttempt1080p: boolean;
  canAttempt4kPortrait: boolean;
  canAttempt4kLandscape: boolean;
  deviceMemoryGB: number | null;
  hardwareConcurrency: number;
  canvasBenchmarkMs: number;
  performanceTier: "high" | "medium" | "low";
  recommendedResolution: ExportResolutionId;
  warnings: string[];
  fallbackReason: string | null;
}

export type SceneRenderStatus = "pending" | "rendering" | "completed" | "failed" | "cancelled";

export interface SceneRenderState {
  sceneId: string;
  index: number;
  title: string;
  status: SceneRenderStatus;
  framesDone: number;
  framesTotal: number;
  error?: string;
}

export interface RawParsedBundle {
  format_detected: string;
  raw_visits: Array<Record<string, any>>;
  raw_activities: Array<Record<string, any>>;
  raw_points: Array<{ lat: number; lng: number; timestamp: string | null }>;
  total_raw_records: number;
  invalid_points_skipped: number;
  incomplete_segments_skipped: number;
}
