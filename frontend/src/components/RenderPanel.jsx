import React, { useMemo, useState } from "react";
import {
  Play,
  Download,
  Loader2,
  CheckCircle2,
  AlertCircle,
  Film,
  Eye,
  Maximize2,
  X,
  StopCircle,
  RotateCcw,
  Trash2,
} from "lucide-react";

function formatBytes(bytes) {
  if (!bytes) return "";
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export default function RenderPanel({
  jobStatus,
  onGenerate,
  onGeneratePreview,
  onCancel,
  onClearAllData,
  downloadUrl,
  previewUrl,
  disabled,
  lastRenderLabel,
  mapSummaryLabel,
  offlineOnly,
  orientation = "portrait",
  onOrientationChange,
  can4k = false,
  scenesProgress = [],
}) {
  const [modalOpen, setModalOpen] = useState(false);

  const status = jobStatus?.status;
  const isRendering = status === "Rendering";
  const isCompleted = status === "Completed" && Boolean(previewUrl);
  const isFailed = status === "Failed";
  const pct = Math.max(0, Math.min(100, jobStatus?.progress || 0));

  const stableVideoSrc = useMemo(() => previewUrl || null, [previewUrl]);

  const portrait = orientation === "portrait";
  const hdLabel = portrait ? "1080×1920" : "1920×1080";
  const uhdLabel = portrait ? "2160×3840" : "3840×2160";
  const prevLabel = portrait ? "540×960" : "960×540";

  return (
    <>
      <div className="rounded-2xl border border-panelBorder bg-panel/80 p-5 shadow-2xl shadow-black/40 backdrop-blur">
        <div className="mb-3 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Film className="h-4 w-4 text-cyan-400" />
            <h3 className="text-sm font-bold text-white">Local Browser Export (WebCodecs)</h3>
          </div>
          {status && (
            <span
              className={`rounded-full border px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider ${
                isCompleted
                  ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                  : isRendering
                  ? "border-cyan-500/30 bg-cyan-500/10 text-cyan-300"
                  : isFailed
                  ? "border-rose-500/30 bg-rose-500/10 text-rose-300"
                  : "border-slate-600/50 bg-slate-800/70 text-slate-300"
              }`}
            >
              {status}
            </span>
          )}
        </div>

        {/* Orientation Selector */}
        {onOrientationChange && (
          <div className="mb-3 grid grid-cols-2 gap-1.5 rounded-xl border border-white/[0.07] bg-obsidian/70 p-1">
            <button
              onClick={() => onOrientationChange("portrait")}
              disabled={isRendering}
              className={`rounded-lg py-1.5 text-[11px] font-bold transition ${
                portrait ? "bg-cyan-500/20 text-cyan-200 ring-1 ring-cyan-400/35" : "text-slate-400 hover:text-white"
              }`}
            >
              Portrait 9:16
            </button>
            <button
              onClick={() => onOrientationChange("landscape")}
              disabled={isRendering}
              className={`rounded-lg py-1.5 text-[11px] font-bold transition ${
                !portrait ? "bg-violet-500/20 text-violet-200 ring-1 ring-violet-400/35" : "text-slate-400 hover:text-white"
              }`}
            >
              Landscape 16:9
            </button>
          </div>
        )}

        {/* Active Map View Indicator */}
        <div
          className={`mb-3 flex items-center justify-between rounded-xl border px-3 py-2 text-[11px] ${
            offlineOnly
              ? "border-amber-500/30 bg-amber-500/10 text-amber-200"
              : "border-white/[0.07] bg-obsidian/60 text-slate-300"
          }`}
        >
          <span className="font-medium">Tile Source:</span>
          <span className="font-bold text-white">
            {offlineOnly ? "Offline Procedural" : mapSummaryLabel}
          </span>
        </div>

        {/* Action Buttons: Low-Res Preview, 1080p HD (Always), 4K UHD (Only when capable!) */}
        <div className="space-y-2">
          <button
            onClick={onGeneratePreview}
            disabled={disabled || isRendering}
            className="flex w-full items-center justify-center gap-2 rounded-xl border border-cyan-400/40 bg-cyan-500/15 px-4 py-2.5 text-xs font-bold text-cyan-200 transition hover:bg-cyan-500/25 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Eye className="h-4 w-4" />
            Fast Preview Draft ({prevLabel})
          </button>

          <button
            onClick={() => onGenerate("hd_1080p")}
            disabled={disabled || isRendering}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-cyan-400 via-sky-400 to-violet-500 px-4 py-3 text-xs font-extrabold text-slate-950 shadow-lg shadow-cyan-500/20 transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {isRendering ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                Encoding in Browser… {pct.toFixed(0)}%
              </>
            ) : (
              <>
                <Play className="h-4 w-4 fill-slate-950" />
                Export Full HD MP4 ({hdLabel})
              </>
            )}
          </button>

          {can4k && (
            <button
              onClick={() => onGenerate("uhd_4k")}
              disabled={disabled || isRendering}
              className="flex w-full items-center justify-center gap-2 rounded-xl border border-violet-400/50 bg-violet-500/20 px-4 py-2.5 text-xs font-extrabold text-violet-100 transition hover:bg-violet-500/30 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Play className="h-3.5 w-3.5 fill-violet-100" />
              Export 4K UHD MP4 ({uhdLabel})
            </button>
          )}

          {isRendering && onCancel && (
            <button
              onClick={onCancel}
              className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-rose-500/40 bg-rose-500/15 px-4 py-2 text-xs font-bold text-rose-200 transition hover:bg-rose-500/25"
            >
              <StopCircle className="h-3.5 w-3.5" />
              Cancel Render
            </button>
          )}
        </div>

        {/* Real Frame Progress Bar & Per-Scene Status */}
        {(isRendering || scenesProgress.length > 0) && !isCompleted && (
          <div className="mt-4 space-y-2.5 rounded-xl border border-cyan-500/25 bg-obsidian/70 p-3.5">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-cyan-300">{pct.toFixed(1)}%</span>
              <span className="font-mono text-[11px] text-slate-400">
                {jobStatus?.total_frames > 0
                  ? `${jobStatus.current_frame} / ${jobStatus.total_frames} frames`
                  : "Preparing…"}
              </span>
            </div>
            <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-800">
              <div
                className="h-full rounded-full bg-gradient-to-r from-cyan-400 to-violet-500 transition-all duration-200"
                style={{ width: `${pct}%` }}
              />
            </div>
            <p className="text-[11px] text-slate-300">{jobStatus?.stage_message}</p>
            {jobStatus?.fps_render > 0 && (
              <p className="font-mono text-[10px] text-slate-500">
                {jobStatus.fps_render} fps · ETA ~{jobStatus.eta_seconds ?? "?"}s
              </p>
            )}

            {scenesProgress.length > 0 && (
              <div className="max-h-28 space-y-1 overflow-y-auto border-t border-white/[0.06] pt-2">
                {scenesProgress.map((sc) => (
                  <div key={sc.sceneId} className="flex items-center justify-between text-[10px]">
                    <span className="truncate text-slate-300">
                      Scene {sc.index}: {sc.title}
                    </span>
                    <span
                      className={`font-mono font-bold ${
                        sc.status === "completed"
                          ? "text-emerald-300"
                          : sc.status === "rendering"
                          ? "text-cyan-300"
                          : sc.status === "failed"
                          ? "text-rose-300"
                          : "text-slate-500"
                      }`}
                    >
                      {sc.status === "completed"
                        ? "Done"
                        : sc.status === "rendering"
                        ? `${sc.framesDone}/${sc.framesTotal}`
                        : sc.status}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Error & Retry */}
        {isFailed && (
          <div className="mt-4 space-y-2 rounded-xl border border-rose-500/35 bg-rose-500/10 p-3 text-xs text-rose-200">
            <div className="flex items-start gap-2">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <div>
                <p className="font-bold">Render Stopped / Failed</p>
                <p className="mt-0.5 text-[11px] text-rose-300/90">{jobStatus?.error || jobStatus?.stage_message}</p>
              </div>
            </div>
            <button
              onClick={() => onGenerate("hd_1080p")}
              className="inline-flex items-center gap-1.5 rounded-lg border border-rose-400/40 bg-rose-500/20 px-3 py-1.5 text-[11px] font-bold text-white hover:bg-rose-500/30"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Retry at 1080p Fallback
            </button>
          </div>
        )}

        {/* Completed Preview Player & MP4 Download */}
        {isCompleted && stableVideoSrc && (
          <div className="mt-4 space-y-3">
            <div className="flex items-center justify-between text-xs text-emerald-300">
              <span className="inline-flex items-center gap-1.5 font-semibold">
                <CheckCircle2 className="h-4 w-4" />
                {lastRenderLabel || "Ready to preview"}
              </span>
              <span className="font-mono text-[11px] text-slate-400">
                {formatBytes(jobStatus?.output_size_bytes)}
              </span>
            </div>

            <div className="group relative overflow-hidden rounded-xl border border-white/10 bg-black">
              <video
                key={stableVideoSrc}
                src={stableVideoSrc}
                controls
                playsInline
                preload="auto"
                className={`mx-auto w-full bg-black ${portrait ? "aspect-[9/16] max-h-[420px]" : "aspect-video"}`}
              />
              <button
                onClick={() => setModalOpen(true)}
                className="absolute right-2.5 top-2.5 rounded-lg bg-black/70 p-1.5 text-white opacity-80 transition hover:bg-cyan-500 hover:text-slate-950"
                title="Expand preview"
              >
                <Maximize2 className="h-3.5 w-3.5" />
              </button>
            </div>

            <a
              href={downloadUrl}
              download={`timeline_reel_${jobStatus?.job_id || "export"}.mp4`}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-400 px-4 py-3 text-xs font-extrabold text-slate-950 transition hover:bg-emerald-300"
            >
              <Download className="h-4 w-4" />
              Download MP4 ({formatBytes(jobStatus?.output_size_bytes)})
            </a>
          </div>
        )}

        {onClearAllData && (
          <button
            onClick={onClearAllData}
            disabled={isRendering}
            className="mt-3 flex w-full items-center justify-center gap-1.5 rounded-lg border border-white/[0.08] bg-obsidian/50 py-1.5 text-[11px] font-semibold text-slate-400 transition hover:border-rose-400/40 hover:text-rose-200 disabled:opacity-40"
          >
            <Trash2 className="h-3 w-3" />
            Clear All Imported Local Data
          </button>
        )}
      </div>

      {modalOpen && stableVideoSrc && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/90 p-4 backdrop-blur-md"
          onClick={() => setModalOpen(false)}
        >
          <div className="relative max-h-[92vh] w-full max-w-3xl overflow-hidden rounded-2xl border border-panelBorder bg-obsidian p-3" onClick={(e) => e.stopPropagation()}>
            <button
              onClick={() => setModalOpen(false)}
              className="absolute right-4 top-4 z-10 rounded-full bg-black/75 p-2 text-white hover:bg-cyan-400 hover:text-slate-950"
            >
              <X className="h-4 w-4" />
            </button>
            <video src={stableVideoSrc} controls autoPlay playsInline className="mx-auto max-h-[82vh] w-full rounded-xl bg-black" />
          </div>
        </div>
      )}
    </>
  );
}
