import React from "react";
import { MapPin, Route, Calendar, ShieldCheck, Trash2, CheckCircle2 } from "lucide-react";

const MODE_LABELS = {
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

export default function ImportSummary({ stats, filename, sourceDeleted }) {
  if (!stats) return null;

  const cards = [
    {
      label: "Total Distance",
      value: `${Math.round(stats.total_distance_km).toLocaleString()} km`,
      icon: Route,
      accent: "text-cyan-400",
    },
    {
      label: "Journeys Found",
      value: stats.total_journeys,
      icon: CheckCircle2,
      accent: "text-violet-400",
    },
    {
      label: "Active Days",
      value: stats.active_days,
      icon: Calendar,
      accent: "text-amber-400",
    },
    {
      label: "Visits & Stops",
      value: stats.total_visits,
      icon: MapPin,
      accent: "text-emerald-400",
    },
  ];

  return (
    <section className="rounded-2xl border border-panelBorder bg-panel/70 p-5 backdrop-blur">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-bold text-white">Import Summary</h2>
          <p className="text-xs text-slate-400">
            <span className="font-mono text-cyan-300">{filename}</span> · Format:{" "}
            <span className="font-mono text-slate-300">{stats.format_detected}</span>
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-[11px]">
          {stats.detected_sensitive_zones > 0 && (
            <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 font-semibold text-emerald-300">
              <ShieldCheck className="h-3 w-3" />
              {stats.detected_sensitive_zones} Sensitive Zone(s) Masked
            </span>
          )}
          {sourceDeleted && (
            <span className="inline-flex items-center gap-1 rounded-full border border-slate-600/50 bg-slate-800/70 px-2.5 py-1 font-medium text-slate-300">
              <Trash2 className="h-3 w-3 text-emerald-400" />
              Temp JSON Deleted
            </span>
          )}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {cards.map((c) => (
          <div key={c.label} className="rounded-xl border border-panelBorder/70 bg-obsidian/60 p-3.5">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-medium text-slate-400">{c.label}</span>
              <c.icon className={`h-4 w-4 ${c.accent}`} />
            </div>
            <p className="mt-1.5 text-xl font-extrabold tracking-tight text-white">{c.value}</p>
          </div>
        ))}
      </div>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-panelBorder/60 pt-3.5">
        <div className="flex flex-wrap items-center gap-1.5">
          {Object.entries(stats.mode_breakdown || {}).map(([mode, km]) => (
            <span
              key={mode}
              className="rounded-full border border-cyan-500/20 bg-cyan-500/10 px-2.5 py-0.5 text-[11px] font-semibold text-cyan-200"
            >
              {MODE_LABELS[mode] || mode}: {Math.round(km)} km
            </span>
          ))}
        </div>
        <div className="text-[11px] text-slate-500">
          {stats.duplicate_points_removed} dupes removed · {stats.invalid_points_skipped} invalid skipped ·{" "}
          {stats.incomplete_segments_skipped} incomplete skipped
        </div>
      </div>
    </section>
  );
}
