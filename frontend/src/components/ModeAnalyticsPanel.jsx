import React, { useState } from "react";
import {
  Bike,
  Bus,
  Car,
  ChevronDown,
  ChevronUp,
  Clock,
  Compass,
  Filter,
  Footprints,
  HelpCircle,
  Plane,
  Route,
  Ship,
  TrainFront,
  AlertTriangle,
} from "lucide-react";

export const PRIMARY_MODE_FILTERS = [
  { id: "all", label: "All Modes" },
  { id: "motorcycle", label: "Motorcycle" },
  { id: "car", label: "Car" },
  { id: "flight", label: "Flight" },
  { id: "train", label: "Train" },
  { id: "bus", label: "Bus" },
  { id: "walking", label: "Walking" },
];

export const EXTRA_MODE_FILTERS = [
  { id: "cycling", label: "Cycling" },
  { id: "ferry", label: "Ferry" },
  { id: "running", label: "Running" },
  { id: "estimated", label: "Estimated" },
  { id: "low_confidence", label: "Low Conf." },
  { id: "unknown", label: "Unknown" },
];

export function matchesModeFilter(journey, filterId) {
  if (!filterId || filterId === "all") return true;
  const f = filterId.toLowerCase();
  const cat = (journey.mode_category || "").toLowerCase();
  const atype = (journey.activity_type || "").toLowerCase();
  const status = (journey.classification_status || "").toLowerCase();

  if (cat === f || atype === f || status === f) return true;
  if (f === "car" && ["in_car", "car", "driving", "in_passenger_vehicle", "in_taxi", "in_vehicle"].includes(atype)) {
    return true;
  }
  if (f === "train" && ["in_train", "in_subway", "in_tram"].includes(atype)) return true;
  if (f === "walking" && ["walking", "hiking"].includes(atype)) return true;
  if (f === "low_confidence" && status === "low_confidence") return true;
  return false;
}

export function ModeIcon({ iconKey, className = "h-3.5 w-3.5" }) {
  switch ((iconKey || "").toLowerCase()) {
    case "motorcycle":
      return <Bike className={className} />;
    case "car":
      return <Car className={className} />;
    case "plane":
    case "flight":
      return <Plane className={className} />;
    case "train":
    case "subway":
      return <TrainFront className={className} />;
    case "bus":
      return <Bus className={className} />;
    case "ferry":
      return <Ship className={className} />;
    case "cycle":
    case "cycling":
      return <Bike className={className} />;
    case "walk":
    case "walking":
    case "run":
      return <Footprints className={className} />;
    default:
      return <Compass className={className} />;
  }
}

export function formatMinutes(mins) {
  if (!mins || mins < 1) return "< 1m";
  const total = Math.round(mins);
  const h = Math.floor(total / 60);
  const m = total % 60;
  if (h === 0) return `${m}m`;
  if (m === 0) return `${h}h`;
  return `${h}h ${m}m`;
}

const STATUS_BADGE = {
  confirmed: { label: "Confirmed", cls: "border-emerald-500/30 bg-emerald-500/10 text-emerald-300" },
  estimated: { label: "Estimated", cls: "border-amber-500/35 bg-amber-500/15 text-amber-300" },
  low_confidence: { label: "Low Confidence", cls: "border-orange-500/35 bg-orange-500/15 text-orange-300" },
  unknown: { label: "Unknown", cls: "border-slate-500/35 bg-slate-700/40 text-slate-300" },
};

export function ModeFilterBar({ journeys, activeFilter, onSelectFilter }) {
  const counts = {};
  PRIMARY_MODE_FILTERS.concat(EXTRA_MODE_FILTERS).forEach((f) => {
    counts[f.id] =
      f.id === "all"
        ? journeys.length
        : journeys.filter((j) => matchesModeFilter(j, f.id)).length;
  });

  const visibleExtras = EXTRA_MODE_FILTERS.filter((f) => counts[f.id] > 0);
  const allButtons = PRIMARY_MODE_FILTERS.concat(visibleExtras);

  return (
    <div className="rounded-2xl border border-white/[0.08] bg-panel/75 p-3.5 backdrop-blur">
      <div className="mb-2.5 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Filter className="h-3.5 w-3.5 text-cyan-400" />
          <span className="text-xs font-bold text-white">Transport Mode Filter</span>
        </div>
        {activeFilter !== "all" && (
          <button
            onClick={() => onSelectFilter("all")}
            className="text-[11px] font-semibold text-cyan-300 hover:text-cyan-200"
          >
            Reset filter
          </button>
        )}
      </div>

      <div className="flex flex-wrap gap-1.5">
        {allButtons.map((btn) => {
          const cnt = counts[btn.id] || 0;
          const isActive = activeFilter === btn.id;
          return (
            <button
              key={btn.id}
              onClick={() => onSelectFilter(btn.id)}
              className={`inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-xs font-semibold transition ${
                isActive
                  ? "border-cyan-400 bg-cyan-500/20 text-white ring-1 ring-cyan-400/35"
                  : cnt > 0
                  ? "border-panelBorder bg-obsidian/65 text-slate-300 hover:border-slate-500 hover:text-white"
                  : "border-panelBorder/40 bg-obsidian/30 text-slate-500 hover:border-slate-600/60"
              }`}
            >
              <ModeIcon
                iconKey={btn.id === "flight" ? "plane" : btn.id === "walking" ? "walk" : btn.id}
                className={`h-3.5 w-3.5 ${isActive ? "text-cyan-300" : ""}`}
              />
              <span>{btn.label}</span>
              <span
                className={`rounded-full px-1.5 py-0.2 text-[10px] font-bold ${
                  isActive ? "bg-cyan-400/25 text-cyan-100" : "bg-slate-800/90 text-slate-400"
                }`}
              >
                {cnt}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

export default function ModeAnalyticsPanel({ modeStatistics, activeFilter, onSelectFilter }) {
  const [expandedKey, setExpandedKey] = useState(null);

  if (!modeStatistics || modeStatistics.length === 0) {
    return (
      <div className="rounded-2xl border border-panelBorder bg-panel/70 p-5 text-xs text-slate-400">
        No transport mode statistics extracted for this file yet.
      </div>
    );
  }

  return (
    <div className="space-y-3 rounded-2xl border border-panelBorder bg-panel/70 p-5">
      <div>
        <h3 className="text-sm font-bold text-white">Transport Mode Detection Engine</h3>
        <p className="mt-0.5 text-xs text-slate-400">
          Original Google classifications preserved; Car vs Passenger Vehicle separated; Estimated & Low Confidence flagged distinctly.
        </p>
      </div>

      <div className="space-y-2.5">
        {modeStatistics.map((ms) => {
          const badge = STATUS_BADGE[ms.classification_status] || STATUS_BADGE.unknown;
          const isOpen = expandedKey === ms.mode_key;
          const isFiltered = activeFilter === ms.mode_key.toLowerCase() || activeFilter === ms.filter_group;
          return (
            <div
              key={ms.mode_key}
              className={`rounded-xl border transition ${
                isFiltered ? "border-cyan-400/60 bg-cyan-500/5" : "border-panelBorder/80 bg-obsidian/55"
              }`}
            >
              <div className="p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-cyan-500/15 text-cyan-300">
                      {ms.classification_status === "low_confidence" ? (
                        <AlertTriangle className="h-3.5 w-3.5 text-orange-300" />
                      ) : ms.classification_status === "unknown" ? (
                        <HelpCircle className="h-3.5 w-3.5 text-slate-400" />
                      ) : (
                        <ModeIcon iconKey={ms.vehicle_icon} className="h-3.5 w-3.5" />
                      )}
                    </span>
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-bold text-white">{ms.display_name}</span>
                        <span className={`rounded-full border px-2 py-0.5 text-[10px] font-bold ${badge.cls}`}>
                          {badge.label}
                        </span>
                      </div>
                      {ms.raw_activity_types?.length > 0 && (
                        <p className="font-mono text-[10px] text-slate-500">
                          Google tag: {ms.raw_activity_types.join(", ")}
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      onClick={() => onSelectFilter(ms.filter_group === "other" ? ms.mode_key.toLowerCase() : ms.filter_group)}
                      className="rounded-lg border border-cyan-500/35 bg-cyan-500/10 px-2.5 py-1 text-[10px] font-bold text-cyan-200 transition hover:bg-cyan-500/20"
                    >
                      Filter Map & Reel
                    </button>
                    <button
                      onClick={() => setExpandedKey(isOpen ? null : ms.mode_key)}
                      className="inline-flex items-center gap-1 rounded-lg border border-panelBorder bg-obsidian/70 px-2 py-1 text-[10px] font-semibold text-slate-300 hover:text-white"
                    >
                      <span>History ({ms.history?.length || 0})</span>
                      {isOpen ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
                    </button>
                  </div>
                </div>

                <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-5">
                  <div className="rounded-lg bg-slate-900/70 px-2.5 py-1.5">
                    <span className="block text-[10px] text-slate-500">Segments</span>
                    <span className="text-xs font-bold text-white">{ms.total_segments}</span>
                  </div>
                  <div className="rounded-lg bg-slate-900/70 px-2.5 py-1.5">
                    <span className="block text-[10px] text-slate-500">Distance</span>
                    <span className="text-xs font-bold text-cyan-300">{ms.total_distance_km.toFixed(1)} km</span>
                  </div>
                  <div className="rounded-lg bg-slate-900/70 px-2.5 py-1.5">
                    <span className="block text-[10px] text-slate-500">Duration</span>
                    <span className="text-xs font-bold text-white">{formatMinutes(ms.total_duration_minutes)}</span>
                  </div>
                  <div className="rounded-lg bg-slate-900/70 px-2.5 py-1.5">
                    <span className="block text-[10px] text-slate-500">Avg Dist</span>
                    <span className="text-xs font-bold text-slate-200">{ms.average_distance_km.toFixed(1)} km</span>
                  </div>
                  <div className="rounded-lg bg-slate-900/70 px-2.5 py-1.5">
                    <span className="block text-[10px] text-slate-500">Travel Days</span>
                    <span className="text-xs font-bold text-amber-300">{ms.travel_days}</span>
                  </div>
                </div>
              </div>

              {isOpen && ms.history?.length > 0 && (
                <div className="max-h-52 space-y-1.5 overflow-y-auto border-t border-panelBorder/60 bg-obsidian/75 px-3.5 py-2.5">
                  {ms.history.map((item) => (
                    <div
                      key={item.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-white/[0.04] bg-panel/45 px-2.5 py-1.5 text-[11px]"
                    >
                      <div className="min-w-0 flex-1 truncate">
                        <span className="font-mono text-[10px] text-slate-400">{item.date || "Undated"}</span>
                        <span className="mx-1.5 text-slate-600">·</span>
                        <span className="font-semibold text-white">
                          {item.start_label} → {item.end_label}
                        </span>
                      </div>
                      <div className="flex items-center gap-2 text-[10px]">
                        <span className="inline-flex items-center gap-1 text-cyan-300">
                          <Route className="h-3 w-3" /> {Number(item.distance_km || 0).toFixed(1)} km
                        </span>
                        <span className="inline-flex items-center gap-1 text-slate-300">
                          <Clock className="h-3 w-3" /> {formatMinutes(item.duration_minutes)}
                        </span>
                        {item.confidence != null && (
                          <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-slate-300">
                            {Math.round(item.confidence * 100)}%
                          </span>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
