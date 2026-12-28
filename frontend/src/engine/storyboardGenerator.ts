import type {
  GeoBounds,
  JourneySegment,
  NormalizedTimeline,
  Storyboard,
  StoryboardScene,
  VideoTheme,
} from "../types/timeline";
import {
  boundsDiagKm,
  computeBounds,
  formatDistance,
  humanModeName,
  padBoundsMinSpan,
} from "./geo";

function prettyDate(d: string | null | undefined): string {
  if (!d || d.length < 10) return "";
  const dt = new Date(`${d.slice(0, 10)}T00:00:00Z`);
  return Number.isNaN(dt.getTime())
    ? d.slice(0, 10)
    : dt.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
}

function prettyShort(d: string | null | undefined): string {
  if (!d || d.length < 10) return "";
  const dt = new Date(`${d.slice(0, 10)}T00:00:00Z`);
  return Number.isNaN(dt.getTime())
    ? d.slice(0, 10)
    : dt.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
}

function coordsOf(journeys: JourneySegment[]): Array<[number, number]> {
  const pts: Array<[number, number]> = [];
  for (const j of journeys) {
    pts.push([j.start_location.lat, j.start_location.lng]);
    pts.push([j.end_location.lat, j.end_location.lng]);
    for (const p of j.waypoints) pts.push([p.lat, p.lng]);
  }
  return pts;
}

function groupScaleAwareChapters(
  ordered: JourneySegment[],
  maxChapters: number
): Array<[string[], JourneySegment[]]> {
  const byDate = new Map<string, JourneySegment[]>();
  for (const j of ordered) {
    const k = j.date || (j.start_time && j.start_time.length >= 10 ? j.start_time.slice(0, 10) : "undated");
    if (!byDate.has(k)) byDate.set(k, []);
    byDate.get(k)!.push(j);
  }
  const groups: Array<[string[], JourneySegment[]]> = Array.from(byDate.keys())
    .sort()
    .map((k) => [[k], byDate.get(k)!]);

  while (groups.length > maxChapters) {
    let bestIdx = 0;
    let bestCost = Infinity;
    for (let i = 0; i < groups.length - 1; i++) {
      const a = groups[i][1];
      const b = groups[i + 1][1];
      const dA = boundsDiagKm(computeBounds(coordsOf(a), 0.18));
      const dB = boundsDiagKm(computeBounds(coordsOf(b), 0.18));
      const dC = boundsDiagKm(computeBounds(coordsOf([...a, ...b]), 0.18));
      const mismatch = Math.min(dA, dB) <= 45 && Math.max(dA, dB) > 65 ? 5000 : 0;
      const cost = mismatch + Math.max(0, dC - Math.max(dA, dB)) + 0.25 * dC + 2.5 * (a.length + b.length);
      if (cost < bestCost) {
        bestCost = cost;
        bestIdx = i;
      }
    }
    const merged: [string[], JourneySegment[]] = [
      [...groups[bestIdx][0], ...groups[bestIdx + 1][0]],
      [...groups[bestIdx][1], ...groups[bestIdx + 1][1]],
    ];
    groups.splice(bestIdx, 2, merged);
  }
  return groups;
}

export function generateClientStoryboard(
  timeline: NormalizedTimeline,
  selectedJourneys: JourneySegment[],
  params: { theme: VideoTheme; duration_seconds: number; title?: string }
): Storyboard {
  const totalDur = Math.max(15, Math.min(60, params.duration_seconds));
  const ordered = selectedJourneys.slice().sort((a, b) =>
    (a.date || "9999-99-99").localeCompare(b.date || "9999-99-99") ||
    (a.start_time || "").localeCompare(b.start_time || "") ||
    a.id.localeCompare(b.id)
  );
  const dates = Array.from(new Set(ordered.map((j) => j.date).filter(Boolean) as string[])).sort();
  const dateStart = dates[0] || timeline.stats.date_start;
  const dateEnd = dates[dates.length - 1] || timeline.stats.date_end;
  const rangeLabel =
    dateStart && dateEnd
      ? dateStart === dateEnd
        ? prettyDate(dateStart)
        : `${prettyDate(dateStart)} — ${prettyDate(dateEnd)}`
      : "Timeline Recap";

  const totalDist = ordered.reduce((s, j) => s + j.distance_km, 0);
  const title = (params.title || "").trim() || "My Travel Reel";
  const allBounds = padBoundsMinSpan(computeBounds(coordsOf(ordered), 0.20) || timeline.bounds, 6.0);
  const allDiag = boundsDiagKm(allBounds);

  const maxChapters = totalDur <= 18 ? 4 : totalDur <= 32 ? 6 : totalDur <= 48 ? 8 : 10;
  const chapters = groupScaleAwareChapters(ordered, maxChapters);

  // Per-chapter zoom bounds keeping compact 5-30 km clusters zoomed in!
  const rawBounds: Array<GeoBounds | null> = chapters.map(([, cj]) => {
    const cb = padBoundsMinSpan(computeBounds(coordsOf(cj), 0.28), 6.0);
    const cd = boundsDiagKm(cb);
    return cb && (cd <= 55 || (allDiag > 0 && cd < allDiag * 0.48)) ? cb : allBounds;
  });

  const chapBounds = rawBounds.slice();
  let cIdx = 0;
  while (cIdx < chapters.length) {
    if (rawBounds[cIdx] !== allBounds && boundsDiagKm(rawBounds[cIdx]) <= 55) {
      let end = cIdx;
      let combined = chapters[cIdx][1].slice();
      while (end + 1 < chapters.length && rawBounds[end + 1] !== allBounds) {
        const cand = [...combined, ...chapters[end + 1][1]];
        const candB = padBoundsMinSpan(computeBounds(coordsOf(cand), 0.26), 6.0);
        if (boundsDiagKm(candB) <= 55) {
          combined = cand;
          end++;
        } else break;
      }
      if (end > cIdx) {
        const shared = padBoundsMinSpan(computeBounds(coordsOf(combined), 0.26), 6.0);
        for (let k = cIdx; k <= end; k++) chapBounds[k] = shared;
      }
      cIdx = end + 1;
    } else cIdx++;
  }

  const rawWeights = chapters.map(([, cj]) =>
    Math.max(1, Math.min(3.2, 1 + cj.length * 0.45 + cj.reduce((s, j) => s + j.distance_km, 0) / 300))
  );
  const wSum = rawWeights.reduce((s, w) => s + w, 0) || 1;

  const specs: Array<{
    scene_type: "day_chapter" | "closing";
    title: string;
    subtitle: string;
    weight: number;
    journey_ids: string[];
    previous_journey_ids: string[];
    prior_distance_km: number;
    trip_color: string | null;
    stats_chips: string[];
    camera_bounds: GeoBounds | null;
    date_label: string;
    mode_label: string | null;
  }> = [];

  const cumIds: string[] = [];
  let cumKm = 0;

  chapters.forEach(([chunkDates, cj], idx) => {
    const dayDist = cj.reduce((s, j) => s + j.distance_km, 0);
    const first = cj[0];
    const last = cj[cj.length - 1];
    const modeLabel = humanModeName(first.activity_type);
    const nums = Array.from(new Set(cj.map((j) => j.trip_index))).sort((a, b) => a - b);
    const tripTag = nums.length === 1 ? `TRIP ${nums[0]}` : `TRIPS ${nums[0]}–${nums[nums.length - 1]}`;
    const validDates = chunkDates.filter((d) => d !== "undated");
    const datePill =
      validDates.length === 1
        ? `${tripTag} · ${prettyDate(validDates[0])}`
        : validDates.length > 1
        ? `${tripTag} · ${prettyShort(validDates[0])} — ${prettyShort(validDates[validDates.length - 1])}`
        : tripTag;
    const sTitle =
      validDates.length === 1
        ? `Day ${idx + 1} · ${prettyShort(validDates[0])}`
        : validDates.length > 1
        ? `${prettyShort(validDates[0])} — ${prettyShort(validDates[validDates.length - 1])}`
        : `Chapter ${idx + 1}`;
    const sSub =
      first.start_label === last.end_label
        ? `Round trip · ${first.end_label}`
        : `${first.start_label} → ${last.end_label}`;

    specs.push({
      scene_type: "day_chapter",
      title: sTitle,
      subtitle: sSub,
      weight: 0.84 * (rawWeights[idx] / wSum),
      journey_ids: cj.map((j) => j.id),
      previous_journey_ids: cumIds.slice(),
      prior_distance_km: Math.round(cumKm * 100) / 100,
      trip_color: first.trip_color || "#22D3EE",
      stats_chips: [`+${formatDistance(dayDist)}`, `Total ${formatDistance(cumKm + dayDist)}`, modeLabel],
      camera_bounds: chapBounds[idx] || allBounds,
      date_label: datePill,
      mode_label: tripTag,
    });
    cumIds.push(...cj.map((j) => j.id));
    cumKm += dayDist;
  });

  specs.push({
    scene_type: "closing",
    title,
    subtitle: `${ordered.length} trips · ${rangeLabel}`,
    weight: 0.16,
    journey_ids: ordered.map((j) => j.id),
    previous_journey_ids: ordered.map((j) => j.id),
    prior_distance_km: Math.round(totalDist * 100) / 100,
    trip_color: null,
    stats_chips: [`${ordered.length} trips`, rangeLabel],
    camera_bounds: allBounds,
    date_label: `${ordered.length} trips · ${rangeLabel}`,
    mode_label: null,
  });

  const totalW = specs.reduce((s, x) => s + x.weight, 0) || 1;
  let cursor = 0;
  const scenes: StoryboardScene[] = specs.map((sp, i) => {
    const dur = i === specs.length - 1 ? Math.max(1.5, Math.round((totalDur - cursor) * 100) / 100) : Math.round((sp.weight / totalW) * totalDur * 100) / 100;
    const sc: StoryboardScene = {
      id: `scene_${i + 1}`,
      index: i + 1,
      scene_type: sp.scene_type,
      title: sp.title,
      subtitle: sp.subtitle,
      duration_seconds: dur,
      start_seconds: Math.round(cursor * 100) / 100,
      end_seconds: Math.round((cursor + dur) * 100) / 100,
      journey_ids: sp.journey_ids,
      previous_journey_ids: sp.previous_journey_ids,
      stats_chips: sp.stats_chips,
      camera_bounds: sp.camera_bounds,
      date_label: sp.date_label,
      mode_label: sp.mode_label,
      trip_color: sp.trip_color,
      prior_distance_km: sp.prior_distance_km,
    };
    cursor += dur;
    return sc;
  });

  return {
    title,
    subtitle: rangeLabel,
    theme: params.theme,
    total_duration_seconds: Math.round(cursor * 100) / 100,
    scenes,
  };
}
