import React, { useEffect, useState } from "react";
import { X, Play, Download, Film, RefreshCw, Trash2 } from "lucide-react";

function formatBytes(bytes) {
  if (!bytes) return "";
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatDate(ts) {
  if (!ts) return "";
  try {
    return new Date(ts * 1000).toLocaleString();
  } catch {
    return "";
  }
}

export default function VideoLibraryModal({
  open,
  onClose,
  videos,
  onRefresh,
  onDelete,
  initialFilename,
}) {
  const [selected, setSelected] = useState(null);
  const [deleting, setDeleting] = useState(null);

  useEffect(() => {
    if (!open) return;
    if (initialFilename) {
      const match = videos.find((v) => v.filename === initialFilename);
      if (match) {
        setSelected((prev) => (prev?.filename === match.filename ? prev : match));
        return;
      }
    }
    setSelected((prev) => {
      if (videos.length === 0) return null;
      if (prev && videos.some((v) => v.filename === prev.filename)) return prev;
      return videos[0];
    });
  }, [open, videos, initialFilename]);

  if (!open) return null;

  const handleDelete = async (filename, e) => {
    if (e) e.stopPropagation();
    if (!onDelete) return;
    const ok = window.confirm(`Delete "${filename}" permanently?`);
    if (!ok) return;
    setDeleting(filename);
    try {
      await onDelete(filename);
      if (selected?.filename === filename) {
        const remaining = videos.filter((v) => v.filename !== filename);
        setSelected(remaining[0] || null);
      }
    } finally {
      setDeleting(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4 backdrop-blur-md"
      onClick={onClose}
    >
      <div
        className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-3xl border border-panelBorder bg-obsidian shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-panelBorder px-5 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-cyan-400/20 to-violet-500/20 text-cyan-300 ring-1 ring-cyan-400/30">
              <Film className="h-5 w-5" />
            </div>
            <div>
              <h3 className="text-sm font-extrabold text-white">Generated Videos ({videos.length})</h3>
              <p className="text-[11px] text-slate-400">Play, download, or delete any rendered MP4 reel.</p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={onRefresh}
              className="flex items-center gap-1.5 rounded-lg border border-panelBorder bg-panel px-2.5 py-1.5 text-[11px] font-semibold text-slate-300 transition hover:border-cyan-400/50 hover:text-white"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Refresh
            </button>
            <button
              onClick={onClose}
              className="flex h-8 w-8 items-center justify-center rounded-full border border-panelBorder bg-panel text-slate-300 transition hover:border-cyan-400/50 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {videos.length === 0 ? (
          <div className="flex flex-col items-center justify-center px-6 py-20 text-center">
            <Film className="mb-3 h-10 w-10 text-slate-600" />
            <p className="text-sm font-bold text-slate-300">No completed videos yet</p>
            <p className="mt-1 text-xs text-slate-500">
              Click <strong>Preview Video First</strong> or <strong>Generate Full HD Reel MP4</strong> to create one.
            </p>
          </div>
        ) : (
          <div className="grid min-h-0 flex-1 grid-cols-1 overflow-hidden md:grid-cols-12">
            <div className="max-h-60 overflow-y-auto border-b border-panelBorder p-3 md:col-span-5 md:max-h-none md:border-b-0 md:border-r">
              <div className="space-y-2">
                {videos.map((v) => {
                  const active = selected?.filename === v.filename;
                  return (
                    <div
                      key={v.filename}
                      onClick={() => setSelected(v)}
                      className={`group flex w-full cursor-pointer items-center gap-2.5 rounded-xl border p-2.5 text-left transition ${
                        active
                          ? "border-cyan-400 bg-cyan-500/10 ring-1 ring-cyan-400/30"
                          : "border-panelBorder/70 bg-panel/60 hover:border-slate-500"
                      }`}
                    >
                      <div
                        className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${
                          active ? "bg-cyan-400 text-slate-950" : "bg-slate-800 text-cyan-300"
                        }`}
                      >
                        <Play className="h-4 w-4 fill-current" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-mono text-xs font-bold text-white">{v.filename}</p>
                        <p className="mt-0.5 text-[11px] text-slate-400">
                          {formatBytes(v.size_bytes)} · {formatDate(v.modified_ts)}
                        </p>
                      </div>
                      <button
                        title="Delete video"
                        disabled={deleting === v.filename}
                        onClick={(e) => handleDelete(v.filename, e)}
                        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-transparent text-slate-400 transition hover:border-rose-500/40 hover:bg-rose-500/15 hover:text-rose-300 disabled:opacity-40"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="flex flex-col items-center justify-center gap-4 overflow-y-auto bg-black/50 p-5 md:col-span-7">
              {selected && (
                <>
                  <div className="aspect-[9/16] max-h-[58vh] w-auto overflow-hidden rounded-2xl border border-panelBorder bg-black shadow-2xl">
                    <video
                      key={selected.preview_url}
                      src={selected.preview_url}
                      controls
                      autoPlay
                      playsInline
                      preload="auto"
                      className="h-full w-full object-contain"
                    />
                  </div>
                  <div className="flex w-full max-w-sm flex-wrap items-center justify-between gap-2.5">
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-mono text-xs font-bold text-white">{selected.filename}</p>
                      <p className="text-[11px] text-slate-400">{formatBytes(selected.size_bytes)} · MP4 (H.264/AAC)</p>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        disabled={deleting === selected.filename}
                        onClick={() => handleDelete(selected.filename)}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-rose-500/40 bg-rose-500/15 px-3 py-2.5 text-xs font-bold text-rose-200 transition hover:bg-rose-500/25 disabled:opacity-40"
                      >
                        <Trash2 className="h-4 w-4" />
                        Delete
                      </button>
                      <a
                        href={selected.download_url}
                        download={selected.filename}
                        className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-gradient-to-r from-emerald-400 to-cyan-400 px-4 py-2.5 text-xs font-extrabold text-slate-950 transition hover:brightness-110"
                      >
                        <Download className="h-4 w-4" />
                        Download
                      </a>
                    </div>
                  </div>
                </>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
