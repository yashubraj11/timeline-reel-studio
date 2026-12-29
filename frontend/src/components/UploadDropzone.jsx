import React, { useRef, useState } from "react";
import {
  UploadCloud,
  FileJson,
  Sparkles,
  AlertCircle,
  Shield,
  Palette,
  Music,
  Eye,
  Film,
  ArrowRight,
  ExternalLink,
  Copy,
  Check,
} from "lucide-react";

const FEATURE_PILLS = [
  { icon: Palette, label: "4 Cinematic Themes", color: "text-emerald-300 border-emerald-500/25 bg-emerald-500/10" },
  { icon: Eye, label: "Fast Draft Preview", color: "text-cyan-300 border-cyan-500/25 bg-cyan-500/10" },
  { icon: Music, label: "Built-in Soundtracks", color: "text-violet-300 border-violet-500/25 bg-violet-500/10" },
  { icon: Film, label: "Real 1080×1920 MP4", color: "text-amber-300 border-amber-500/25 bg-amber-500/10" },
];

export default function UploadDropzone({
  onUploadFile,
  onLoadSample,
  samples,
  loading,
  error,
  deleteSource,
  setDeleteSource,
}) {
  const inputRef = useRef(null);
  const [dragging, setDragging] = useState(false);
  const [copied, setCopied] = useState(false);
  const isInAppBrowser =
    typeof navigator !== "undefined" && /Instagram|FBAN|FBAV/i.test(navigator.userAgent || "");

  const handleCopyLink = (e) => {
    e.stopPropagation();
    const url = typeof window !== "undefined" ? window.location.href : "https://timeline-reel-studio.yashubraj11.workers.dev";
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(url).then(() => {
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
      }).catch(() => {});
    }
  };

  const handleFiles = (files) => {
    const file = files?.[0];
    if (!file) return;
    onUploadFile(file);
  };

  return (
    <div className="mx-auto max-w-4xl space-y-6 py-6 sm:py-10">
      {/* Hero Headline */}
      <div className="text-center">
        <div className="mb-4 inline-flex items-center gap-2 rounded-full border border-cyan-400/30 bg-cyan-500/10 px-4 py-1 text-xs font-semibold text-cyan-200 shadow-inner">
          <Sparkles className="h-3.5 w-3.5 text-cyan-300" />
          Privacy-First Travel Reel Generator
        </div>
        <h2 className="text-3xl font-extrabold tracking-tight text-white sm:text-5xl">
          Turn Your Map Timeline Into a{" "}
          <span className="bg-gradient-to-r from-cyan-300 via-sky-300 to-violet-400 bg-clip-text text-transparent">
            Cinematic Reel
          </span>
        </h2>
        <p className="mx-auto mt-3 max-w-2xl text-sm leading-relaxed text-slate-400 sm:text-base">
          Drop your exported Google Maps Timeline JSON to auto-detect journeys, mask sensitive places, pick a cinematic style, preview the video, and download a ready-to-post vertical MP4.
        </p>

        {/* Feature Highlights */}
        <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
          {FEATURE_PILLS.map((f) => (
            <span
              key={f.label}
              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-semibold ${f.color}`}
            >
              <f.icon className="h-3.5 w-3.5" />
              {f.label}
            </span>
          ))}
        </div>
      </div>

      {/* Main Upload Card */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          handleFiles(e.dataTransfer.files);
        }}
        onClick={() => !loading && inputRef.current?.click()}
        className={`group relative cursor-pointer overflow-hidden rounded-3xl border-2 border-dashed p-10 text-center transition-all duration-300 sm:p-14 ${
          dragging
            ? "scale-[1.01] border-cyan-400 bg-cyan-500/10 shadow-2xl shadow-cyan-500/25"
            : "border-white/15 bg-panel/70 hover:border-cyan-400/60 hover:bg-panel/95 hover:shadow-2xl hover:shadow-cyan-500/10"
        } ${loading ? "pointer-events-none opacity-75" : ""}`}
      >
        <div className="pointer-events-none absolute -left-24 -top-24 h-64 w-64 rounded-full bg-cyan-500/10 blur-3xl transition group-hover:bg-cyan-400/20" />
        <div className="pointer-events-none absolute -bottom-24 -right-24 h-64 w-64 rounded-full bg-violet-500/10 blur-3xl transition group-hover:bg-violet-400/20" />

        <input
          ref={inputRef}
          type="file"
          accept=".json,application/json"
          className="hidden"
          onChange={(e) => handleFiles(e.target.files)}
        />

        <div className="relative mx-auto mb-5 flex h-16 w-16 items-center justify-center rounded-2xl bg-gradient-to-br from-cyan-400/25 to-violet-500/25 ring-1 ring-cyan-300/40 shadow-lg shadow-cyan-500/15 transition group-hover:scale-110">
          {loading ? (
            <div className="h-7 w-7 animate-spin rounded-full border-2 border-cyan-300 border-t-transparent" />
          ) : (
            <UploadCloud className="h-8 w-8 text-cyan-300" />
          )}
        </div>

        <h3 className="relative text-lg font-extrabold text-white sm:text-xl">
          {loading ? "Validating & parsing your Timeline…" : "Drop your Google Maps Timeline JSON here"}
        </h3>
        <p className="relative mt-2 text-xs text-slate-400 sm:text-sm">
          or <span className="font-semibold text-cyan-300 underline underline-offset-4">browse files</span> · Supports{" "}
          <span className="font-mono text-xs text-slate-200">semanticSegments</span>,{" "}
          <span className="font-mono text-xs text-slate-200">timelineObjects</span>,{" "}
          <span className="font-mono text-xs text-slate-200">rawSignals</span> &{" "}
          <span className="font-mono text-xs text-slate-200">locations</span>
        </p>

        <div
          onClick={(e) => e.stopPropagation()}
          className="relative mt-6 inline-flex items-center gap-2 rounded-full border border-white/10 bg-obsidian/80 px-4 py-1.5 text-xs text-slate-300"
        >
          <Shield className="h-3.5 w-3.5 text-emerald-400" />
          <label className="flex cursor-pointer items-center gap-2">
            <input
              type="checkbox"
              checked={deleteSource}
              onChange={(e) => setDeleteSource(e.target.checked)}
              className="rounded border-slate-600 bg-slate-800 text-cyan-400 focus:ring-cyan-400"
            />
            Auto-delete uploaded source JSON after processing
          </label>
        </div>

        <div
          onClick={(e) => e.stopPropagation()}
          className={`relative mx-auto mt-4 flex max-w-xl flex-wrap items-center justify-center gap-2 rounded-2xl border px-4 py-2.5 text-[11px] sm:text-xs ${
            isInAppBrowser
              ? "border-amber-400/50 bg-amber-500/15 text-amber-100"
              : "border-cyan-400/25 bg-cyan-500/10 text-cyan-100"
          }`}
        >
          <ExternalLink className={`h-3.5 w-3.5 shrink-0 ${isInAppBrowser ? "text-amber-300" : "text-cyan-300"}`} />
          <span>
            {isInAppBrowser ? (
              <><strong>Instagram Browser detected:</strong> tap <strong>⋮ → Open in Chrome</strong> to upload your JSON & export videos.</>
            ) : (
              <>Best in <strong>Chrome</strong> (or Safari). Opened from Instagram? Tap <strong>⋮ → Open in Chrome</strong> to upload files.</>
            )}
          </span>
          <button
            type="button"
            onClick={handleCopyLink}
            className="inline-flex items-center gap-1 rounded-full border border-white/20 bg-black/30 px-2.5 py-0.5 text-[10px] font-bold text-white transition hover:bg-black/50"
          >
            {copied ? <Check className="h-3 w-3 text-emerald-300" /> : <Copy className="h-3 w-3" />}
            {copied ? "Copied!" : "Copy link"}
          </button>
        </div>
      </div>

      {error && (
        <div className="flex items-start gap-3 rounded-2xl border border-rose-500/30 bg-rose-500/10 p-4 text-sm text-rose-200">
          <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-rose-400" />
          <div>
            <p className="font-semibold">Import validation failed</p>
            <p className="mt-0.5 text-xs text-rose-300/90">{error}</p>
          </div>
        </div>
      )}

      {/* Simple 3-step guide for first-time users */}
      <div className="grid gap-3 sm:grid-cols-3">
        {[
          { step: "1", title: "Upload Timeline JSON", desc: "Export from Google Maps Timeline on your phone & drop the file above." },
          { step: "2", title: "Pick Theme & Style", desc: "Choose Dark, Satellite, Mode Icons or Memories — trim private ends if you like." },
          { step: "3", title: "Preview & Download", desc: "Generate a real vertical MP4 right in your browser. Zero uploads, 100% private." },
        ].map((item) => (
          <div
            key={item.step}
            className="flex items-start gap-3 rounded-2xl border border-white/[0.07] bg-panel/60 p-4 backdrop-blur"
          >
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-cyan-400/25 to-violet-500/25 text-xs font-extrabold text-cyan-200 ring-1 ring-cyan-400/30">
              {item.step}
            </span>
            <div>
              <p className="text-xs font-bold text-white">{item.title}</p>
              <p className="mt-0.5 text-[11px] leading-relaxed text-slate-400">{item.desc}</p>
            </div>
          </div>
        ))}
      </div>

      {/* Sample Timeline Quick Starts */}
      {samples.length > 0 && (
        <div className="rounded-2xl border border-white/[0.08] bg-panel/60 p-5 backdrop-blur">
          <div className="mb-3.5 flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-slate-300">
              Try Instantly With Sample Data
            </span>
            <span className="text-[11px] text-slate-500">One-click live demo</span>
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            {samples.map((s) => (
              <button
                key={s.id}
                disabled={loading}
                onClick={() => onLoadSample(s.id)}
                className="group flex items-center justify-between gap-2 rounded-xl border border-white/[0.07] bg-obsidian/70 p-3.5 text-left transition hover:-translate-y-0.5 hover:border-cyan-400/50 hover:bg-obsidian disabled:opacity-50"
              >
                <div className="flex min-w-0 items-center gap-3">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-cyan-500/20 to-violet-500/20 text-cyan-300 ring-1 ring-cyan-400/20">
                    <FileJson className="h-5 w-5" />
                  </div>
                  <div className="min-w-0">
                    <p className="truncate text-xs font-bold text-white">{s.label}</p>
                    <p className="text-[11px] text-slate-400">{s.size_kb} KB · JSON</p>
                  </div>
                </div>
                <ArrowRight className="h-4 w-4 shrink-0 text-slate-500 transition group-hover:translate-x-0.5 group-hover:text-cyan-300" />
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
