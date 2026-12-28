# Timeline Reel Studio

Convert exported **Google Maps Timeline JSON** files into **cinematic 9:16 vertical MP4 travel reels** (1080×1920 @ 30 FPS, H.264 + AAC) ready for Instagram Reels, YouTube Shorts, and TikTok.

## Key Features

- **Multi-Format Timeline Parser** — Supports modern `semanticSegments`, legacy Google Takeout `timelineObjects` (`placeVisit` / `activitySegment`), `rawSignals`, legacy `Records.json` (`locations`), and `timelinePath`.
- **Smart Normalization & Clustering** — Parses `geo:` / degree strings, E7 integers, and decimal lat/lng dicts; deduplicates GPS points; skips invalid/null-island coords and incomplete segments; clusters raw GPS points into coherent journeys instead of turning every point into a trip.
- **4 Cinematic Video Themes**
  - **Cinematic Dark Map** — Deep obsidian cartography, glowing neon routes, radar marker & sleek typography.
  - **Satellite Journey** — Satellite-style imagery, golden contrails & dramatic zooms.
  - **Minimal Travel** — Light architectural map, refined editorial serif typography & terracotta strokes.
  - **Travel Memories** — Warm vintage voyager palette, coral & teal ribbons & nostalgic film grain.
- **Real FFmpeg H.264 + AAC Rendering** — Pipes rendered frames directly to FFmpeg with smooth easing, glowing route drawing, pulsing moving marker, optional motion blur, subtle film grain, cross-dissolve transitions, and stereo ambient soundtrack with automatic fade-in/fade-out.
- **Journey Ranking & Storyboard Engine** — Scores trips by distance, mode novelty, geographic spread, and uniqueness; builds a 7-scene storyboard scaled precisely to 15, 30, 45, or 60 seconds using only real data from your export.
- **Privacy-First Controls** — Automatically detects & generalizes Home/Work zones, supports custom exclusion radii, hides exact coordinates, offers **Offline Procedural Map Only** mode (zero external tile requests), and deletes uploaded source JSON files after processing by default.
- **Built-in Soundtrack Synthesizer + Custom Upload** — 4 royalty-free ambient soundtracks generated locally with NumPy/SciPy (no API key required) plus optional MP3/WAV upload.

## Project Structure

```
timeline-reel-studio/
├── backend/
│   ├── app/
│   │   ├── main.py
│   │   ├── api/routes.py
│   │   ├── models/schemas.py
│   │   ├── services/
│   │   │   ├── timeline_parser.py
│   │   │   ├── timeline_normalizer.py
│   │   │   ├── privacy_filter.py
│   │   │   ├── journey_processor.py
│   │   │   ├── route_processor.py
│   │   │   ├── storyboard_generator.py
│   │   │   ├── map_renderer.py
│   │   │   ├── animation_engine.py
│   │   │   ├── audio_processor.py
│   │   │   └── video_renderer.py
│   │   └── utils/
│   ├── samples/          # Built-in sample Timeline JSON exports
│   ├── tests/            # Unit & end-to-end MP4 verification tests
│   ├── output/           # Rendered MP4 files
│   ├── temp/             # Temporary uploads (auto-deleted)
│   └── cache/tiles/      # Cached Web Mercator map tiles
└── frontend/
    └── src/
        ├── App.jsx
        ├── api.js
        └── components/
```

## Prerequisites

- **Python 3.10+** (tested on Python 3.11)
- **Node.js 18+** & npm
- **FFmpeg** & **FFprobe** installed and available on `PATH`

## Setup & Running Locally

### 1. Start the Backend (FastAPI)

```powershell
cd backend
python -m pip install -r requirements.txt
uvicorn app.main:app --host 127.0.0.1 --port 8000 --reload
```

API docs available at `http://127.0.0.1:8000/docs`.

### 2. Start the Frontend (React + Vite + Tailwind)

```powershell
cd frontend
npm install
npm run dev
```

Open `http://localhost:5173` in your browser.

### 3. Run Automated Tests (Includes Real MP4 Verification)

```powershell
cd backend
python tests/test_pipeline.py
```

## Map Tiles & API Keys

- **No API keys are required.**
- Default map tiles use public CARTO (Dark Matter, Positron, Voyager) and Esri World Imagery basemaps, cached locally in `backend/cache/tiles/`.
- Only coarse Web Mercator tile coordinates (`z/x/y`) for your trip's bounding box are requested — raw Timeline JSON is never transmitted.
- For **100% offline / zero external requests**, enable **"Offline procedural map only"** in the Location Privacy Controls panel.

## Privacy Guarantees

- Home and Work visits are automatically detected, generalized, and journey endpoints trimmed.
- Uploaded JSON files and temporary synthesized audio are deleted automatically after processing by default.
- Generated MP4 videos stay strictly local and are never automatically published.
