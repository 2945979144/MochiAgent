// Category 2 Gateway Client: Unified Neural Text-to-Speech (TTS) & Multi-Model A/B Benchmark

import { cozyAudio } from '../audio';
import { bridge } from '../bridge';
import { loadVoiceGatewayPrefs } from './config';
import type { GatewayCatalogResponse, TtsBenchmarkItem } from './types';

export interface TtsPlayCallbacks {
  provider?: string;
  voice?: string;
  speed?: number;
  onStart?: (meta: { provider: string; voice: string; latencyMs: number }) => void;
  onEnd?: () => void;
  onError?: (reason: string) => void;
}

interface CachedClip {
  blobUrl: string;
  provider: string;
  voice: string;
  latencyMs: number;
}

const clipCache = new Map<string, CachedClip>();
let activeAudio: HTMLAudioElement | null = null;
let activeAbort: AbortController | null = null;

export function stopGatewayTts(): void {
  if (activeAbort) {
    activeAbort.abort();
    activeAbort = null;
  }
  if (activeAudio) {
    try {
      activeAudio.pause();
      activeAudio.onended = null;
      activeAudio.onerror = null;
      activeAudio.src = '';
    } catch {
      // ignore
    }
    activeAudio = null;
  }
  if (bridge.isNative()) {
    bridge.stopNativeTts();
  }
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    try {
      window.speechSynthesis.cancel();
    } catch {
      // ignore
    }
  }
}

export async function fetchGatewayCatalog(): Promise<GatewayCatalogResponse | null> {
  const { gatewayUrl } = loadVoiceGatewayPrefs();
  try {
    const resp = await fetch(`${gatewayUrl}/v1/models/catalog`, { method: 'GET' });
    if (!resp.ok) return null;
    return (await resp.json()) as GatewayCatalogResponse;
  } catch {
    return null;
  }
}

export async function runGatewayTtsBenchmark(text: string): Promise<TtsBenchmarkItem[]> {
  const { gatewayUrl, ttsSpeed } = loadVoiceGatewayPrefs();
  const resp = await fetch(`${gatewayUrl}/v1/tts/benchmark`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text, speed: ttsSpeed }),
  });
  if (!resp.ok) {
    throw new Error(`Gateway benchmark HTTP ${resp.status}`);
  }
  return (await resp.json()) as TtsBenchmarkItem[];
}

export function playBase64Clip(
  base64: string,
  mime: string,
  onEnd?: () => void,
): void {
  stopGatewayTts();
  const audio = new Audio(`data:${mime};base64,${base64}`);
  activeAudio = audio;
  audio.onended = () => {
    if (activeAudio === audio) activeAudio = null;
    onEnd?.();
  };
  audio.onerror = () => {
    if (activeAudio === audio) activeAudio = null;
    onEnd?.();
  };
  audio.play().catch(() => {
    if (activeAudio === audio) activeAudio = null;
    onEnd?.();
  });
}

export async function speakViaGateway(rawText: string, opts: TtsPlayCallbacks = {}): Promise<boolean> {
  const clean = rawText
    .replace(/[*_`#]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!clean) return false;

  stopGatewayTts();
  const prefs = loadVoiceGatewayPrefs();
  const provider = opts.provider || prefs.ttsProvider;
  const voice = opts.voice || prefs.ttsVoice;
  const speed = opts.speed ?? prefs.ttsSpeed ?? 1.0;
  const cacheKey = `${provider}::${voice}::${speed.toFixed(2)}::${clean}`;

  const playUrl = (clip: CachedClip): Promise<boolean> =>
    new Promise((resolve) => {
      const audio = new Audio(clip.blobUrl);
      activeAudio = audio;
      audio.onplay = () => {
        opts.onStart?.({ provider: clip.provider, voice: clip.voice, latencyMs: clip.latencyMs });
      };
      audio.onended = () => {
        if (activeAudio === audio) activeAudio = null;
        opts.onEnd?.();
        resolve(true);
      };
      audio.onerror = () => {
        if (activeAudio === audio) activeAudio = null;
        opts.onError?.('audio_playback_failed');
        resolve(false);
      };
      audio.play().catch((err) => {
        if (activeAudio === audio) activeAudio = null;
        opts.onError?.(err instanceof Error ? err.message : 'autoplay_blocked');
        resolve(false);
      });
    });

  const hit = clipCache.get(cacheKey);
  if (hit) {
    return playUrl(hit);
  }

  const ctrl = new AbortController();
  activeAbort = ctrl;
  const t0 = performance.now();

  try {
    const resp = await fetch(`${prefs.gatewayUrl}/v1/tts/synthesize`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: clean, provider, voice, speed }),
      signal: ctrl.signal,
    });
    if (!resp.ok) {
      throw new Error(`Gateway TTS HTTP ${resp.status}`);
    }
    const blob = await resp.blob();
    if (ctrl.signal.aborted) return false;

    const resolvedProvider = resp.headers.get('X-Mochi-Provider') || provider;
    const resolvedVoice = resp.headers.get('X-Mochi-Voice') || voice;
    const serverMs = Number(resp.headers.get('X-Mochi-Latency-Ms'));
    const latencyMs = Number.isFinite(serverMs) && serverMs > 0 ? serverMs : Math.round(performance.now() - t0);

    const blobUrl = URL.createObjectURL(blob);
    if (clipCache.size >= 40) {
      const oldestKey = clipCache.keys().next().value;
      if (oldestKey) {
        const old = clipCache.get(oldestKey);
        if (old) URL.revokeObjectURL(old.blobUrl);
        clipCache.delete(oldestKey);
      }
    }
    const clip: CachedClip = { blobUrl, provider: resolvedProvider, voice: resolvedVoice, latencyMs };
    clipCache.set(cacheKey, clip);
    activeAbort = null;
    return await playUrl(clip);
  } catch (err) {
    if (ctrl.signal.aborted) return false;
    activeAbort = null;

    // Graceful fallback if local gateway process isn't running:
    // On Android APK, delegate to native ModelGateway (which tries LAN gateway then pitch=1.0 system TTS).
    if (bridge.isNative() && bridge.speakNativeTts(clean, 1.0, 1.0)) {
      opts.onStart?.({ provider: 'native', voice: 'default', latencyMs: 0 });
      return true;
    }

    // On Web when gateway is offline: play gentle warm chime instead of awful distorted SAPI5 robotic chipmunk!
    cozyAudio.playChime('warm');
    opts.onError?.(err instanceof Error ? err.message : 'gateway_offline');
    opts.onEnd?.();
    return false;
  }
}
