import React, { useEffect, useState } from "react";
import { Instagram, Sparkles } from "lucide-react";

export default function SplashScreen({ onDone }) {
  const [closing, setClosing] = useState(false);

  useEffect(() => {
    const fadeTimer = setTimeout(() => setClosing(true), 1050);
    const doneTimer = setTimeout(() => onDone && onDone(), 1450);
    return () => {
      clearTimeout(fadeTimer);
      clearTimeout(doneTimer);
    };
  }, [onDone]);

  const dismissNow = () => {
    if (closing) return;
    setClosing(true);
    setTimeout(() => onDone && onDone(), 280);
  };

  return (
    <div
      onClick={dismissNow}
      role="dialog"
      aria-label="Timeline Reel Studio Welcome"
      className={`fixed inset-0 z-50 flex cursor-pointer flex-col items-center justify-center overflow-hidden bg-obsidian px-6 will-change-[transform,opacity] transition-[transform,opacity] duration-500 ease-out ${
        closing ? "pointer-events-none scale-110 opacity-0" : "scale-100 opacity-100"
      }`}
    >
      {/* Ambient cinematic glow */}
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_50%_40%,rgba(34,211,238,0.18),transparent_55%),radial-gradient(circle_at_60%_65%,rgba(139,92,246,0.16),transparent_55%)]" />

      <div className="relative flex flex-col items-center text-center animate-splash-rise">
        <div className="mb-5 flex h-24 w-24 items-center justify-center overflow-hidden rounded-3xl shadow-[0_0_50px_rgba(34,211,238,0.4)]">
          <img src="/yashu-icon.svg" alt="Yashu" className="h-full w-full object-cover" />
        </div>

        <h1 className="text-3xl font-black tracking-tight text-white sm:text-5xl">
          Timeline Reel{" "}
          <span className="bg-gradient-to-r from-cyan-300 via-sky-300 to-violet-400 bg-clip-text text-transparent">
            Studio
          </span>
        </h1>

        {/* Kinetic zoom-in Yashu signature reveal */}
        <div className="mt-3 overflow-visible">
          <span className="animate-yashu-zoom-in bg-gradient-to-r from-cyan-200 via-white to-violet-300 bg-clip-text text-lg font-black uppercase tracking-wider text-transparent sm:text-2xl">
            by Yashu
          </span>
        </div>

        <div className="mt-3 inline-flex flex-wrap items-center justify-center gap-2 rounded-full border border-white/15 bg-panel/80 px-4 py-1.5 shadow-xl backdrop-blur">
          <Sparkles className="h-3.5 w-3.5 text-cyan-400" />
          <span className="text-xs font-semibold tracking-wide text-slate-200">
            Yashwanth CB
          </span>
          <span className="text-slate-600">·</span>
          <span className="inline-flex items-center gap-1 text-xs font-semibold text-pink-300">
            <Instagram className="h-3.5 w-3.5 text-pink-400" />
            @yashu__b_raj
          </span>
        </div>

        {/* Sleek sweep progress line */}
        <div className="mt-7 h-1 w-48 overflow-hidden rounded-full bg-slate-800/90">
          <div className="h-full rounded-full bg-gradient-to-r from-cyan-400 via-sky-400 to-violet-400 animate-splash-bar" />
        </div>

        <p className="mt-3 text-[11px] font-medium tracking-wider text-slate-500">
          Turning your Google Maps timeline into cinema · Tap anywhere to enter
        </p>
      </div>
    </div>
  );
}
