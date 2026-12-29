import React, { useEffect, useState } from "react";
import {
  Plus,
  Trash2,
  Sparkles,
  Download,
  Copy,
  Check,
  Code2,
  Route,
  ChevronDown,
  ChevronUp,
  AlertCircle,
} from "lucide-react";
import { loadPlaceGazetteer } from "../engine/placeResolver";
import { haversineKm } from "../engine/geo";

const MODES = [
  { id: "IN_PASSENGER_VEHICLE", label: "Car" },
  { id: "MOTORCYCLING", label: "Motorcycle" },
  { id: "IN_BUS", label: "Bus" },
  { id: "IN_TRAIN", label: "Train" },
  { id: "FLYING", label: "Flight" },
  { id: "CYCLING", label: "Cycling" },
  { id: "WALKING", label: "Walking" },
];

const EXAMPLE_JSON = `{
  "semanticSegments": [
    {
      "startTime": "2026-10-02T07:00:00Z",
      "endTime": "2026-10-02T17:30:00Z",
      "activity": {
        "start": { "latLng": "12.9716°, 77.5946°" },
        "end": { "latLng": "15.4909°, 73.8278°" },
        "distanceMeters": 560000,
        "topCandidate": { "type": "IN_PASSENGER_VEHICLE" }
      }
    },
    {
      "startTime": "2026-10-05T08:00:00Z",
      "endTime": "2026-10-05T18:30:00Z",
      "activity": {
        "start": { "latLng": "15.4909°, 73.8278°" },
        "end": { "latLng": "12.9716°, 77.5946°" },
        "distanceMeters": 560000,
        "topCandidate": { "type": "IN_PASSENGER_VEHICLE" }
      }
    }
  ]
}`;

const AI_PROMPT = `Create a valid Google Maps Timeline JSON using "semanticSegments" for my trips below.
Each trip must have "startTime", "endTime" (ISO UTC), and "activity" with "start": { "latLng": "lat°, lng°" }, "end": { "latLng": "lat°, lng°" }, "distanceMeters", and "topCandidate": { "type": "IN_PASSENGER_VEHICLE" } (or MOTORCYCLING, IN_BUS, IN_TRAIN, FLYING, WALKING, CYCLING).
Output ONLY raw valid JSON (no markdown, no explanation).

My trips:
1. [From City] to [To City] on [YYYY-MM-DD] by [Mode]
2. [From City] to [To City] on [YYYY-MM-DD] by [Mode]`;

function findCity(query, places) {
  const q = (query || "").trim().toLowerCase();
  if (!q || !places.length) return null;
  // Exact match first, then startsWith, then includes
  const exact = places.find((p) => p[0].toLowerCase() === q);
  if (exact) return exact;
  const starts = places.find((p) => p[0].toLowerCase().startsWith(q));
  if (starts) return starts;
  return places.find((p) => p[0].toLowerCase().includes(q)) || null;
}

export default function ManualTripBuilder({ onCreateFromJson, loading }) {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState("builder");
  const [places, setPlaces] = useState([]);
  const [rows, setRows] = useState([
    { id: 1, from: "Bengaluru", to: "Panaji", date: "2026-10-02", mode: "IN_PASSENGER_VEHICLE" },
    { id: 2, from: "Panaji", to: "Bengaluru", date: "2026-10-05", mode: "IN_PASSENGER_VEHICLE" },
  ]);
  const [error, setError] = useState("");
  const [copiedJson, setCopiedJson] = useState(false);
  const [copiedPrompt, setCopiedPrompt] = useState(false);

  useEffect(() => {
    if (open && places.length === 0) {
      loadPlaceGazetteer().then((list) => {
        if (Array.isArray(list)) setPlaces(list);
      });
    }
  }, [open, places.length]);

  const updateRow = (id, key, val) => {
    setRows((prev) => prev.map((r) => (r.id === id ? { ...r, [key]: val } : r)));
    setError("");
  };

  const addRow = () => {
    const last = rows[rows.length - 1];
    setRows((prev) => [
      ...prev,
      {
        id: Date.now(),
        from: last?.to || "",
        to: "",
        date: last?.date || new Date().toISOString().slice(0, 10),
        mode: last?.mode || "IN_PASSENGER_VEHICLE",
      },
    ]);
  };

  const removeRow = (id) => {
    if (rows.length <= 1) return;
    setRows((prev) => prev.filter((r) => r.id !== id));
  };

  const buildJsonPayload = async () => {
    let list = places;
    if (!list.length) {
      list = await loadPlaceGazetteer();
      setPlaces(list);
    }
    const segments = [];
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      const sCity = findCity(r.from, list);
      const eCity = findCity(r.to, list);
      if (!sCity) {
        setError(`Could not find city "${r.from}" in row ${i + 1}. Try a nearby major city name or use Dummy JSON.`);
        return null;
      }
      if (!eCity) {
        setError(`Could not find city "${r.to}" in row ${i + 1}. Try a nearby major city name or use Dummy JSON.`);
        return null;
      }
      const dStr = r.date || "2026-10-01";
      const distKm = Math.max(2, haversineKm(sCity[1], sCity[2], eCity[1], eCity[2]));
      const startIso = `${dStr}T07:00:00Z`;
      const endHour = Math.min(22, 8 + Math.max(1, Math.round(distKm / 60)));
      const endIso = `${dStr}T${String(endHour).padStart(2, "0")}:30:00Z`;

      segments.push({
        startTime: startIso,
        endTime: endIso,
        activity: {
          start: { latLng: `${sCity[1]}°, ${sCity[2]}°` },
          end: { latLng: `${eCity[1]}°, ${eCity[2]}°` },
          distanceMeters: Math.round(distKm * 1000),
          topCandidate: { type: r.mode },
        },
      });
    }
    return JSON.stringify({ semanticSegments: segments }, null, 2);
  };

  const handleGenerate = async () => {
    const jsonText = await buildJsonPayload();
    if (jsonText && onCreateFromJson) {
      onCreateFromJson(jsonText, "custom_trips.json");
    }
  };

  const handleDownloadJson = async () => {
    const jsonText = await buildJsonPayload();
    if (!jsonText) return;
    const blob = new Blob([jsonText], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "my_timeline_trips.json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const copyText = (text, setter) => {
    if (!navigator.clipboard?.writeText) return;
    navigator.clipboard.writeText(text).then(() => {
      setter(true);
      setTimeout(() => setter(false), 2000);
    }).catch(() => {});
  };

  return (
    <div className="rounded-3xl border border-white/[0.09] bg-panel/70 backdrop-blur">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center justify-between gap-3 px-5 py-4 text-left transition hover:bg-white/[0.02]"
      >
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-amber-400/20 to-violet-500/20 text-amber-300 ring-1 ring-amber-400/30">
            <Sparkles className="h-5 w-5" />
          </div>
          <div>
            <p className="text-sm font-extrabold text-white">No Google Timeline Data?</p>
            <p className="text-xs text-slate-400">
              Create your own trips manually or upload a dummy JSON file to generate a reel.
            </p>
          </div>
        </div>
        {open ? (
          <ChevronUp className="h-5 w-5 shrink-0 text-slate-400" />
        ) : (
          <ChevronDown className="h-5 w-5 shrink-0 text-slate-400" />
        )}
      </button>

      {open && (
        <div className="border-t border-white/[0.07] p-5">
          {/* Switcher */}
          <div className="mb-4 flex gap-2 rounded-xl border border-white/[0.07] bg-obsidian/70 p-1">
            <button
              type="button"
              onClick={() => setTab("builder")}
              className={`flex flex-1 items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-bold transition ${
                tab === "builder"
                  ? "bg-cyan-500/20 text-cyan-200 ring-1 ring-cyan-400/35"
                  : "text-slate-400 hover:text-white"
              }`}
            >
              <Route className="h-3.5 w-3.5" />
              1. Create Trips Manually
            </button>
            <button
              type="button"
              onClick={() => setTab("guide")}
              className={`flex flex-1 items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-bold transition ${
                tab === "guide"
                  ? "bg-violet-500/20 text-violet-200 ring-1 ring-violet-400/35"
                  : "text-slate-400 hover:text-white"
              }`}
            >
              <Code2 className="h-3.5 w-3.5" />
              2. Dummy JSON Format
            </button>
          </div>

          {tab === "builder" ? (
            <div className="space-y-3">
              <datalist id="trs-city-list">
                {places.slice(0, 7500).map((p, i) => (
                  <option key={`${p[0]}_${i}`} value={p[0]} />
                ))}
              </datalist>

              {rows.map((r, idx) => (
                <div
                  key={r.id}
                  className="grid grid-cols-1 gap-2 rounded-2xl border border-white/[0.07] bg-obsidian/60 p-3 sm:grid-cols-[1fr_1fr_135px_125px_36px] sm:items-center"
                >
                  <input
                    list="trs-city-list"
                    value={r.from}
                    onChange={(e) => updateRow(r.id, "from", e.target.value)}
                    placeholder={`From city (leg ${idx + 1})`}
                    className="w-full rounded-lg border border-panelBorder bg-panel/90 px-3 py-2 text-xs text-white outline-none focus:border-cyan-400"
                  />
                  <input
                    list="trs-city-list"
                    value={r.to}
                    onChange={(e) => updateRow(r.id, "to", e.target.value)}
                    placeholder="To city"
                    className="w-full rounded-lg border border-panelBorder bg-panel/90 px-3 py-2 text-xs text-white outline-none focus:border-cyan-400"
                  />
                  <input
                    type="date"
                    value={r.date}
                    onChange={(e) => updateRow(r.id, "date", e.target.value)}
                    className="w-full rounded-lg border border-panelBorder bg-panel/90 px-2.5 py-2 text-xs text-white outline-none focus:border-cyan-400"
                  />
                  <select
                    value={r.mode}
                    onChange={(e) => updateRow(r.id, "mode", e.target.value)}
                    className="w-full rounded-lg border border-panelBorder bg-panel/90 px-2.5 py-2 text-xs text-white outline-none focus:border-cyan-400"
                  >
                    {MODES.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.label}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => removeRow(r.id)}
                    disabled={rows.length <= 1}
                    title="Remove trip"
                    className="flex h-9 w-9 items-center justify-center rounded-lg border border-white/10 text-slate-400 transition hover:border-rose-400/40 hover:text-rose-300 disabled:opacity-30"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}

              {error && (
                <div className="flex items-start gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{error}</span>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <button
                  type="button"
                  onClick={addRow}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-obsidian/80 px-3.5 py-2 text-xs font-bold text-slate-200 transition hover:border-cyan-400/50 hover:text-white"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Add Trip Leg
                </button>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={handleDownloadJson}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-obsidian/80 px-3.5 py-2 text-xs font-bold text-slate-200 transition hover:border-violet-400/50 hover:text-white"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Download JSON
                  </button>
                  <button
                    type="button"
                    onClick={handleGenerate}
                    disabled={loading}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-cyan-400 via-sky-400 to-violet-500 px-4 py-2 text-xs font-extrabold text-slate-950 shadow-lg shadow-cyan-500/20 transition hover:brightness-110 disabled:opacity-50"
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    Create Reel From These Trips
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="grid gap-2.5 sm:grid-cols-2">
                <div className="rounded-xl border border-white/[0.07] bg-obsidian/60 p-3 text-xs text-slate-300">
                  <p className="font-bold text-white">1. Format required</p>
                  <p className="mt-1 text-[11px] leading-relaxed text-slate-400">
                    Use <code className="text-cyan-300">semanticSegments</code> with{" "}
                    <code className="text-cyan-300">startTime</code>,{" "}
                    <code className="text-cyan-300">endTime</code>, and{" "}
                    <code className="text-cyan-300">activity.start / end.latLng</code>.
                  </p>
                </div>
                <div className="rounded-xl border border-white/[0.07] bg-obsidian/60 p-3 text-xs text-slate-300">
                  <p className="font-bold text-white">2. Upload or ask AI</p>
                  <p className="mt-1 text-[11px] leading-relaxed text-slate-400">
                    Copy the AI Prompt below, list your places in ChatGPT/Gemini, save the output as a{" "}
                    <code className="text-violet-300">.json</code> file, and upload it above.
                  </p>
                </div>
              </div>

              <div className="relative overflow-hidden rounded-2xl border border-white/10 bg-[#050911]">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.07] px-3.5 py-2">
                  <span className="font-mono text-[11px] font-semibold text-slate-400">
                    dummy_timeline.json
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => copyText(AI_PROMPT, setCopiedPrompt)}
                      className="inline-flex items-center gap-1 rounded-lg border border-violet-400/35 bg-violet-500/15 px-2.5 py-1 text-[10px] font-bold text-violet-200 transition hover:bg-violet-500/25"
                    >
                      {copiedPrompt ? <Check className="h-3 w-3 text-emerald-300" /> : <Copy className="h-3 w-3" />}
                      {copiedPrompt ? "Prompt Copied!" : "Copy AI Prompt"}
                    </button>
                    <button
                      type="button"
                      onClick={() => copyText(EXAMPLE_JSON, setCopiedJson)}
                      className="inline-flex items-center gap-1 rounded-lg border border-cyan-400/35 bg-cyan-500/15 px-2.5 py-1 text-[10px] font-bold text-cyan-200 transition hover:bg-cyan-500/25"
                    >
                      {copiedJson ? <Check className="h-3 w-3 text-emerald-300" /> : <Copy className="h-3 w-3" />}
                      {copiedJson ? "Copied!" : "Copy JSON"}
                    </button>
                  </div>
                </div>
                <pre className="max-h-56 overflow-auto p-3.5 font-mono text-[11px] leading-relaxed text-cyan-100/90">
                  {EXAMPLE_JSON}
                </pre>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
