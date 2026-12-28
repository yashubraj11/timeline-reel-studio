import type { CompatibilityReport, ExportOrientation, ExportResolutionId, ResolutionSpec } from "../types/timeline";

export function getResolutionSpec(
  id: ExportResolutionId,
  orientation: ExportOrientation
): ResolutionSpec {
  const portrait = orientation === "portrait";
  if (id === "uhd_4k") {
    return {
      id,
      label: portrait ? "4K Portrait (2160×3840)" : "4K Landscape (3840×2160)",
      width: portrait ? 2160 : 3840,
      height: portrait ? 3840 : 2160,
      fps: 30,
      videoBitrate: 18_000_000,
      audioBitrate: 192_000,
    };
  }
  if (id === "hd_1080p") {
    return {
      id,
      label: portrait ? "1080p Portrait (1080×1920)" : "1080p Landscape (1920×1080)",
      width: portrait ? 1080 : 1920,
      height: portrait ? 1920 : 1080,
      fps: 30,
      videoBitrate: 6_500_000,
      audioBitrate: 160_000,
    };
  }
  return {
    id: "preview_540p",
    label: portrait ? "Preview (540×960)" : "Preview (960×540)",
    width: portrait ? 540 : 960,
    height: portrait ? 960 : 540,
    fps: 24,
    videoBitrate: 2_200_000,
    audioBitrate: 128_000,
  };
}

function detectBrowser(): string {
  const ua = navigator.userAgent;
  if (/Edg\//.test(ua)) return "Microsoft Edge";
  if (/Chrome\//.test(ua) && !/Edg\//.test(ua)) return "Google Chrome";
  if (/Safari\//.test(ua) && !/Chrome\//.test(ua)) return "Safari";
  if (/Firefox\//.test(ua)) return "Firefox";
  return "Unknown Browser";
}

function runCanvasBenchmark(): number {
  const t0 = performance.now();
  const c = document.createElement("canvas");
  c.width = 512;
  c.height = 512;
  const ctx = c.getContext("2d");
  if (ctx) {
    for (let i = 0; i < 6; i++) {
      ctx.fillStyle = `rgba(34,211,238,${0.15 + i * 0.08})`;
      ctx.beginPath();
      ctx.arc(256, 256, 40 + i * 28, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = 4;
      ctx.stroke();
    }
    ctx.getImageData(0, 0, 64, 64);
  }
  c.width = 0;
  c.height = 0;
  return Math.round((performance.now() - t0) * 10) / 10;
}

const H264_CANDIDATES = [
  "avc1.640033", // High Profile Level 5.1 (4K)
  "avc1.64002a", // High Profile Level 4.2 (1080p60 / high)
  "avc1.4d002a", // Main Profile Level 4.2
  "avc1.42E01F", // Baseline Level 3.1
];

async function probeVideo(codec: string, width: number, height: number, bitrate: number): Promise<boolean> {
  if (typeof VideoEncoder === "undefined") return false;
  try {
    const res = await VideoEncoder.isConfigSupported({
      codec,
      width,
      height,
      bitrate,
      framerate: 30,
    });
    return Boolean(res.supported);
  } catch {
    return false;
  }
}

export async function runCompatibilityTest(): Promise<CompatibilityReport> {
  const ua = navigator.userAgent;
  const isMobile = /Android|iPhone|iPad|iPod/i.test(ua);
  const browserName = detectBrowser();
  const webCodecsAvailable = typeof VideoEncoder !== "undefined" && typeof VideoFrame !== "undefined";
  const audioEncoderAvailable = typeof AudioEncoder !== "undefined" && typeof AudioData !== "undefined";
  const deviceMemoryGB = (navigator as any).deviceMemory ?? null;
  const hardwareConcurrency = navigator.hardwareConcurrency || 2;
  const canvasBenchmarkMs = runCanvasBenchmark();

  const supportedVideoCodecs: string[] = [];
  const supportedAudioCodecs: string[] = [];
  const warnings: string[] = [];

  let can1080 = false;
  let can4kPortrait = false;
  let can4kLandscape = false;
  let maxWidth = 0;
  let maxHeight = 0;

  if (webCodecsAvailable) {
    for (const codec of H264_CANDIDATES) {
      const ok1080 = await probeVideo(codec, 1080, 1920, 6_500_000);
      if (ok1080) {
        supportedVideoCodecs.push(codec);
        can1080 = true;
        if (maxWidth < 1920) {
          maxWidth = 1920;
          maxHeight = 1920;
        }
      }
    }

    for (const codec of supportedVideoCodecs) {
      if (!can4kPortrait && (await probeVideo(codec, 2160, 3840, 18_000_000))) {
        can4kPortrait = true;
        maxWidth = Math.max(maxWidth, 2160);
        maxHeight = Math.max(maxHeight, 3840);
      }
      if (!can4kLandscape && (await probeVideo(codec, 3840, 2160, 18_000_000))) {
        can4kLandscape = true;
        maxWidth = Math.max(maxWidth, 3840);
        maxHeight = Math.max(maxHeight, 2160);
      }
    }
  } else {
    warnings.push("WebCodecs VideoEncoder is not available in this browser.");
  }

  if (audioEncoderAvailable) {
    try {
      const aac = await AudioEncoder.isConfigSupported({
        codec: "mp4a.40.2",
        sampleRate: 48000,
        numberOfChannels: 2,
        bitrate: 160_000,
      });
      if (aac.supported) supportedAudioCodecs.push("mp4a.40.2");
    } catch {
      warnings.push("AAC AudioEncoder probe failed; video will export without audio if unsupported.");
    }
  } else {
    warnings.push("WebCodecs AudioEncoder unavailable; audio muxing may be skipped on this device.");
  }

  if (isMobile) {
    warnings.push("Mobile device detected: 1080p or 540p Preview is strongly recommended to prevent tab memory eviction.");
  }
  if (deviceMemoryGB !== null && deviceMemoryGB < 4) {
    can4kPortrait = false;
    can4kLandscape = false;
    warnings.push(`Detected ${deviceMemoryGB} GB RAM — 4K export is disabled on low-memory devices; 1080p fallback enabled.`);
  }

  const performanceTier: "high" | "medium" | "low" =
    !isMobile && canvasBenchmarkMs < 25 && hardwareConcurrency >= 6 && (deviceMemoryGB === null || deviceMemoryGB >= 8)
      ? "high"
      : canvasBenchmarkMs < 70 && hardwareConcurrency >= 4
      ? "medium"
      : "low";

  let fallbackReason: string | null = null;
  if (!webCodecsAvailable) {
    fallbackReason = "Use Chrome, Edge, or Safari 16.4+ for hardware-accelerated H.264 MP4 export in the browser.";
  } else if (!can4kPortrait && !can4kLandscape) {
    fallbackReason = "This device does not advertise 4K H.264 WebCodecs encoding; 1080p fallback is active.";
  }

  const recommendedResolution: ExportResolutionId =
    can1080 && !isMobile ? "hd_1080p" : can1080 ? "hd_1080p" : "preview_540p";

  return {
    checkedAt: new Date().toISOString(),
    browserName,
    isMobile,
    webCodecsAvailable,
    audioEncoderAvailable,
    supportedVideoCodecs,
    supportedAudioCodecs,
    maxWidth,
    maxHeight,
    canAttempt1080p: can1080,
    canAttempt4kPortrait: can4kPortrait && !isMobile,
    canAttempt4kLandscape: can4kLandscape && !isMobile,
    deviceMemoryGB,
    hardwareConcurrency,
    canvasBenchmarkMs,
    performanceTier,
    recommendedResolution,
    warnings,
    fallbackReason,
  };
}
