export const CLIENT_MUSIC_TRACKS = [
  { id: "none", name: "None (No Music)", bpm: 0, mood: "Silent video export · No audio track", freqs: [] },
  { id: "midnight-pulse", name: "Midnight Pulse", bpm: 96, mood: "Ambient electronic · Warm bass", freqs: [110, 164.81, 220, 261.63] },
  { id: "horizon-drift", name: "Horizon Drift", bpm: 84, mood: "Atmospheric orbital · Cinematic pad", freqs: [98, 146.83, 196, 246.94] },
  { id: "soft-morning", name: "Soft Morning", bpm: 102, mood: "Light acoustic shimmer · Uplifting", freqs: [130.81, 196, 246.94, 329.63] },
  { id: "golden-echo", name: "Golden Echo", bpm: 78, mood: "Nostalgic warm chords · Memories", freqs: [123.47, 185, 220, 293.66] },
];

export async function encodeAmbientTrack(params: {
  trackId: string;
  durationSeconds: number;
  sampleRate?: number;
  bitrate?: number;
  onChunk: (chunk: EncodedAudioChunk, meta?: EncodedAudioChunkMetadata) => void;
}): Promise<boolean> {
  if (!params.trackId || params.trackId === "none") {
    return false;
  }
  if (typeof AudioEncoder === "undefined" || typeof AudioData === "undefined") {
    return false;
  }
  const sampleRate = params.sampleRate ?? 48000;
  const channels = 2;
  const track = CLIENT_MUSIC_TRACKS.find((t) => t.id === params.trackId) || CLIENT_MUSIC_TRACKS[0];

  try {
    const support = await AudioEncoder.isConfigSupported({
      codec: "mp4a.40.2",
      sampleRate,
      numberOfChannels: channels,
      bitrate: params.bitrate ?? 160_000,
    });
    if (!support.supported) return false;
  } catch {
    return false;
  }

  let encoderError: Error | null = null;
  const encoder = new AudioEncoder({
    output: (chunk, meta) => {
      if (!encoderError) params.onChunk(chunk, meta);
    },
    error: (err) => {
      encoderError = err instanceof Error ? err : new Error(String(err));
    },
  });

  try {
    encoder.configure({
      codec: "mp4a.40.2",
      sampleRate,
      numberOfChannels: channels,
      bitrate: params.bitrate ?? 160_000,
    });

    const totalSamples = Math.floor(params.durationSeconds * sampleRate);
    const blockSize = 4096;
    const fadeSamples = Math.floor(Math.min(1.8, params.durationSeconds * 0.12) * sampleRate);
    let blockCount = 0;

    for (let offset = 0; offset < totalSamples; offset += blockSize) {
      if (encoderError) return false;
      const frames = Math.min(blockSize, totalSamples - offset);
      // Planar f32: left channel then right channel
      const buf = new Float32Array(frames * channels);
      for (let i = 0; i < frames; i++) {
        const idx = offset + i;
        const t = idx / sampleRate;
        const chordIdx = Math.floor(t / 4.0) % track.freqs.length;
        const baseF = track.freqs[chordIdx];
        const pad =
          Math.sin(2 * Math.PI * baseF * t) * 0.22 +
          Math.sin(2 * Math.PI * (baseF * 1.5) * t) * 0.12 +
          Math.sin(2 * Math.PI * (baseF * 2.0) * t) * 0.06;
        const pulse = 0.72 + 0.28 * Math.sin(2 * Math.PI * (track.bpm / 120) * t);
        let env = 1.0;
        if (idx < fadeSamples) env = idx / Math.max(1, fadeSamples);
        else if (idx > totalSamples - fadeSamples) env = (totalSamples - idx) / Math.max(1, fadeSamples);
        const vL = Math.max(-0.9, Math.min(0.9, pad * pulse * env * 0.42));
        const vR = Math.max(-0.9, Math.min(0.9, (pad * 0.96 + Math.sin(2 * Math.PI * (baseF * 1.25) * t) * 0.04) * pulse * env * 0.42));
        buf[i] = vL;
        buf[frames + i] = vR;
      }

      const audioData = new AudioData({
        format: "f32-planar",
        sampleRate,
        numberOfFrames: frames,
        numberOfChannels: channels,
        timestamp: Math.round((offset / sampleRate) * 1_000_000),
        data: buf,
      });
      encoder.encode(audioData);
      audioData.close();

      let aq = 0;
      while (encoder.encodeQueueSize > 16 && aq < 100) {
        if (encoderError) return false;
        await new Promise((r) => setTimeout(r, 8));
        aq++;
      }

      if (++blockCount % 24 === 0) {
        await new Promise((r) => setTimeout(r, 0));
      }
    }

    await Promise.race([
      encoder.flush(),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error("AudioEncoder flush timeout")), 12000)
      ),
    ]);
    return !encoderError;
  } catch {
    return false;
  } finally {
    try {
      if (encoder.state !== "closed") encoder.close();
    } catch {
      // ignore
    }
  }
}
