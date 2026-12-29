import React from "react";
import { ShieldCheck, Activity, RotateCcw, Upload, Palette, PlayCircle, Instagram } from "lucide-react";

const STEPS = [
  { id: 1, label: "Import", icon: Upload },
  { id: 2, label: "Customize", icon: Palette },
  { id: 3, label: "Preview & Export", icon: PlayCircle },
];

export default function Header({
  backendOnline,
  onReset,
  hasJob,
  currentStep = 1,
  videoCount = 0,
  onOpenVideos,
}) {
  return (
    <header className="sticky top-0 z-40 border-b border-white/[0.06] bg-obsidian/85 backdrop-blur-2xl">
      <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
        {/* Brand + Creator Identity */}
        <div className="flex items-center gap-3 text-left">
          <button
            onClick={hasJob ? onReset : undefined}
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-cyan-400 via-sky-400 to-violet-500 p-[2px] shadow-lg shadow-cyan-500/25 transition hover:scale-[1.03]"
            title={hasJob ? "Return to Import" : "Timeline Reel Studio · Yashu"}
          >
            <img
              src="/yashu-icon.svg"
              alt="Yashu"
              className="h-full w-full rounded-[10px] object-cover"
            />
          </button>
          <div>
            <button onClick={hasJob ? onReset : undefined} className="text-left">
              <h1 className="text-base font-extrabold tracking-tight text-white sm:text-lg">
                Timeline Reel{" "}
                <span className="bg-gradient-to-r from-cyan-300 to-violet-400 bg-clip-text text-transparent">
                  Studio
                </span>
              </h1>
            </button>
            <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-medium text-slate-400">
              <span className="hidden sm:inline">by <strong className="font-semibold text-slate-200">Yashwanth CB</strong></span>
              <span className="hidden text-slate-600 sm:inline">·</span>
              <a
                href="https://www.instagram.com/yashu__b_raj/"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 font-semibold text-cyan-300 transition hover:text-cyan-200"
              >
                <Instagram className="h-3 w-3 text-pink-400" />
                <span>@yashu__b_raj</span>
              </a>
            </div>
          </div>
        </div>

        {/* Live 3-Step Workflow Pill */}
        <div className="hidden items-center gap-1 rounded-full border border-white/[0.08] bg-panel/80 p-1 md:flex">
          {STEPS.map((s) => {
            const done = currentStep > s.id;
            const active = currentStep === s.id;
            return (
              <div
                key={s.id}
                className={`flex items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-semibold transition ${
                  active
                    ? "bg-gradient-to-r from-cyan-500/25 to-violet-500/25 text-white ring-1 ring-cyan-400/40"
                    : done
                    ? "text-emerald-300"
                    : "text-slate-500"
                }`}
              >
                <s.icon className="h-3.5 w-3.5" />
                <span>{s.label}</span>
              </div>
            );
          })}
        </div>

        {/* Status & Actions */}
        <div className="flex items-center gap-2">
          {onOpenVideos && (
            <button
              onClick={onOpenVideos}
              className="flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border border-violet-400/35 bg-violet-500/15 px-3 py-1 text-[11px] font-bold text-violet-200 transition hover:bg-violet-500/25"
            >
              <PlayCircle className="h-3.5 w-3.5 shrink-0 text-violet-300" />
              <span className="hidden xs:inline sm:inline">My Videos</span>
              {videoCount > 0 && (
                <span className="rounded-full bg-violet-400/25 px-1.5 text-[10px] text-white">
                  {videoCount}
                </span>
              )}
            </button>
          )}

          <span className="hidden items-center gap-1.5 rounded-full border border-emerald-500/25 bg-emerald-500/10 px-3 py-1 text-[11px] font-semibold text-emerald-300 lg:flex">
            <ShieldCheck className="h-3.5 w-3.5" />
            Local Privacy
          </span>

          <span
            className={`flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold ${
              backendOnline
                ? "border-cyan-500/30 bg-cyan-500/10 text-cyan-300"
                : "border-rose-500/30 bg-rose-500/10 text-rose-300"
            }`}
          >
            <Activity className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">{backendOnline ? "Local Ready" : "Offline"}</span>
          </span>

          {hasJob && (
            <button
              onClick={onReset}
              className="flex items-center gap-1.5 rounded-lg border border-white/10 bg-panel px-3 py-1.5 text-xs font-semibold text-slate-200 transition hover:border-cyan-400/50 hover:text-white"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">New Import</span>
            </button>
          )}
        </div>
      </div>
    </header>
  );
}
