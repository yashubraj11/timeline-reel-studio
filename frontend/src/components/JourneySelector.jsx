import React from "react";
import { Star, ArrowRight, Shield } from "lucide-react";
import { ModeIcon, formatMinutes } from "./ModeAnalyticsPanel.jsx";

const MODE_BADGE = {
  FLYING: "Flight",
  POSSIBLE_FLIGHT: "Flight (Est.)",
  IN_PASSENGER_VEHICLE: "Passenger Vehicle",
  IN_CAR: "Car",
  DRIVING: "Driving",
  IN_TRAIN: "Train",
  IN_BUS: "Bus",
  WALKING: "Walking",
  CYCLING: "Cycling",
  IN_FERRY: "Ferry",
  IN_SUBWAY: "Subway",
  IN_TRAM: "Tram",
  MOTORCYCLING: "Motorcycle",
  HIKING: "Hiking",
  RUNNING: "Running",
  IN_VEHICLE: "Vehicle",
  UNKNOWN: "Unknown",
};

const STATUS_STYLE = {
  estimated: { text: "Estimated", cls: "border-amber-500/35 bg-amber-500/15 text-amber-300" },
  low_confidence: { text: "Low Conf.", cls: "border-orange-500/35 bg-orange-500/15 text-orange-300" },
  unknown: { text: "Unknown", cls: "border-slate-600/50 bg-slate-700/40 text-slate-300" },
};

export default function JourneySelector({
  journeys,
  includedIds,
  onToggle,
  onSelectAll,
  onSelectHighlights,
  activeModeLabel,
}) {
  const activeCount = journeys.filter((j) => includedIds.has(j.id)).length;

  return (
    <div className="rounded-2xl border border-panelBorder bg-panel/70 p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-bold text-white">
            Journeys & Ranking{" "}
            <span className="ml-1.5 rounded-full bg-cyan-500/15 px-2 py-0.5 text-[11px] font-semibold text-cyan-300">
              {activeCount} / {journeys.length} {activeModeLabel && activeModeLabel !== "all" ? `${activeModeLabel}` : "selected"}
            </span>
          </h3>
          <p className="mt-0.5 text-xs text-slate-400">
            Preserves exact Google activity classifications, confidence scores & estimated status.
          </p>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            onClick={onSelectHighlights}
            className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-1 text-[11px] font-semibold text-amber-300 transition hover:bg-amber-500/20"
          >
            Highlights Only
          </button>
          <button
            onClick={onSelectAll}
            className="rounded-lg border border-panelBorder bg-obsidian/70 px-2.5 py-1 text-[11px] font-semibold text-slate-300 transition hover:border-cyan-500/40 hover:text-white"
          >
            Select All
          </button>
        </div>
      </div>

      {journeys.length === 0 ? (
        <div className="mt-4 rounded-xl border border-panelBorder/60 bg-obsidian/45 p-5 text-center text-xs text-slate-400">
          No journeys match the current transport mode or date filter.
        </div>
      ) : (
        <div className="mt-4 max-h-80 space-y-2 overflow-y-auto pr-1">
          {journeys.map((j) => {
            const checked = includedIds.has(j.id);
            const statusPill = STATUS_STYLE[j.classification_status];
            return (
              <label
                key={j.id}
                className={`flex cursor-pointer items-center gap-3 rounded-xl border px-3.5 py-2.5 transition ${
                  checked
                    ? "border-cyan-500/35 bg-cyan-500/5"
                    : "border-panelBorder/70 bg-obsidian/40 opacity-65 hover:opacity-100"
                }`}
              >
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={() => onToggle(j.id)}
                  className="h-4 w-4 shrink-0 rounded border-slate-600 bg-slate-800 text-cyan-400 focus:ring-cyan-400"
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    {j.is_highlight && (
                      <Star className="h-3.5 w-3.5 shrink-0 fill-amber-400 text-amber-400" />
                    )}
                    <span className="truncate text-xs font-semibold text-white">{j.start_label}</span>
                    <ArrowRight className="h-3 w-3 shrink-0 text-slate-500" />
                    <span className="truncate text-xs font-semibold text-white">{j.end_label}</span>
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-400">
                    <span className="font-mono text-slate-300">{j.date || "Undated"}</span>
                    <span>·</span>
                    <span className="inline-flex items-center gap-1 font-medium text-slate-200">
                      <ModeIcon iconKey={j.vehicle_icon} className="h-3 w-3 text-cyan-300" />
                      {j.mode_display || MODE_BADGE[j.activity_type] || j.activity_type}
                    </span>
                    {statusPill && (
                      <span className={`rounded border px-1.5 py-0.2 text-[9px] font-bold ${statusPill.cls}`}>
                        {statusPill.text}
                      </span>
                    )}
                    <span>·</span>
                    <span className="font-semibold text-cyan-300">{j.distance_km.toFixed(1)} km</span>
                    {j.duration_minutes > 0 && (
                      <span className="text-slate-400">({formatMinutes(j.duration_minutes)})</span>
                    )}
                    {j.confidence != null && (
                      <span className="rounded bg-slate-800/80 px-1.5 py-0.2 font-mono text-[9px] text-slate-300">
                        {Math.round(j.confidence * 100)}% conf
                      </span>
                    )}
                    {j.is_sensitive_trimmed && (
                      <span className="inline-flex items-center gap-0.5 text-emerald-400">
                        <Shield className="h-3 w-3" /> trimmed
                      </span>
                    )}
                  </div>
                </div>
                <div className="shrink-0 text-right">
                  <span className="rounded-md bg-slate-800/80 px-2 py-0.5 font-mono text-[10px] font-semibold text-slate-300">
                    Score {Math.round(j.score)}
                  </span>
                </div>
              </label>
            );
          })}
        </div>
      )}
    </div>
  );
}
