import { parseGoogleTimelineJson } from "../engine/timelineParser";
import { normalizeTimeline } from "../engine/timelineNormalizer";
import { applyPrivacyFilter } from "../engine/privacyFilter";
import { rankAndFilterJourneys } from "../engine/journeyProcessor";
import { generateClientStoryboard } from "../engine/storyboardGenerator";
import type { NormalizedTimeline, PrivacyConfig, VideoTheme } from "../types/timeline";

type WorkerRequest =
  | {
      id: string;
      type: "parse";
      jsonText: string;
      privacy: PrivacyConfig;
      theme: VideoTheme;
      durationSeconds: number;
      title: string;
    }
  | {
      id: string;
      type: "recompute";
      timeline: NormalizedTimeline;
      privacy: PrivacyConfig;
      dateStart: string | null;
      dateEnd: string | null;
      includedIds: string[] | null;
      theme: VideoTheme;
      durationSeconds: number;
      title: string;
    };

self.onmessage = (event: MessageEvent<WorkerRequest>) => {
  const msg = event.data;
  try {
    if (msg.type === "parse") {
      self.postMessage({ id: msg.id, type: "progress", message: "Parsing JSON in background worker…" });
      const data = JSON.parse(msg.jsonText);
      const parsed = parseGoogleTimelineJson(data);
      self.postMessage({ id: msg.id, type: "progress", message: "Normalizing routes & detecting transport modes…" });
      const normalized = normalizeTimeline(parsed);
      if (!normalized.journeys.length && !normalized.visits.length) {
        throw new Error(
          "No valid journeys or visits found. Supported Google Maps formats: semanticSegments, timelineObjects, rawSignals, locations."
        );
      }
      const safe = applyPrivacyFilter(normalized, msg.privacy);
      const ranked = rankAndFilterJourneys(safe);
      const timeline: NormalizedTimeline = { ...safe, journeys: ranked };
      const storyboard = generateClientStoryboard(timeline, ranked, {
        theme: msg.theme,
        duration_seconds: msg.durationSeconds,
        title: msg.title,
      });
      self.postMessage({ id: msg.id, type: "parse_done", timeline, storyboard });
    } else if (msg.type === "recompute") {
      const safe = applyPrivacyFilter(msg.timeline, msg.privacy);
      const selected = rankAndFilterJourneys(safe, {
        dateStart: msg.dateStart,
        dateEnd: msg.dateEnd,
        includedIds: msg.includedIds,
      });
      const storyboard = generateClientStoryboard(safe, selected, {
        theme: msg.theme,
        duration_seconds: msg.durationSeconds,
        title: msg.title,
      });
      self.postMessage({ id: msg.id, type: "recompute_done", selected, storyboard });
    }
  } catch (err: any) {
    self.postMessage({
      id: msg.id,
      type: "error",
      error: err?.message || "Background worker processing failed.",
    });
  }
};
