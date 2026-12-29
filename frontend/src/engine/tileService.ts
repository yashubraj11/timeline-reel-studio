import type { GeoBounds, MapLayerId, VideoTheme } from "../types/timeline";
import { latLngToWorldPx } from "./geo";
import { TILE_CACHE_NAME } from "./localStore";

export interface TileProviderConfig {
  id: MapLayerId;
  label: string;
  url: (z: number, x: number, y: number) => string;
  overlayUrl?: (z: number, x: number, y: number) => string;
  attribution: string;
  maxZoom: number;
  rasterTiles: string[];
  overlayRasterTiles?: string[];
}

export const COMPLIANT_TILE_PROVIDERS: Record<MapLayerId, TileProviderConfig> = {
  dark: {
    id: "dark",
    label: "Esri Dark Gray Canvas",
    url: (z, x, y) =>
      `https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/${z}/${y}/${x}`,
    overlayUrl: (z, x, y) =>
      `https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/${z}/${y}/${x}`,
    attribution: "Tiles © Esri — Esri, HERE, Garmin, © OpenStreetMap contributors",
    maxZoom: 16,
    rasterTiles: [
      "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}",
    ],
    overlayRasterTiles: [
      "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}",
    ],
  },
  roadmap: {
    id: "roadmap",
    label: "Esri World Street Map",
    url: (z, x, y) =>
      `https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/${z}/${y}/${x}`,
    overlayUrl: (z, x, y) =>
      `https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/${z}/${y}/${x}`,
    attribution: "Tiles © Esri — Esri, HERE, Garmin, © OpenStreetMap contributors",
    maxZoom: 18,
    rasterTiles: [
      "https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}",
    ],
    overlayRasterTiles: [
      "https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}",
    ],
  },
  satellite: {
    id: "satellite",
    label: "Esri World Imagery",
    url: (z, x, y) =>
      `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}`,
    overlayUrl: (z, x, y) =>
      `https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/${z}/${y}/${x}`,
    attribution: "Tiles © Esri — Maxar, Earthstar Geographics, USDA, USGS",
    maxZoom: 17,
    rasterTiles: [
      "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
    ],
    overlayRasterTiles: [
      "https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}",
    ],
  },
  terrain: {
    id: "terrain",
    label: "Esri World Topo",
    url: (z, x, y) =>
      `https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/${z}/${y}/${x}`,
    overlayUrl: (z, x, y) =>
      `https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/${z}/${y}/${x}`,
    attribution: "Tiles © Esri — OpenStreetMap contributors",
    maxZoom: 17,
    rasterTiles: [
      "https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}",
    ],
    overlayRasterTiles: [
      "https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}",
    ],
  },
  natural_earth: {
    id: "natural_earth",
    label: "Natural Earth (Free Offline)",
    url: () => "",
    attribution: "Map data © Natural Earth (Public Domain)",
    maxZoom: 16,
    rasterTiles: [],
  },
};

export function resolveProvider(theme: VideoTheme, layerOverride?: MapLayerId): TileProviderConfig {
  if (layerOverride && COMPLIANT_TILE_PROVIDERS[layerOverride]) {
    return COMPLIANT_TILE_PROVIDERS[layerOverride];
  }
  if (theme === "satellite" || theme === "minimal") return COMPLIANT_TILE_PROVIDERS.satellite;
  if (theme === "memories") return COMPLIANT_TILE_PROVIDERS.terrain;
  return COMPLIANT_TILE_PROVIDERS.dark;
}

const TILE_SIZE = 256;

async function fetchTileBitmap(url: string, signal?: AbortSignal): Promise<ImageBitmap | null> {
  // Check local CacheStorage first
  let cache: Cache | null = null;
  if (typeof caches !== "undefined") {
    try {
      cache = await caches.open(TILE_CACHE_NAME);
      const cached = await cache.match(url);
      if (cached) {
        const blob = await cached.blob();
        return await createImageBitmap(blob);
      }
    } catch {
      cache = null;
    }
  }

  for (let attempt = 0; attempt < 2; attempt++) {
    const timeoutCtrl = new AbortController();
    const timer = setTimeout(() => timeoutCtrl.abort(), 8000);
    const onParentAbort = () => timeoutCtrl.abort();
    signal?.addEventListener("abort", onParentAbort, { once: true });
    try {
      const resp = await fetch(url, { mode: "cors", signal: timeoutCtrl.signal });
      if (resp.ok) {
        if (cache) {
          cache.put(url, resp.clone()).catch(() => {});
        }
        const blob = await resp.blob();
        return await createImageBitmap(blob);
      }
    } catch (err: any) {
      if (signal?.aborted) throw err;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onParentAbort);
    }
    if (signal?.aborted) throw new DOMException("Cancelled", "AbortError");
    await new Promise((r) => setTimeout(r, 120 * (attempt + 1)));
  }
  return null;
}

async function runWithRateLimit<T>(
  items: T[],
  concurrency: number,
  fn: (item: T) => Promise<void>,
  signal?: AbortSignal
): Promise<void> {
  let cursor = 0;
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (cursor < items.length) {
      if (signal?.aborted) throw new DOMException("Cancelled", "AbortError");
      const current = items[cursor++];
      await fn(current);
      await new Promise((r) => setTimeout(r, 35));
    }
  });
  await Promise.all(workers);
}

export interface StitchedMapCanvas {
  canvas: HTMLCanvasElement;
  labelCanvas?: HTMLCanvasElement | null;
  zoom: number;
  originWorldX: number;
  originWorldY: number;
  scaleX: number;
  scaleY: number;
  usedRealTiles: boolean;
  bounds: GeoBounds;
  attribution: string;
  project(lat: number, lng: number): [number, number];
  release(): void;
}

function drawProceduralMap(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  theme: VideoTheme,
  bounds: GeoBounds
): void {
  const grad = ctx.createRadialGradient(w * 0.5, h * 0.5, w * 0.05, w * 0.5, h * 0.5, Math.max(w, h) * 0.72);
  if (theme === "memories") {
    grad.addColorStop(0, "#dfd0b6");
    grad.addColorStop(1, "#bfa580");
  } else if (theme === "satellite" || theme === "minimal") {
    grad.addColorStop(0, "#18333a");
    grad.addColorStop(1, "#08121a");
  } else {
    grad.addColorStop(0, "#16243d");
    grad.addColorStop(1, "#070b14");
  }
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  ctx.strokeStyle = theme === "memories" ? "rgba(110,80,50,0.22)" : "rgba(56,189,248,0.14)";
  ctx.lineWidth = Math.max(1, w / 900);
  const step = Math.max(64, Math.round(w / 10));
  for (let x = 0; x < w; x += step) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, h);
    ctx.stroke();
  }
  for (let y = 0; y < h; y += step) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(w, y);
    ctx.stroke();
  }
  // Subtle topographic contours
  const seed = (bounds.min_lat + bounds.min_lng) * 0.12;
  ctx.strokeStyle = theme === "memories" ? "rgba(120,90,60,0.16)" : "rgba(34,211,238,0.09)";
  for (let r = w * 0.16; r < Math.max(w, h); r += w * 0.18) {
    ctx.beginPath();
    ctx.ellipse(
      w * 0.5 + Math.sin(r * 0.01 + seed) * w * 0.04,
      h * 0.5 + Math.cos(r * 0.01 - seed) * h * 0.04,
      r * 0.9,
      r * 1.1,
      0,
      0,
      Math.PI * 2
    );
    ctx.stroke();
  }
}

function chooseZoom(bounds: GeoBounds, targetW: number, targetH: number, maxZoom: number): number {
  for (let z = Math.min(15, maxZoom); z >= 3; z--) {
    const [x1, y1] = latLngToWorldPx(bounds.max_lat, bounds.min_lng, z, TILE_SIZE);
    const [x2, y2] = latLngToWorldPx(bounds.min_lat, bounds.max_lng, z, TILE_SIZE);
    if (Math.abs(x2 - x1) <= targetW * 1.35 && Math.abs(y2 - y1) <= targetH * 1.1) return z;
  }
  return 4;
}

let _neCache: any = null;
async function loadNaturalEarthGeoJson(): Promise<any | null> {
  if (_neCache) return _neCache;
  try {
    const resp = await fetch("/data/natural_earth_countries.json");
    if (!resp.ok) return null;
    _neCache = await resp.json();
    return _neCache;
  } catch {
    return null;
  }
}

function drawNaturalEarthCanvas(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  theme: VideoTheme,
  geo: any,
  project: (lat: number, lng: number) => [number, number]
): void {
  // Deep ocean background matching theme
  const grad = ctx.createRadialGradient(w * 0.5, h * 0.48, w * 0.05, w * 0.5, h * 0.5, Math.max(w, h) * 0.78);
  if (theme === "memories") {
    grad.addColorStop(0, "#d8e2e8");
    grad.addColorStop(1, "#b4c5d1");
  } else if (theme === "satellite" || theme === "minimal") {
    grad.addColorStop(0, "#0e293d");
    grad.addColorStop(1, "#061321");
  } else {
    grad.addColorStop(0, "#0f1c30");
    grad.addColorStop(1, "#060b14");
  }
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  // Subtle lat/lng graticule
  ctx.strokeStyle = theme === "memories" ? "rgba(60,80,100,0.14)" : "rgba(56,189,248,0.08)";
  ctx.lineWidth = Math.max(1, w / 1100);
  for (let lat = -60; lat <= 80; lat += 10) {
    const [, y] = project(lat, 0);
    if (y < -20 || y > h + 20) continue;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(w, y);
    ctx.stroke();
  }
  for (let lng = -180; lng <= 180; lng += 10) {
    const [x] = project(0, lng);
    if (x < -20 || x > w + 20) continue;
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, h);
    ctx.stroke();
  }

  const landFill =
    theme === "memories"
      ? "#efe3c8"
      : theme === "satellite" || theme === "minimal"
      ? "#1d3b32"
      : "#182438";
  const borderCol =
    theme === "memories"
      ? "rgba(120, 92, 60, 0.45)"
      : theme === "satellite" || theme === "minimal"
      ? "rgba(148, 197, 175, 0.35)"
      : "rgba(100, 145, 200, 0.32)";

  const drawRing = (ring: number[][]) => {
    if (!ring?.length) return;
    ctx.beginPath();
    for (let i = 0; i < ring.length; i++) {
      const [px, py] = project(ring[i][1], ring[i][0]);
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
  };

  ctx.fillStyle = landFill;
  ctx.strokeStyle = borderCol;
  ctx.lineWidth = Math.max(1, w / 720);

  for (const ft of geo?.features || []) {
    const geom = ft?.geometry;
    if (!geom) continue;
    if (geom.type === "Polygon") {
      for (const ring of geom.coordinates || []) {
        drawRing(ring);
        ctx.fill();
        ctx.stroke();
      }
    } else if (geom.type === "MultiPolygon") {
      for (const poly of geom.coordinates || []) {
        for (const ring of poly || []) {
          drawRing(ring);
          ctx.fill();
          ctx.stroke();
        }
      }
    }
  }
}

export async function buildSceneMapCanvas(params: {
  bounds: GeoBounds;
  theme: VideoTheme;
  mapLayer?: MapLayerId;
  width: number;
  height: number;
  offlineOnly: boolean;
  signal?: AbortSignal;
}): Promise<StitchedMapCanvas> {
  const { bounds, theme, mapLayer, width, height, offlineOnly, signal } = params;
  const provider = resolveProvider(theme, mapLayer);
  const padW = Math.round(width * 1.12);
  const padH = Math.round(height * 1.12);

  const canvas = document.createElement("canvas");
  canvas.width = padW;
  canvas.height = padH;
  const ctx = canvas.getContext("2d")!;

  let zoom = chooseZoom(bounds, width, height, provider.maxZoom);

  if (provider.id === "natural_earth") {
    const geo = await loadNaturalEarthGeoJson();
    const projectMerc = (lat: number, lng: number): [number, number] => {
      const [wxMin, wyMin] = latLngToWorldPx(bounds.max_lat, bounds.min_lng, zoom, TILE_SIZE);
      const [wxMax, wyMax] = latLngToWorldPx(bounds.min_lat, bounds.max_lng, zoom, TILE_SIZE);
      const [wx, wy] = latLngToWorldPx(lat, lng, zoom, TILE_SIZE);
      const tripW = Math.max(40, wxMax - wxMin);
      const tripH = Math.max(40, wyMax - wyMin);
      const fitScale = Math.max(0.45, Math.min(2.6, Math.min((width * 0.85) / tripW, (height * 0.64) / tripH)));
      const cropW = padW / fitScale;
      const cropH = padH / fitScale;
      const originX = (wxMin + wxMax) * 0.5 - cropW * 0.5;
      const originY = (wyMin + wyMax) * 0.5 - cropH * 0.54;
      return [(wx - originX) * fitScale, (wy - originY) * fitScale];
    };
    if (geo) {
      drawNaturalEarthCanvas(ctx, padW, padH, theme, geo, projectMerc);
    } else {
      drawProceduralMap(ctx, padW, padH, theme, bounds);
    }
    return {
      canvas,
      zoom,
      originWorldX: 0,
      originWorldY: 0,
      scaleX: 1,
      scaleY: 1,
      usedRealTiles: true,
      bounds,
      attribution: "Map data © Natural Earth (Public Domain)",
      project: projectMerc,
      release() {
        canvas.width = 0;
        canvas.height = 0;
      },
    };
  }

  if (offlineOnly) {
    drawProceduralMap(ctx, padW, padH, theme, bounds);
    return {
      canvas,
      zoom,
      originWorldX: 0,
      originWorldY: 0,
      scaleX: 1,
      scaleY: 1,
      usedRealTiles: false,
      bounds,
      attribution: "Offline procedural map",
      project(lat, lng) {
        const latSpan = Math.max(1e-5, bounds.max_lat - bounds.min_lat);
        const lngSpan = Math.max(1e-5, bounds.max_lng - bounds.min_lng);
        return [((lng - bounds.min_lng) / lngSpan) * padW, ((bounds.max_lat - lat) / latSpan) * padH];
      },
      release() {
        canvas.width = 0;
        canvas.height = 0;
      },
    };
  }

  const computeGrid = (z: number) => {
    const [wxMin, wyMin] = latLngToWorldPx(bounds.max_lat, bounds.min_lng, z, TILE_SIZE);
    const [wxMax, wyMax] = latLngToWorldPx(bounds.min_lat, bounds.max_lng, z, TILE_SIZE);
    const tripW = Math.max(40, wxMax - wxMin);
    const tripH = Math.max(40, wyMax - wyMin);
    const fitScale = Math.max(0.55, Math.min(2.6, Math.min((width * 0.85) / tripW, (height * 0.64) / tripH)));
    const cropW = padW / fitScale;
    const cropH = padH / fitScale;
    const originX = (wxMin + wxMax) * 0.5 - cropW * 0.5;
    const originY = (wyMin + wyMax) * 0.5 - cropH * 0.54;
    const minTx = Math.floor(originX / TILE_SIZE);
    const maxTx = Math.floor((originX + cropW) / TILE_SIZE);
    const minTy = Math.floor(originY / TILE_SIZE);
    const maxTy = Math.floor((originY + cropH) / TILE_SIZE);
    return { cropW, cropH, originX, originY, minTx, maxTx, minTy, maxTy };
  };

  let g = computeGrid(zoom);
  while ((g.maxTx - g.minTx + 1) * (g.maxTy - g.minTy + 1) > 42 && zoom > 3) {
    zoom--;
    g = computeGrid(zoom);
  }

  const worldTiles = 2 ** zoom;
  const tileCoords: Array<{ tx: number; ty: number }> = [];
  for (let tx = g.minTx; tx <= g.maxTx; tx++) {
    for (let ty = g.minTy; ty <= g.maxTy; ty++) {
      if (ty >= 0 && ty < worldTiles) tileCoords.push({ tx, ty });
    }
  }

  const rawCanvas = document.createElement("canvas");
  rawCanvas.width = Math.max(1, Math.ceil(g.cropW));
  rawCanvas.height = Math.max(1, Math.ceil(g.cropH));
  const rctx = rawCanvas.getContext("2d")!;
  rctx.fillStyle = "#0b1220";
  rctx.fillRect(0, 0, rawCanvas.width, rawCanvas.height);

  // Separate transparent label layer so city/state names (e.g. Bengaluru) stay ABOVE route lines!
  let rawLabelCanvas: HTMLCanvasElement | null = null;
  let lctx: CanvasRenderingContext2D | null = null;
  if (provider.overlayUrl) {
    rawLabelCanvas = document.createElement("canvas");
    rawLabelCanvas.width = rawCanvas.width;
    rawLabelCanvas.height = rawCanvas.height;
    lctx = rawLabelCanvas.getContext("2d");
  }

  let fetched = 0;
  let labelsFetched = 0;
  await runWithRateLimit(
    tileCoords,
    4,
    async ({ tx, ty }) => {
      const wrappedX = ((tx % worldTiles) + worldTiles) % worldTiles;
      const bmp = await fetchTileBitmap(provider.url(zoom, wrappedX, ty), signal);
      if (bmp) {
        rctx.drawImage(bmp, Math.round(tx * TILE_SIZE - g.originX), Math.round(ty * TILE_SIZE - g.originY), TILE_SIZE, TILE_SIZE);
        bmp.close();
        fetched++;
      }
      if (provider.overlayUrl && lctx) {
        const lbl = await fetchTileBitmap(provider.overlayUrl(zoom, wrappedX, ty), signal);
        if (lbl) {
          lctx.drawImage(lbl, Math.round(tx * TILE_SIZE - g.originX), Math.round(ty * TILE_SIZE - g.originY), TILE_SIZE, TILE_SIZE);
          lbl.close();
          labelsFetched++;
        }
      }
    },
    signal
  );

  const usedReal = fetched >= Math.max(1, Math.floor(tileCoords.length * 0.75));
  if (!usedReal) {
    rawCanvas.width = 0;
    rawCanvas.height = 0;
    if (rawLabelCanvas) {
      rawLabelCanvas.width = 0;
      rawLabelCanvas.height = 0;
    }
    drawProceduralMap(ctx, padW, padH, theme, bounds);
    return {
      canvas,
      zoom,
      originWorldX: 0,
      originWorldY: 0,
      scaleX: 1,
      scaleY: 1,
      usedRealTiles: false,
      bounds,
      attribution: "Offline procedural map",
      project(lat, lng) {
        const latSpan = Math.max(1e-5, bounds.max_lat - bounds.min_lat);
        const lngSpan = Math.max(1e-5, bounds.max_lng - bounds.min_lng);
        return [((lng - bounds.min_lng) / lngSpan) * padW, ((bounds.max_lat - lat) / latSpan) * padH];
      },
      release() {
        canvas.width = 0;
        canvas.height = 0;
      },
    };
  }

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(rawCanvas, 0, 0, padW, padH);
  // Immediately free raw stitched buffer
  rawCanvas.width = 0;
  rawCanvas.height = 0;

  let labelCanvas: HTMLCanvasElement | null = null;
  if (rawLabelCanvas && labelsFetched > 0) {
    labelCanvas = document.createElement("canvas");
    labelCanvas.width = padW;
    labelCanvas.height = padH;
    const flctx = labelCanvas.getContext("2d")!;
    flctx.imageSmoothingEnabled = true;
    flctx.imageSmoothingQuality = "high";
    flctx.drawImage(rawLabelCanvas, 0, 0, padW, padH);
  }
  if (rawLabelCanvas) {
    rawLabelCanvas.width = 0;
    rawLabelCanvas.height = 0;
  }

  const scaleX = padW / Math.max(1, g.cropW);
  const scaleY = padH / Math.max(1, g.cropH);
  return {
    canvas,
    labelCanvas,
    zoom,
    originWorldX: g.originX,
    originWorldY: g.originY,
    scaleX,
    scaleY,
    usedRealTiles: true,
    bounds,
    attribution: provider.attribution,
    project(lat, lng) {
      const [wx, wy] = latLngToWorldPx(lat, lng, zoom, TILE_SIZE);
      return [(wx - g.originX) * scaleX, (wy - g.originY) * scaleY];
    },
    release() {
      canvas.width = 0;
      canvas.height = 0;
      if (labelCanvas) {
        labelCanvas.width = 0;
        labelCanvas.height = 0;
      }
    },
  };
}
