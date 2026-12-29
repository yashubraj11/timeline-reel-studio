import React from "react";
import { ShieldCheck, WifiOff, EyeOff, Trash2 } from "lucide-react";

export default function PrivacyPanel({ privacy, onChange }) {
  const update = (key, val) => onChange({ ...privacy, [key]: val });

  return (
    <div className="rounded-2xl border border-panelBorder bg-panel/70 p-5">
      <div className="flex items-center gap-2">
        <ShieldCheck className="h-4 w-4 text-emerald-400" />
        <h3 className="text-sm font-bold text-white">Location Privacy Controls</h3>
      </div>
      <p className="mt-0.5 text-xs text-slate-400">
        Sensitive location data stays protected and is never uploaded to third-party analytics.
      </p>

      <div className="mt-4 space-y-3">
        <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-panelBorder/70 bg-obsidian/50 px-3.5 py-2.5">
          <div>
            <p className="text-xs font-semibold text-white">Mask Home & Work zones</p>
            <p className="text-[11px] text-slate-500">Generalize detected residences and trim route endpoints.</p>
          </div>
          <input
            type="checkbox"
            checked={privacy.mask_home_work}
            onChange={(e) => update("mask_home_work", e.target.checked)}
            className="h-4 w-4 rounded border-slate-600 bg-slate-800 text-emerald-400 focus:ring-emerald-400"
          />
        </label>

        <div className="rounded-xl border border-panelBorder/70 bg-obsidian/50 px-3.5 py-2.5">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-white">Exclusion / generalization radius</span>
            <span className="font-mono text-emerald-300">{privacy.generalize_radius_km.toFixed(1)} km</span>
          </div>
          <input
            type="range"
            min="0.2"
            max="5.0"
            step="0.2"
            value={privacy.generalize_radius_km}
            onChange={(e) => update("generalize_radius_km", parseFloat(e.target.value))}
            className="mt-2 w-full accent-emerald-400"
          />
        </div>

        <div className="rounded-xl border border-panelBorder/70 bg-obsidian/50 px-3.5 py-2.5">
          <div className="flex items-center justify-between text-xs">
            <div>
              <span className="font-semibold text-white">Trim first & last of each route</span>
              <p className="text-[10px] text-slate-500">Hides exact departure/arrival streets (e.g., 1 km).</p>
            </div>
            <span className="font-mono text-cyan-300">{(privacy.trim_route_ends_km ?? 0).toFixed(1)} km</span>
          </div>
          <div className="mt-2 flex items-center gap-2">
            <input
              type="range"
              min="0"
              max="3.0"
              step="0.5"
              value={privacy.trim_route_ends_km ?? 0}
              onChange={(e) => update("trim_route_ends_km", parseFloat(e.target.value))}
              className="w-full accent-cyan-400"
            />
            <button
              type="button"
              onClick={() => update("trim_route_ends_km", (privacy.trim_route_ends_km ?? 0) === 1 ? 0 : 1)}
              className={`shrink-0 rounded-md border px-2 py-0.5 text-[10px] font-bold transition ${
                (privacy.trim_route_ends_km ?? 0) === 1
                  ? "border-cyan-400 bg-cyan-500/20 text-cyan-200"
                  : "border-white/10 bg-obsidian text-slate-300 hover:border-cyan-400/50"
              }`}
            >
              1 km
            </button>
          </div>
        </div>

        <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-panelBorder/70 bg-obsidian/50 px-3.5 py-2.5">
          <div className="flex items-center gap-2">
            <EyeOff className="h-3.5 w-3.5 text-slate-400" />
            <div>
              <p className="text-xs font-semibold text-white">Hide exact coordinates in labels</p>
              <p className="text-[11px] text-slate-500">Show generalized area names instead of lat/lng.</p>
            </div>
          </div>
          <input
            type="checkbox"
            checked={privacy.hide_exact_coordinates}
            onChange={(e) => update("hide_exact_coordinates", e.target.checked)}
            className="h-4 w-4 rounded border-slate-600 bg-slate-800 text-emerald-400 focus:ring-emerald-400"
          />
        </label>

        <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-panelBorder/70 bg-obsidian/50 px-3.5 py-2.5">
          <div className="flex items-center gap-2">
            <WifiOff className="h-3.5 w-3.5 text-cyan-400" />
            <div>
              <p className="text-xs font-semibold text-white">Offline procedural map only</p>
              <p className="text-[11px] text-slate-500">Zero external tile requests — 100% local rendering.</p>
            </div>
          </div>
          <input
            type="checkbox"
            checked={privacy.offline_map_only}
            onChange={(e) => update("offline_map_only", e.target.checked)}
            className="h-4 w-4 rounded border-slate-600 bg-slate-800 text-cyan-400 focus:ring-cyan-400"
          />
        </label>

        <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-panelBorder/70 bg-obsidian/50 px-3.5 py-2.5">
          <div className="flex items-center gap-2">
            <Trash2 className="h-3.5 w-3.5 text-slate-400" />
            <div>
              <p className="text-xs font-semibold text-white">Delete temporary source files</p>
              <p className="text-[11px] text-slate-500">Remove uploaded JSON & temp audio automatically.</p>
            </div>
          </div>
          <input
            type="checkbox"
            checked={privacy.delete_source_after_processing}
            onChange={(e) => update("delete_source_after_processing", e.target.checked)}
            className="h-4 w-4 rounded border-slate-600 bg-slate-800 text-emerald-400 focus:ring-emerald-400"
          />
        </label>
      </div>
    </div>
  );
}
