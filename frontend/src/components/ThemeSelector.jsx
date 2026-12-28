import React from "react";
import { Check } from "lucide-react";

const THEME_IMAGES = {
  dark_map: { src: "/themes/dark_map.jpg", badge: "NEON" },
  satellite: { src: "/themes/satellite.jpg", badge: "ORBIT" },
  minimal: { src: "/themes/satellite.jpg", badge: "MODE ICONS" },
  memories: { src: "/themes/memories.jpg", badge: "ATLAS" },
};

export default function ThemeSelector({ themes, selectedTheme, onSelect }) {
  return (
    <div className="rounded-2xl border border-panelBorder bg-panel/70 p-5">
      <h3 className="text-sm font-bold text-white">Cinematic Theme</h3>
      <p className="mt-0.5 text-xs text-slate-400">
        Choose the visual mood, map palette, pin style, and route animation.
      </p>

      <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
        {themes.map((t) => {
          const active = t.id === selectedTheme;
          const imgInfo = THEME_IMAGES[t.id] || THEME_IMAGES.dark_map;
          return (
            <button
              key={t.id}
              onClick={() => onSelect(t.id)}
              className={`group relative overflow-hidden rounded-xl border p-2.5 text-left transition-all ${
                active
                  ? "border-cyan-400 bg-cyan-500/5 ring-2 ring-cyan-400/30"
                  : "border-panelBorder bg-obsidian/40 hover:border-slate-500 hover:bg-obsidian/70"
              }`}
            >
              <div className="relative mb-2.5 aspect-[16/9] w-full overflow-hidden rounded-lg bg-slate-900">
                <img
                  src={imgInfo.src}
                  alt={t.label}
                  className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                />
                <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/55 via-transparent to-transparent" />
                <span className="absolute bottom-2 left-2 rounded-md border border-white/20 bg-black/65 px-1.5 py-0.5 text-[9px] font-bold tracking-wider text-white backdrop-blur-sm">
                  {imgInfo.badge}
                </span>
                {active && (
                  <span className="absolute right-2 top-2 flex h-6 w-6 items-center justify-center rounded-full bg-cyan-400 text-slate-950 shadow-lg">
                    <Check className="h-3.5 w-3.5" strokeWidth={3} />
                  </span>
                )}
              </div>

              <div className="px-1 pb-1">
                <p className="text-xs font-bold text-white">{t.label}</p>
                <p className="mt-0.5 line-clamp-2 text-[11px] leading-relaxed text-slate-400">
                  {t.description}
                </p>
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}
