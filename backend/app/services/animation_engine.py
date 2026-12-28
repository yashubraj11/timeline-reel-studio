from __future__ import annotations

import math
from dataclasses import dataclass
from pathlib import Path
from typing import Dict, List, Optional, Tuple

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

from app.models.schemas import JourneySegment, StoryboardScene, VideoTheme
from app.services.map_renderer import SceneMapCanvas
from app.services.route_processor import prepare_journey_polyline
from app.utils.geo import format_distance


@dataclass(frozen=True)
class ThemeStyle:
    id: VideoTheme
    label: str
    description: str
    route_primary: Tuple[int, int, int]
    route_secondary: Tuple[int, int, int]
    route_glow: Tuple[int, int, int]
    marker_core: Tuple[int, int, int]
    text_primary: Tuple[int, int, int]
    text_secondary: Tuple[int, int, int]
    accent: Tuple[int, int, int]
    card_bg: Tuple[int, int, int, int]
    card_border: Tuple[int, int, int, int]
    vignette_strength: float
    grain_amount: float
    dark_scrim: bool
    scrim_color: Tuple[int, int, int]


THEME_STYLES: Dict[VideoTheme, ThemeStyle] = {
    VideoTheme.DARK_MAP: ThemeStyle(
        id=VideoTheme.DARK_MAP,
        label="Cinematic Dark Map",
        description="Watermark-free Night Google Map with glowing white-core neon routes, city labels & directional arrow.",
        route_primary=(0, 245, 160),
        route_secondary=(16, 185, 129),
        route_glow=(0, 255, 170),
        marker_core=(236, 253, 245),
        text_primary=(240, 253, 244),
        text_secondary=(148, 197, 176),
        accent=(0, 245, 160),
        card_bg=(7, 20, 18, 212),
        card_border=(0, 245, 160, 130),
        vignette_strength=0.68,
        grain_amount=4.5,
        dark_scrim=True,
        scrim_color=(4, 11, 14),
    ),
    VideoTheme.SATELLITE: ThemeStyle(
        id=VideoTheme.SATELLITE,
        label="Satellite Journey",
        description="Google Satellite + City/State Labels, glowing white-core neon routes, starfield horizon & arrow flow.",
        route_primary=(251, 191, 36),
        route_secondary=(239, 68, 68),
        route_glow=(245, 158, 11),
        marker_core=(255, 255, 255),
        text_primary=(255, 255, 255),
        text_secondary=(226, 232, 240),
        accent=(239, 68, 68),
        card_bg=(8, 15, 24, 196),
        card_border=(255, 255, 255, 95),
        vignette_strength=0.62,
        grain_amount=3.5,
        dark_scrim=True,
        scrim_color=(2, 5, 12),
    ),
    VideoTheme.MINIMAL: ThemeStyle(
        id=VideoTheme.MINIMAL,
        label="Minimal Travel",
        description="Satellite Journey view with vivid routes & live vehicle mode icons (Car, Bike, Flight, Train, Bus, Walk) instead of arrows.",
        route_primary=(34, 211, 238),
        route_secondary=(251, 191, 36),
        route_glow=(34, 211, 238),
        marker_core=(255, 255, 255),
        text_primary=(255, 255, 255),
        text_secondary=(226, 232, 240),
        accent=(34, 211, 238),
        card_bg=(8, 15, 24, 196),
        card_border=(255, 255, 255, 95),
        vignette_strength=0.62,
        grain_amount=3.5,
        dark_scrim=True,
        scrim_color=(2, 5, 12),
    ),
    VideoTheme.MEMORIES: ThemeStyle(
        id=VideoTheme.MEMORIES,
        label="Travel Memories",
        description="Vintage parchment Google Terrain atlas, dashed multi-color routes, warm film grain & directional arrow.",
        route_primary=(30, 58, 95),
        route_secondary=(146, 64, 14),
        route_glow=(180, 120, 60),
        marker_core=(255, 248, 235),
        text_primary=(44, 30, 20),
        text_secondary=(104, 78, 54),
        accent=(180, 83, 9),
        card_bg=(252, 246, 232, 232),
        card_border=(146, 110, 72, 110),
        vignette_strength=0.40,
        grain_amount=6.5,
        dark_scrim=False,
        scrim_color=(226, 207, 174),
    ),
}

MINIMAL_PIN_PALETTE: List[Tuple[int, int, int]] = [
    (59, 130, 246),   # blue
    (139, 92, 246),   # violet
    (34, 197, 94),    # green
    (249, 115, 22),   # orange
    (239, 68, 68),    # red
]


def _load_font(candidates: List[str], size: int) -> ImageFont.FreeTypeFont:
    font_dirs = [Path("C:/Windows/Fonts"), Path("/usr/share/fonts/truetype/dejavu")]
    for name in candidates:
        for d in font_dirs:
            p = d / name
            if p.exists():
                try:
                    return ImageFont.truetype(str(p), size=size)
                except Exception:
                    pass
    return ImageFont.load_default()


def _hex_to_rgb(hex_color: Optional[str], fallback: Tuple[int, int, int]) -> Tuple[int, int, int]:
    if not hex_color or not isinstance(hex_color, str):
        return fallback
    h = hex_color.strip().lstrip("#")
    if len(h) != 6:
        return fallback
    try:
        return (int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16))
    except ValueError:
        return fallback


def _ease_out_cubic(t: float) -> float:
    t = max(0.0, min(1.0, t))
    return 1.0 - (1.0 - t) ** 3


def _ease_in_out_cubic(t: float) -> float:
    t = max(0.0, min(1.0, t))
    return 4 * t * t * t if t < 0.5 else 1 - ((-2 * t + 2) ** 3) / 2


def _draw_dashed_polyline(
    draw: ImageDraw.ImageDraw,
    pts: List[Tuple[float, float]],
    color: Tuple[int, int, int, int],
    width: int = 4,
    dash_px: float = 16.0,
    gap_px: float = 12.0,
) -> None:
    if len(pts) < 2:
        return
    draw_on = True
    remaining = dash_px
    for i in range(len(pts) - 1):
        x0, y0 = pts[i]
        x1, y1 = pts[i + 1]
        dx = x1 - x0
        dy = y1 - y0
        seg_len = math.hypot(dx, dy)
        if seg_len < 1e-3:
            continue
        pos = 0.0
        while pos < seg_len:
            step = min(remaining, seg_len - pos)
            if draw_on:
                t0 = pos / seg_len
                t1 = (pos + step) / seg_len
                sx0, sy0 = x0 + dx * t0, y0 + dy * t0
                sx1, sy1 = x0 + dx * t1, y0 + dy * t1
                draw.line([(sx0, sy0), (sx1, sy1)], fill=color, width=width)
            pos += step
            remaining -= step
            if remaining <= 1e-3:
                draw_on = not draw_on
                remaining = dash_px if draw_on else gap_px


def _draw_teardrop_pin(
    draw: ImageDraw.ImageDraw,
    cx: float,
    tip_y: float,
    size: float,
    color: Tuple[int, int, int],
    inner_color: Tuple[int, int, int] = (255, 255, 255),
) -> None:
    r = size * 0.44
    head_y = tip_y - size * 0.62
    # Shadow under pin tip
    draw.ellipse(
        [cx - r * 0.6, tip_y - size * 0.1, cx + r * 0.6, tip_y + size * 0.08],
        fill=(0, 0, 0, 68),
    )
    # Teardrop body (triangle + circle)
    poly = [
        (cx, tip_y),
        (cx - r * 0.88, head_y + r * 0.35),
        (cx + r * 0.88, head_y + r * 0.35),
    ]
    draw.polygon(poly, fill=(*color, 255))
    draw.ellipse([cx - r, head_y - r, cx + r, head_y + r], fill=(*color, 255))
    ir = r * 0.42
    draw.ellipse([cx - ir, head_y - ir, cx + ir, head_y + ir], fill=(*inner_color, 255))


def _draw_rotated_arrow(
    base: Image.Image,
    cx: float,
    cy: float,
    angle_rad: float,
    size: float,
    color: Tuple[int, int, int],
) -> None:
    """Draws a crisp glowing directional navigation arrow pointing along the route tangent."""
    s = max(22, int(size))
    pad = s // 2
    img = Image.new("RGBA", (s + pad * 2, s + pad * 2), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    mx, my = img.width / 2.0, img.height / 2.0
    u = s * 0.48
    arrow_pts = [
        (mx + u, my),
        (mx - u * 0.65, my - u * 0.56),
        (mx - u * 0.28, my),
        (mx - u * 0.65, my + u * 0.56),
    ]
    d.polygon(arrow_pts, fill=(*color, 255), outline=(255, 255, 255, 240))
    rot = img.rotate(-math.degrees(angle_rad), resample=Image.Resampling.BICUBIC, expand=True)
    base.alpha_composite(rot, (int(round(cx - rot.width / 2.0)), int(round(cy - rot.height / 2.0))))


def _clean_place_text(text: Optional[str]) -> Optional[str]:
    if not text:
        return None
    t = text.strip()
    if not t or "°" in t:
        return None
    low = t.lower()
    if low in ("home area", "home residence"):
        return "Home"
    banned = ("private area", "work area", "departure area", "arrival area", "excluded zone")
    if any(b in low for b in banned):
        return None
    return t


def _is_clean_place_name(text: Optional[str]) -> bool:
    return _clean_place_text(text) is not None


def _draw_rotated_plane(
    base: Image.Image,
    cx: float,
    cy: float,
    angle_rad: float,
    size: float,
    color: Tuple[int, int, int] = (63, 63, 70),
) -> None:
    s = max(24, int(size))
    pad = s // 2
    img = Image.new("RGBA", (s + pad * 2, s + pad * 2), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    mx, my = img.width / 2.0, img.height / 2.0
    u = s * 0.46
    # Sleek top-down plane pointing RIGHT (0 rad)
    plane_pts = [
        (mx + u, my),                         # nose
        (mx + u * 0.25, my - u * 0.16),       # right fuselage
        (mx - u * 0.10, my - u * 0.92),       # right wing tip
        (mx - u * 0.30, my - u * 0.92),       # right wing back
        (mx - u * 0.16, my - u * 0.15),       # inner fuselage
        (mx - u * 0.68, my - u * 0.12),       # tail base
        (mx - u * 0.92, my - u * 0.42),       # right tail wing
        (mx - u * 1.00, my - u * 0.42),
        (mx - u * 0.84, my),                  # tail tip
        (mx - u * 1.00, my + u * 0.42),
        (mx - u * 0.92, my + u * 0.42),       # left tail wing
        (mx - u * 0.68, my + u * 0.12),
        (mx - u * 0.16, my + u * 0.15),
        (mx - u * 0.30, my + u * 0.92),       # left wing back
        (mx - u * 0.10, my + u * 0.92),       # left wing tip
        (mx + u * 0.25, my + u * 0.16),
    ]
    d.polygon(plane_pts, fill=(*color, 245))
    # PIL rotates counter-clockwise in degrees
    rot = img.rotate(-math.degrees(angle_rad), resample=Image.Resampling.BICUBIC, expand=True)
    px = int(round(cx - rot.width / 2.0))
    py = int(round(cy - rot.height / 2.0))
    base.alpha_composite(rot, (px, py))


def _draw_dotted_polyline(
    draw: ImageDraw.ImageDraw,
    pts: List[Tuple[float, float]],
    color: Tuple[int, int, int, int],
    dot_radius: float = 3.0,
    step_px: float = 14.0,
) -> None:
    if len(pts) < 2:
        return
    accum = 0.0
    draw.ellipse(
        [pts[0][0] - dot_radius, pts[0][1] - dot_radius, pts[0][0] + dot_radius, pts[0][1] + dot_radius],
        fill=color,
    )
    for i in range(1, len(pts)):
        x0, y0 = pts[i - 1]
        x1, y1 = pts[i]
        dx, dy = x1 - x0, y1 - y0
        seg = math.hypot(dx, dy)
        if seg < 1e-3:
            continue
        pos = step_px - accum
        while pos <= seg:
            t = pos / seg
            px, py = x0 + dx * t, y0 + dy * t
            draw.ellipse(
                [px - dot_radius, py - dot_radius, px + dot_radius, py + dot_radius],
                fill=color,
            )
            pos += step_px
        accum = seg - (pos - step_px)


def _draw_rail_ties(
    draw: ImageDraw.ImageDraw,
    pts: List[Tuple[float, float]],
    color: Tuple[int, int, int, int],
    half_len: float = 7.0,
    step_px: float = 18.0,
    width: int = 2,
) -> None:
    if len(pts) < 2:
        return
    accum = 0.0
    for i in range(1, len(pts)):
        x0, y0 = pts[i - 1]
        x1, y1 = pts[i]
        dx, dy = x1 - x0, y1 - y0
        seg = math.hypot(dx, dy)
        if seg < 1e-3:
            continue
        nx, ny = -dy / seg, dx / seg
        pos = step_px - accum
        while pos <= seg:
            t = pos / seg
            px, py = x0 + dx * t, y0 + dy * t
            draw.line(
                [(px - nx * half_len, py - ny * half_len), (px + nx * half_len, py + ny * half_len)],
                fill=color,
                width=width,
            )
            pos += step_px
        accum = seg - (pos - step_px)


def _draw_styled_route(
    gdraw: Optional[ImageDraw.ImageDraw],
    rdraw: ImageDraw.ImageDraw,
    pts: List[Tuple[float, float]],
    route_style: str,
    color: Tuple[int, int, int],
    sc,
    active: bool = True,
    is_dashed_theme: bool = False,
) -> None:
    if len(pts) < 2:
        return
    rs = (route_style or "car").lower()
    glow_alpha = 195 if active else 92
    line_alpha = 255 if active else 148
    core_alpha = 250 if active else 0
    w_glow = sc(22) if active else max(2, sc(3))
    w_main = max(3, sc(8)) if active else max(2, sc(3))

    if is_dashed_theme:
        _draw_dashed_polyline(rdraw, pts, color=(*color, 235 if active else 210), width=max(2, sc(4)), dash_px=sc(14), gap_px=sc(10))
        return

    if rs in ("unknown", "low_confidence"):
        if gdraw is not None:
            gdraw.line(pts, fill=(*color, 95 if active else 48), width=sc(12) if active else max(2, sc(2)), joint="curve")
        _draw_dashed_polyline(rdraw, pts, color=(*color, 175 if active else 115), width=max(2, sc(5) if active else sc(3)), dash_px=sc(10), gap_px=sc(10))
        return

    if rs == "flight_arc_dashed":
        if gdraw is not None:
            gdraw.line(pts, fill=(*color, 115 if active else 55), width=sc(14) if active else max(2, sc(2)), joint="curve")
        _draw_dashed_polyline(rdraw, pts, color=(*color, 235 if active else 155), width=max(2, sc(5) if active else sc(3)), dash_px=sc(16), gap_px=sc(12))
        return

    if rs == "ferry":
        if gdraw is not None:
            gdraw.line(pts, fill=(*color, 145 if active else 68), width=sc(16) if active else max(2, sc(2)), joint="curve")
        _draw_dashed_polyline(rdraw, pts, color=(*color, line_alpha), width=max(2, sc(6) if active else sc(3)), dash_px=sc(20), gap_px=sc(10))
        if active:
            _draw_dashed_polyline(rdraw, pts, color=(255, 255, 255, 230), width=max(1, sc(2)), dash_px=sc(20), gap_px=sc(10))
        return

    if rs == "cycle":
        if gdraw is not None:
            gdraw.line(pts, fill=(*color, 150 if active else 70), width=sc(16) if active else max(2, sc(2)), joint="curve")
        _draw_dashed_polyline(rdraw, pts, color=(*color, line_alpha), width=max(2, sc(6) if active else sc(3)), dash_px=sc(12), gap_px=sc(7))
        return

    if rs == "footpath":
        if gdraw is not None:
            gdraw.line(pts, fill=(*color, 125 if active else 60), width=sc(12) if active else max(2, sc(2)), joint="curve")
        _draw_dotted_polyline(rdraw, pts, color=(*color, line_alpha), dot_radius=max(2.0, sc(4 if active else 2.5)), step_px=sc(13))
        if active:
            _draw_dotted_polyline(rdraw, pts, color=(255, 255, 255, 240), dot_radius=max(1.2, sc(2)), step_px=sc(13))
        return

    if rs == "rail":
        if gdraw is not None:
            gdraw.line(pts, fill=(*color, glow_alpha), width=w_glow, joint="curve")
        _draw_rail_ties(rdraw, pts, color=(*color, line_alpha), half_len=sc(8 if active else 5), step_px=sc(18), width=max(2, sc(2)))
        rdraw.line(pts, fill=(*color, line_alpha), width=max(2, sc(6 if active else 3)), joint="curve")
        if core_alpha:
            rdraw.line(pts, fill=(255, 255, 255, core_alpha), width=max(2, sc(2)), joint="curve")
        return

    if rs == "bus":
        if gdraw is not None:
            gdraw.line(pts, fill=(*color, glow_alpha), width=sc(24 if active else 3), joint="curve")
        rdraw.line(pts, fill=(*color, line_alpha), width=max(3, sc(10 if active else 4)), joint="curve")
        if active:
            _draw_dashed_polyline(rdraw, pts, color=(255, 255, 255, 235), width=max(1, sc(2)), dash_px=sc(14), gap_px=sc(10))
        return

    # motorcycle, car, passenger_vehicle, flight_arc: bold luminous track + crisp core
    w_m_glow = sc(24 if (active and rs == "motorcycle") else (22 if active else 3))
    if gdraw is not None:
        gdraw.line(pts, fill=(*color, glow_alpha), width=w_m_glow, joint="curve")
    rdraw.line(pts, fill=(*color, line_alpha), width=w_main, joint="curve")
    if core_alpha:
        rdraw.line(pts, fill=(255, 255, 255, core_alpha), width=max(2, sc(3)), joint="curve")


def _draw_vehicle_mode_icon(
    base: Image.Image,
    cx: float,
    cy: float,
    angle_rad: float,
    size: float,
    icon_key: str,
    accent_color: Tuple[int, int, int],
) -> None:
    """
    Renders clean, borderless (NO circle background!) 4x supersampled vehicle icons
    directly over the route with a soft silhouette drop-shadow and directional heading.
    """
    key = (icon_key or "pin").lower()
    ss = 4  # 4x supersampling for silky-smooth anti-aliased silhouettes
    logical = max(38, int(round(size * 1.18)))
    dim = logical * ss
    pad = 12 * ss
    W = dim + pad * 2
    H = dim + pad * 2
    mx, my = W * 0.5, H * 0.5
    u = dim * 0.44

    # High-res transparent sprite sheet (facing RIGHT by default)
    sprite = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(sprite)

    fg_white = (250, 252, 255, 255)
    fg_silver = (206, 214, 226, 255)
    glass = (16, 32, 52, 245)
    tire = (22, 26, 34, 255)
    rim = (226, 232, 240, 255)
    acc = (*accent_color, 255)
    headlight = (254, 243, 199, 255)
    lw = max(3, int(round(u * 0.13)))

    if key == "plane":
        # Sleek jetliner facing RIGHT (later rotated by full angle_rad)
        # Swept main wings + tail stabilizers
        d.polygon(
            [
                (mx + u * 0.20, my),
                (mx - u * 0.30, my - u * 0.98),
                (mx - u * 0.52, my - u * 0.96),
                (mx - u * 0.20, my),
                (mx - u * 0.52, my + u * 0.96),
                (mx - u * 0.30, my + u * 0.98),
            ],
            fill=fg_white,
        )
        # Rear stabilizer
        d.polygon(
            [
                (mx - u * 0.56, my),
                (mx - u * 0.96, my - u * 0.44),
                (mx - u * 1.06, my - u * 0.42),
                (mx - u * 0.80, my),
                (mx - u * 1.06, my + u * 0.42),
                (mx - u * 0.96, my + u * 0.44),
            ],
            fill=fg_silver,
        )
        # Wing engine pods + accent wingtips
        for sign in (-1, 1):
            d.rounded_rectangle(
                [mx - u * 0.20, my + sign * u * 0.36 - u * 0.08, mx + u * 0.08, my + sign * u * 0.36 + u * 0.08],
                radius=max(2, int(u * 0.06)),
                fill=acc,
            )
        # Fuselage
        d.polygon(
            [
                (mx + u * 1.04, my),
                (mx + u * 0.62, my - u * 0.15),
                (mx - u * 0.88, my - u * 0.11),
                (mx - u * 1.02, my),
                (mx - u * 0.88, my + u * 0.11),
                (mx + u * 0.62, my + u * 0.15),
            ],
            fill=fg_white,
        )
        # Cockpit visor
        d.polygon(
            [
                (mx + u * 0.88, my),
                (mx + u * 0.62, my - u * 0.09),
                (mx + u * 0.54, my),
                (mx + u * 0.62, my + u * 0.09),
            ],
            fill=glass,
        )

    elif key == "car":
        # Modern sleek coupe/SUV side silhouette facing RIGHT (no circle!)
        d.polygon(
            [
                (mx - u * 0.96, my + u * 0.22),
                (mx - u * 0.94, my - u * 0.08),
                (mx - u * 0.58, my - u * 0.46),
                (mx + u * 0.20, my - u * 0.46),
                (mx + u * 0.56, my - u * 0.08),
                (mx + u * 0.98, my + u * 0.00),
                (mx + u * 1.02, my + u * 0.22),
                (mx + u * 0.92, my + u * 0.30),
                (mx - u * 0.90, my + u * 0.30),
            ],
            fill=fg_white,
        )
        # Glossy tinted side cabin windows
        d.polygon(
            [
                (mx - u * 0.48, my - u * 0.08),
                (mx - u * 0.38, my - u * 0.36),
                (mx + u * 0.14, my - u * 0.36),
                (mx + u * 0.44, my - u * 0.08),
            ],
            fill=glass,
        )
        # Window B-pillar divider + accent belt stripe + glowing headlight
        d.line([(mx - u * 0.08, my - u * 0.36), (mx - u * 0.08, my - u * 0.06)], fill=fg_white, width=max(2, lw // 2))
        d.line([(mx - u * 0.86, my + u * 0.06), (mx + u * 0.90, my + u * 0.06)], fill=acc, width=max(2, lw // 2))
        d.ellipse([mx + u * 0.84, my - u * 0.02, mx + u * 1.02, my + u * 0.14], fill=headlight)
        # Defined wheels + silver alloy hubs
        wr = u * 0.26
        wy = my + u * 0.30
        for wx in (mx - u * 0.54, mx + u * 0.56):
            d.ellipse([wx - wr, wy - wr, wx + wr, wy + wr], fill=tire, outline=fg_silver, width=max(2, lw // 2))
            ir = wr * 0.46
            d.ellipse([wx - ir, wy - ir, wx + ir, wy + ir], fill=rim)

    elif key == "motorcycle":
        # Crisp sport motorcycle silhouette facing RIGHT (no circle!)
        wr = u * 0.31
        lx, rx, wy = mx - u * 0.60, mx + u * 0.60, my + u * 0.28
        for wx in (lx, rx):
            d.ellipse([wx - wr, wy - wr, wx + wr, wy + wr], fill=(14, 18, 26, 220), outline=fg_white, width=lw)
            ir = wr * 0.44
            d.ellipse([wx - ir, wy - ir, wx + ir, wy + ir], fill=rim)
        # Swingarm, engine core & front telescopic fork
        d.line([(lx, wy), (mx - u * 0.12, my + u * 0.08), (mx + u * 0.24, my - u * 0.38), (rx, wy)], fill=fg_silver, width=lw)
        d.polygon(
            [
                (mx - u * 0.72, my - u * 0.26),
                (mx - u * 0.38, my - u * 0.22),
                (mx - u * 0.08, my - u * 0.42),
                (mx + u * 0.34, my - u * 0.44),
                (mx + u * 0.56, my - u * 0.14),
                (mx + u * 0.10, my + u * 0.06),
                (mx - u * 0.34, my - u * 0.04),
            ],
            fill=acc,
        )
        # White fairing trim + handlebars + bright headlight
        d.line([(mx - u * 0.08, my - u * 0.40), (mx + u * 0.34, my - u * 0.40)], fill=fg_white, width=lw)
        d.line([(mx + u * 0.20, my - u * 0.58), (mx + u * 0.36, my - u * 0.40)], fill=fg_white, width=lw)
        d.ellipse([mx + u * 0.44, my - u * 0.30, mx + u * 0.66, my - u * 0.10], fill=headlight)

    elif key == "cycle":
        # Clean sport road bicycle facing RIGHT
        wr = u * 0.30
        lx, rx, wy = mx - u * 0.58, mx + u * 0.58, my + u * 0.26
        for wx in (lx, rx):
            d.ellipse([wx - wr, wy - wr, wx + wr, wy + wr], outline=fg_white, width=max(3, lw - 1))
            d.ellipse([wx - wr * 0.20, wy - wr * 0.20, wx + wr * 0.20, wy + wr * 0.20], fill=acc)
        cx_p, cy_p = mx - u * 0.04, wy
        tx_p, ty_p = mx + u * 0.26, my - u * 0.28
        sx_p, sy_p = mx - u * 0.26, my - u * 0.28
        frame_w = max(3, lw - 1)
        d.line([(lx, wy), (cx_p, cy_p), (tx_p, ty_p), (sx_p, sy_p), (lx, wy)], fill=acc, width=frame_w)
        d.line([(tx_p, ty_p), (rx, wy)], fill=fg_white, width=frame_w)
        d.line([(sx_p, sy_p), (cx_p, cy_p)], fill=fg_white, width=frame_w)
        # Saddle + drop handlebars
        d.line([(sx_p - u * 0.16, sy_p - u * 0.06), (sx_p + u * 0.10, sy_p - u * 0.06)], fill=fg_white, width=lw)
        d.line([(tx_p - u * 0.04, ty_p - u * 0.14), (tx_p + u * 0.22, ty_p - u * 0.12)], fill=fg_white, width=frame_w)

    elif key == "bus":
        # Sleek modern transit coach facing RIGHT
        d.rounded_rectangle(
            [mx - u * 0.94, my - u * 0.44, mx + u * 0.94, my + u * 0.28],
            radius=max(3, int(u * 0.18)),
            fill=fg_white,
        )
        d.polygon(
            [
                (mx + u * 0.50, my - u * 0.44),
                (mx + u * 0.90, my - u * 0.44),
                (mx + u * 0.98, my + u * 0.04),
                (mx + u * 0.50, my + u * 0.04),
            ],
            fill=glass,
        )
        d.rounded_rectangle([mx - u * 0.80, my - u * 0.30, mx + u * 0.42, my + u * 0.02], radius=3, fill=glass)
        for wx in (-u * 0.42, -u * 0.02):
            d.line([(mx + wx, my - u * 0.30), (mx + wx, my + u * 0.02)], fill=fg_white, width=max(2, lw // 2))
        d.line([(mx - u * 0.90, my + u * 0.14), (mx + u * 0.92, my + u * 0.14)], fill=acc, width=max(3, lw // 2))
        wr = u * 0.22
        wy = my + u * 0.28
        for wx in (mx - u * 0.54, mx + u * 0.56):
            d.ellipse([wx - wr, wy - wr, wx + wr, wy + wr], fill=tire, outline=fg_silver, width=max(2, lw // 2))
            ir = wr * 0.44
            d.ellipse([wx - ir, wy - ir, wx + ir, wy + ir], fill=rim)

    elif key in ("train", "subway"):
        # High-speed aerodynamic bullet train / metro facing RIGHT
        d.polygon(
            [
                (mx - u * 0.96, my + u * 0.22),
                (mx - u * 0.96, my - u * 0.36),
                (mx + u * 0.48, my - u * 0.36),
                (mx + u * 0.98, my + u * 0.06),
                (mx + u * 1.02, my + u * 0.22),
            ],
            fill=fg_white,
        )
        # Panoramic slanted cockpit + side window band
        d.polygon(
            [
                (mx + u * 0.44, my - u * 0.28),
                (mx + u * 0.78, my - u * 0.04),
                (mx + u * 0.44, my - u * 0.04),
            ],
            fill=glass,
        )
        d.rounded_rectangle([mx - u * 0.82, my - u * 0.24, mx + u * 0.32, my - u * 0.02], radius=3, fill=glass)
        d.line([(mx - u * 0.94, my + u * 0.10), (mx + u * 0.92, my + u * 0.10)], fill=acc, width=max(3, lw))
        d.ellipse([mx + u * 0.82, my + u * 0.02, mx + u * 1.00, my + u * 0.16], fill=headlight)

    elif key == "ferry":
        # Express ferry / cruiser facing RIGHT
        d.polygon(
            [
                (mx - u * 0.68, my - u * 0.04),
                (mx - u * 0.54, my - u * 0.40),
                (mx + u * 0.24, my - u * 0.40),
                (mx + u * 0.48, my - u * 0.04),
            ],
            fill=fg_white,
        )
        d.rounded_rectangle([mx - u * 0.44, my - u * 0.30, mx + u * 0.34, my - u * 0.10], radius=2, fill=glass)
        d.polygon(
            [
                (mx - u * 0.90, my - u * 0.04),
                (mx + u * 1.02, my - u * 0.04),
                (mx + u * 0.72, my + u * 0.34),
                (mx - u * 0.74, my + u * 0.34),
            ],
            fill=fg_white,
        )
        d.line([(mx - u * 0.76, my + u * 0.12), (mx + u * 0.84, my + u * 0.12)], fill=acc, width=max(3, lw))

    elif key in ("walk", "run"):
        # Clean expressive walking / running pedestrian facing RIGHT
        hr = u * 0.22
        d.ellipse([mx + u * 0.04 - hr, my - u * 0.74 - hr, mx + u * 0.04 + hr, my - u * 0.74 + hr], fill=fg_white)
        d.line([(mx + u * 0.02, my - u * 0.48), (mx - u * 0.08, my + u * 0.10)], fill=acc, width=lw + 4)
        # Arms
        d.line([(mx - u * 0.38, my - u * 0.04), (mx + u * 0.02, my - u * 0.40), (mx + u * 0.42, my - u * 0.12)], fill=fg_white, width=lw)
        # Striding legs
        d.line([(mx - u * 0.44, my + u * 0.68), (mx - u * 0.08, my + u * 0.10), (mx + u * 0.42, my + u * 0.66)], fill=fg_white, width=lw + 1)

    else:
        # Clean luminous navigation dart fallback
        d.polygon(
            [
                (mx + u * 0.88, my),
                (mx - u * 0.56, my - u * 0.50),
                (mx - u * 0.22, my),
                (mx - u * 0.56, my + u * 0.50),
            ],
            fill=acc,
            outline=fg_white,
        )

    # Orient naturally along travel vector without flipping ground vehicles upside down
    if key in ("plane", "pin", "other"):
        oriented = sprite.rotate(-math.degrees(angle_rad), resample=Image.Resampling.BICUBIC, expand=True)
    else:
        dx = math.cos(angle_rad)
        dy = math.sin(angle_rad)
        if dx < 0:
            sprite = sprite.transpose(Image.Transpose.FLIP_LEFT_RIGHT)
            tilt_deg = max(-22.0, min(22.0, math.degrees(math.atan2(dy, abs(dx)))))
            # Flipped left: moving upward (dy < 0) pitches nose up -> clockwise negative angle wait PIL is CCW
            oriented = sprite.rotate(tilt_deg, resample=Image.Resampling.BICUBIC, expand=True)
        else:
            tilt_deg = max(-22.0, min(22.0, math.degrees(math.atan2(dy, max(1e-4, dx)))))
            oriented = sprite.rotate(-tilt_deg, resample=Image.Resampling.BICUBIC, expand=True)

    # Downsample cleanly from 4x supersampled sprite to crisp screen pixels
    target_w = max(24, int(round(oriented.width / float(ss))))
    target_h = max(24, int(round(oriented.height / float(ss))))
    crisp = oriented.resize((target_w, target_h), Image.Resampling.LANCZOS)

    # Generate tight soft silhouette drop-shadow (NO black circle box!)
    alpha_mask = crisp.getchannel("A")
    shadow = Image.new("RGBA", crisp.size, (0, 0, 0, 0))
    shadow_fill = Image.new("RGBA", crisp.size, (4, 8, 16, 200))
    shadow.paste(shadow_fill, (0, 0), mask=alpha_mask)
    shadow = shadow.filter(ImageFilter.GaussianBlur(radius=max(1.5, size * 0.08)))

    px = int(round(cx - crisp.width / 2.0))
    py = int(round(cy - crisp.height / 2.0))
    base.alpha_composite(shadow, (px, py + max(2, int(round(size * 0.06)))))
    base.alpha_composite(crisp, (px, py))


class CinematicFrameRenderer:
    def __init__(
        self,
        width: int,
        height: int,
        theme: VideoTheme,
        film_grain: bool = True,
        motion_blur: bool = True,
    ) -> None:
        self.width = width
        self.height = height
        self.theme = theme
        self.style = THEME_STYLES[theme]
        self.film_grain = film_grain
        self.motion_blur = motion_blur

        scale = width / 1080.0
        sans_bold = ["bahnschrift.ttf", "segoeuib.ttf", "arialbd.ttf", "DejaVuSans-Bold.ttf"]
        sans_reg = ["segoeui.ttf", "calibri.ttf", "arial.ttf", "DejaVuSans.ttf"]
        serif_italic = ["georgiai.ttf", "georgia.ttf", "ariali.ttf"]
        serif_bold = ["georgiab.ttf", "georgia.ttf", "arialbd.ttf"]

        title_candidates = serif_bold if theme == VideoTheme.MEMORIES else sans_bold
        self.font_hero = _load_font(title_candidates, max(18, int(72 * scale)))
        self.font_title = _load_font(title_candidates, max(16, int(52 * scale)))
        self.font_subtitle = _load_font(
            serif_italic if theme == VideoTheme.MEMORIES else sans_reg,
            max(12, int(30 * scale)),
        )
        self.font_label = _load_font(sans_bold, max(11, int(23 * scale)))
        self.font_chip = _load_font(sans_bold, max(10, int(22 * scale)))
        self.font_stat_big = _load_font(sans_bold, max(16, int(44 * scale)))
        self.font_small = _load_font(sans_reg, max(9, int(20 * scale)))
        self.font_callout = _load_font(sans_bold, max(10, int(21 * scale)))
        self.font_polaroid = _load_font(serif_italic, max(10, int(20 * scale)))

        # Precompute vignette mask (float32 HxWx1)
        yy = np.linspace(-1.0, 1.0, height, dtype=np.float32)[:, None]
        xx = np.linspace(-1.0, 1.0, width, dtype=np.float32)[None, :]
        dist = np.sqrt(xx * xx * 1.15 + yy * yy * 0.85)
        vig = 1.0 - np.clip((dist - 0.45) / 0.95, 0.0, 1.0) * self.style.vignette_strength
        self._vignette = vig[..., None]

        # Precompute top & bottom gradient scrims
        self._scrim_alpha = self._build_scrim_alpha(height, width)
        self._scrim_rgb = np.array(self.style.scrim_color, dtype=np.float32)[None, None, :]

        # Exact travel.mp4 typography fonts (loaded ONCE, never per frame!)
        scale = width / 1080.0
        self.font_eyebrow_italic = _load_font(["georgiai.ttf", "georgia.ttf", "ariali.ttf"], max(14, int(44 * scale)))
        self.font_eyebrow_year = _load_font(["bahnschrift.ttf", "segoeuib.ttf", "arialbd.ttf"], max(14, int(44 * scale)))
        self.font_km_hero = _load_font(["bahnschrift.ttf", "segoeuib.ttf", "arialbd.ttf"], max(32, int(136 * scale)))
        self.font_km_unit = _load_font(["georgiai.ttf", "georgia.ttf", "ariali.ttf"], max(20, int(74 * scale)))
        self.font_month_pill = _load_font(["bahnschrift.ttf", "segoeuib.ttf", "arialbd.ttf"], max(11, int(28 * scale)))
        self.font_city_sub = _load_font(["bahnschrift.ttf", "segoeuib.ttf", "arialbd.ttf"], max(13, int(36 * scale)))
        self.font_delta_pill = _load_font(["bahnschrift.ttf", "segoeuib.ttf", "arialbd.ttf"], max(11, int(27 * scale)))

        # Per-scene caches for 10x faster rendering!
        self._prev_cache_key: Optional[str] = None
        self._prev_cache_layer: Optional[Image.Image] = None
        self._graded_canvas_cache: Dict[int, Image.Image] = {}
        self._total_chapters: int = 1
        self._chapter_colors: List[Tuple[int, int, int]] = []

        # Precompute starfield overlay for Satellite & Satellite-based Minimal Travel themes
        self._star_layer: Optional[Image.Image] = None
        if theme in (VideoTheme.SATELLITE, VideoTheme.MINIMAL):
            self._star_layer = self._build_starfield(width, height)

        # Precompute lightweight tileable grain bank
        rng = np.random.default_rng(42)
        self._grain_bank = [
            rng.normal(0.0, self.style.grain_amount, (height // 2, width // 2, 1)).astype(np.float32)
            for _ in range(6)
        ]
        self._prev_frame: Optional[np.ndarray] = None

    def _build_starfield(self, w: int, h: int) -> Image.Image:
        rng = np.random.default_rng(108)
        layer = Image.new("RGBA", (w, h), (0, 0, 0, 0))
        d = ImageDraw.Draw(layer)
        horizon_y = int(h * 0.24)
        # Subtle deep-space gradient band at top
        for y in range(horizon_y):
            a = int(175 * ((1.0 - y / float(max(1, horizon_y))) ** 1.4))
            d.line([(0, y), (w, y)], fill=(2, 6, 15, a))
        # Subtle crisp stars in the upper orbital horizon
        n_stars = int(95 * (w / 1080.0))
        for _ in range(n_stars):
            sx = float(rng.uniform(0, w))
            sy = float(rng.uniform(0, horizon_y * 0.92))
            r = float(rng.uniform(0.8, 2.2))
            a = int(rng.uniform(90, 220))
            d.ellipse([sx - r, sy - r, sx + r, sy + r], fill=(255, 255, 255, a))
        return layer

    def _build_scrim_alpha(self, h: int, w: int) -> np.ndarray:
        y = np.linspace(0.0, 1.0, h, dtype=np.float32)
        top_max = 0.72 if self.style.dark_scrim else 0.76
        bot_max = 0.80 if self.style.dark_scrim else 0.82
        top = np.clip((0.28 - y) / 0.28, 0.0, 1.0) ** 1.5 * top_max
        bot = np.clip((y - 0.69) / 0.31, 0.0, 1.0) ** 1.4 * bot_max
        a = np.maximum(top, bot)
        return np.broadcast_to(a[:, None, None], (h, w, 1)).copy()

    def prepare_scene_paths(
        self,
        canvas: SceneMapCanvas,
        journeys: List[JourneySegment],
    ) -> List[Dict]:
        prepared = []
        for j in journeys:
            ll_pts = prepare_journey_polyline(j, target_points=88)
            px_pts = [canvas.project(lat, lng) for lat, lng in ll_pts]
            prepared.append(
                {
                    "journey": j,
                    "pts": px_pts,
                    "start_pt": px_pts[0],
                    "end_pt": px_pts[-1],
                }
            )
        return prepared

    def render_frame(
        self,
        scene: StoryboardScene,
        canvas: SceneMapCanvas,
        scene_paths: List[Dict],
        local_t: float,
        global_t: float,
        frame_idx: int,
        prev_paths: Optional[List[Dict]] = None,
    ) -> np.ndarray:
        w, h = self.width, self.height
        cw, ch = canvas.width, canvas.height
        st = self.style
        s = w / 1080.0

        def sc(v: float) -> int:
            return max(1, int(round(v * s)))

        # Smooth camera zoom/pan per scene type
        ease = _ease_in_out_cubic(local_t)
        if scene.scene_type == "opening":
            zoom = 1.00 + 0.14 * ease
            pan_x = (ease - 0.5) * cw * 0.03
            pan_y = (ease - 0.5) * ch * 0.02
        elif scene.scene_type == "zoom_start":
            zoom = 0.96 + 0.24 * _ease_out_cubic(local_t)
            pan_x = (ease - 0.5) * cw * 0.04
            pan_y = (0.5 - ease) * ch * 0.03
        elif scene.scene_type == "major_journey":
            zoom = 1.02 + 0.18 * ease
            pan_x = (0.5 - ease) * cw * 0.04
            pan_y = (ease - 0.5) * ch * 0.03
        elif scene.scene_type == "closing":
            zoom = 1.18 - 0.16 * ease
            pan_x = 0.0
            pan_y = 0.0
        else:
            zoom = 1.00 + 0.11 * math.sin(local_t * math.pi * 0.85)
            pan_x = math.sin(local_t * math.pi) * cw * 0.02
            pan_y = math.cos(local_t * math.pi * 0.8) * ch * 0.012

        crop_w = min(cw, cw / max(0.85, zoom))
        crop_h = min(ch, ch / max(0.85, zoom))
        cx = cw * 0.5 + pan_x
        cy = ch * 0.5 + pan_y
        left = max(0.0, min(cw - crop_w, cx - crop_w * 0.5))
        top = max(0.0, min(ch - crop_h, cy - crop_h * 0.5))
        right = left + crop_w
        bottom = top + crop_h

        cropped = canvas.image.crop((left, top, right, bottom)).resize((w, h), Image.Resampling.BILINEAR)

        # Theme-specific map color grading
        arr = np.asarray(cropped, dtype=np.float32)
        if self.theme == VideoTheme.DARK_MAP:
            # Sleek watermark-free Night Google Maps transform:
            # Invert luminance while keeping deep navy water & crisp silver state/city labels!
            inv = 255.0 - arr
            lum = 0.299 * inv[..., 0] + 0.587 * inv[..., 1] + 0.114 * inv[..., 2]
            r = np.clip(lum * 0.72 + inv[..., 2] * 0.14 - 4.0, 8, 225)
            g = np.clip(lum * 0.78 + inv[..., 1] * 0.14 - 2.0, 12, 232)
            b = np.clip(lum * 0.88 + inv[..., 0] * 0.18 + 6.0, 18, 245)
            cropped = Image.fromarray(np.stack([r, g, b], axis=-1).astype(np.uint8))
        elif self.theme in (VideoTheme.SATELLITE, VideoTheme.MINIMAL):
            # Rich NASA Blue Marble / travel.mp4 satellite earth grade:
            # warm golden-green land, deep sapphire oceans, crisp dramatic contrast
            r = np.clip(arr[..., 0] * 1.08 + 4.0, 0, 255)
            g = np.clip(arr[..., 1] * 0.96 - 2.0, 0, 255)
            b = np.clip(arr[..., 2] * 1.06 + 4.0, 0, 255)
            # Darken midtones subtly so neon white-core trip lines pop dramatically!
            graded = np.stack([r, g, b], axis=-1)
            graded = np.power(np.clip(graded / 255.0, 0.0, 1.0), 1.18) * 255.0
            cropped = Image.fromarray(np.clip(graded, 0, 255).astype(np.uint8))
        elif self.theme == VideoTheme.MEMORIES:
            # Vintage antique sepia parchment tone
            r = np.clip(arr[..., 0] * 0.72 + arr[..., 1] * 0.25 + 32.0, 0, 255)
            g = np.clip(arr[..., 0] * 0.58 + arr[..., 1] * 0.30 + 18.0, 0, 255)
            b = np.clip(arr[..., 0] * 0.38 + arr[..., 1] * 0.22 + 8.0, 0, 255)
            cropped = Image.fromarray(np.stack([r, g, b], axis=-1).astype(np.uint8))

        base_rgba = cropped.convert("RGBA")
        if self._star_layer is not None:
            base_rgba = Image.alpha_composite(base_rgba, self._star_layer)

        glow_layer = Image.new("RGBA", (w, h), (0, 0, 0, 0))
        route_layer = Image.new("RGBA", (w, h), (0, 0, 0, 0))
        gdraw = ImageDraw.Draw(glow_layer)
        rdraw = ImageDraw.Draw(route_layer)

        sx = w / max(1.0, crop_w)
        sy = h / max(1.0, crop_h)

        def to_screen(pt: Tuple[float, float]) -> Tuple[float, float]:
            return (pt[0] - left) * sx, (pt[1] - top) * sy

        n_paths = len(scene_paths)
        active_marker_pt: Optional[Tuple[float, float]] = None
        active_heading_rad = 0.0
        active_path_px_len = 280.0
        active_vehicle_icon = "pin"
        active_marker_col = _hex_to_rgb(scene.trip_color, st.accent)
        distance_drawn_km = 0.0
        total_scene_km = sum(p["journey"].distance_km for p in scene_paths)
        callout_stops: List[Dict] = []

        # Per-frame label collision tracker so NO two place names ever overlap (even in Home area!)
        active_label_pts: List[Tuple[float, float]] = []
        active_label_texts: set = set()

        def draw_place_label(pt: Tuple[float, float], text: str, align: str = "center", dy: int = -26, force: bool = False):
            cleaned = text.strip() if (force and text) else _clean_place_text(text)
            if not cleaned:
                return
            lbl = cleaned[:20]
            key = lbl.lower()
            if key in active_label_texts:
                return
            px, py = pt
            candidates = [(0, dy), (0, -dy), (56, 0), (-56, 0), (0, dy * 1.9), (0, -dy * 1.9)]
            chosen = None
            for ox, oy in candidates:
                tx = max(sc(95), min(w - sc(95), px + sc(ox)))
                ty = max(sc(360), min(h - sc(95), py + sc(oy)))
                if all(math.hypot(tx - lx, ty - ly) >= sc(110) for lx, ly in active_label_pts):
                    chosen = (tx, ty)
                    break
            if chosen is None:
                return
            active_label_pts.append(chosen)
            active_label_texts.add(key)
            rdraw.text(
                chosen,
                lbl,
                font=self.font_callout,
                fill=(255, 255, 255, 255),
                stroke_width=max(2, sc(4)),
                stroke_fill=(0, 0, 0, 220),
                anchor="mm" if align == "center" else ("lm" if align == "left" else "rm"),
            )

        # Signature travel.mp4 colored floating "+204 km" pill badge!
        def draw_delta_pill(pt: Tuple[float, float], text: str, col: Tuple[int, int, int]):
            px, py = pt
            tb = rdraw.textbbox((0, 0), text, font=self.font_delta_pill)
            tw = tb[2] - tb[0]
            ph = sc(44)
            pw = tw + sc(34)
            bx = max(sc(20), min(w - pw - sc(20), px + sc(22)))
            by = max(sc(340), min(h - ph - sc(60), py + sc(16)))
            lum = 0.299 * col[0] + 0.587 * col[1] + 0.114 * col[2]
            fg = (12, 16, 22, 255) if lum > 155 else (255, 255, 255, 255)
            rdraw.rounded_rectangle([bx, by, bx + pw, by + ph], radius=ph // 2, fill=(*col, 245))
            rdraw.text((bx + pw / 2, by + ph / 2), text, font=self.font_delta_pill, fill=fg, anchor="mm")

        # Draw all previous completed trips persistently (CACHED per scene + crop -> 10x faster!)
        prev_cache_key = f"{scene.id}_{int(left)}_{int(top)}_{int(crop_w)}_{len(prev_paths or [])}"
        if self._prev_cache_key == prev_cache_key and self._prev_cache_layer is not None:
            composed_prev = self._prev_cache_layer
        else:
            prev_glow = Image.new("RGBA", (w, h), (0, 0, 0, 0))
            prev_route = Image.new("RGBA", (w, h), (0, 0, 0, 0))
            pg_draw = ImageDraw.Draw(prev_glow)
            pr_draw = ImageDraw.Draw(prev_route)
            prev_labels_drawn = set()
            prev_label_pts: List[Tuple[float, float]] = []

            for p in (prev_paths or []):
                pts = p["pts"]
                if len(pts) < 2:
                    continue
                j_prev = p["journey"]
                t_col = _hex_to_rgb(j_prev.trip_color, st.route_primary)
                sp = [to_screen(pt) for pt in pts]
                j_prev_status = getattr(j_prev, "classification_status", "confirmed")
                j_prev_rs = (
                    "unknown"
                    if (j_prev_status == "low_confidence" or j_prev.activity_type == "UNKNOWN")
                    else getattr(j_prev, "route_style", "car")
                )
                _draw_styled_route(
                    pg_draw if self.theme != VideoTheme.MEMORIES else None,
                    pr_draw,
                    sp,
                    route_style=j_prev_rs,
                    color=t_col,
                    sc=sc,
                    active=False,
                    is_dashed_theme=(self.theme == VideoTheme.MEMORIES),
                )

                for end_pt, raw_lbl in ((sp[0], j_prev.start_label), (sp[-1], j_prev.end_label)):
                    pr_draw.ellipse([end_pt[0] - sc(5), end_pt[1] - sc(5), end_pt[0] + sc(5), end_pt[1] + sc(5)], fill=(255, 255, 255, 240), outline=(*t_col, 255), width=max(1, sc(2)))
                    lbl = _clean_place_text(raw_lbl)
                    if scene.scene_type == "closing" and lbl and lbl.lower() not in prev_labels_drawn and len(prev_labels_drawn) < 22:
                        too_close = any(math.hypot(end_pt[0] - ox, end_pt[1] - oy) < sc(105) for ox, oy in prev_label_pts)
                        if not too_close:
                            prev_labels_drawn.add(lbl.lower())
                            prev_label_pts.append(end_pt)
                            nudge_y = -24 if len(prev_labels_drawn) % 2 == 1 else 26
                            pr_draw.text(
                                (max(sc(95), min(w - sc(95), end_pt[0])), max(sc(360), min(h - sc(95), end_pt[1] + sc(nudge_y)))),
                                lbl[:18],
                                font=self.font_callout,
                                fill=(255, 255, 255, 255),
                                stroke_width=max(2, sc(4)),
                                stroke_fill=(0, 0, 0, 220),
                                anchor="mm",
                            )

                # Also display crossed highway towns (via_points) on the final overview map!
                if scene.scene_type == "closing":
                    for vp in (j_prev.via_points or []):
                        v_lbl = _clean_place_text(str(vp.get("label", "")))
                        if not v_lbl or v_lbl.lower() in prev_labels_drawn or len(prev_labels_drawn) >= 22:
                            continue
                        vx, vy = to_screen(canvas.project(float(vp["lat"]), float(vp["lng"])))
                        if any(math.hypot(vx - ox, vy - oy) < sc(105) for ox, oy in prev_label_pts):
                            continue
                        prev_labels_drawn.add(v_lbl.lower())
                        prev_label_pts.append((vx, vy))
                        pr_draw.ellipse([vx - sc(4), vy - sc(4), vx + sc(4), vy + sc(4)], fill=(255, 255, 255, 235), outline=(*t_col, 255), width=1)
                        nudge_y = -20 if len(prev_labels_drawn) % 2 == 1 else 22
                        pr_draw.text(
                            (max(sc(95), min(w - sc(95), vx)), max(sc(360), min(h - sc(95), vy + sc(nudge_y)))),
                            v_lbl[:18],
                            font=self.font_small,
                            fill=(245, 248, 255, 245),
                            stroke_width=max(2, sc(3)),
                            stroke_fill=(0, 0, 0, 215),
                            anchor="mm",
                        )

            if self.theme != VideoTheme.MEMORIES and (prev_paths or []):
                prev_glow_small = prev_glow.resize((max(1, w // 4), max(1, h // 4)), Image.Resampling.BILINEAR)
                prev_glow_up = prev_glow_small.filter(ImageFilter.GaussianBlur(radius=2)).resize((w, h), Image.Resampling.BILINEAR)
                composed_prev = Image.alpha_composite(prev_glow_up, prev_route)
            else:
                composed_prev = prev_route

            self._prev_cache_key = prev_cache_key
            self._prev_cache_layer = composed_prev

        base_rgba = Image.alpha_composite(base_rgba, composed_prev)

        # OPENING: show ONLY starting location dot — NO lines visible yet!
        if scene.scene_type == "opening":
            if scene_paths and scene_paths[0]["pts"]:
                sp0 = to_screen(scene_paths[0]["pts"][0])
                pulse = 0.5 + 0.5 * math.sin(local_t * math.pi * 6.0)
                rr = sc(12 + pulse * 14)
                rdraw.ellipse([sp0[0] - rr, sp0[1] - rr, sp0[0] + rr, sp0[1] + rr], fill=(255, 255, 255, 70))
                rdraw.ellipse([sp0[0] - sc(7), sp0[1] - sc(7), sp0[0] + sc(7), sp0[1] + sc(7)], fill=(255, 255, 255, 255))
                draw_place_label(sp0, scene_paths[0]["journey"].start_label, dy=-26)
        elif scene.scene_type == "closing":
            pass
        else:
            for idx, p in enumerate(scene_paths):
                pts = p["pts"]
                if len(pts) < 2:
                    continue

                if scene.scene_type in ("chronological", "day_chapter"):
                    # Ensure EVERY leg completes 100% smoothly inside [0, 0.94] so busy chapters
                    # never pause mid-route before the closing transition.
                    active_window = 0.94
                    if n_paths <= 1:
                        start_f, seg_dur = 0.03, 0.90
                    elif n_paths <= 7:
                        slot = active_window / float(n_paths)
                        gap = min(0.045, slot * 0.22)
                        start_f = idx * slot + gap * 0.5
                        seg_dur = max(0.04, slot - gap)
                    else:
                        seg_dur = max(0.06, min(0.16, 1.35 / float(n_paths)))
                        stride = (active_window - seg_dur) / float(max(1, n_paths - 1))
                        start_f = idx * stride
                    seg_prog = _ease_in_out_cubic(max(0.0, min(1.0, (local_t - start_f) / seg_dur)))
                else:
                    seg_prog = _ease_out_cubic(max(0.0, min(1.0, (local_t - 0.04) / 0.80)))

                if seg_prog <= 0.01:
                    continue

                screen_pts = [to_screen(pt) for pt in pts]
                k_max = max(2, int(round(seg_prog * (len(screen_pts) - 1))) + 1)
                drawn = screen_pts[:k_max]
                j = p["journey"]
                t_col = _hex_to_rgb(j.trip_color, st.route_primary)
                seg_drawn_km = j.distance_km * seg_prog
                distance_drawn_km += seg_drawn_km

                if len(drawn) >= 2:
                    look_idx = max(0, len(drawn) - 4)
                    dx = drawn[-1][0] - drawn[look_idx][0]
                    dy = drawn[-1][1] - drawn[look_idx][1]
                    heading = math.atan2(dy, dx) if math.hypot(dx, dy) > 0.2 else active_heading_rad
                else:
                    heading = 0.0

                full_px_len = sum(
                    math.hypot(screen_pts[i][0] - screen_pts[i - 1][0], screen_pts[i][1] - screen_pts[i - 1][1])
                    for i in range(1, len(screen_pts))
                )

                # Mode-specific active route styling (car glow, rail ties, ferry wake, footpath dots, flight contrail)
                j_route_style = getattr(j, "route_style", "car")
                j_status = getattr(j, "classification_status", "confirmed")
                if j_status == "low_confidence" or j.activity_type == "UNKNOWN":
                    j_route_style = "unknown"
                _draw_styled_route(
                    gdraw if self.theme != VideoTheme.MEMORIES else None,
                    rdraw,
                    drawn,
                    route_style=j_route_style,
                    color=t_col,
                    sc=sc,
                    active=True,
                    is_dashed_theme=(self.theme == VideoTheme.MEMORIES),
                )

                sx0, sy0 = screen_pts[0]
                rdraw.ellipse([sx0 - sc(6), sy0 - sc(6), sx0 + sc(6), sy0 + sc(6)], fill=(255, 255, 255, 255), outline=(*t_col, 255), width=max(1, sc(2)))
                start_dy = -26 if idx % 2 == 0 else -42
                draw_place_label((sx0, sy0), j.start_label, dy=start_dy)

                # Reveal intermediate crossed places as the smooth arrow passes them!
                for v_idx, vp in enumerate(j.via_points or []):
                    v_frac = float(vp.get("frac", 0.5))
                    if seg_prog >= v_frac:
                        vx, vy = to_screen(canvas.project(float(vp["lat"]), float(vp["lng"])))
                        rdraw.ellipse([vx - sc(4), vy - sc(4), vx + sc(4), vy + sc(4)], fill=(255, 255, 255, 240), outline=(*t_col, 255), width=1)
                        v_dy = -20 if v_idx % 2 == 0 else 24
                        draw_place_label((vx, vy), str(vp.get("label", "")), dy=v_dy)

                head_pt = drawn[-1]
                if seg_prog >= 0.98:
                    ex0, ey0 = screen_pts[-1]
                    rdraw.ellipse([ex0 - sc(7), ey0 - sc(7), ex0 + sc(7), ey0 + sc(7)], fill=(255, 255, 255, 255), outline=(*t_col, 255), width=max(1, sc(2)))
                    end_dy = 28 if idx % 2 == 0 else 44
                    draw_place_label((ex0, ey0), j.end_label, dy=end_dy)
                else:
                    active_marker_pt = head_pt
                    active_heading_rad = heading
                    active_vehicle_icon = getattr(j, "vehicle_icon", "pin")
                    active_marker_col = t_col
                    # Clean movement ONLY — NO floating "+XX km" pill next to the cursor!

                if seg_prog < 0.99:
                    active_marker_pt = head_pt
                    active_heading_rad = heading
                    active_path_px_len = full_px_len
                    active_vehicle_icon = getattr(j, "vehicle_icon", "pin")
                    active_marker_col = t_col
                elif idx == n_paths - 1 and active_marker_pt is None:
                    active_marker_pt = head_pt
                    active_heading_rad = heading
                    active_path_px_len = full_px_len
                    active_vehicle_icon = getattr(j, "vehicle_icon", "pin")
                    active_marker_col = t_col

        # FAST quarter-res glow blur (16x faster, identical soft neon bloom!)
        if self.theme in (VideoTheme.DARK_MAP, VideoTheme.SATELLITE, VideoTheme.MINIMAL):
            glow_small = glow_layer.resize((max(1, w // 4), max(1, h // 4)), Image.Resampling.BILINEAR)
            glow_blurred = glow_small.filter(ImageFilter.GaussianBlur(radius=3)).resize((w, h), Image.Resampling.BILINEAR)
            composed = Image.alpha_composite(base_rgba, glow_blurred)
        else:
            composed = base_rgba
        composed = Image.alpha_composite(composed, route_layer)

        # Draw theme-specific floating callout cards / pinned Polaroid cards (max 3 so frame stays clean)
        if scene.scene_type not in ("opening", "closing") and callout_stops:
            self._draw_theme_callouts(composed, callout_stops[:3], sc)

        # Draw moving marker: borderless vehicle mode icon for Minimal Travel (no black circle!), glowing arrow for others
        if active_marker_pt is not None:
            mx, my = active_marker_pt
            raw_marker = max(28.0, min(48.0, 24.0 + active_path_px_len * 0.14))
            marker_sz = sc(raw_marker)
            active_arrow_col = active_marker_col
            if self.theme == VideoTheme.MINIMAL:
                _draw_vehicle_mode_icon(
                    composed,
                    mx,
                    my,
                    active_heading_rad,
                    size=marker_sz * 1.15,
                    icon_key=active_vehicle_icon,
                    accent_color=active_arrow_col,
                )
            else:
                pulse = 0.5 + 0.5 * math.sin(local_t * math.pi * 10.0)
                halo = Image.new("RGBA", (w, h), (0, 0, 0, 0))
                hd = ImageDraw.Draw(halo)
                rr = sc(max(13.0, raw_marker * 0.48) + pulse * 10.0)
                hd.ellipse([mx - rr, my - rr, mx + rr, my + rr], outline=(*active_arrow_col, int(130 * (1.0 - pulse * 0.4))), width=max(1, sc(3)))
                composed = Image.alpha_composite(composed, halo)
                _draw_rotated_arrow(composed, mx, my, active_heading_rad, size=marker_sz, color=active_arrow_col)

        # Blend scrims & vignette
        rgb = np.asarray(composed.convert("RGB"), dtype=np.float32)
        rgb = rgb * (1.0 - self._scrim_alpha) + self._scrim_rgb * self._scrim_alpha
        rgb *= self._vignette

        # Subtle motion blur during fast zoom moments
        if self.motion_blur and self._prev_frame is not None and (local_t < 0.14 or scene.scene_type == "zoom_start"):
            rgb = rgb * 0.84 + self._prev_frame * 0.16

        # Pre-generated film grain
        if self.film_grain and self.style.grain_amount > 0:
            g_small = self._grain_bank[frame_idx % len(self._grain_bank)]
            g_full = np.repeat(np.repeat(g_small, 2, axis=0), 2, axis=1)
            rgb += g_full[:h, :w, :]

        rgb_u8 = np.clip(rgb, 0, 255).astype(np.uint8)
        self._prev_frame = rgb_u8.astype(np.float32)

        # Crisp typography overlays drawn after grain
        frame_img = Image.fromarray(rgb_u8).convert("RGBA")
        self._draw_overlays(frame_img, scene, local_t, global_t, distance_drawn_km, total_scene_km)
        return np.asarray(frame_img.convert("RGB"), dtype=np.uint8)

    def _draw_theme_callouts(self, composed: Image.Image, stops: List[Dict], sc) -> None:
        w, h = self.width, self.height
        overlay = Image.new("RGBA", (w, h), (0, 0, 0, 0))
        d = ImageDraw.Draw(overlay)

        for stop in stops:
            px, py = stop["pt"]
            # Keep callout inside safe middle zone so it doesn't overlap header or bottom card
            if py < h * 0.24 or py > h * 0.72:
                continue
            label = str(stop["label"])[:20]
            sub = str(stop["sub"])[:20]

            if self.theme == VideoTheme.DARK_MAP:
                # Floating dark glass callout card with vertical neon stem (auto-sized width)
                lb = d.textbbox((0, 0), label, font=self.font_callout)
                sb_box = d.textbbox((0, 0), sub, font=self.font_small)
                text_w = max(lb[2] - lb[0], sb_box[2] - sb_box[0])
                bw = max(sc(185), text_w + sc(62))
                bh = sc(68)
                stem = sc(40)
                bx = max(sc(28), min(w - bw - sc(28), px - bw / 2))
                by = py - stem - bh
                if by < h * 0.22:
                    continue
                d.line([(px, py - sc(4)), (px, by + bh)], fill=(0, 245, 160, 200), width=max(1, sc(2)))
                d.rounded_rectangle(
                    [bx, by, bx + bw, by + bh],
                    radius=sc(14),
                    fill=(7, 22, 19, 222),
                    outline=(0, 245, 160, 175),
                    width=max(1, sc(2)),
                )
                d.ellipse([bx + sc(16), by + sc(22), bx + sc(28), by + sc(34)], fill=(0, 245, 160, 255))
                d.text((bx + sc(38), by + sc(24)), label, font=self.font_callout, fill=(240, 253, 244, 255), anchor="lm")
                d.text((bx + sc(38), by + sc(47)), sub, font=self.font_small, fill=(134, 239, 172, 220), anchor="lm")

            elif self.theme == VideoTheme.MEMORIES:
                # Vintage tilted Polaroid-style memory card with brass pushpin
                cw_p = sc(196)
                ch_p = sc(118)
                card = Image.new("RGBA", (cw_p + sc(24), ch_p + sc(24)), (0, 0, 0, 0))
                cd = ImageDraw.Draw(card)
                ox, oy = sc(12), sc(12)
                # Drop shadow
                cd.rectangle([ox + sc(4), oy + sc(6), ox + cw_p + sc(4), oy + ch_p + sc(6)], fill=(44, 30, 15, 72))
                # Cream paper border
                cd.rectangle([ox, oy, ox + cw_p, oy + ch_p], fill=(252, 248, 236, 250), outline=(168, 142, 108, 160), width=max(1, sc(2)))
                # Subtle vintage map-frame inset rectangle
                cd.rectangle([ox + sc(12), oy + sc(18), ox + cw_p - sc(12), oy + ch_p - sc(44)], fill=(214, 194, 160, 210), outline=(138, 110, 76, 120), width=1)
                cd.text((ox + cw_p / 2, oy + sc(44)), f"{stop['idx'] + 1}. {label[:14]}", font=self.font_polaroid, fill=(58, 38, 22, 255), anchor="mm")
                cd.text((ox + cw_p / 2, oy + ch_p - sc(22)), sub, font=self.font_small, fill=(96, 72, 48, 240), anchor="mm")
                # Brass pushpin at top center
                pr = sc(8)
                cd.ellipse([ox + cw_p / 2 - pr, oy - pr // 2, ox + cw_p / 2 + pr, oy + pr + pr // 2], fill=(196, 154, 62, 255), outline=(120, 86, 24, 255), width=1)

                tilt = -4.5 if stop["idx"] % 2 == 0 else 4.0
                rot_card = card.rotate(tilt, resample=Image.Resampling.BICUBIC, expand=True)
                paste_x = int(max(sc(16), min(w - rot_card.width - sc(16), px - rot_card.width / 2)))
                paste_y = int(max(h * 0.24, min(h * 0.60, py - rot_card.height - sc(14))))
                composed.alpha_composite(rot_card, (paste_x, paste_y))

        composed.alpha_composite(overlay)

    def _draw_overlays(
        self,
        frame: Image.Image,
        scene: StoryboardScene,
        local_t: float,
        global_t: float,
        distance_drawn_km: float,
        total_scene_km: float,
    ) -> None:
        w, h = self.width, self.height
        st = self.style
        overlay = Image.new("RGBA", (w, h), (0, 0, 0, 0))
        d = ImageDraw.Draw(overlay)

        s = w / 1080.0

        def sc(v: float) -> int:
            return max(1, int(round(v * s)))

        is_light = not st.dark_scrim
        active_accent = _hex_to_rgb(scene.trip_color, st.accent)
        hero_fill = (24, 24, 27, 255) if is_light else (255, 255, 255, 255)
        stroke_col = (255, 255, 255, 190) if is_light else (0, 0, 0, 185)

        # EXACT travel.mp4 TOP-CENTER HUD:
        # Line 1: "my travels, 2026" (italic serif + bold year)
        top_y = sc(108)
        year_txt = "2026"
        if scene.date_label:
            import re
            ym = re.search(r"(20\d{2})", scene.date_label)
            if ym:
                year_txt = ym.group(1)
        eyebrow_l = "my travels, "
        bl = d.textbbox((0, 0), eyebrow_l, font=self.font_eyebrow_italic)
        br = d.textbbox((0, 0), year_txt, font=self.font_eyebrow_year)
        total_ew = (bl[2] - bl[0]) + (br[2] - br[0])
        ex = (w - total_ew) / 2.0
        hud_stroke_big = max(1, sc(2)) if is_light else max(2, sc(5))
        hud_stroke_sm = max(1, sc(1)) if is_light else max(1, sc(3))
        d.text((ex, top_y), eyebrow_l, font=self.font_eyebrow_italic, fill=(242, 236, 224, 245) if not is_light else hero_fill, stroke_width=hud_stroke_sm, stroke_fill=stroke_col, anchor="lm")
        d.text((ex + (bl[2] - bl[0]), top_y), year_txt, font=self.font_eyebrow_year, fill=hero_fill, stroke_width=hud_stroke_sm, stroke_fill=stroke_col, anchor="lm")

        # Line 2: HUGE bold KM number + italic colored "km" unit!
        shown_dist = (
            scene.prior_distance_km
            if scene.scene_type in ("opening", "closing")
            else (scene.prior_distance_km + distance_drawn_km)
        )
        num_str = f"{shown_dist:,.0f}" if shown_dist >= 10 else f"{shown_dist:.1f}"
        unit_str = " km"
        bn = d.textbbox((0, 0), num_str, font=self.font_km_hero)
        bu = d.textbbox((0, 0), unit_str, font=self.font_km_unit)
        nw = bn[2] - bn[0]
        uw = bu[2] - bu[0]
        nx = (w - (nw + uw)) / 2.0
        km_y = top_y + sc(88)
        d.text((nx, km_y), num_str, font=self.font_km_hero, fill=hero_fill, stroke_width=hud_stroke_big, stroke_fill=stroke_col, anchor="lm")
        d.text((nx + nw + sc(4), km_y + sc(16)), unit_str, font=self.font_km_unit, fill=(*active_accent, 255), stroke_width=hud_stroke_sm, stroke_fill=stroke_col, anchor="lm")

        # Line 3: Colored Month/Trip Pill Badge + White Place Name (e.g., [NOV] Vijayawada)
        pill_txt = "TRIP"
        place_txt = scene.title
        if scene.date_label:
            parts = scene.date_label.split("·")
            tag = (parts[-1].strip()[:8] if len(parts) > 1 else scene.date_label[:7]).rstrip(",.- ").upper()
            pill_txt = tag
        if scene.subtitle and "→" in scene.subtitle:
            cand = scene.subtitle.split("→")[-1].strip()[:22]
            place_txt = cand if _is_clean_place_name(cand) else ""
        elif scene.scene_type == "closing":
            place_txt = scene.date_label or scene.subtitle

        bp = d.textbbox((0, 0), pill_txt, font=self.font_month_pill)
        bc = d.textbbox((0, 0), place_txt, font=self.font_city_sub)
        pw = (bp[2] - bp[0]) + sc(30)
        ph = sc(44)
        cw = bc[2] - bc[0]
        row_w = pw + sc(16) + cw
        rx = (w - row_w) / 2.0
        ry = km_y + sc(78)
        lum = 0.299 * active_accent[0] + 0.587 * active_accent[1] + 0.114 * active_accent[2]
        pill_fg = (12, 16, 22, 255) if lum > 155 else (255, 255, 255, 255)
        d.rounded_rectangle([rx, ry - ph // 2, rx + pw, ry + ph // 2], radius=sc(12), fill=(*active_accent, 245))
        d.text((rx + pw / 2, ry), pill_txt, font=self.font_month_pill, fill=pill_fg, anchor="mm")
        d.text((rx + pw + sc(16), ry), place_txt, font=self.font_city_sub, fill=hero_fill, stroke_width=max(1, sc(3)), stroke_fill=stroke_col, anchor="lm")

        # Line 4: Multi-segment colored progress bar (one dash per chapter, colored per trip!)
        seg_count = max(1, self._total_chapters)
        bar_total_w = int(w * 0.72)
        bar_x0 = (w - bar_total_w) // 2
        bar_y = ry + sc(48)
        gap = sc(8)
        seg_w = max(sc(10), (bar_total_w - gap * (seg_count - 1)) // seg_count)
        seg_h = max(3, sc(7))
        cur_seg = min(seg_count - 1, int(round(global_t * seg_count)))
        for i in range(seg_count):
            sx = bar_x0 + i * (seg_w + gap)
            scol = self._chapter_colors[i % len(self._chapter_colors)] if self._chapter_colors else active_accent
            if i < cur_seg or scene.scene_type == "closing":
                d.rounded_rectangle([sx, bar_y, sx + seg_w, bar_y + seg_h], radius=seg_h // 2, fill=(*scol, 240))
            elif i == cur_seg:
                d.rounded_rectangle([sx, bar_y, sx + seg_w, bar_y + seg_h], radius=seg_h // 2, fill=(255, 255, 255, 60))
                fw = max(seg_h, int(seg_w * local_t))
                d.rounded_rectangle([sx, bar_y, sx + fw, bar_y + seg_h], radius=seg_h // 2, fill=(*scol, 255))
            else:
                d.rounded_rectangle([sx, bar_y, sx + seg_w, bar_y + seg_h], radius=seg_h // 2, fill=(255, 255, 255, 55))

        frame.alpha_composite(overlay)

    def _draw_wrapped_centered(
        self,
        draw: ImageDraw.ImageDraw,
        text: str,
        font: ImageFont.FreeTypeFont,
        canvas_w: int,
        start_y: int,
        fill: Tuple[int, int, int, int],
        max_w: int,
    ) -> None:
        words = text.split()
        lines: List[str] = []
        current = ""
        for word in words:
            trial = (current + " " + word).strip()
            bbox = draw.textbbox((0, 0), trial, font=font)
            if (bbox[2] - bbox[0]) <= max_w or not current:
                current = trial
            else:
                lines.append(current)
                current = word
        if current:
            lines.append(current)

        y = start_y
        for line in lines[:2]:
            bbox = draw.textbbox((0, 0), line, font=font)
            lw = bbox[2] - bbox[0]
            lh = bbox[3] - bbox[1]
            draw.text(((canvas_w - lw) // 2, y), line, font=font, fill=fill)
            y += lh + 16
