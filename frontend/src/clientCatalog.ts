import type { VideoTheme } from "./types/timeline";

export const CLIENT_THEMES: Array<{
  id: VideoTheme;
  label: string;
  description: string;
}> = [
  {
    id: "dark_map",
    label: "Cinematic Dark Map",
    description: "Esri Dark Gray map with crisp labels, vibrant per-trip routes, flowing arrows & bullseye dot.",
  },
  {
    id: "satellite",
    label: "Satellite Journey",
    description: "Esri World Imagery + crisp labels, vivid glowing routes & animated arrow flow.",
  },
  {
    id: "minimal",
    label: "Minimal Travel",
    description: "Satellite view with borderless live vehicle mode icons (Car, Motorcycle, Flight, Train, Bus, Walk).",
  },
  {
    id: "memories",
    label: "Travel Memories",
    description: "Esri Topo terrain map with classic dashed multi-color routes & warm travel HUD.",
  },
];

export const CLIENT_SAMPLES = [
  { id: "south_india_roadtrip", filename: "south_india_roadtrip.json", label: "South India Roadtrip" },
  { id: "europe_rail_legacy", filename: "europe_rail_legacy.json", label: "Europe Rail Legacy" },
  { id: "sf_bay_raw_signals", filename: "sf_bay_raw_signals.json", label: "SF Bay Raw Signals" },
];
