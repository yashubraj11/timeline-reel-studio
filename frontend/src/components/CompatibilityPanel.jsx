import React from "react";
import { CheckCircle2, AlertTriangle, RefreshCw, Cpu, MonitorSmartphone, ShieldAlert } from "lucide-react";

export default function CompatibilityPanel({ report, onRetest, testing }) {
  if (!report) {
    return (
      <div className="rounded-2xl border border-panelBorder bg-panel/70 p-4 text-xs text-slate-400">
        Running device & WebCodecs 4K compatibility probe…
      </div>
    );
  }

  return (
    <div className="rounded-2xl border border-panelBorder bg-panel/70 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Cpu className="h-4 w-4 text-cyan-400" />
          <h4 className="text-xs font-bold text-white">Device & 4K Compatibility Check</h4>
        </div>
        <button
          onClick={onRetest}
          disabled={testing}
          className="inline-flex items-center gap-1 rounded-lg border border-panelBorder bg-obsidian/70 px-2 py-1 text-[10px] font-semibold text-slate-300 transition hover:border-cyan-400/50 hover:text-white disabled:opacity-50"
        >
          <RefreshCw className={`h-3 w-3 ${testing ? "animate-spin" : ""}`} />
          Re-test
        </button>
      </div>

      <div className="mt-3 grid grid-cols-2 gap-2 text-[11px] sm:grid-cols-4">
        <div className="rounded-lg bg-obsidian/65 px-2.5 py-2">
          <span className="block text-[10px] text-slate-500">Browser</span>
          <span className="font-bold text-white">{report.browserName}</span>
          <span className="ml-1 text-[10px] text-slate-400">
            ({report.isMobile ? "Mobile" : "Desktop"})
          </span>
        </div>
        <div className="rounded-lg bg-obsidian/65 px-2.5 py-2">
          <span className="block text-[10px] text-slate-500">WebCodecs H.264</span>
          <span className={`inline-flex items-center gap-1 font-bold ${report.webCodecsAvailable ? "text-emerald-300" : "text-rose-300"}`}>
            {report.webCodecsAvailable ? <CheckCircle2 className="h-3 w-3" /> : <ShieldAlert className="h-3 w-3" />}
            {report.webCodecsAvailable ? "Ready" : "Unavailable"}
          </span>
        </div>
        <div className="rounded-lg bg-obsidian/65 px-2.5 py-2">
          <span className="block text-[10px] text-slate-500">4K Support</span>
          <span className={`font-bold ${report.canAttempt4kPortrait || report.canAttempt4kLandscape ? "text-cyan-300" : "text-amber-300"}`}>
            {report.canAttempt4kPortrait || report.canAttempt4kLandscape ? "4K Eligible" : "1080p Fallback"}
          </span>
        </div>
        <div className="rounded-lg bg-obsidian/65 px-2.5 py-2">
          <span className="block text-[10px] text-slate-500">Hardware</span>
          <span className="font-bold text-white">
            {report.hardwareConcurrency} cores{report.deviceMemoryGB ? ` · ${report.deviceMemoryGB} GB` : ""}
          </span>
        </div>
      </div>

      <div className="mt-2.5 flex flex-wrap items-center gap-1.5 text-[10px]">
        <span className="inline-flex items-center gap-1 rounded-full border border-slate-700 bg-obsidian/70 px-2 py-0.5 text-slate-300">
          <MonitorSmartphone className="h-3 w-3 text-cyan-400" />
          Tier: <strong className="uppercase text-white">{report.performanceTier}</strong> ({report.canvasBenchmarkMs} ms)
        </span>
        <span className="rounded-full border border-slate-700 bg-obsidian/70 px-2 py-0.5 text-slate-300">
          AAC Audio: <strong className={report.supportedAudioCodecs.length ? "text-emerald-300" : "text-amber-300"}>
            {report.supportedAudioCodecs.length ? "Supported" : "Silent fallback"}
          </strong>
        </span>
        {report.supportedVideoCodecs.slice(0, 2).map((c) => (
          <span key={c} className="rounded-full border border-cyan-500/25 bg-cyan-500/10 px-2 py-0.5 font-mono text-cyan-200">
            {c}
          </span>
        ))}
      </div>

      {(report.fallbackReason || report.warnings?.length > 0) && (
        <div className="mt-2.5 space-y-1 rounded-lg border border-amber-500/25 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-200">
          {report.fallbackReason && (
            <p className="flex items-start gap-1.5">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{report.fallbackReason}</span>
            </p>
          )}
          {report.warnings.map((w, i) => (
            <p key={i} className="text-[10px] text-amber-200/85">• {w}</p>
          ))}
        </div>
      )}
    </div>
  );
}
