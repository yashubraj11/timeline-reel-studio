from __future__ import annotations

import subprocess
import wave
from pathlib import Path
from typing import Dict, List, Optional

import numpy as np


MUSIC_TRACKS: List[Dict[str, str]] = [
    {
        "id": "midnight-pulse",
        "name": "Midnight Pulse",
        "mood": "Atmospheric electronic swell · Ideal for Dark Map",
        "bpm": "92",
    },
    {
        "id": "horizon-drift",
        "name": "Horizon Drift",
        "mood": "Wide cinematic strings & sub · Ideal for Satellite",
        "bpm": "80",
    },
    {
        "id": "soft-morning",
        "name": "Soft Morning",
        "mood": "Minimal warm keys · Ideal for Minimal Travel",
        "bpm": "76",
    },
    {
        "id": "golden-echo",
        "name": "Golden Echo",
        "mood": "Nostalgic chord progression · Ideal for Travel Memories",
        "bpm": "88",
    },
    {
        "id": "none",
        "name": "No Music (Silent)",
        "mood": "Clean silent MP4 output",
        "bpm": "—",
    },
]


def _midi_to_hz(note: float) -> float:
    return 440.0 * (2.0 ** ((note - 69.0) / 12.0))


def synthesize_soundtrack_wav(
    track_id: str,
    duration_seconds: float,
    output_path: Path,
    sample_rate: int = 44100,
) -> Path:
    """
    Synthesizes a warm, cinematic stereo ambient soundtrack with automatic
    fade-in and fade-out matched precisely to duration_seconds.
    """
    n_samples = max(1, int(duration_seconds * sample_rate))
    t = np.linspace(0.0, duration_seconds, n_samples, endpoint=False, dtype=np.float32)

    if track_id == "none":
        audio = np.zeros((n_samples, 2), dtype=np.int16)
        _write_wav(output_path, audio, sample_rate)
        return output_path

    presets = {
        "midnight-pulse": {
            "chords": [[45, 52, 57, 60, 64], [41, 48, 53, 57, 60], [48, 55, 60, 64, 67], [43, 50, 55, 59, 62]],
            "bpm": 92.0,
            "pulse_amp": 0.20,
            "brightness": 0.35,
            "bar_sec": 4.0,
        },
        "horizon-drift": {
            "chords": [[43, 50, 55, 59, 62], [40, 47, 52, 55, 59], [48, 55, 60, 64, 67], [45, 52, 57, 60, 64]],
            "bpm": 80.0,
            "pulse_amp": 0.12,
            "brightness": 0.42,
            "bar_sec": 5.0,
        },
        "soft-morning": {
            "chords": [[48, 55, 60, 64, 71], [45, 52, 57, 60, 67], [41, 48, 53, 57, 64], [43, 50, 55, 59, 67]],
            "bpm": 76.0,
            "pulse_amp": 0.08,
            "brightness": 0.28,
            "bar_sec": 4.5,
        },
        "golden-echo": {
            "chords": [[41, 48, 53, 57, 64], [43, 50, 55, 59, 62], [45, 52, 57, 60, 67], [40, 47, 52, 55, 62]],
            "bpm": 88.0,
            "pulse_amp": 0.16,
            "brightness": 0.38,
            "bar_sec": 3.8,
        },
    }
    p = presets.get(track_id, presets["midnight-pulse"])

    left = np.zeros(n_samples, dtype=np.float32)
    right = np.zeros(n_samples, dtype=np.float32)

    chords = p["chords"]
    bar_sec = p["bar_sec"]
    n_bars = int(np.ceil(duration_seconds / bar_sec))

    # Warm detuned pad chords with smooth crossfade envelopes
    for b in range(n_bars):
        start_t = b * bar_sec
        end_t = min(duration_seconds, start_t + bar_sec + 1.0)
        s_idx = int(start_t * sample_rate)
        e_idx = min(n_samples, int(end_t * sample_rate))
        if e_idx <= s_idx:
            continue
        seg_t = t[s_idx:e_idx] - start_t
        seg_len = end_t - start_t

        env = np.sin(np.pi * np.clip(seg_t / max(0.01, seg_len), 0.0, 1.0)) ** 1.3
        chord = chords[b % len(chords)]

        chord_l = np.zeros_like(seg_t)
        chord_r = np.zeros_like(seg_t)
        for idx_n, midi in enumerate(chord):
            hz = _midi_to_hz(midi)
            detune = 0.0028 * (1 if idx_n % 2 == 0 else -1)
            tone_l = np.sin(2.0 * np.pi * hz * (1.0 - detune) * seg_t)
            tone_r = np.sin(2.0 * np.pi * hz * (1.0 + detune) * seg_t)
            harm = p["brightness"] * 0.25 * np.sin(2.0 * np.pi * hz * 2.0 * seg_t)
            amp = 0.16 if idx_n == 0 else 0.10
            chord_l += amp * (tone_l + harm)
            chord_r += amp * (tone_r + harm)

        left[s_idx:e_idx] += chord_l * env
        right[s_idx:e_idx] += chord_r * env

    # Subtle rhythmic heartbeat / pulse + gentle shimmer arpeggio
    beat_sec = 60.0 / p["bpm"]
    n_beats = int(np.ceil(duration_seconds / beat_sec))
    for k in range(n_beats):
        bt = k * beat_sec
        s_idx = int(bt * sample_rate)
        if s_idx >= n_samples:
            break
        # Soft sub kick every 2 beats
        if k % 2 == 0:
            dur_k = min(0.42, duration_seconds - bt)
            e_idx = min(n_samples, s_idx + int(dur_k * sample_rate))
            lt = np.linspace(0.0, dur_k, e_idx - s_idx, endpoint=False, dtype=np.float32)
            freq_sweep = 72.0 * np.exp(-lt * 8.0) + 42.0
            kick = np.sin(2.0 * np.pi * freq_sweep * lt) * np.exp(-lt * 7.5) * p["pulse_amp"]
            left[s_idx:e_idx] += kick
            right[s_idx:e_idx] += kick

        # Soft bell arpeggio note on offbeats
        chord = chords[int(bt // bar_sec) % len(chords)]
        note = chord[(k % (len(chord) - 1)) + 1] + 12
        dur_a = min(0.95, duration_seconds - bt)
        e_idx = min(n_samples, s_idx + int(dur_a * sample_rate))
        lt = np.linspace(0.0, dur_a, e_idx - s_idx, endpoint=False, dtype=np.float32)
        hz = _midi_to_hz(note)
        arp = np.sin(2.0 * np.pi * hz * lt) * np.exp(-lt * 3.8) * 0.065
        pan = 0.65 if k % 2 == 0 else 0.35
        left[s_idx:e_idx] += arp * (1.0 - pan)
        right[s_idx:e_idx] += arp * pan

    # Gentle stereo chorus warmth & fade-in / fade-out
    fade_in_sec = min(2.0, duration_seconds * 0.12)
    fade_out_sec = min(2.8, duration_seconds * 0.16)
    fade_in = int(fade_in_sec * sample_rate)
    fade_out = int(fade_out_sec * sample_rate)

    master_env = np.ones(n_samples, dtype=np.float32)
    if fade_in > 0:
        master_env[:fade_in] = np.linspace(0.0, 1.0, fade_in, dtype=np.float32) ** 1.6
    if fade_out > 0:
        master_env[-fade_out:] = np.linspace(1.0, 0.0, fade_out, dtype=np.float32) ** 1.8

    left *= master_env
    right *= master_env

    # Normalize cleanly to avoid clipping
    peak = max(1e-5, float(max(np.max(np.abs(left)), np.max(np.abs(right)))))
    gain = 0.78 / peak
    stereo = np.stack([left * gain, right * gain], axis=1)
    pcm = np.clip(stereo * 32767.0, -32767, 32767).astype(np.int16)

    _write_wav(output_path, pcm, sample_rate)
    return output_path


def prepare_custom_audio_wav(
    source_audio_path: Path,
    duration_seconds: float,
    output_path: Path,
) -> Optional[Path]:
    """Converts uploaded MP3/WAV audio to trimmed stereo 44.1kHz WAV with fade-in/out."""
    fade_out_start = max(0.0, duration_seconds - 2.5)
    cmd = [
        "ffmpeg",
        "-y",
        "-stream_loop",
        "-1",
        "-i",
        str(source_audio_path),
        "-t",
        f"{duration_seconds:.2f}",
        "-af",
        f"afade=t=in:st=0:d=1.5,afade=t=out:st={fade_out_start:.2f}:d=2.5,volume=0.85",
        "-ar",
        "44100",
        "-ac",
        "2",
        str(output_path),
    ]
    try:
        subprocess.run(cmd, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        return output_path if output_path.exists() else None
    except Exception:
        return None


def _write_wav(path: Path, pcm: np.ndarray, sample_rate: int) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with wave.open(str(path), "wb") as wf:
        wf.setnchannels(2)
        wf.setsampwidth(2)
        wf.setframerate(sample_rate)
        wf.writeframes(pcm.tobytes())
