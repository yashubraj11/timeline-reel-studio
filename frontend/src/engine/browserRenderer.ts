import { ArrayBufferTarget, Muxer } from "mp4-muxer";
import type {
  ClientRenderConfig,
  CompatibilityReport,
  JourneySegment,
  ResolutionSpec,
  SceneRenderState,
  Storyboard,
  StoryboardScene,
  VideoTheme,
} from "../types/timeline";
import { encodeAmbientTrack } from "./audioSynth";
import { findWorkingVideoConfig, getResolutionSpec } from "./compatibility";
import { chaikinSmooth, formatDistance, greatCircleArc, resamplePolyline } from "./geo";
import { enrichJourneysWithPlaces, loadPlaceGazetteer } from "./placeResolver";
import { buildSceneMapCanvas, type StitchedMapCanvas } from "./tileService";

export interface RenderProgressEvent {
  stage: string;
  currentFrame: number;
  totalFrames: number;
  fpsRender: number;
  etaSeconds: number | null;
  percent: number;
  scenes: SceneRenderState[];
  tabSuspended?: boolean;
}

export interface RenderedVideoResult {
  blob: Blob;
  sizeBytes: number;
  width: number;
  height: number;
  fps: number;
  durationSeconds: number;
  codec: string;
  hasAudio: boolean;
  attribution: string;
}

function boundsEqual(a: { min_lat: number; max_lat: number; min_lng: number; max_lng: number } | null, b: { min_lat: number; max_lat: number; min_lng: number; max_lng: number } | null): boolean {
  if (!a || !b) return false;
  const eps = 1e-4;
  return (
    Math.abs(a.min_lat - b.min_lat) < eps &&
    Math.abs(a.max_lat - b.max_lat) < eps &&
    Math.abs(a.min_lng - b.min_lng) < eps &&
    Math.abs(a.max_lng - b.max_lng) < eps
  );
}

function easeInOutCubic(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return c < 0.5 ? 4 * c * c * c : 1 - ((-2 * c + 2) ** 3) / 2;
}

function preparePolyline(j: JourneySegment, target = 84): Array<[number, number]> {
  let raw: Array<[number, number]> = j.waypoints.map((p) => [p.lat, p.lng]);
  if (raw.length < 2) {
    raw = [
      [j.start_location.lat, j.start_location.lng],
      [j.end_location.lat, j.end_location.lng],
    ];
  }
  if (j.activity_type === "FLYING" || j.activity_type === "POSSIBLE_FLIGHT") {
    return greatCircleArc(raw[0][0], raw[0][1], raw[raw.length - 1][0], raw[raw.length - 1][1], target);
  }
  return resamplePolyline(chaikinSmooth(raw, 2), target);
}

function drawVehicleIcon(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  angleRad: number,
  size: number,
  iconKey: string,
  accent: string
): void {
  const key = (iconKey || "pin").toLowerCase();
  ctx.save();
  ctx.translate(x, y);
  ctx.shadowColor = "rgba(0,0,0,0.75)";
  ctx.shadowBlur = Math.max(4, size * 0.22);
  ctx.shadowOffsetY = Math.max(1, size * 0.08);

  if (key === "plane") {
    ctx.rotate(angleRad);
    const u = size * 0.48;
    ctx.fillStyle = "#f8fafc";
    ctx.beginPath();
    ctx.moveTo(u * 1.1, 0);
    ctx.lineTo(u * 0.25, -u * 0.16);
    ctx.lineTo(-u * 0.28, -u * 0.96);
    ctx.lineTo(-u * 0.48, -u * 0.94);
    ctx.lineTo(-u * 0.22, -u * 0.14);
    ctx.lineTo(-u * 0.85, -u * 0.12);
    ctx.lineTo(-u * 1.0, -u * 0.42);
    ctx.lineTo(-u * 0.9, 0);
    ctx.lineTo(-u * 1.0, u * 0.42);
    ctx.lineTo(-u * 0.85, u * 0.12);
    ctx.lineTo(-u * 0.22, u * 0.14);
    ctx.lineTo(-u * 0.48, u * 0.94);
    ctx.lineTo(-u * 0.28, u * 0.96);
    ctx.lineTo(u * 0.25, u * 0.16);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
    return;
  }

  const dx = Math.cos(angleRad);
  const dy = Math.sin(angleRad);
  if (dx < 0) {
    ctx.scale(-1, 1);
    const tilt = Math.max(-0.36, Math.min(0.36, Math.atan2(dy, Math.abs(dx))));
    ctx.rotate(tilt);
  } else {
    const tilt = Math.max(-0.36, Math.min(0.36, Math.atan2(dy, Math.max(1e-4, dx))));
    ctx.rotate(tilt);
  }

  const u = size * 0.45;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  if (key === "car") {
    ctx.fillStyle = "#f8fafc";
    ctx.beginPath();
    ctx.moveTo(-u * 0.95, u * 0.22);
    ctx.lineTo(-u * 0.88, -u * 0.08);
    ctx.lineTo(-u * 0.54, -u * 0.46);
    ctx.lineTo(u * 0.22, -u * 0.46);
    ctx.lineTo(u * 0.56, -u * 0.08);
    ctx.lineTo(u * 0.98, 0);
    ctx.lineTo(u * 1.0, u * 0.28);
    ctx.lineTo(-u * 0.95, u * 0.28);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = "#0f172a";
    ctx.beginPath();
    ctx.moveTo(-u * 0.46, -u * 0.08);
    ctx.lineTo(-u * 0.34, -u * 0.36);
    ctx.lineTo(u * 0.16, -u * 0.36);
    ctx.lineTo(u * 0.42, -u * 0.08);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = accent;
    ctx.lineWidth = Math.max(2, u * 0.12);
    ctx.beginPath();
    ctx.moveTo(-u * 0.82, u * 0.06);
    ctx.lineTo(u * 0.88, u * 0.06);
    ctx.stroke();
    for (const wx of [-u * 0.52, u * 0.54]) {
      ctx.fillStyle = "#1e293b";
      ctx.beginPath();
      ctx.arc(wx, u * 0.28, u * 0.24, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#e2e8f0";
      ctx.beginPath();
      ctx.arc(wx, u * 0.28, u * 0.11, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (key === "motorcycle") {
    for (const wx of [-u * 0.58, u * 0.58]) {
      ctx.strokeStyle = "#f8fafc";
      ctx.lineWidth = Math.max(2, u * 0.14);
      ctx.beginPath();
      ctx.arc(wx, u * 0.26, u * 0.3, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.strokeStyle = accent;
    ctx.lineWidth = Math.max(2.5, u * 0.2);
    ctx.beginPath();
    ctx.moveTo(-u * 0.52, u * 0.16);
    ctx.lineTo(-u * 0.1, -u * 0.22);
    ctx.lineTo(u * 0.34, -u * 0.28);
    ctx.lineTo(u * 0.58, u * 0.26);
    ctx.stroke();
    ctx.strokeStyle = "#f8fafc";
    ctx.lineWidth = Math.max(2, u * 0.12);
    ctx.beginPath();
    ctx.moveTo(u * 0.24, -u * 0.52);
    ctx.lineTo(u * 0.38, -u * 0.28);
    ctx.stroke();
  } else if (key === "train" || key === "subway") {
    ctx.fillStyle = "#f8fafc";
    ctx.beginPath();
    ctx.moveTo(-u * 0.94, u * 0.24);
    ctx.lineTo(-u * 0.94, -u * 0.34);
    ctx.lineTo(u * 0.48, -u * 0.34);
    ctx.lineTo(u * 1.0, u * 0.08);
    ctx.lineTo(u * 1.0, u * 0.24);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = "#0f172a";
    ctx.fillRect(-u * 0.8, -u * 0.22, u * 1.12, u * 0.22);
    ctx.strokeStyle = accent;
    ctx.lineWidth = Math.max(2, u * 0.15);
    ctx.beginPath();
    ctx.moveTo(-u * 0.92, u * 0.1);
    ctx.lineTo(u * 0.9, u * 0.1);
    ctx.stroke();
  } else if (key === "bus") {
    ctx.fillStyle = "#f8fafc";
    ctx.beginPath();
    ctx.roundRect(-u * 0.92, -u * 0.42, u * 1.84, u * 0.68, u * 0.16);
    ctx.fill();
    ctx.fillStyle = "#0f172a";
    ctx.fillRect(-u * 0.78, -u * 0.28, u * 1.56, u * 0.28);
    ctx.strokeStyle = accent;
    ctx.lineWidth = Math.max(2, u * 0.14);
    ctx.beginPath();
    ctx.moveTo(-u * 0.88, u * 0.12);
    ctx.lineTo(u * 0.88, u * 0.12);
    ctx.stroke();
  } else if (key === "ferry") {
    ctx.fillStyle = "#f8fafc";
    ctx.beginPath();
    ctx.moveTo(-u * 0.86, -u * 0.04);
    ctx.lineTo(u * 1.0, -u * 0.04);
    ctx.lineTo(u * 0.68, u * 0.34);
    ctx.lineTo(-u * 0.7, u * 0.34);
    ctx.closePath();
    ctx.fill();
    ctx.fillRect(-u * 0.5, -u * 0.36, u * 0.82, u * 0.32);
    ctx.strokeStyle = accent;
    ctx.lineWidth = Math.max(2, u * 0.13);
    ctx.beginPath();
    ctx.moveTo(-u * 0.74, u * 0.12);
    ctx.lineTo(u * 0.84, u * 0.12);
    ctx.stroke();
  } else if (key === "walk" || key === "run") {
    ctx.fillStyle = "#f8fafc";
    ctx.beginPath();
    ctx.arc(0, -u * 0.64, u * 0.22, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = accent;
    ctx.lineWidth = Math.max(2.5, u * 0.2);
    ctx.beginPath();
    ctx.moveTo(0, -u * 0.38);
    ctx.lineTo(-u * 0.06, u * 0.1);
    ctx.stroke();
    ctx.strokeStyle = "#f8fafc";
    ctx.lineWidth = Math.max(2, u * 0.16);
    ctx.beginPath();
    ctx.moveTo(-u * 0.36, -u * 0.04);
    ctx.lineTo(0, -u * 0.32);
    ctx.lineTo(u * 0.38, -u * 0.1);
    ctx.moveTo(-u * 0.38, u * 0.62);
    ctx.lineTo(-u * 0.06, u * 0.1);
    ctx.lineTo(u * 0.38, u * 0.62);
    ctx.stroke();
  } else {
    ctx.fillStyle = accent;
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = Math.max(1.5, u * 0.12);
    ctx.beginPath();
    ctx.moveTo(u * 0.86, 0);
    ctx.lineTo(-u * 0.54, -u * 0.48);
    ctx.lineTo(-u * 0.22, 0);
    ctx.lineTo(-u * 0.54, u * 0.48);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }
  ctx.restore();
}

function drawRouteStyled(
  ctx: CanvasRenderingContext2D,
  pts: Array<[number, number]>,
  j: JourneySegment,
  scale: number,
  active: boolean
): void {
  if (pts.length < 2) return;
  const col = j.trip_color || "#22D3EE";
  const rs = j.classification_status === "low_confidence" || j.activity_type === "UNKNOWN" ? "unknown" : j.route_style || "car";

  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);

  if (rs === "unknown" || rs === "flight_arc_dashed") {
    ctx.globalAlpha = active ? 0.88 : 0.45;
    ctx.strokeStyle = col;
    ctx.lineWidth = Math.max(2, (active ? 5 : 3) * scale);
    ctx.setLineDash([12 * scale, 10 * scale]);
    ctx.stroke();
    ctx.restore();
    return;
  }

  if (rs === "ferry" || rs === "cycle") {
    ctx.globalAlpha = active ? 0.95 : 0.55;
    ctx.strokeStyle = col;
    ctx.lineWidth = Math.max(2.5, (active ? 6 : 3.5) * scale);
    ctx.setLineDash(rs === "ferry" ? [18 * scale, 9 * scale] : [11 * scale, 7 * scale]);
    ctx.stroke();
    ctx.restore();
    return;
  }

  if (rs === "footpath") {
    ctx.fillStyle = col;
    ctx.globalAlpha = active ? 0.95 : 0.55;
    const step = Math.max(8, 13 * scale);
    let acc = 0;
    for (let i = 1; i < pts.length; i++) {
      const dx = pts[i][0] - pts[i - 1][0];
      const dy = pts[i][1] - pts[i - 1][1];
      const len = Math.hypot(dx, dy);
      if (len < 0.01) continue;
      let pos = step - acc;
      while (pos <= len) {
        const t = pos / len;
        ctx.beginPath();
        ctx.arc(pts[i - 1][0] + dx * t, pts[i - 1][1] + dy * t, Math.max(2, (active ? 4 : 2.5) * scale), 0, Math.PI * 2);
        ctx.fill();
        pos += step;
      }
      acc = len - (pos - step);
    }
    ctx.restore();
    return;
  }

  // Crisp dark casing + solid vibrant colored route line (matches clean map-reel look)
  ctx.globalAlpha = active ? 0.92 : 0.72;
  ctx.strokeStyle = "rgba(5, 10, 18, 0.72)";
  ctx.lineWidth = Math.max(4, (active ? (rs === "bus" ? 11 : 9.5) : 7.5) * scale);
  ctx.stroke();

  ctx.globalAlpha = active ? 1.0 : 0.88;
  ctx.strokeStyle = col;
  ctx.lineWidth = Math.max(2.6, (active ? (rs === "bus" ? 7.5 : 6.2) : 4.8) * scale);
  ctx.stroke();

  if (rs === "rail") {
    ctx.shadowBlur = 0;
    ctx.strokeStyle = col;
    ctx.lineWidth = Math.max(1.5, 2.2 * scale);
    const step = Math.max(10, 18 * scale);
    let acc = 0;
    for (let i = 1; i < pts.length; i++) {
      const dx = pts[i][0] - pts[i - 1][0];
      const dy = pts[i][1] - pts[i - 1][1];
      const len = Math.hypot(dx, dy);
      if (len < 0.01) continue;
      const nx = -dy / len;
      const ny = dx / len;
      let pos = step - acc;
      while (pos <= len) {
        const t = pos / len;
        const px = pts[i - 1][0] + dx * t;
        const py = pts[i - 1][1] + dy * t;
        const hl = (active ? 8 : 5) * scale;
        ctx.beginPath();
        ctx.moveTo(px - nx * hl, py - ny * hl);
        ctx.lineTo(px + nx * hl, py + ny * hl);
        ctx.stroke();
        pos += step;
      }
      acc = len - (pos - step);
    }
  }
  ctx.restore();
}

function createGrainCanvas(): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = 128;
  c.height = 128;
  const g = c.getContext("2d")!;
  const img = g.createImageData(128, 128);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const v = (Math.random() * 255) | 0;
    d[i] = v;
    d[i + 1] = v;
    d[i + 2] = v;
    d[i + 3] = 28;
  }
  g.putImageData(img, 0, 0);
  return c;
}

function drawThemeAtmosphere(
  ctx: CanvasRenderingContext2D,
  W: number,
  H: number,
  theme: VideoTheme,
  grainPattern: CanvasPattern | null
): void {
  // Theme color tint
  if (theme === "memories") {
    ctx.fillStyle = "rgba(194, 146, 84, 0.16)";
    ctx.fillRect(0, 0, W, H);
  } else if (theme === "dark_map") {
    ctx.fillStyle = "rgba(3, 14, 24, 0.22)";
    ctx.fillRect(0, 0, W, H);
  } else if (theme === "satellite" || theme === "minimal") {
    ctx.fillStyle = "rgba(6, 12, 22, 0.10)";
    ctx.fillRect(0, 0, W, H);
  }

  // Cinematic radial vignette
  const cx = W * 0.5;
  const cy = H * 0.52;
  const maxR = Math.hypot(cx, cy);
  const vig = ctx.createRadialGradient(cx, cy, maxR * 0.42, cx, cy, maxR * 1.05);
  vig.addColorStop(0, "rgba(0,0,0,0)");
  if (theme === "memories") {
    vig.addColorStop(1, "rgba(42, 26, 10, 0.56)");
  } else if (theme === "dark_map") {
    vig.addColorStop(1, "rgba(2, 6, 14, 0.64)");
  } else {
    vig.addColorStop(1, "rgba(2, 6, 14, 0.42)");
  }
  ctx.fillStyle = vig;
  ctx.fillRect(0, 0, W, H);

  // Subtle film grain on cinematic themes
  if (grainPattern && (theme === "memories" || theme === "dark_map" || theme === "satellite")) {
    ctx.save();
    ctx.globalAlpha = theme === "memories" ? 0.55 : 0.25;
    ctx.fillStyle = grainPattern;
    ctx.fillRect(0, 0, W, H);
    ctx.restore();
  }
}

function drawFlowingArrows(
  ctx: CanvasRenderingContext2D,
  pts: Array<[number, number]>,
  color: string,
  scale: number,
  phase: number
): void {
  if (pts.length < 2) return;
  const spacing = Math.max(46, 78 * scale);
  const headLen = Math.max(7, 11.5 * scale);
  let dist = (phase % 1) * spacing;

  ctx.save();
  ctx.strokeStyle = "#ffffff";
  ctx.fillStyle = color;
  ctx.lineWidth = Math.max(1.2, 2 * scale);
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.globalAlpha = 0.94;

  for (let i = 1; i < pts.length; i++) {
    const x0 = pts[i - 1][0];
    const y0 = pts[i - 1][1];
    const dx = pts[i][0] - x0;
    const dy = pts[i][1] - y0;
    const segLen = Math.hypot(dx, dy);
    if (segLen < 0.1) continue;

    while (dist <= segLen) {
      const t = dist / segLen;
      const px = x0 + dx * t;
      const py = y0 + dy * t;
      const angle = Math.atan2(dy, dx);
      ctx.save();
      ctx.translate(px, py);
      ctx.rotate(angle);
      ctx.beginPath();
      ctx.moveTo(headLen * 0.72, 0);
      ctx.lineTo(-headLen * 0.55, -headLen * 0.52);
      ctx.lineTo(-headLen * 0.22, 0);
      ctx.lineTo(-headLen * 0.55, headLen * 0.52);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();
      dist += spacing;
    }
    dist -= segLen;
  }
  ctx.restore();
}

interface CalloutCandidate {
  x: number;
  y: number;
  label: string;
  color: string;
  priority: number;
  isOrigin?: boolean;
}

function isGenericAreaLabel(label: string): boolean {
  const s = (label || "").trim().toLowerCase().replace(/[_-]+/g, " ");
  if (!s || s.length < 2) return true;
  if (
    s.includes("inferred home") ||
    s.includes("inferred work") ||
    s.includes("inferred ") ||
    s.includes("private area") ||
    s.includes("masked") ||
    s.includes("home area") ||
    s.includes("home address") ||
    s.includes("work area") ||
    s.includes("work address") ||
    s.includes("departure area") ||
    s.includes("arrival area") ||
    s.includes("sensitive area")
  ) {
    return true;
  }
  return ["home", "work", "office", "residence", "unknown", "stop", "start", "end"].includes(s);
}

interface CalloutPalette {
  fill: string;
  text: string;
  stem: string;
  shadow: string;
  cardFill: string;
  cardBorder: string;
  cardMuted: string;
}

function getCalloutPalette(theme: VideoTheme, mapLayer?: string): CalloutPalette {
  if (mapLayer === "roadmap") {
    return {
      fill: "rgba(255, 255, 255, 0.96)",
      text: "#0f172a",
      stem: "rgba(15, 23, 42, 0.62)",
      shadow: "rgba(15, 23, 42, 0.28)",
      cardFill: "rgba(255, 255, 255, 0.92)",
      cardBorder: "rgba(15, 23, 42, 0.14)",
      cardMuted: "#334155",
    };
  }
  if (theme === "memories" || mapLayer === "terrain") {
    return {
      fill: "rgba(252, 245, 226, 0.97)",
      text: "#2c1a0a",
      stem: "rgba(120, 80, 40, 0.85)",
      shadow: "rgba(42, 26, 10, 0.48)",
      cardFill: "rgba(44, 28, 12, 0.86)",
      cardBorder: "rgba(253, 230, 138, 0.26)",
      cardMuted: "#fef3c7",
    };
  }
  if (mapLayer === "natural_earth") {
    return {
      fill: "rgba(9, 22, 38, 0.95)",
      text: "#f1f5f9",
      stem: "rgba(226, 232, 240, 0.88)",
      shadow: "rgba(2, 8, 18, 0.88)",
      cardFill: "rgba(9, 22, 38, 0.86)",
      cardBorder: "rgba(125, 211, 252, 0.24)",
      cardMuted: "#cbd5e1",
    };
  }
  if (theme === "satellite" || theme === "minimal" || mapLayer === "satellite") {
    return {
      fill: "rgba(8, 20, 24, 0.94)",
      text: "#ffffff",
      stem: "rgba(255, 255, 255, 0.92)",
      shadow: "rgba(0, 0, 0, 0.90)",
      cardFill: "rgba(8, 20, 24, 0.84)",
      cardBorder: "rgba(255, 255, 255, 0.20)",
      cardMuted: "#e2e8f0",
    };
  }
  return {
    fill: "rgba(6, 16, 22, 0.94)",
    text: "#f8fafc",
    stem: "rgba(241, 245, 249, 0.88)",
    shadow: "rgba(0, 0, 0, 0.92)",
    cardFill: "rgba(6, 16, 22, 0.86)",
    cardBorder: "rgba(34, 211, 238, 0.24)",
    cardMuted: "#e2e8f0",
  };
}

function drawPlaceCallouts(
  ctx: CanvasRenderingContext2D,
  items: CalloutCandidate[],
  W: number,
  H: number,
  theme: VideoTheme,
  scale: number,
  popPhase = 0,
  mapLayer?: string
): void {
  if (!items.length) return;
  const pal = getCalloutPalette(theme, mapLayer);
  const sorted = [...items].sort((a, b) => b.priority - a.priority);
  const placedBoxes: Array<{ x1: number; y1: number; x2: number; y2: number }> = [];
  const baseFont = Math.max(14, Math.round(23 * scale));
  const topSafe = Math.round(260 * scale);
  const botSafe = H - Math.round(70 * scale);

  ctx.save();
  ctx.textBaseline = "middle";

  for (let i = 0; i < sorted.length; i++) {
    const item = sorted[i];
    const cleanLabel = (item.label || "").trim();
    if (isGenericAreaLabel(cleanLabel)) continue;
    if (item.x < 18 || item.x > W - 18 || item.y < topSafe || item.y > botSafe) continue;

    const shortLabel = cleanLabel.length > 22 ? `${cleanLabel.slice(0, 21)}…` : cleanLabel;

    // Gentle pop-out zoom differentiating visited stops from flat background map labels
    const popAmt = 1.06 + 0.08 * Math.sin(popPhase * Math.PI * 2 + i * 0.9);
    const fontSize = Math.round(baseFont * popAmt);
    const padX = Math.round(11 * scale * popAmt);
    const padY = Math.round(6 * scale * popAmt);
    const dotInPillR = Math.max(3.5, 5.2 * scale * popAmt);
    const dotGap = Math.round(8 * scale);

    ctx.font = `800 ${fontSize}px "Plus Jakarta Sans", system-ui, sans-serif`;

    // Glowing anchor pin dot with white halo ring
    ctx.save();
    ctx.shadowColor = item.isOrigin ? "#f43f5e" : item.color;
    ctx.shadowBlur = Math.max(8, 16 * scale);
    ctx.beginPath();
    ctx.arc(item.x, item.y, Math.max(5, (item.isOrigin ? 9.5 : 7.5) * scale * (0.96 + 0.08 * popAmt)), 0, Math.PI * 2);
    ctx.fillStyle = item.isOrigin ? "#f43f5e" : item.color;
    ctx.fill();
    ctx.lineWidth = Math.max(2, 2.8 * scale);
    ctx.strokeStyle = "#ffffff";
    ctx.stroke();
    ctx.restore();

    const tw = ctx.measureText(shortLabel).width;
    const bw = tw + padX * 2 + dotInPillR * 2 + dotGap;
    const bh = fontSize + padY * 2;
    const liftY = Math.round(28 * scale);
    const lx = Math.max(12, Math.min(W - bw - 12, item.x - bw * 0.5));
    const ly = item.y - bh - liftY;
    const box = { x1: lx - 5, y1: ly - 5, x2: lx + bw + 5, y2: ly + bh + 5 };
    if (box.y1 < topSafe - 16) continue;

    const overlaps = placedBoxes.some(
      (b) => !(box.x2 < b.x1 || box.x1 > b.x2 || box.y2 < b.y1 || box.y1 > b.y2)
    );
    if (overlaps) continue;
    placedBoxes.push(box);

    // Crisp vertical stem lifting the visited-stop badge ABOVE routes & passive map labels
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(item.x, item.y - Math.round(8 * scale));
    ctx.lineTo(item.x, ly + bh);
    ctx.strokeStyle = pal.stem;
    ctx.lineWidth = Math.max(1.5, 2.2 * scale);
    ctx.stroke();
    ctx.restore();

    // Pop-out highlighted pill background aligned to theme + map layer palette
    ctx.save();
    ctx.shadowColor = pal.shadow;
    ctx.shadowBlur = Math.max(10, 18 * scale);
    ctx.shadowOffsetY = Math.round(4 * scale);

    ctx.fillStyle = pal.fill;
    ctx.strokeStyle = item.isOrigin ? "#f43f5e" : item.color;
    ctx.lineWidth = Math.max(1.8, 2.5 * scale);
    ctx.beginPath();
    ctx.roundRect(lx, ly, bw, bh, Math.round(11 * scale));
    ctx.fill();
    ctx.stroke();
    ctx.restore();

    // Colored stop indicator dot inside pill
    ctx.beginPath();
    ctx.arc(lx + padX + dotInPillR, ly + bh * 0.5, dotInPillR, 0, Math.PI * 2);
    ctx.fillStyle = item.isOrigin ? "#f43f5e" : item.color;
    ctx.fill();

    ctx.textAlign = "left";
    ctx.fillStyle = pal.text;
    ctx.fillText(shortLabel, lx + padX + dotInPillR * 2 + dotGap, ly + bh * 0.5 + 1);
  }
  ctx.restore();
}

function renderFrameToCanvas(params: {
  ctx: CanvasRenderingContext2D;
  spec: ResolutionSpec;
  theme: VideoTheme;
  mapLayer?: string;
  scene: StoryboardScene;
  mapCanvas: StitchedMapCanvas;
  scenePaths: Array<{ journey: JourneySegment; px: Array<[number, number]> }>;
  prevPaths: Array<{ journey: JourneySegment; px: Array<[number, number]> }>;
  localT: number;
  globalT: number;
  title: string;
  grainPattern: CanvasPattern | null;
  totalTrips: number;
  dateRangeLabel: string;
}): void {
  const {
    ctx,
    spec,
    theme,
    mapLayer,
    scene,
    mapCanvas,
    scenePaths,
    prevPaths,
    localT,
    globalT,
    title,
    grainPattern,
    totalTrips,
    dateRangeLabel,
  } = params;
  const pal = getCalloutPalette(theme, mapLayer);
  const W = spec.width;
  const H = spec.height;
  const scale = Math.min(W, H) / 1080;

  // Continuous gentle camera zoom across chapters (zero snap-back between trips!)
  const cw = mapCanvas.canvas.width;
  const ch = mapCanvas.canvas.height;
  const zoom =
    scene.scene_type === "closing"
      ? 1.08 - 0.08 * easeInOutCubic(localT)
      : 1.03 + 0.04 * Math.sin(globalT * Math.PI * 2.5);
  const cropW = Math.min(cw, cw / zoom);
  const cropH = Math.min(ch, ch / zoom);
  const left = (cw - cropW) * 0.5;
  const top = (ch - cropH) * 0.5;
  const sx = W / cropW;
  const sy = H / cropH;
  const toScreen = (pt: [number, number]): [number, number] => [(pt[0] - left) * sx, (pt[1] - top) * sy];

  ctx.clearRect(0, 0, W, H);
  ctx.drawImage(mapCanvas.canvas, left, top, cropW, cropH, 0, 0, W, H);

  // Theme atmosphere, color grade, vignette & subtle film grain
  drawThemeAtmosphere(ctx, W, H, theme, grainPattern);

  // Subtle top/bottom gradient scrim for readable HUD typography
  const topGrad = ctx.createLinearGradient(0, 0, 0, H * 0.28);
  topGrad.addColorStop(0, theme === "memories" ? "rgba(38,26,14,0.72)" : "rgba(4,9,18,0.82)");
  topGrad.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = topGrad;
  ctx.fillRect(0, 0, W, H * 0.28);

  const botGrad = ctx.createLinearGradient(0, H * 0.84, 0, H);
  botGrad.addColorStop(0, "rgba(0,0,0,0)");
  botGrad.addColorStop(1, "rgba(4,9,18,0.76)");
  ctx.fillStyle = botGrad;
  ctx.fillRect(0, H * 0.84, W, H * 0.16);

  // Persistent previous trips (brighter on closing overview!)
  const isClosing = scene.scene_type === "closing";
  for (const p of prevPaths) {
    const sp = p.px.map(toScreen);
    drawRouteStyled(ctx, sp, p.journey, scale, isClosing);
  }

  // Draw active chapter legs completing 100% smoothly by localT = 0.94
  const n = scenePaths.length;
  let activePt: [number, number] | null = null;
  let activeAngle = 0;
  let activeIcon = "pin";
  let activeCol = scene.trip_color || "#22D3EE";
  let activeLegLabel = "";
  let drawnKm = scene.prior_distance_km || 0;
  const callouts: CalloutCandidate[] = [];

  if (isClosing) {
    prevPaths.forEach((p, idx) => {
      if (!p.px.length) return;
      const startPt = toScreen(p.px[0]);
      const endPt = toScreen(p.px[p.px.length - 1]);
      if (p.journey.start_label) {
        callouts.push({
          x: startPt[0],
          y: startPt[1],
          label: p.journey.start_label,
          color: p.journey.trip_color || activeCol,
          priority: idx === 0 ? 10 : 5,
          isOrigin: idx === 0,
        });
      }
      if (p.journey.end_label) {
        callouts.push({
          x: endPt[0],
          y: endPt[1],
          label: p.journey.end_label,
          color: p.journey.trip_color || activeCol,
          priority: 6,
        });
      }
    });
  } else {
    scenePaths.forEach((p, idx) => {
      if (p.px.length < 2) return;
      const win = 0.94;
      let startF = 0.03;
      let segDur = 0.9;
      if (n > 1 && n <= 7) {
        const slot = win / n;
        const gap = Math.min(0.045, slot * 0.22);
        startF = idx * slot + gap * 0.5;
        segDur = Math.max(0.04, slot - gap);
      } else if (n > 7) {
        segDur = Math.max(0.06, Math.min(0.16, 1.35 / n));
        startF = idx * ((win - segDur) / Math.max(1, n - 1));
      }
      const prog = easeInOutCubic(Math.max(0, Math.min(1, (localT - startF) / segDur)));
      if (prog <= 0.01) return;

      const sp = p.px.map(toScreen);
      const kMax = Math.max(2, Math.round(prog * (sp.length - 1)) + 1);
      const partial = sp.slice(0, kMax);
      drawRouteStyled(ctx, partial, p.journey, scale, true);

      // Spaced flowing directional chevrons along the drawn route
      const rs =
        p.journey.classification_status === "low_confidence" || p.journey.activity_type === "UNKNOWN"
          ? "unknown"
          : p.journey.route_style || "car";
      if (theme !== "minimal" && rs !== "footpath") {
        drawFlowingArrows(ctx, partial, p.journey.trip_color || activeCol, scale, globalT * 10);
      }

      drawnKm += p.journey.distance_km * prog;

      // Collect origin / via / destination callouts for this leg
      const sPt = sp[0];
      const ePt = sp[sp.length - 1];
      if (p.journey.start_label) {
        callouts.push({
          x: sPt[0],
          y: sPt[1],
          label: p.journey.start_label,
          color: p.journey.trip_color || activeCol,
          priority: 10 + (n - idx) * 0.1,
          isOrigin: idx === 0,
        });
      }
      if (prog > 0.72 && p.journey.end_label) {
        callouts.push({
          x: ePt[0],
          y: ePt[1],
          label: p.journey.end_label,
          color: p.journey.trip_color || activeCol,
          priority: 9.5 + (n - idx) * 0.1,
        });
      }
      if (p.journey.via_points?.length) {
        for (const vp of p.journey.via_points) {
          if (prog >= vp.frac && vp.label) {
            const vIdx = Math.min(sp.length - 1, Math.max(0, Math.round(vp.frac * (sp.length - 1))));
            callouts.push({
              x: sp[vIdx][0],
              y: sp[vIdx][1],
              label: vp.label,
              color: p.journey.trip_color || activeCol,
              priority: 6.5,
            });
          }
        }
      }

      const look = Math.max(0, partial.length - 4);
      const dx = partial[partial.length - 1][0] - partial[look][0];
      const dy = partial[partial.length - 1][1] - partial[look][1];
      const angle = Math.hypot(dx, dy) > 0.2 ? Math.atan2(dy, dx) : activeAngle;

      if (prog < 0.99 || (idx === n - 1 && !activePt)) {
        activePt = partial[partial.length - 1];
        activeAngle = angle;
        activeIcon = p.journey.vehicle_icon || "pin";
        activeCol = p.journey.trip_color || activeCol;
        const rawFrom = (p.journey.start_label || "").trim();
        const rawTo = (p.journey.end_label || "").trim();
        const fromL = isGenericAreaLabel(rawFrom) ? "" : rawFrom;
        const toL = isGenericAreaLabel(rawTo) ? "" : rawTo;
        const modeL = (p.journey.mode_display || p.journey.activity_type || "").replace(/_/g, " ");
        if (fromL && toL && fromL !== toL) {
          activeLegLabel = `${fromL} → ${toL}${modeL ? ` · ${modeL}` : ""}`;
        } else if (toL) {
          activeLegLabel = `${toL}${modeL ? ` · ${modeL}` : ""}`;
        } else if (fromL) {
          activeLegLabel = `${fromL}${modeL ? ` · ${modeL}` : ""}`;
        } else if (modeL) {
          activeLegLabel = modeL;
        }
      }
    });
  }

  // Composite crisp map city/district/state labels ON TOP of all route lines across ALL themes & map views!
  if (mapCanvas.labelCanvas && mapCanvas.labelCanvas.width > 0) {
    ctx.save();
    ctx.shadowColor = "rgba(0, 0, 0, 0.92)";
    ctx.shadowBlur = Math.max(3, 6 * scale);
    ctx.drawImage(mapCanvas.labelCanvas, left, top, cropW, cropH, 0, 0, W, H);
    ctx.restore();
  }

  // Draw highlighted pop-out visited stop badges aligned to theme + map layer palette
  drawPlaceCallouts(ctx, callouts, W, H, theme, scale, globalT * 6, mapLayer);

  // Pulsing radar beacon + moving vehicle/arrow marker
  if (activePt) {
    const markerSize = Math.max(30, 44 * scale);
    const pulse = (globalT * 18) % 1;
    ctx.save();
    ctx.beginPath();
    ctx.arc(activePt[0], activePt[1], markerSize * (0.48 + pulse * 0.95), 0, Math.PI * 2);
    ctx.strokeStyle = activeCol;
    ctx.globalAlpha = (1 - pulse) * 0.72;
    ctx.lineWidth = Math.max(2, 3.2 * scale);
    ctx.stroke();
    ctx.restore();

    if (theme === "minimal") {
      drawVehicleIcon(ctx, activePt[0], activePt[1], activeAngle, markerSize * 1.18, activeIcon, activeCol);
    } else {
      ctx.save();
      ctx.translate(activePt[0], activePt[1]);
      ctx.rotate(activeAngle);
      ctx.shadowColor = activeCol;
      ctx.shadowBlur = Math.max(8, 18 * scale);
      const u = markerSize * 0.52;
      ctx.fillStyle = activeCol;
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = Math.max(1.8, 2.5 * scale);
      ctx.beginPath();
      ctx.moveTo(u, 0);
      ctx.lineTo(-u * 0.65, -u * 0.56);
      ctx.lineTo(-u * 0.28, 0);
      ctx.lineTo(-u * 0.65, u * 0.56);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }
  }

  // Option A · Floating Glass HUD (aligned to active theme & map palette)
  const isLightMap = mapLayer === "roadmap";
  const accentColor = theme === "memories" || mapLayer === "terrain" ? "#fbbf24" : "#22d3ee";
  const yearMatches = Array.from(new Set(`${dateRangeLabel} ${scene.date_label || ""}`.match(/\b20\d{2}\b/g) || [])).sort();
  const yearBadgeText =
    yearMatches.length >= 2
      ? `${yearMatches[0]}–${yearMatches[yearMatches.length - 1]}`
      : yearMatches[0] || String(new Date().getFullYear());

  // 1) Top highlighted heading pill: "My Travel Timeline"
  const headingText = title || "My Travel Timeline";
  ctx.save();
  ctx.font = `900 ${Math.round(42 * scale)}px "Plus Jakarta Sans", system-ui, sans-serif`;
  const htw = ctx.measureText(headingText).width;
  const hPadX = Math.round(34 * scale);
  const hW = Math.min(W - Math.round(64 * scale), htw + hPadX * 2);
  const hH = Math.round(70 * scale);
  const hX = (W - hW) * 0.5;
  const hY = Math.round(38 * scale);

  ctx.shadowColor = pal.shadow;
  ctx.shadowBlur = Math.round(18 * scale);
  ctx.shadowOffsetY = Math.round(4 * scale);
  ctx.fillStyle = pal.cardFill;
  ctx.strokeStyle = accentColor;
  ctx.lineWidth = Math.max(1.8, 2.6 * scale);
  ctx.beginPath();
  ctx.roundRect(hX, hY, hW, hH, Math.round(35 * scale));
  ctx.fill();
  ctx.stroke();

  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = isLightMap ? "#0f172a" : "#ffffff";
  ctx.fillText(headingText, W * 0.5, hY + hH * 0.5 + 1);
  ctx.restore();

  // 2) Bright year pill directly below heading ("2026")
  ctx.save();
  ctx.font = `800 ${Math.round(24 * scale)}px "Plus Jakarta Sans", system-ui, sans-serif`;
  const ytw = ctx.measureText(yearBadgeText).width;
  const yW = ytw + Math.round(36 * scale);
  const yH = Math.round(36 * scale);
  const yX = (W - yW) * 0.5;
  const yY = hY + hH + Math.round(12 * scale);
  ctx.fillStyle = accentColor;
  ctx.beginPath();
  ctx.roundRect(yX, yY, yW, yH, yH * 0.5);
  ctx.fill();
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = "#061018";
  ctx.fillText(yearBadgeText, W * 0.5, yY + yH * 0.5 + 1);
  ctx.restore();

  // 3) Real "From → To (→ Return)" route subtitle + date below year pill
  const cleanDate = (scene.date_label || "").replace(/^TRIPS?\s+\d+(?:[–-]\d+)?\s*·?\s*/i, "").trim();
  const realStops: string[] = [];
  for (const sp of scenePaths) {
    const f = isGenericAreaLabel(sp.journey.start_label) ? "" : sp.journey.start_label.trim();
    const t = isGenericAreaLabel(sp.journey.end_label) ? "" : sp.journey.end_label.trim();
    if (f && realStops[realStops.length - 1] !== f) realStops.push(f);
    if (t && realStops[realStops.length - 1] !== t) realStops.push(t);
  }
  const routeSummary =
    realStops.length >= 2
      ? realStops.length <= 3
        ? realStops.join(" → ")
        : `${realStops[0]} → ${realStops[1]} → ${realStops[realStops.length - 1]}`
      : realStops[0] || "";

  const subText = isClosing
    ? `${totalTrips} ${totalTrips === 1 ? "trip" : "trips"}${dateRangeLabel ? ` · ${dateRangeLabel}` : ""}`
    : routeSummary && cleanDate
    ? `${routeSummary} · ${cleanDate}`
    : routeSummary || cleanDate;

  const subY = yY + yH + Math.round(28 * scale);
  if (subText) {
    ctx.save();
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = `700 ${Math.round(24 * scale)}px "Plus Jakarta Sans", system-ui, sans-serif`;
    const clippedSub = subText.length > 52 ? `${subText.slice(0, 51)}…` : subText;
    if (!isLightMap) {
      ctx.lineJoin = "round";
      ctx.lineWidth = Math.max(3, 5 * scale);
      ctx.strokeStyle = "rgba(4, 10, 20, 0.88)";
      ctx.strokeText(clippedSub, W * 0.5, subY);
      ctx.fillStyle = theme === "memories" || mapLayer === "terrain" ? "#fde68a" : "#7dd3fc";
    } else {
      ctx.fillStyle = "#0f172a";
    }
    ctx.fillText(clippedSub, W * 0.5, subY);
    ctx.restore();
  }

  // Sleek thin progress bar below subtitle
  const barW = Math.min(W * 0.58, 620 * scale);
  const barX = (W - barW) * 0.5;
  const barY = subY + Math.round(22 * scale);
  ctx.fillStyle = isLightMap ? "rgba(15,23,42,0.18)" : "rgba(255,255,255,0.22)";
  ctx.fillRect(barX, barY, barW, Math.max(3, 5 * scale));
  ctx.fillStyle = activeCol;
  ctx.fillRect(barX, barY, barW * globalT, Math.max(3, 5 * scale));

  // Subtle active leg pill below progress bar (only when different from routeSummary)
  if (!isClosing && activeLegLabel && !routeSummary.includes(activeLegLabel)) {
    ctx.save();
    const pFont = Math.max(12, Math.round(18 * scale));
    ctx.font = `600 ${pFont}px "Plus Jakarta Sans", system-ui, sans-serif`;
    const clipped = activeLegLabel.length > 44 ? `${activeLegLabel.slice(0, 43)}…` : activeLegLabel;
    const pw = ctx.measureText(clipped).width + Math.round(24 * scale);
    const ph = pFont + Math.round(10 * scale);
    const px = (W - pw) * 0.5;
    const py = barY + Math.round(14 * scale);
    ctx.fillStyle = pal.cardFill;
    ctx.strokeStyle = pal.cardBorder;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.roundRect(px, py, pw, ph, ph * 0.5);
    ctx.fill();
    ctx.stroke();
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = isLightMap ? "#0f172a" : "#f1f5f9";
    ctx.fillText(clipped, W * 0.5, py + ph * 0.5 + 1);
    ctx.restore();
  }

  // 4) Bottom floating glass km counter pill
  const kmText = drawnKm >= 100 ? Math.round(drawnKm).toLocaleString() : drawnKm.toFixed(1);
  const kW = Math.min(W - Math.round(120 * scale), Math.round(460 * scale));
  const kH = Math.round(128 * scale);
  const kX = (W - kW) * 0.5;
  const kY = H - Math.round(52 * scale) - kH;

  ctx.save();
  ctx.shadowColor = pal.shadow;
  ctx.shadowBlur = Math.round(22 * scale);
  ctx.shadowOffsetY = Math.round(6 * scale);
  ctx.fillStyle = pal.cardFill;
  ctx.strokeStyle = accentColor;
  ctx.lineWidth = Math.max(1.8, 2.4 * scale);
  ctx.beginPath();
  ctx.roundRect(kX, kY, kW, kH, Math.round(32 * scale));
  ctx.fill();
  ctx.stroke();

  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;
  ctx.textAlign = "center";
  ctx.textBaseline = "alphabetic";
  ctx.fillStyle = isLightMap ? "#0f172a" : "#ffffff";
  ctx.font = `900 ${Math.round(62 * scale)}px "Plus Jakarta Sans", system-ui, sans-serif`;
  ctx.fillText(`${kmText} km`, W * 0.5, kY + Math.round(76 * scale));

  ctx.fillStyle = isLightMap ? "#475569" : "rgba(186, 200, 218, 0.90)";
  ctx.font = `700 ${Math.round(18 * scale)}px "Plus Jakarta Sans", system-ui, sans-serif`;
  ctx.fillText("TOTAL DISTANCE", W * 0.5, kY + Math.round(106 * scale));
  ctx.restore();

  // Attribution (required by tile providers / Natural Earth)
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  ctx.fillStyle = isLightMap ? "rgba(15,23,42,0.72)" : "rgba(226,232,240,0.78)";
  ctx.font = `500 ${Math.max(11, Math.round(14 * scale))}px "Plus Jakarta Sans", system-ui, sans-serif`;
  ctx.fillText(mapCanvas.attribution, Math.round(24 * scale), H - Math.round(18 * scale));

  if (isClosing) {
    // Sleek closing summary card above floating bottom km pill (real "From → To" names only)
    const byTrip = new Map<number, { color: string; from: string; to: string; km: number }>();
    for (const p of prevPaths) {
      const idx = p.journey.trip_index || 1;
      const cleanFrom = isGenericAreaLabel(p.journey.start_label) ? "" : p.journey.start_label.trim();
      const cleanTo = isGenericAreaLabel(p.journey.end_label) ? "" : p.journey.end_label.trim();
      const existing = byTrip.get(idx);
      if (existing) {
        existing.km += p.journey.distance_km;
        if (!existing.from && cleanFrom) existing.from = cleanFrom;
        if (cleanTo) existing.to = cleanTo;
      } else {
        byTrip.set(idx, {
          color: p.journey.trip_color || "#22D3EE",
          from: cleanFrom,
          to: cleanTo,
          km: p.journey.distance_km,
        });
      }
    }
    const tripRows = Array.from(byTrip.values())
      .map((info) => {
        const label =
          info.from && info.to && info.from !== info.to
            ? `${info.from} → ${info.to}`
            : info.to || info.from || "";
        return { ...info, label };
      })
      .filter((info) => info.label.length > 0)
      .sort((a, b) => b.km - a.km)
      .slice(0, 6);
    if (tripRows.length > 0) {
      ctx.save();
      const rowFont = Math.max(12, Math.round(20 * scale));
      const rowH = Math.round(32 * scale);
      const padX = Math.round(22 * scale);
      const padY = Math.round(16 * scale);
      const cardW = Math.min(W - Math.round(64 * scale), Math.round(740 * scale));
      const cardH = padY * 2 + tripRows.length * rowH;
      const cardX = (W - cardW) * 0.5;
      const cardY = kY - Math.round(18 * scale) - cardH;

      ctx.fillStyle = pal.cardFill;
      ctx.strokeStyle = pal.cardBorder;
      ctx.lineWidth = Math.max(1, 1.5 * scale);
      ctx.beginPath();
      ctx.roundRect(cardX, cardY, cardW, cardH, Math.round(18 * scale));
      ctx.fill();
      ctx.stroke();

      ctx.textBaseline = "middle";
      tripRows.forEach((info, rIdx) => {
        const ry = cardY + padY + rIdx * rowH + rowH * 0.5;
        ctx.beginPath();
        ctx.arc(cardX + padX + Math.round(7 * scale), ry, Math.max(4, 7 * scale), 0, Math.PI * 2);
        ctx.fillStyle = info.color;
        ctx.fill();

        ctx.textAlign = "left";
        ctx.font = `600 ${rowFont}px "Plus Jakarta Sans", system-ui, sans-serif`;
        ctx.fillStyle = isLightMap ? "#0f172a" : "#f1f5f9";
        const nm = info.label.length > 34 ? `${info.label.slice(0, 33)}…` : info.label;
        ctx.fillText(nm, cardX + padX + Math.round(26 * scale), ry);

        ctx.textAlign = "right";
        ctx.font = `700 ${rowFont}px "JetBrains Mono", monospace`;
        ctx.fillStyle = isLightMap ? "#0f172a" : "#ffffff";
        const kmTxt = info.km >= 100 ? `${Math.round(info.km).toLocaleString()} km` : `${info.km.toFixed(1)} km`;
        ctx.fillText(kmTxt, cardX + cardW - padX, ry);
      });
      ctx.restore();
    }
  }
}

export async function renderClientVideoMp4(params: {
  storyboard: Storyboard;
  journeys: JourneySegment[];
  config: ClientRenderConfig;
  compatibility: CompatibilityReport;
  signal: AbortSignal;
  onProgress: (ev: RenderProgressEvent) => void;
}): Promise<RenderedVideoResult> {
  const { storyboard, journeys, config, compatibility, signal, onProgress } = params;
  if (!compatibility.webCodecsAvailable || typeof VideoEncoder === "undefined") {
    throw new Error(
      "WebCodecs VideoEncoder is unavailable in this browser. Open in Chrome, Edge, or Safari 16.4+ to export H.264 MP4 directly on your device."
    );
  }

  let spec = getResolutionSpec(config.resolution_id, config.orientation);
  // Negotiate exact working HW/SW codec config for target resolution; safely downgrade if unsupported
  let encoderCfg = await findWorkingVideoConfig(spec.width, spec.height, spec.videoBitrate, spec.fps);
  if (!encoderCfg && spec.id === "uhd_4k") {
    spec = getResolutionSpec("hd_1080p", config.orientation);
    encoderCfg = await findWorkingVideoConfig(spec.width, spec.height, spec.videoBitrate, spec.fps);
  }
  if (!encoderCfg && spec.id === "hd_1080p") {
    spec = getResolutionSpec("preview_540p", config.orientation);
    encoderCfg = await findWorkingVideoConfig(spec.width, spec.height, spec.videoBitrate, spec.fps);
  }
  if (!encoderCfg) {
    throw new Error(
      "Could not initialize an H.264 WebCodecs VideoEncoder on this browser/device. Try Chrome or Edge on desktop with hardware acceleration enabled."
    );
  }
  const codec = encoderCfg.codec;

  const hasAudioSupport =
    Boolean(config.music_track) &&
    config.music_track !== "none" &&
    compatibility.audioEncoderAvailable &&
    compatibility.supportedAudioCodecs.includes("mp4a.40.2");

  const target = new ArrayBufferTarget();
  const muxer = new Muxer({
    target,
    video: { codec: "avc", width: spec.width, height: spec.height },
    audio: hasAudioSupport ? { codec: "aac", numberOfChannels: 2, sampleRate: 48000 } : undefined,
    fastStart: "in-memory",
  });

  let videoError: Error | null = null;
  const videoEncoder = new VideoEncoder({
    output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
    error: (e) => {
      videoError = e instanceof Error ? e : new Error(String(e));
    },
  });

  videoEncoder.configure(encoderCfg);

  const scenes = storyboard.scenes;
  const frameCounts = scenes.map((s) => Math.max(1, Math.round(s.duration_seconds * spec.fps)));
  const totalFrames = frameCounts.reduce((a, b) => a + b, 0);
  const sceneStates: SceneRenderState[] = scenes.map((s, idx) => ({
    sceneId: s.id,
    index: idx + 1,
    title: s.title,
    status: "pending",
    framesDone: 0,
    framesTotal: frameCounts[idx],
  }));

  // Resolve real offline city/town names (e.g. Bengaluru, Panaji, Hubballi, Davangere) without any API calls
  const places = await loadPlaceGazetteer();
  const enrichedJourneys = enrichJourneysWithPlaces(journeys, places);
  const journeyMap = new Map(enrichedJourneys.map((j) => [j.id, j]));
  const frameCanvas = document.createElement("canvas");
  frameCanvas.width = spec.width;
  frameCanvas.height = spec.height;
  const ctx = frameCanvas.getContext("2d", { alpha: false })!;
  const grainCanvas = config.film_grain ? createGrainCanvas() : null;
  const grainPattern = grainCanvas ? ctx.createPattern(grainCanvas, "repeat") : null;
  const totalTrips = journeys.length;
  const dateRangeLabel =
    storyboard.subtitle ||
    (config.date_start && config.date_end ? `${config.date_start} – ${config.date_end}` : "");

  const startWall = performance.now();
  let framesDone = 0;
  let lastAttribution = "";
  const frameDurationUs = Math.round(1_000_000 / spec.fps);

  const onVis = () => {
    if (document.hidden) {
      onProgress({
        stage: "Tab paused — keep this tab open while exporting…",
        currentFrame: framesDone,
        totalFrames,
        fpsRender: 0,
        etaSeconds: null,
        percent: Math.round((framesDone / Math.max(1, totalFrames)) * 100),
        scenes: sceneStates.map((s) => ({ ...s })),
        tabSuspended: true,
      });
    }
  };
  document.addEventListener("visibilitychange", onVis);

  let activeMapCanvas: StitchedMapCanvas | null = null;
  let activeBounds: { min_lat: number; max_lat: number; min_lng: number; max_lng: number } | null = null;
  const outgoingCanvas = document.createElement("canvas");
  outgoingCanvas.width = 0;
  outgoingCanvas.height = 0;

  try {
    for (let sIdx = 0; sIdx < scenes.length; sIdx++) {
      if (signal.aborted) {
        sceneStates[sIdx].status = "cancelled";
        throw new DOMException("Render cancelled by user", "AbortError");
      }
      const scene = scenes[sIdx];
      const nFrames = frameCounts[sIdx];
      sceneStates[sIdx].status = "rendering";

      const bounds = scene.camera_bounds || { min_lat: 12.8, max_lat: 13.2, min_lng: 77.4, max_lng: 77.8 };
      const reuseSameMap = activeMapCanvas !== null && boundsEqual(activeBounds, bounds);
      const shouldCrossZoom = !reuseSameMap && sIdx > 0 && outgoingCanvas.width > 0;
      const blendFrames = shouldCrossZoom ? Math.min(Math.round(spec.fps * 0.6), Math.floor(nFrames * 0.35)) : 0;

      if (!reuseSameMap) {
        onProgress({
          stage: `Loading compliant tiles for scene ${sIdx + 1}/${scenes.length}: ${scene.title}…`,
          currentFrame: framesDone,
          totalFrames,
          fpsRender: 0,
          etaSeconds: null,
          percent: Math.round((framesDone / Math.max(1, totalFrames)) * 96),
          scenes: sceneStates.map((s) => ({ ...s })),
        });
      }

      try {
        if (!reuseSameMap) {
          activeMapCanvas?.release();
          activeMapCanvas = await buildSceneMapCanvas({
            bounds,
            theme: config.theme,
            mapLayer: config.map_layer,
            width: spec.width,
            height: spec.height,
            offlineOnly: config.privacy.offline_map_only,
            signal,
          });
          activeBounds = bounds;
        }
        const mapCanvas = activeMapCanvas!;
        lastAttribution = mapCanvas.attribution;

        const scenePaths = scene.journey_ids
          .map((id) => journeyMap.get(id))
          .filter(Boolean)
          .map((j) => ({
            journey: j!,
            px: preparePolyline(j!).map(([la, ln]) => mapCanvas.project(la, ln)),
          }));
        const prevPaths = scene.previous_journey_ids
          .map((id) => journeyMap.get(id))
          .filter(Boolean)
          .map((j) => ({
            journey: j!,
            px: preparePolyline(j!).map(([la, ln]) => mapCanvas.project(la, ln)),
          }));

        for (let f = 0; f < nFrames; f++) {
          if (signal.aborted) {
            sceneStates[sIdx].status = "cancelled";
            throw new DOMException("Render cancelled by user", "AbortError");
          }
          if (videoError) throw videoError;

          const localT = f / Math.max(1, nFrames - 1);
          const globalT = framesDone / Math.max(1, totalFrames - 1);
          renderFrameToCanvas({
            ctx,
            spec,
            theme: config.theme,
            mapLayer: config.map_layer,
            scene,
            mapCanvas,
            scenePaths,
            prevPaths,
            localT,
            globalT,
            title: config.title,
            grainPattern,
            totalTrips,
            dateRangeLabel,
          });

          // Smooth cross-zoom dissolve when camera bounds change (no hard split/cut!)
          if (blendFrames > 0 && f < blendFrames && outgoingCanvas.width > 0) {
            const bt = easeInOutCubic((f + 1) / (blendFrames + 1));
            const outScale = 1.0 + 0.08 * bt;
            const dw = spec.width * outScale;
            const dh = spec.height * outScale;
            ctx.save();
            ctx.globalAlpha = 1 - bt;
            ctx.drawImage(outgoingCanvas, (spec.width - dw) * 0.5, (spec.height - dh) * 0.5, dw, dh);
            ctx.restore();
          }

          const vf = new VideoFrame(frameCanvas, {
            timestamp: framesDone * frameDurationUs,
            duration: frameDurationUs,
          });
          videoEncoder.encode(vf, { keyFrame: f === 0 || framesDone % spec.fps === 0 });
          vf.close(); // Immediately free GPU/CPU frame buffer!

          // Properly drain backpressure so RAM stays tiny & flush() finishes in <1s!
          let waitLoops = 0;
          while (videoEncoder.encodeQueueSize > 4 && waitLoops < 400) {
            if (signal.aborted) {
              sceneStates[sIdx].status = "cancelled";
              throw new DOMException("Render cancelled by user", "AbortError");
            }
            if (videoError) throw videoError;
            await new Promise((r) => setTimeout(r, 10));
            waitLoops++;
          }

          framesDone++;
          sceneStates[sIdx].framesDone = f + 1;

          if (framesDone % 4 === 0 || f === nFrames - 1) {
            const elapsedSec = Math.max(0.05, (performance.now() - startWall) / 1000);
            const fpsR = framesDone / elapsedSec;
            const eta = (totalFrames - framesDone) / Math.max(0.1, fpsR);
            onProgress({
              stage: `Encoding ${spec.label} · Scene ${sIdx + 1}/${scenes.length}: ${scene.title}`,
              currentFrame: framesDone,
              totalFrames,
              fpsRender: Math.round(fpsR * 10) / 10,
              etaSeconds: Math.round(eta),
              percent: Math.round((framesDone / Math.max(1, totalFrames)) * 96),
              scenes: sceneStates.map((s) => ({ ...s })),
            });
            await new Promise((r) => setTimeout(r, 0));
          }
        }

        // Snapshot final frame for smooth transition only if the next scene uses different bounds
        const nextScene = scenes[sIdx + 1];
        if (nextScene && !boundsEqual(activeBounds, nextScene.camera_bounds)) {
          outgoingCanvas.width = spec.width;
          outgoingCanvas.height = spec.height;
          outgoingCanvas.getContext("2d")!.drawImage(frameCanvas, 0, 0);
        } else if (outgoingCanvas.width > 0) {
          outgoingCanvas.width = 0;
          outgoingCanvas.height = 0;
        }
        sceneStates[sIdx].status = "completed";
      } catch (err: any) {
        if (err?.name !== "AbortError") {
          sceneStates[sIdx].status = "failed";
          sceneStates[sIdx].error = err?.message || "Scene failed";
        }
        throw err;
      }
    }

    activeMapCanvas?.release();
    activeMapCanvas = null;
    outgoingCanvas.width = 0;
    outgoingCanvas.height = 0;

    onProgress({
      stage: "Finalizing video stream (flushing encoder)…",
      currentFrame: framesDone,
      totalFrames,
      fpsRender: 0,
      etaSeconds: 2,
      percent: 97,
      scenes: sceneStates.map((s) => ({ ...s })),
    });
    if (videoEncoder.state === "configured") {
      await Promise.race([
        videoEncoder.flush(),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error("Video encoder timed out flushing frames. Try 1080p or 540p Preview.")), 30000)
        ),
      ]);
      videoEncoder.close();
    }

    let hasAudio = false;
    if (hasAudioSupport) {
      onProgress({
        stage: "Synthesizing & muxing AAC soundtrack…",
        currentFrame: framesDone,
        totalFrames,
        fpsRender: 0,
        etaSeconds: 2,
        percent: 98,
        scenes: sceneStates.map((s) => ({ ...s })),
      });
      hasAudio = await encodeAmbientTrack({
        trackId: config.music_track,
        durationSeconds: totalFrames / spec.fps,
        bitrate: spec.audioBitrate,
        onChunk: (chunk, meta) => muxer.addAudioChunk(chunk, meta),
      });
    }

    muxer.finalize();
    const blob = new Blob([target.buffer], { type: "video/mp4" });
    onProgress({
      stage: `Completed ${spec.label} MP4 — ready to preview & download.`,
      currentFrame: totalFrames,
      totalFrames,
      fpsRender: 0,
      etaSeconds: 0,
      percent: 100,
      scenes: sceneStates.map((s) => ({ ...s })),
    });

    return {
      blob,
      sizeBytes: blob.size,
      width: spec.width,
      height: spec.height,
      fps: spec.fps,
      durationSeconds: Math.round((totalFrames / spec.fps) * 10) / 10,
      codec,
      hasAudio,
      attribution: lastAttribution,
    };
  } finally {
    document.removeEventListener("visibilitychange", onVis);
    activeMapCanvas?.release();
    outgoingCanvas.width = 0;
    outgoingCanvas.height = 0;
    frameCanvas.width = 0;
    frameCanvas.height = 0;
    if (grainCanvas) {
      grainCanvas.width = 0;
      grainCanvas.height = 0;
    }
    try {
      if (videoEncoder.state !== "closed") videoEncoder.close();
    } catch {
      // ignore
    }
  }
}
