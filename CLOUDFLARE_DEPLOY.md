# Cloudflare Pages Deployment Guide — Timeline Reel Studio

This app runs **100% in the browser** using TypeScript, Web Workers, MapLibre GL JS, WebCodecs (`mp4-muxer`), and IndexedDB. No permanent Python server or Cloudflare Worker is needed, and Timeline JSON never leaves the user's device.

## Cloudflare Pages Settings
- **Repository:** `https://github.com/yashubraj11/timeline-reel-studio`
- **Framework preset:** `Vite`
- **Root directory:** `frontend`
- **Build command:** `npm run build`
- **Build output directory:** `dist`
- **Node version:** `20` (default)

## Included Production Config
- `frontend/public/_redirects` — SPA fallback (`/* /index.html 200`)
- `frontend/public/_headers` — Security headers (no cross-origin tile blocking)
- `frontend/public/samples/*.json` — Built-in demo Timeline files for instant testing

## Compliant Map Tile Providers
- Dark: CARTO Dark Matter (`© OpenStreetMap contributors © CARTO`)
- Roadmap: CARTO Voyager (`© OpenStreetMap contributors © CARTO`)
- Satellite: Esri World Imagery + CARTO Dark Labels
- Terrain: Esri World Topo Map

All tiles are fetched with CORS enabled, rate-limited (max 4 concurrent), and cached locally in browser `CacheStorage` (`trs-compliant-tiles-v1`). No Google Maps tiles are scraped.

## 4K Export Notes
- Export uses **WebCodecs H.264 + AAC** streamed scene-by-scene into `mp4-muxer`.
- Every `VideoFrame` and stitched scene canvas is closed/released immediately after encoding.
- The UI exposes **4K Portrait (`2160×3840`)** / **4K Landscape (`3840×2160`)** **only** when `VideoEncoder.isConfigSupported(...)` passes on the device (and disabled on mobile / low-memory `<4 GB`). **1080p** and **540p Preview** remain available as fallback.
