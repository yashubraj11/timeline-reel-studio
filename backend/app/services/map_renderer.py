from __future__ import annotations

import math
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from io import BytesIO
from pathlib import Path
from typing import Dict, Optional, Tuple

import numpy as np
import requests
from PIL import Image, ImageDraw, ImageFilter

from app.models.schemas import VideoTheme
from app.utils.geo import latlng_to_world_px

TILE_SIZE = 256
BACKEND_DIR = Path(__file__).resolve().parents[2]
TILE_CACHE_DIR = BACKEND_DIR / "cache" / "tiles"
TILE_CACHE_DIR.mkdir(parents=True, exist_ok=True)

TILE_PROVIDERS: Dict[VideoTheme, Dict[str, str]] = {
    VideoTheme.DARK_MAP: {
        "name": "google_roadmap",
        "url": "https://mt1.google.com/vt/lyrs=m&x={x}&y={y}&z={z}",
    },
    VideoTheme.SATELLITE: {
        "name": "google_hybrid",
        "url": "https://mt1.google.com/vt/lyrs=y&x={x}&y={y}&z={z}",
    },
    VideoTheme.MINIMAL: {
        "name": "google_hybrid",
        "url": "https://mt1.google.com/vt/lyrs=y&x={x}&y={y}&z={z}",
    },
    VideoTheme.MEMORIES: {
        "name": "google_terrain",
        "url": "https://mt1.google.com/vt/lyrs=p&x={x}&y={y}&z={z}",
    },
}

_HEADERS = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
    "Accept": "image/avif,image/webp,image/apng,image/*,*/*;q=0.8",
    "Referer": "https://maps.google.com/",
}


def _generate_procedural_map(
    width: int,
    height: int,
    theme: VideoTheme,
    bounds: Dict[str, float],
) -> Image.Image:
    palettes = {
        VideoTheme.DARK_MAP: {
            "bg": np.array([10, 14, 24], dtype=np.float32),
            "glow": np.array([22, 36, 62], dtype=np.float32),
            "grid": (34, 48, 72, 95),
            "subgrid": (26, 36, 54, 48),
            "contour": (44, 72, 108, 60),
        },
        VideoTheme.SATELLITE: {
            "bg": np.array([12, 26, 30], dtype=np.float32),
            "glow": np.array([34, 62, 54], dtype=np.float32),
            "grid": (72, 108, 104, 65),
            "subgrid": (46, 74, 70, 35),
            "contour": (88, 128, 100, 52),
        },
        VideoTheme.MINIMAL: {
            "bg": np.array([244, 242, 237], dtype=np.float32),
            "glow": np.array([228, 224, 214], dtype=np.float32),
            "grid": (196, 192, 182, 110),
            "subgrid": (214, 210, 202, 70),
            "contour": (182, 178, 168, 75),
        },
        VideoTheme.MEMORIES: {
            "bg": np.array([240, 232, 218], dtype=np.float32),
            "glow": np.array([218, 202, 182], dtype=np.float32),
            "grid": (186, 166, 142, 90),
            "subgrid": (204, 186, 164, 55),
            "contour": (152, 168, 152, 70),
        },
    }
    pal = palettes[theme]

    y = np.linspace(-1.0, 1.0, height, dtype=np.float32)[:, None]
    x = np.linspace(-1.0, 1.0, width, dtype=np.float32)[None, :]
    radial = np.clip(1.0 - np.sqrt(x * x * 1.1 + y * y * 0.65), 0.0, 1.0)
    seed_phase = (bounds["min_lat"] + bounds["min_lng"]) * 0.15
    wave = 0.5 + 0.5 * np.sin(x * 4.2 + seed_phase) * np.cos(y * 3.8 - seed_phase)
    t = np.clip(radial * 0.65 + wave * 0.25, 0.0, 1.0)[..., None]
    rgb = np.clip(pal["bg"] * (1.0 - t) + pal["glow"] * t, 0, 255).astype(np.uint8)
    img = Image.fromarray(rgb).convert("RGBA")

    overlay = Image.new("RGBA", (width, height), (0, 0, 0, 0))
    draw = ImageDraw.Draw(overlay)
    cx, cy = width * 0.5, height * 0.5
    for r in range(120, max(width, height), 135):
        offset_x = math.sin(r * 0.02 + seed_phase) * 45
        offset_y = math.cos(r * 0.017 - seed_phase) * 55
        draw.ellipse(
            [cx - r * 0.9 + offset_x, cy - r * 1.15 + offset_y, cx + r * 0.9 + offset_x, cy + r * 1.15 + offset_y],
            outline=pal["contour"],
            width=2,
        )
    for gx in range(0, width, 256):
        draw.line([(gx, 0), (gx, height)], fill=pal["grid"], width=1)
    for gy in range(0, height, 256):
        draw.line([(0, gy), (width, gy)], fill=pal["grid"], width=1)

    composed = Image.alpha_composite(img, overlay)
    return composed.convert("RGB")


def _fetch_tile(provider_name: str, url_template: str, z: int, x: int, y: int) -> Optional[Image.Image]:
    n = 2 ** z
    if y < 0 or y >= n:
        return None
    x_wrapped = x % n
    cache_path = TILE_CACHE_DIR / provider_name / str(z) / str(x_wrapped) / f"{y}.png"
    if cache_path.exists():
        try:
            return Image.open(cache_path).convert("RGB")
        except Exception:
            pass

    url = url_template.format(z=z, x=x_wrapped, y=y)
    for attempt in range(3):
        try:
            resp = requests.get(url, headers=_HEADERS, timeout=7.0)
            if resp.status_code == 200 and resp.content:
                tile = Image.open(BytesIO(resp.content)).convert("RGB")
                cache_path.parent.mkdir(parents=True, exist_ok=True)
                tile.save(cache_path, format="PNG")
                return tile
        except Exception:
            pass
        if attempt < 2:
            time.sleep(0.25 * (attempt + 1))
    return None


def _fetch_tile_with_parent_fallback(
    provider_name: str, url_template: str, z: int, x: int, y: int
) -> Optional[Image.Image]:
    tile = _fetch_tile(provider_name, url_template, z, x, y)
    if tile is not None:
        return tile
    # Fallback to parent tile (z-1) cropped & scaled up so there is NEVER a black square!
    if z > 2:
        pz, px, py = z - 1, x // 2, y // 2
        ptile = _fetch_tile(provider_name, url_template, pz, px, py)
        if ptile is not None:
            qx = (x % 2) * (TILE_SIZE // 2)
            qy = (y % 2) * (TILE_SIZE // 2)
            sub = ptile.crop((qx, qy, qx + TILE_SIZE // 2, qy + TILE_SIZE // 2))
            return sub.resize((TILE_SIZE, TILE_SIZE), Image.Resampling.BICUBIC)
    return None


class SceneMapCanvas:
    """Represents a stitched Web Mercator map canvas cropped precisely to trip bounds."""

    def __init__(
        self,
        image: Image.Image,
        zoom: int,
        origin_world_x: float,
        origin_world_y: float,
        scale_x: float,
        scale_y: float,
        used_real_tiles: bool,
        bounds: Dict[str, float],
    ) -> None:
        self.image = image
        self.zoom = zoom
        self.origin_world_x = origin_world_x
        self.origin_world_y = origin_world_y
        self.scale_x = scale_x
        self.scale_y = scale_y
        self.used_real_tiles = used_real_tiles
        self.bounds = bounds
        self.width, self.height = image.size

    def project(self, lat: float, lng: float) -> Tuple[float, float]:
        if self.used_real_tiles:
            wx, wy = latlng_to_world_px(lat, lng, self.zoom, TILE_SIZE)
            return (wx - self.origin_world_x) * self.scale_x, (wy - self.origin_world_y) * self.scale_y
        b = self.bounds
        lat_span = max(1e-5, b["max_lat"] - b["min_lat"])
        lng_span = max(1e-5, b["max_lng"] - b["min_lng"])
        px = ((lng - b["min_lng"]) / lng_span) * self.width
        py = ((b["max_lat"] - lat) / lat_span) * self.height
        return px, py


def _choose_fractional_zoom_base(bounds: Dict[str, float], target_w: int, target_h: int) -> int:
    """
    Picks the zoom level whose raw pixel span is >= our safe framing box so we
    downscale/crop crisply to EXACT trip bounds (including 5-30 km local trips!)
    """
    safe_w = target_w * 0.84
    safe_h = target_h * 0.64
    for z in range(16, 2, -1):
        x1, y1 = latlng_to_world_px(bounds["max_lat"], bounds["min_lng"], z, TILE_SIZE)
        x2, y2 = latlng_to_world_px(bounds["min_lat"], bounds["max_lng"], z, TILE_SIZE)
        span_x = abs(x2 - x1)
        span_y = abs(y2 - y1)
        # Ensure tight local trips (5-30 km) get high-res city/street tiles
        if span_x <= target_w * 1.35 and span_y <= target_h * 1.10:
            return z
        if span_x <= safe_w and span_y <= safe_h:
            return z
    return 4


def render_map_canvas(
    bounds: Dict[str, float],
    theme: VideoTheme,
    target_w: int = 1080,
    target_h: int = 1920,
    offline_only: bool = False,
    map_layer_override: Optional[str] = None,
) -> SceneMapCanvas:
    pad_w = int(target_w * 1.18)
    pad_h = int(target_h * 1.18)

    if offline_only:
        zoom = _choose_fractional_zoom_base(bounds, target_w, target_h)
        center_lat = (bounds["min_lat"] + bounds["max_lat"]) * 0.5
        center_lng = (bounds["min_lng"] + bounds["max_lng"]) * 0.5
        cx, cy = latlng_to_world_px(center_lat, center_lng, zoom, TILE_SIZE)
        img = _generate_procedural_map(pad_w, pad_h, theme, bounds)
        return SceneMapCanvas(img, zoom, cx - pad_w * 0.5, cy - pad_h * 0.5, 1.0, 1.0, False, bounds)

    provider = TILE_PROVIDERS.get(theme, TILE_PROVIDERS[VideoTheme.DARK_MAP])
    if map_layer_override == "roadmap":
        provider = {"name": "google_roadmap", "url": "https://mt1.google.com/vt/lyrs=m&x={x}&y={y}&z={z}"}
    elif map_layer_override == "satellite":
        provider = {"name": "google_hybrid", "url": "https://mt1.google.com/vt/lyrs=y&x={x}&y={y}&z={z}"}
    elif map_layer_override == "terrain":
        provider = {"name": "google_terrain", "url": "https://mt1.google.com/vt/lyrs=p&x={x}&y={y}&z={z}"}
    elif map_layer_override == "dark":
        # Watermark-free Google Maps roadmap (night-graded cleanly in animation_engine!)
        provider = {"name": "google_roadmap", "url": "https://mt1.google.com/vt/lyrs=m&x={x}&y={y}&z={z}"}

    zoom = _choose_fractional_zoom_base(bounds, target_w, target_h)

    # Compute EXACT world pixel bounding box of the user's trip
    wx_min, wy_min = latlng_to_world_px(bounds["max_lat"], bounds["min_lng"], zoom, TILE_SIZE)
    wx_max, wy_max = latlng_to_world_px(bounds["min_lat"], bounds["max_lng"], zoom, TILE_SIZE)
    trip_w = max(40.0, wx_max - wx_min)
    trip_h = max(40.0, wy_max - wy_min)

    # Scale factor so the user's trip ALWAYS fills ~84% width or ~64% height cleanly!
    # Shift vertical center slightly downward (below top 22% HUD)
    usable_w = target_w * 0.86
    usable_h = target_h * 0.65
    fit_scale = min(usable_w / trip_w, usable_h / trip_h)
    fit_scale = max(0.55, min(2.4, fit_scale))

    world_crop_w = pad_w / fit_scale
    world_crop_h = pad_h / fit_scale

    trip_cx = (wx_min + wx_max) * 0.5
    trip_cy = (wy_min + wy_max) * 0.5
    # Place trip center at ~56% down the screen so top 24% HUD sits cleanly above!
    origin_x = trip_cx - world_crop_w * 0.5
    origin_y = trip_cy - world_crop_h * 0.55

    min_tx = int(math.floor(origin_x / TILE_SIZE))
    max_tx = int(math.floor((origin_x + world_crop_w) / TILE_SIZE))
    min_ty = int(math.floor(origin_y / TILE_SIZE))
    max_ty = int(math.floor((origin_y + world_crop_h) / TILE_SIZE))

    # Safety cap if bounds span half a continent
    while (max_tx - min_tx + 1) * (max_ty - min_ty + 1) > 48 and zoom > 2:
        zoom -= 1
        wx_min, wy_min = latlng_to_world_px(bounds["max_lat"], bounds["min_lng"], zoom, TILE_SIZE)
        wx_max, wy_max = latlng_to_world_px(bounds["min_lat"], bounds["max_lng"], zoom, TILE_SIZE)
        trip_w = max(40.0, wx_max - wx_min)
        trip_h = max(40.0, wy_max - wy_min)
        fit_scale = max(0.55, min(2.4, min(usable_w / trip_w, usable_h / trip_h)))
        world_crop_w = pad_w / fit_scale
        world_crop_h = pad_h / fit_scale
        trip_cx = (wx_min + wx_max) * 0.5
        trip_cy = (wy_min + wy_max) * 0.5
        origin_x = trip_cx - world_crop_w * 0.5
        origin_y = trip_cy - world_crop_h * 0.55
        min_tx = int(math.floor(origin_x / TILE_SIZE))
        max_tx = int(math.floor((origin_x + world_crop_w) / TILE_SIZE))
        min_ty = int(math.floor(origin_y / TILE_SIZE))
        max_ty = int(math.floor((origin_y + world_crop_h) / TILE_SIZE))

    raw_w = int(math.ceil(world_crop_w))
    raw_h = int(math.ceil(world_crop_h))
    stitched = Image.new("RGB", (max(1, raw_w), max(1, raw_h)), (14, 22, 30))

    coords_to_fetch = [
        (tx, ty)
        for tx in range(min_tx, max_tx + 1)
        for ty in range(min_ty, max_ty + 1)
    ]

    fetched = 0
    with ThreadPoolExecutor(max_workers=4) as pool:
        futs = {
            pool.submit(_fetch_tile_with_parent_fallback, provider["name"], provider["url"], zoom, tx, ty): (tx, ty)
            for tx, ty in coords_to_fetch
        }
        for fut in as_completed(futs):
            tx, ty = futs[fut]
            tile = fut.result()
            if tile is not None:
                paste_x = int(round(tx * TILE_SIZE - origin_x))
                paste_y = int(round(ty * TILE_SIZE - origin_y))
                stitched.paste(tile, (paste_x, paste_y))
                fetched += 1

    # Require at least 85% coverage so we NEVER output a half-tiled black square!
    used_real = fetched >= max(1, int(len(coords_to_fetch) * 0.85))
    if not used_real:
        final_img = _generate_procedural_map(pad_w, pad_h, theme, bounds)
        return SceneMapCanvas(final_img, zoom, origin_x, origin_y, 1.0, 1.0, False, bounds)

    final_img = stitched.resize((pad_w, pad_h), Image.Resampling.LANCZOS)
    actual_sx = pad_w / float(max(1.0, world_crop_w))
    actual_sy = pad_h / float(max(1.0, world_crop_h))
    return SceneMapCanvas(final_img, zoom, origin_x, origin_y, actual_sx, actual_sy, True, bounds)
