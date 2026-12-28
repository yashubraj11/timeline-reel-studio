const API_BASE = "/api";

function getSessionId() {
  try {
    let sid = localStorage.getItem("trs_session_id");
    if (!sid) {
      sid =
        typeof crypto !== "undefined" && crypto.randomUUID
          ? crypto.randomUUID()
          : `s_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
      localStorage.setItem("trs_session_id", sid);
    }
    return sid;
  } catch {
    return "default";
  }
}

function authHeaders(extra = {}) {
  return {
    "X-Session-Id": getSessionId(),
    ...extra,
  };
}

async function parseError(res) {
  try {
    const data = await res.json();
    return data.detail || data.error || `Request failed (${res.status})`;
  } catch {
    return `Request failed (${res.status})`;
  }
}

export async function fetchHealth() {
  const res = await fetch(`${API_BASE}/health`);
  if (!res.ok) throw new Error("Backend unavailable");
  return res.json();
}

export async function fetchThemes() {
  const res = await fetch(`${API_BASE}/themes`);
  if (!res.ok) throw new Error(await parseError(res));
  return res.json();
}

export async function fetchMusicTracks() {
  const res = await fetch(`${API_BASE}/music`);
  if (!res.ok) throw new Error(await parseError(res));
  return res.json();
}

export async function fetchSamples() {
  const res = await fetch(`${API_BASE}/samples`);
  if (!res.ok) throw new Error(await parseError(res));
  return res.json();
}

export async function loadSampleTimeline(sampleId) {
  const res = await fetch(`${API_BASE}/samples/${encodeURIComponent(sampleId)}/load`, {
    method: "POST",
    headers: authHeaders(),
  });
  if (!res.ok) throw new Error(await parseError(res));
  return res.json();
}

export async function uploadTimelineFile(file, deleteSourceAfterProcessing = true) {
  const form = new FormData();
  form.append("file", file);
  form.append("delete_source_after_processing", String(deleteSourceAfterProcessing));
  const res = await fetch(`${API_BASE}/upload`, {
    method: "POST",
    headers: authHeaders(),
    body: form,
  });
  if (!res.ok) throw new Error(await parseError(res));
  return res.json();
}

export async function uploadCustomAudio(jobId, file) {
  const form = new FormData();
  form.append("file", file);
  const res = await fetch(`${API_BASE}/jobs/${encodeURIComponent(jobId)}/audio`, {
    method: "POST",
    body: form,
  });
  if (!res.ok) throw new Error(await parseError(res));
  return res.json();
}

export async function updateStoryboard(jobId, config) {
  const res = await fetch(`${API_BASE}/jobs/${encodeURIComponent(jobId)}/storyboard`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(config),
  });
  if (!res.ok) throw new Error(await parseError(res));
  return res.json();
}

export async function startRenderJob(jobId, config) {
  const res = await fetch(`${API_BASE}/jobs/${encodeURIComponent(jobId)}/render`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(config),
  });
  if (!res.ok) throw new Error(await parseError(res));
  return res.json();
}

export async function fetchJobStatus(jobId) {
  const res = await fetch(`${API_BASE}/jobs/${encodeURIComponent(jobId)}/status`);
  if (!res.ok) throw new Error(await parseError(res));
  return res.json();
}

export function getDownloadUrl(jobId) {
  return `${API_BASE}/jobs/${encodeURIComponent(jobId)}/download`;
}

export function getPreviewUrl(jobId) {
  return `${API_BASE}/jobs/${encodeURIComponent(jobId)}/preview`;
}

export async function fetchRenderedVideos() {
  const res = await fetch(`${API_BASE}/videos`, {
    headers: authHeaders(),
  });
  if (!res.ok) throw new Error(await parseError(res));
  return res.json();
}

export async function deleteRenderedVideo(filename) {
  const res = await fetch(`${API_BASE}/videos/${encodeURIComponent(filename)}`, {
    method: "DELETE",
    headers: authHeaders(),
  });
  if (!res.ok) throw new Error(await parseError(res));
  return res.json();
}
