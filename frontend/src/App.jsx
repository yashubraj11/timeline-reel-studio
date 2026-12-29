import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Music,
  Calendar,
  Sliders,
  Palette,
  Route,
  ShieldCheck,
  Map as MapIcon,
  Clapperboard,
  Film,
  Navigation,
  Instagram,
  Mail,
  Phone,
  Trash2,
} from "lucide-react";
import Header from "./components/Header.jsx";
import UploadDropzone from "./components/UploadDropzone.jsx";
import ImportSummary from "./components/ImportSummary.jsx";
import ThemeSelector from "./components/ThemeSelector.jsx";
import PrivacyPanel from "./components/PrivacyPanel.jsx";
import JourneySelector from "./components/JourneySelector.jsx";
import ModeAnalyticsPanel, { ModeFilterBar, matchesModeFilter } from "./components/ModeAnalyticsPanel.jsx";
import StoryboardPreview from "./components/StoryboardPreview.jsx";
import InteractiveMapPreview from "./components/InteractiveMapPreview.jsx";
import RenderPanel from "./components/RenderPanel.jsx";
import VideoLibraryModal from "./components/VideoLibraryModal.jsx";
import SplashScreen from "./components/SplashScreen.jsx";
import ManualTripBuilder from "./components/ManualTripBuilder.jsx";
import { CLIENT_THEMES } from "./clientCatalog";
import { CLIENT_MUSIC_TRACKS } from "./engine/audioSynth";
import { runCompatibilityTest, getResolutionSpec } from "./engine/compatibility";
import { renderClientVideoMp4 } from "./engine/browserRenderer";
import {
  clearAllLocalData,
  deleteLocalVideo,
  listLocalVideos,
  saveLocalVideo,
} from "./engine/localStore";

const DEFAULT_PRIVACY = {
  mask_home_work: true,
  generalize_radius_km: 0.8,
  trim_route_ends_km: 0,
  excluded_zones: [],
  offline_map_only: false,
  delete_source_after_processing: true,
  hide_exact_coordinates: true,
};

const STUDIO_TABS = [
  { id: "style", label: "Style & Reel", icon: Palette },
  { id: "modes", label: "Modes", icon: Navigation },
  { id: "journeys", label: "Journeys", icon: Route },
  { id: "music", label: "Music", icon: Music },
  { id: "privacy", label: "Privacy", icon: ShieldCheck },
];

export default function App() {
  const [compatReport, setCompatReport] = useState(null);
  const [testingCompat, setTestingCompat] = useState(false);

  const [job, setJob] = useState(null);
  const [timeline, setTimeline] = useState(null);
  const [storyboard, setStoryboard] = useState(null);
  const [loadingUpload, setLoadingUpload] = useState(false);
  const [uploadError, setUploadError] = useState(null);
  const [deleteSource, setDeleteSource] = useState(true);

  const [activeTab, setActiveTab] = useState("style");
  const [rightTab, setRightTab] = useState("map");

  const [theme, setTheme] = useState("dark_map");
  const [duration, setDuration] = useState(30);
  const [orientation, setOrientation] = useState("portrait");
  const [musicTrack, setMusicTrack] = useState("none");
  const [title, setTitle] = useState("My Travel Timeline");
  const [dateStart, setDateStart] = useState("");
  const [dateEnd, setDateEnd] = useState("");
  const [filmGrain, setFilmGrain] = useState(true);
  const [motionBlur, setMotionBlur] = useState(true);
  const [privacy, setPrivacy] = useState(DEFAULT_PRIVACY);
  const [mapLayer, setMapLayer] = useState("dark");
  const [includedIds, setIncludedIds] = useState(new Set());
  const [modeFilter, setModeFilter] = useState("all");
  const [selectedYear, setSelectedYear] = useState("all");
  const [minTripKm, setMinTripKm] = useState(0);
  const [lastRenderLabel, setLastRenderLabel] = useState("");
  const [scenesProgress, setScenesProgress] = useState([]);
  const [previewBlobUrl, setPreviewBlobUrl] = useState(null);

  const [savedVideos, setSavedVideos] = useState([]);
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [libraryInitialFile, setLibraryInitialFile] = useState(null);
  const [showSplash, setShowSplash] = useState(true);

  const workerRef = useRef(null);
  const abortRef = useRef(null);
  const blobUrlsRef = useRef([]);

  const revokeUrl = (u) => {
    if (u) {
      try {
        URL.revokeObjectURL(u);
      } catch {
        // ignore
      }
    }
  };

  const refreshVideos = useCallback(async () => {
    const records = await listLocalVideos();
    blobUrlsRef.current.forEach(revokeUrl);
    blobUrlsRef.current = [];
    const mapped = records.map((r) => {
      const url = URL.createObjectURL(r.blob);
      blobUrlsRef.current.push(url);
      return {
        id: r.id,
        filename: r.filename,
        size_bytes: r.sizeBytes,
        created_at: Math.floor(Date.parse(r.createdAt) / 1000),
        modified_ts: Math.floor(Date.parse(r.createdAt) / 1000),
        preview_url: url,
        download_url: url,
      };
    });
    setSavedVideos(mapped);
  }, []);

  const executeCompatTest = useCallback(async () => {
    setTestingCompat(true);
    try {
      const res = await runCompatibilityTest();
      setCompatReport(res);
    } finally {
      setTestingCompat(false);
    }
  }, []);

  useEffect(() => {
    refreshVideos();
    const compatTimer = setTimeout(() => {
      executeCompatTest();
    }, 500);
    workerRef.current = new Worker(new URL("./workers/timelineWorker.ts", import.meta.url), {
      type: "module",
    });
    return () => {
      clearTimeout(compatTimer);
      workerRef.current?.terminate();
      abortRef.current?.abort();
      blobUrlsRef.current.forEach(revokeUrl);
    };
  }, [executeCompatTest, refreshVideos]);

  const parseJsonInWorker = useCallback(
    (jsonText, filename) => {
      if (!workerRef.current) return;
      setLoadingUpload(true);
      setUploadError(null);
      const reqId = `parse_${Date.now()}`;
      const worker = workerRef.current;

      const onMsg = (ev) => {
        if (ev.data?.id !== reqId) return;
        if (ev.data.type === "parse_done") {
          worker.removeEventListener("message", onMsg);
          const tl = ev.data.timeline;
          const sb = ev.data.storyboard;
          setTimeline(tl);
          setStoryboard(sb);
          setDateStart(tl?.stats?.date_start || "");
          setDateEnd(tl?.stats?.date_end || "");
          setIncludedIds(new Set((tl?.journeys || []).map((j) => j.id)));
          setModeFilter("all");
          setScenesProgress([]);
          setPreviewBlobUrl((prev) => {
            revokeUrl(prev);
            return null;
          });
          setJob({
            job_id: `local_${Date.now().toString(36)}`,
            status: "Storyboard ready",
            progress: 0,
            stage_message: `Ready locally — ${tl.journeys.length} journeys across ${tl.stats.active_days} days.`,
            source_filename: filename,
            source_deleted: deleteSource,
          });
          setActiveTab("style");
          setRightTab("map");
          setLoadingUpload(false);
        } else if (ev.data.type === "error") {
          worker.removeEventListener("message", onMsg);
          setUploadError(ev.data.error);
          setLoadingUpload(false);
        }
      };
      worker.addEventListener("message", onMsg);
      worker.postMessage({
        id: reqId,
        type: "parse",
        jsonText,
        privacy,
        theme,
        durationSeconds: duration,
        title: title || "My Travel Timeline",
      });
    },
    [deleteSource, duration, privacy, theme, title]
  );

  const handleUploadFile = async (file) => {
    try {
      const text = await file.text();
      parseJsonInWorker(text, file.name);
    } catch (err) {
      setUploadError(err?.message || "Failed to read file locally.");
    }
  };

  const handleLoadSample = async (sampleId) => {
    setLoadingUpload(true);
    setUploadError(null);
    try {
      const resp = await fetch(`/samples/${sampleId}.json`);
      if (!resp.ok) throw new Error("Sample timeline file could not be loaded.");
      const text = await resp.text();
      parseJsonInWorker(text, `${sampleId}.json`);
    } catch (err) {
      setUploadError(err?.message || "Sample load failed.");
      setLoadingUpload(false);
    }
  };

  const availableYears = useMemo(() => {
    if (!timeline?.journeys) return [];
    const ys = new Set();
    for (const j of timeline.journeys) {
      const y = (j.date || j.start_time || "").slice(0, 4);
      if (/^\d{4}$/.test(y)) ys.add(y);
    }
    return Array.from(ys).sort().reverse();
  }, [timeline]);

  const filteredJourneys = useMemo(() => {
    if (!timeline?.journeys) return [];
    return timeline.journeys.filter((j) => {
      if (!matchesModeFilter(j, modeFilter)) return false;
      if (selectedYear !== "all") {
        const y = (j.date || j.start_time || "").slice(0, 4);
        if (y !== selectedYear) return false;
      }
      if (minTripKm > 0 && j.distance_km < minTripKm) return false;
      return true;
    });
  }, [timeline, modeFilter, selectedYear, minTripKm]);

  const selectedJourneys = useMemo(
    () => filteredJourneys.filter((j) => includedIds.has(j.id)),
    [filteredJourneys, includedIds]
  );

  // Recompute storyboard in background worker whenever filters/duration/theme change
  useEffect(() => {
    if (!timeline || !workerRef.current || selectedJourneys.length === 0 || job?.status === "Rendering") return;
    const worker = workerRef.current;
    const reqId = `rec_${Date.now()}`;
    const timer = setTimeout(() => {
      const onMsg = (ev) => {
        if (ev.data?.id !== reqId) return;
        worker.removeEventListener("message", onMsg);
        if (ev.data.type === "recompute_done") {
          setStoryboard(ev.data.storyboard);
        }
      };
      worker.addEventListener("message", onMsg);
      worker.postMessage({
        id: reqId,
        type: "recompute",
        timeline,
        privacy,
        dateStart: dateStart || null,
        dateEnd: dateEnd || null,
        includedIds: selectedJourneys.map((j) => j.id),
        theme,
        durationSeconds: duration,
        title: title || "My Travel Timeline",
      });
    }, 280);
    return () => clearTimeout(timer);
  }, [timeline, privacy, dateStart, dateEnd, selectedJourneys, theme, duration, title, job?.status]);

  const can4k =
    orientation === "portrait"
      ? Boolean(compatReport?.canAttempt4kPortrait)
      : Boolean(compatReport?.canAttempt4kLandscape);

  const handleGenerate = async (resolutionId = "hd_1080p") => {
    if (!storyboard || selectedJourneys.length === 0 || !compatReport) return;
    const controller = new AbortController();
    abortRef.current = controller;
    const spec = getResolutionSpec(resolutionId, orientation);
    setLastRenderLabel(`${spec.label} · ${spec.fps} FPS`);
    setScenesProgress([]);
    setJob((prev) => ({
      ...prev,
      status: "Rendering",
      progress: 0,
      current_frame: 0,
      total_frames: 0,
      stage_message: `Starting ${spec.label} client-side render…`,
      error: null,
    }));

    try {
      const result = await renderClientVideoMp4({
        storyboard,
        journeys: selectedJourneys,
        compatibility: compatReport,
        signal: controller.signal,
        config: {
          theme,
          duration_seconds: duration,
          orientation,
          resolution_id: resolutionId,
          music_track: musicTrack,
          date_start: dateStart || null,
          date_end: dateEnd || null,
          title: title || "My Travel Timeline",
          subtitle: null,
          included_journey_ids: selectedJourneys.map((j) => j.id),
          included_modes: modeFilter === "all" ? null : [modeFilter],
          privacy,
          fps: spec.fps,
          film_grain: filmGrain,
          motion_blur: motionBlur,
          map_layer: mapLayer,
        },
        onProgress: (ev) => {
          setScenesProgress(ev.scenes);
          setJob((prev) => ({
            ...prev,
            status: "Rendering",
            progress: ev.percent,
            current_frame: ev.currentFrame,
            total_frames: ev.totalFrames,
            fps_render: ev.fpsRender,
            eta_seconds: ev.etaSeconds,
            stage_message: ev.stage,
          }));
        },
      });

      const localId = `vid_${Date.now().toString(36)}`;
      const filename = `timeline_reel_${result.width}x${result.height}_${localId}.mp4`;
      await saveLocalVideo({
        id: localId,
        filename,
        createdAt: new Date().toISOString(),
        sizeBytes: result.sizeBytes,
        width: result.width,
        height: result.height,
        fps: result.fps,
        durationSeconds: result.durationSeconds,
        theme,
        orientation,
        blob: result.blob,
      });

      const nextUrl = URL.createObjectURL(result.blob);
      setPreviewBlobUrl((prev) => {
        revokeUrl(prev);
        return nextUrl;
      });
      await refreshVideos();

      setJob((prev) => ({
        ...prev,
        job_id: localId,
        status: "Completed",
        progress: 100,
        output_size_bytes: result.sizeBytes,
        stage_message: `Exported ${result.width}×${result.height} MP4 (${result.hasAudio ? "H.264 + AAC" : "H.264"}) locally.`,
      }));
    } catch (err) {
      if (err?.name === "AbortError") {
        setJob((prev) => ({
          ...prev,
          status: "Failed",
          error: "Render cancelled by user.",
          stage_message: "Cancelled.",
        }));
      } else {
        setJob((prev) => ({
          ...prev,
          status: "Failed",
          error: err?.message || "Video encoding failed on this device.",
          stage_message: "Failed — try 1080p or Preview draft.",
        }));
      }
    } finally {
      abortRef.current = null;
    }
  };

  const handleCancelRender = () => {
    abortRef.current?.abort();
  };

  const handleDeleteVideo = async (filename) => {
    const match = savedVideos.find((v) => v.filename === filename);
    if (match?.id) {
      await deleteLocalVideo(match.id);
      await refreshVideos();
    }
  };

  const handleClearAllData = async () => {
    const ok = window.confirm("Clear all imported Timeline data, cached map tiles, and local videos from this browser?");
    if (!ok) return;
    abortRef.current?.abort();
    await clearAllLocalData();
    setPreviewBlobUrl((prev) => {
      revokeUrl(prev);
      return null;
    });
    setJob(null);
    setTimeline(null);
    setStoryboard(null);
    setIncludedIds(new Set());
    setModeFilter("all");
    setSavedVideos([]);
    setScenesProgress([]);
    setUploadError(null);
  };

  const handleReset = () => {
    abortRef.current?.abort();
    setJob(null);
    setTimeline(null);
    setStoryboard(null);
    setIncludedIds(new Set());
    setModeFilter("all");
    setScenesProgress([]);
    setUploadError(null);
  };

  const toggleJourney = (id) => {
    setIncludedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const selectAll = () => {
    setIncludedIds((prev) => {
      const next = new Set(prev);
      filteredJourneys.forEach((j) => next.add(j.id));
      return next;
    });
  };

  const selectHighlights = () => {
    const hl = filteredJourneys.filter((j) => j.is_highlight).map((j) => j.id);
    const keepIds = hl.length ? hl : filteredJourneys.map((j) => j.id);
    setIncludedIds((prev) => {
      const next = new Set(prev);
      filteredJourneys.forEach((j) => next.delete(j.id));
      keepIds.forEach((id) => next.add(id));
      return next;
    });
  };

  const currentStep = !job ? 1 : job.status === "Completed" || job.status === "Rendering" ? 3 : 2;

  return (
    <div className="min-h-screen pb-14">
      {showSplash && <SplashScreen onDone={() => setShowSplash(false)} />}

      <Header
        backendOnline={Boolean(compatReport)}
        onReset={handleReset}
        hasJob={Boolean(job)}
        currentStep={currentStep}
        videoCount={savedVideos.length}
        onOpenVideos={() => {
          refreshVideos();
          setLibraryInitialFile(null);
          setLibraryOpen(true);
        }}
      />

      <main className="mx-auto max-w-7xl space-y-5 px-4 pt-6 sm:px-6">
        {!job ? (
          <div className="space-y-4">
            <UploadDropzone
              onUploadFile={handleUploadFile}
              onLoadSample={handleLoadSample}
              samples={[]}
              loading={loadingUpload}
              error={uploadError}
              deleteSource={deleteSource}
              setDeleteSource={setDeleteSource}
            />
            <ManualTripBuilder
              onCreateFromJson={parseJsonInWorker}
              loading={loadingUpload}
            />
          </div>
        ) : (
          <div className="space-y-5">
            <ImportSummary
              stats={timeline?.stats}
              filename={job.source_filename}
              sourceDeleted={job.source_deleted}
            />

            <ModeFilterBar
              journeys={timeline?.journeys || []}
              activeFilter={modeFilter}
              onSelectFilter={(nextMode) => setModeFilter(nextMode)}
            />

            <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
              <div className="space-y-4 lg:col-span-7">
                <div className="flex flex-wrap gap-1.5 rounded-2xl border border-white/[0.08] bg-panel/80 p-1.5 backdrop-blur">
                  {STUDIO_TABS.map((tab) => {
                    const active = activeTab === tab.id;
                    const badge =
                      tab.id === "journeys"
                        ? `${selectedJourneys.length}`
                        : tab.id === "modes"
                        ? `${timeline?.stats?.mode_statistics?.length || 0}`
                        : tab.id === "privacy" && privacy.mask_home_work
                        ? "ON"
                        : null;
                    return (
                      <button
                        key={tab.id}
                        onClick={() => setActiveTab(tab.id)}
                        className={`flex flex-1 items-center justify-center gap-2 rounded-xl px-3 py-2.5 text-xs font-bold transition ${
                          active
                            ? "bg-gradient-to-r from-cyan-400/20 to-violet-500/20 text-white shadow-sm ring-1 ring-cyan-400/40"
                            : "text-slate-400 hover:bg-white/[0.04] hover:text-slate-200"
                        }`}
                      >
                        <tab.icon className={`h-4 w-4 ${active ? "text-cyan-300" : ""}`} />
                        <span>{tab.label}</span>
                        {badge && (
                          <span
                            className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold ${
                              tab.id === "privacy"
                                ? "bg-emerald-500/20 text-emerald-300"
                                : "bg-cyan-500/20 text-cyan-300"
                            }`}
                          >
                            {badge}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>

                {activeTab === "style" && (
                  <div className="space-y-4">
                    <ThemeSelector
                      themes={CLIENT_THEMES}
                      selectedTheme={theme}
                      onSelect={(id) => {
                        setTheme(id);
                        const layer = {
                          dark_map: "dark",
                          satellite: "satellite",
                          minimal: "satellite",
                          memories: "terrain",
                        }[id];
                        if (layer) setMapLayer(layer);
                      }}
                    />

                    <div className="rounded-2xl border border-panelBorder bg-panel/70 p-5">
                      <div className="flex items-center gap-2">
                        <Sliders className="h-4 w-4 text-cyan-400" />
                        <h3 className="text-sm font-bold text-white">Reel Title, Duration & Effects</h3>
                      </div>

                      <div className="mt-4 space-y-4">
                        <div>
                          <label className="mb-1.5 block text-xs font-semibold text-slate-300">
                            Opening Title
                          </label>
                          <input
                            type="text"
                            value={title}
                            onChange={(e) => setTitle(e.target.value)}
                            placeholder="e.g., South India Roadtrip"
                            className="w-full rounded-xl border border-panelBorder bg-obsidian/80 px-3.5 py-2.5 text-sm text-white outline-none transition focus:border-cyan-400"
                          />
                        </div>

                        <div>
                          <label className="mb-1.5 block text-xs font-semibold text-slate-300">
                            Video Duration
                          </label>
                          <div className="grid grid-cols-3 gap-2">
                            {[30, 45, 60].map((sec) => (
                              <button
                                key={sec}
                                onClick={() => setDuration(sec)}
                                className={`rounded-xl border py-2.5 text-xs font-bold transition ${
                                  duration === sec
                                    ? "border-cyan-400 bg-cyan-500/15 text-cyan-300 ring-1 ring-cyan-400/30"
                                    : "border-panelBorder bg-obsidian/60 text-slate-400 hover:border-slate-500 hover:text-white"
                                }`}
                              >
                                {sec} sec
                              </button>
                            ))}
                          </div>
                        </div>

                        <div className="flex flex-wrap gap-3 pt-1">
                          <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-panelBorder/70 bg-obsidian/50 px-3.5 py-2 text-xs font-medium text-slate-200">
                            <input
                              type="checkbox"
                              checked={motionBlur}
                              onChange={(e) => setMotionBlur(e.target.checked)}
                              className="rounded border-slate-600 bg-slate-800 text-cyan-400"
                            />
                            Smooth zoom easing
                          </label>
                          <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-panelBorder/70 bg-obsidian/50 px-3.5 py-2 text-xs font-medium text-slate-200">
                            <input
                              type="checkbox"
                              checked={filmGrain}
                              onChange={(e) => setFilmGrain(e.target.checked)}
                              className="rounded border-slate-600 bg-slate-800 text-cyan-400"
                            />
                            Cinematic texture
                          </label>
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {activeTab === "modes" && (
                  <ModeAnalyticsPanel
                    modeStatistics={timeline?.stats?.mode_statistics || []}
                    activeFilter={modeFilter}
                    onSelectFilter={(m) => {
                      setModeFilter(m);
                      setActiveTab("journeys");
                    }}
                  />
                )}

                {activeTab === "journeys" && (
                  <div className="space-y-4">
                    <div className="rounded-2xl border border-panelBorder bg-panel/70 p-5">
                      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <Calendar className="h-4 w-4 text-cyan-400" />
                          <h3 className="text-sm font-bold text-white">Filter Year, Dates & Trip Distance</h3>
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setMinTripKm((v) => (v === 5 ? 0 : 5))}
                            className={`rounded-full border px-2.5 py-1 text-[10px] font-bold transition ${
                              minTripKm === 5
                                ? "border-emerald-400 bg-emerald-500/20 text-emerald-200"
                                : "border-white/10 bg-obsidian/70 text-slate-300 hover:border-emerald-400/50"
                            }`}
                          >
                            ≥ 5 km
                          </button>
                          <button
                            type="button"
                            onClick={() => setMinTripKm((v) => (v >= 40 ? 0 : 40))}
                            className={`rounded-full border px-2.5 py-1 text-[10px] font-bold transition ${
                              minTripKm >= 40
                                ? "border-cyan-400 bg-cyan-500/20 text-cyan-200"
                                : "border-white/10 bg-obsidian/70 text-slate-300 hover:border-cyan-400/50"
                            }`}
                          >
                            {minTripKm >= 40 ? "≥ 40 km ✓" : "≥ 40 km"}
                          </button>
                        </div>
                      </div>

                      {availableYears.length > 1 && (
                        <div className="mb-3 flex flex-wrap gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedYear("all");
                              setDateStart(timeline?.stats?.date_start || "");
                              setDateEnd(timeline?.stats?.date_end || "");
                            }}
                            className={`rounded-lg border px-2.5 py-1 text-[11px] font-bold transition ${
                              selectedYear === "all"
                                ? "border-cyan-400 bg-cyan-500/20 text-cyan-200"
                                : "border-white/10 bg-obsidian/60 text-slate-400 hover:text-white"
                            }`}
                          >
                            All Years
                          </button>
                          {availableYears.map((y) => (
                            <button
                              key={y}
                              type="button"
                              onClick={() => {
                                setSelectedYear(y);
                                setDateStart(`${y}-01-01`);
                                setDateEnd(`${y}-12-31`);
                              }}
                              className={`rounded-lg border px-2.5 py-1 text-[11px] font-bold transition ${
                                selectedYear === y
                                  ? "border-cyan-400 bg-cyan-500/20 text-cyan-200"
                                  : "border-white/10 bg-obsidian/60 text-slate-400 hover:text-white"
                              }`}
                            >
                              {y}
                            </button>
                          ))}
                        </div>
                      )}

                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <input
                          type="date"
                          value={dateStart}
                          onChange={(e) => setDateStart(e.target.value)}
                          className="w-full rounded-xl border border-panelBorder bg-obsidian/80 px-3 py-2 text-xs text-white outline-none focus:border-cyan-400"
                        />
                        <input
                          type="date"
                          value={dateEnd}
                          onChange={(e) => setDateEnd(e.target.value)}
                          className="w-full rounded-xl border border-panelBorder bg-obsidian/80 px-3 py-2 text-xs text-white outline-none focus:border-cyan-400"
                        />
                      </div>

                      <div className="mt-3 flex items-center gap-3 text-[11px]">
                        <span className="shrink-0 text-slate-400">Min trip distance:</span>
                        <input
                          type="range"
                          min="0"
                          max="100"
                          step="5"
                          value={minTripKm}
                          onChange={(e) => setMinTripKm(parseInt(e.target.value, 10))}
                          className="w-full accent-cyan-400"
                        />
                        <span className="w-12 shrink-0 text-right font-mono font-bold text-cyan-300">
                          {minTripKm} km
                        </span>
                      </div>
                    </div>

                    <JourneySelector
                      journeys={filteredJourneys}
                      includedIds={includedIds}
                      onToggle={toggleJourney}
                      onSelectAll={selectAll}
                      onSelectHighlights={selectHighlights}
                      activeModeLabel={modeFilter}
                    />
                  </div>
                )}

                {activeTab === "music" && (
                  <div className="rounded-2xl border border-panelBorder bg-panel/70 p-5">
                    <div className="flex items-center gap-2">
                      <Music className="h-4 w-4 text-violet-400" />
                      <h3 className="text-sm font-bold text-white">In-Browser AAC Soundtrack</h3>
                    </div>
                    <p className="mt-0.5 text-xs text-slate-400">
                      Synthesized locally with WebCodecs AAC + smooth fade-in & fade-out.
                    </p>
                    <div className="mt-4 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                      {CLIENT_MUSIC_TRACKS.map((tr) => (
                        <button
                          key={tr.id}
                          onClick={() => setMusicTrack(tr.id)}
                          className={`rounded-xl border p-4 text-left transition ${
                            musicTrack === tr.id
                              ? "border-violet-400 bg-violet-500/15 ring-1 ring-violet-400/30"
                              : "border-panelBorder bg-obsidian/55 hover:border-slate-500"
                          }`}
                        >
                          <div className="flex items-center justify-between">
                            <span className="text-xs font-bold text-white">{tr.name}</span>
                            <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-slate-300">
                              {tr.bpm} BPM
                            </span>
                          </div>
                          <p className="mt-1 text-[11px] text-slate-400">{tr.mood}</p>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {activeTab === "privacy" && (
                  <div className="space-y-3">
                    <PrivacyPanel privacy={privacy} onChange={setPrivacy} />
                    <button
                      onClick={handleClearAllData}
                      className="flex w-full items-center justify-center gap-2 rounded-xl border border-rose-500/35 bg-rose-500/10 py-2.5 text-xs font-bold text-rose-200 hover:bg-rose-500/20"
                    >
                      <Trash2 className="h-4 w-4" />
                      Clear All Local Timeline Data & Tile Cache
                    </button>
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/[0.07] bg-panel/60 px-4 py-3 text-xs text-slate-300">
                  <div className="flex flex-wrap items-center gap-2">
                    <Film className="h-4 w-4 text-cyan-400" />
                    <span className="font-semibold text-white">{duration}s</span>
                    <span className="text-slate-600">·</span>
                    <span className="capitalize text-cyan-300">{orientation}</span>
                    <span className="text-slate-600">·</span>
                    <span>{selectedJourneys.length} journeys selected</span>
                  </div>
                  <button
                    onClick={() => handleGenerate("preview_540p")}
                    disabled={selectedJourneys.length === 0 || job?.status === "Rendering"}
                    className="text-xs font-bold text-cyan-300 transition hover:text-cyan-200 disabled:opacity-40"
                  >
                    Quick Preview →
                  </button>
                </div>
              </div>

              <div className="space-y-4 lg:col-span-5">
                <div className="sticky top-20 space-y-4">
                  <RenderPanel
                    jobStatus={job}
                    onGenerate={(resId) => handleGenerate(resId || "hd_1080p")}
                    onGeneratePreview={() => handleGenerate("preview_540p")}
                    onCancel={handleCancelRender}
                    onClearAllData={handleClearAllData}
                    downloadUrl={previewBlobUrl}
                    previewUrl={previewBlobUrl}
                    disabled={selectedJourneys.length === 0 || !compatReport?.webCodecsAvailable}
                    lastRenderLabel={lastRenderLabel}
                    offlineOnly={privacy.offline_map_only}
                    orientation={orientation}
                    onOrientationChange={setOrientation}
                    can4k={can4k}
                    scenesProgress={scenesProgress}
                    mapSummaryLabel={
                      {
                        satellite: "Esri World Imagery + Labels",
                        roadmap: "Esri World Street Map",
                        terrain: "Esri World Topo",
                        dark: "Esri Dark Gray Canvas",
                        natural_earth: "Natural Earth (Offline)",
                      }[mapLayer] || "Esri / Natural Earth"
                    }
                  />

                  <div className="space-y-2.5">
                    <div className="flex gap-1.5 rounded-xl border border-white/[0.07] bg-panel/70 p-1">
                      <button
                        onClick={() => setRightTab("map")}
                        className={`flex flex-1 items-center justify-center gap-1.5 rounded-lg py-1.5 text-[11px] font-bold transition ${
                          rightTab === "map"
                            ? "bg-cyan-500/20 text-cyan-200"
                            : "text-slate-400 hover:text-white"
                        }`}
                      >
                        <MapIcon className="h-3.5 w-3.5" />
                        Route Map
                      </button>
                      <button
                        onClick={() => setRightTab("storyboard")}
                        className={`flex flex-1 items-center justify-center gap-1.5 rounded-lg py-1.5 text-[11px] font-bold transition ${
                          rightTab === "storyboard"
                            ? "bg-violet-500/20 text-violet-200"
                            : "text-slate-400 hover:text-white"
                        }`}
                      >
                        <Clapperboard className="h-3.5 w-3.5" />
                        Storyboard ({storyboard?.scenes?.length || 0})
                      </button>
                    </div>

                    {rightTab === "map" ? (
                      <InteractiveMapPreview
                        journeys={selectedJourneys}
                        theme={theme}
                        offlineOnly={privacy.offline_map_only}
                        mapLayer={mapLayer}
                        onMapLayerChange={setMapLayer}
                      />
                    ) : (
                      <StoryboardPreview storyboard={storyboard} />
                    )}
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}
      </main>

      <footer className="mx-auto mt-10 max-w-7xl px-4 sm:px-6">
        <div className="flex flex-col items-start justify-between gap-4 rounded-2xl border border-white/[0.07] bg-panel/60 px-5 py-4 backdrop-blur sm:flex-row sm:items-center">
          <div>
            <p className="text-xs font-bold text-white">
              Timeline Reel Studio{" "}
              <span className="font-medium text-slate-400">· Built by </span>
              <span className="bg-gradient-to-r from-cyan-300 to-violet-400 bg-clip-text text-transparent">
                Yashwanth CB
              </span>
            </p>
            <p className="mt-0.5 text-[11px] text-slate-400">
              100% browser-side processing · Zero location uploads · Ready for Cloudflare Pages
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <a
              href="https://www.instagram.com/yashu__b_raj/"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 rounded-xl border border-pink-500/30 bg-pink-500/10 px-3 py-1.5 font-semibold text-pink-200 transition hover:bg-pink-500/20"
            >
              <Instagram className="h-3.5 w-3.5 text-pink-400" />
              <span>@yashu__b_raj</span>
            </a>
            <a
              href="mailto:yashubraj11@gmail.com"
              className="inline-flex items-center gap-1.5 rounded-xl border border-cyan-500/30 bg-cyan-500/10 px-3 py-1.5 font-semibold text-cyan-200 transition hover:bg-cyan-500/20"
            >
              <Mail className="h-3.5 w-3.5 text-cyan-400" />
              <span>yashubraj11@gmail.com</span>
            </a>
            <a
              href="tel:+916361545296"
              className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-1.5 font-semibold text-emerald-200 transition hover:bg-emerald-500/20"
            >
              <Phone className="h-3.5 w-3.5 text-emerald-400" />
              <span>6361545296</span>
            </a>
          </div>
        </div>
      </footer>

      <VideoLibraryModal
        open={libraryOpen}
        onClose={() => setLibraryOpen(false)}
        videos={savedVideos}
        onRefresh={refreshVideos}
        onDelete={handleDeleteVideo}
        initialFilename={libraryInitialFile}
      />
    </div>
  );
}
