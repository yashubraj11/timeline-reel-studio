import React from "react";
import { Clapperboard, Clock } from "lucide-react";

export default function StoryboardPreview({ storyboard }) {
  if (!storyboard?.scenes?.length) return null;

  return (
    <div className="rounded-2xl border border-panelBorder bg-panel/70 p-5">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Clapperboard className="h-4 w-4 text-violet-400" />
          <h3 className="text-sm font-bold text-white">Auto-Generated Storyboard</h3>
        </div>
        <span className="inline-flex items-center gap-1 rounded-full border border-violet-500/30 bg-violet-500/10 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-violet-300">
          <Clock className="h-3 w-3" />
          {storyboard.total_duration_seconds.toFixed(1)}s · {storyboard.scenes.length} scenes
        </span>
      </div>

      <div className="mt-3.5 space-y-2">
        {storyboard.scenes.map((scene) => (
          <div
            key={scene.id}
            className="flex items-start gap-3 rounded-xl border border-panelBorder/70 bg-obsidian/55 p-3"
          >
            <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-cyan-500/20 to-violet-500/20 font-mono text-xs font-bold text-cyan-300">
              {String(scene.index).padStart(2, "0")}
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2">
                <p className="truncate text-xs font-bold text-white">{scene.title}</p>
                <span className="shrink-0 font-mono text-[10px] text-slate-400">
                  {scene.duration_seconds.toFixed(1)}s
                </span>
              </div>
              <p className="truncate text-[11px] text-slate-400">{scene.subtitle}</p>
              {scene.stats_chips?.length > 0 && (
                <div className="mt-1.5 flex flex-wrap gap-1">
                  {scene.stats_chips.map((chip) => (
                    <span
                      key={chip}
                      className="rounded bg-slate-800/80 px-1.5 py-0.5 text-[10px] font-medium text-slate-300"
                    >
                      {chip}
                    </span>
                  ))}
                </div>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
