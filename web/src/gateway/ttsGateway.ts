// Category 2 Gateway Client: Unified Neural Text-to-Speech (TTS), Multi-Model A/B Benchmark
// & Real-Time WebAudio Lip-Sync Amplitude Envelope Stream

import { cozyAudio } from '../audio';
import { bridge, subscribeEvents } from '../bridge';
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

export interface TtsSpeakingState {
  speaking: boolean;
  level: number;
}

interface CachedClip {
  blobUrl: string;
  provider: string;
  voice: string;
  latencyMs: number;
}

type TtsStateListener = (state: TtsSpeakingState) => void;

const clipCache = new Map<string, CachedClip>();
const speakingListeners = new Set<TtsStateListener>();

let activeAudio: HTMLAudioElement | null = null;
let activeSourceNode: MediaElementAudioSourceNode | null = null;
let activeAbort: AbortController | null = null;
let activeRafId: number | null = null;
let activeSafetyTimer: number | null = null;
let activeNativeUnsub: (() => void) | null = null;

let sharedAudioCtx: AudioContext | null = null;
let sharedAnalyser: AnalyserNode | null = null;
let timeDomainBuf: Uint8Array<ArrayBuffer> | null = null;
let freqDomainBuf: Uint8Array<ArrayBuffer> | null = null;

let isTtsSpeaking = false;
let liveTtsLevel = 0;
let lastNotifiedSpeaking = false;
let lastNotifiedLevel = 0;

function notifyTtsState(speaking: boolean, level: number, force = false): void {
  const clamped = speaking ? Math.max(0, Math.min(1, level)) : 0;
  isTtsSpeaking = speaking;
  liveTtsLevel = clamped;

  if (
    !force &&
    speaking === lastNotifiedSpeaking &&
    Math.abs(clamped - lastNotifiedLevel) < 0.008
  ) {
    return;
  }
  lastNotifiedSpeaking = speaking;
  lastNotifiedLevel = clamped;

  const snapshot: TtsSpeakingState = { speaking, level: clamped };
  speakingListeners.forEach((cb) => {
    try {
      cb(snapshot);
    } catch {
      // keep audio state stream resilient
    }
  });
}

export function getLiveTtsAudioLevel(): number {
  return isTtsSpeaking ? liveTtsLevel : 0;
}

export function subscribeTtsSpeakingState(cb: TtsStateListener): () => void {
  speakingListeners.add(cb);
  try {
    cb({ speaking: isTtsSpeaking, level: isTtsSpeaking ? liveTtsLevel : 0 });
  } catch {
    // ignore
  }
  return () => {
    speakingListeners.delete(cb);
  };
}

function ensureSharedAudioAnalyser(): {
  ctx: AudioContext;
  analyser: AnalyserNode;
} | null {
  if (typeof window === 'undefined') return null;
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return null;

  try {
    if (!sharedAudioCtx || sharedAudioCtx.state === 'closed') {
      sharedAudioCtx = new AudioCtx();
      sharedAnalyser = null;
    }
    if (!sharedAnalyser) {
      const analyser = sharedAudioCtx.createAnalyser();
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = 0.55;
      analyser.connect(sharedAudioCtx.destination);
      sharedAnalyser = analyser;
      timeDomainBuf = new Uint8Array(new ArrayBuffer(analyser.fftSize));
      freqDomainBuf = new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount));
    }
    return { ctx: sharedAudioCtx, analyser: sharedAnalyser };
  } catch {
    return null;
  }
}

// Pre-unlock shared WebAudio context on user interaction
if (typeof window !== 'undefined') {
  const unlock = () => {
    if (sharedAudioCtx && sharedAudioCtx.state === 'suspended') {
      void sharedAudioCtx.resume().catch(() => {});
    }
  };
  window.addEventListener('pointerdown', unlock, { passive: true });
  window.addEventListener('keydown', unlock, { passive: true });
}

function clearActiveMetersAndNodes(): void {
  if (activeRafId !== null && typeof window !== 'undefined') {
    window.cancelAnimationFrame(activeRafId);
    activeRafId = null;
  }
  if (activeSafetyTimer !== null && typeof window !== 'undefined') {
    window.clearTimeout(activeSafetyTimer);
    activeSafetyTimer = null;
  }
  if (activeNativeUnsub) {
    activeNativeUnsub();
    activeNativeUnsub = null;
  }
  if (activeSourceNode) {
    try {
      activeSourceNode.disconnect();
    } catch {
      // ignore
    }
    activeSourceNode = null;
  }
}

const PAUSE_PUNCT_RE = /[，,。！？!?；;、…～~\n\s]/;

function computeSyllableCadenceLevel(chars: string[], elapsedSec: number): number {
  const approxIdx = Math.floor(elapsedSec * 5.4);
  const ch = chars.length > 0 ? chars[Math.min(chars.length - 1, Math.max(0, approxIdx))] : '';
  if (ch && PAUSE_PUNCT_RE.test(ch)) {
    return 0.04;
  }
  const wave65 = 0.5 + 0.5 * Math.sin(elapsedSec * Math.PI * 2 * 6.5);
  const wave11 = 0.5 + 0.5 * Math.sin(elapsedSec * Math.PI * 2 * 11.0 + 0.85);
  const syllable = 0.62 * wave65 + 0.38 * wave11;
  return 0.25 + (0.88 - 0.25) * syllable;
}

function startWebAudioAnalyserLoop(audio: HTMLAudioElement, fallbackText: string): void {
  clearActiveMetersAndNodes();
  const chars = Array.from(fallbackText);
  const startedAt = performance.now();
  let smoothed = 0.18;

  const graph = ensureSharedAudioAnalyser();
  let connectedToAnalyser = false;

  if (graph) {
    if (graph.ctx.state === 'suspended') {
      void graph.ctx.resume().catch(() => {});
    }
    // Only route HTMLAudioElement into WebAudio when context is running or resuming cleanly,
    // preventing browser autoplay suspension from muting the element.
    if (graph.ctx.state === 'running') {
      try {
        const src = graph.ctx.createMediaElementSource(audio);
        src.connect(graph.analyser);
        activeSourceNode = src;
        connectedToAnalyser = true;
      } catch {
        connectedToAnalyser = false;
      }
    } else {
      void graph.ctx
        .resume()
        .then(() => {
          if (activeAudio === audio && !activeSourceNode && graph.ctx.state === 'running') {
            try {
              const src = graph.ctx.createMediaElementSource(audio);
              src.connect(graph.analyser);
              activeSourceNode = src;
              connectedToAnalyser = true;
            } catch {
              // fallback envelope handles level
            }
          }
        })
        .catch(() => {});
    }
  }

  notifyTtsState(true, 0.22, true);

  const tick = () => {
    if (activeAudio !== audio || audio.ended) {
      clearActiveMetersAndNodes();
      notifyTtsState(false, 0, true);
      return;
    }

    let targetLevel = 0;

    if (!audio.paused) {
      if (connectedToAnalyser && sharedAnalyser && timeDomainBuf && freqDomainBuf) {
        sharedAnalyser.getByteTimeDomainData(timeDomainBuf);
        sharedAnalyser.getByteFrequencyData(freqDomainBuf);

        let sumSq = 0;
        for (let i = 0; i < timeDomainBuf.length; i++) {
          const norm = (timeDomainBuf[i] - 128) / 128;
          sumSq += norm * norm;
        }
        const rms = Math.sqrt(sumSq / timeDomainBuf.length);

        // Speech fundamental & vowel formant bins (~170 Hz - 3400 Hz at 48kHz / 256 FFT -> bins 1..18)
        let bandSum = 0;
        const startBin = 1;
        const endBin = Math.min(freqDomainBuf.length - 1, 18);
        for (let b = startBin; b <= endBin; b++) {
          bandSum += freqDomainBuf[b] / 255;
        }
        const bandEnergy = bandSum / Math.max(1, endBin - startBin + 1);

        if (rms < 0.007 && bandEnergy < 0.025) {
          targetLevel = 0;
        } else {
          const rmsMapped = Math.min(1, Math.pow(rms * 5.4, 0.72));
          const bandMapped = Math.min(1, Math.pow(bandEnergy * 1.85, 0.85));
          targetLevel = Math.min(1, rmsMapped * 0.68 + bandMapped * 0.32);
        }
      } else {
        const elapsedSec = (performance.now() - startedAt) / 1000;
        targetLevel = computeSyllableCadenceLevel(chars, elapsedSec);
      }
    }

    const alpha = targetLevel > smoothed ? 0.54 : 0.26;
    smoothed += (targetLevel - smoothed) * alpha;
    notifyTtsState(true, smoothed);
    activeRafId = window.requestAnimationFrame(tick);
  };

  activeRafId = window.requestAnimationFrame(tick);
}

function startSyntheticSyllableLoop(
  cleanText: string,
  maxDurationMs: number,
  onAutoFinish?: () => void,
): void {
  clearActiveMetersAndNodes();
  const chars = Array.from(cleanText);
  const startedAt = performance.now();
  let smoothed = 0.25;

  notifyTtsState(true, 0.28, true);

  const tick = () => {
    const elapsedMs = performance.now() - startedAt;
    if (elapsedMs >= maxDurationMs) {
      clearActiveMetersAndNodes();
      notifyTtsState(false, 0, true);
      onAutoFinish?.();
      return;
    }
    const target = computeSyllableCadenceLevel(chars, elapsedMs / 1000);
    const alpha = target > smoothed ? 0.45 : 0.25;
    smoothed += (target - smoothed) * alpha;
    notifyTtsState(true, smoothed);
    activeRafId = window.requestAnimationFrame(tick);
  };

  activeRafId = window.requestAnimationFrame(tick);
}

function pickBestBrowserChineseVoice(voices: SpeechSynthesisVoice[]): SpeechSynthesisVoice | null {
  if (!voices.length) return null;
  const zhVoices = voices.filter((v) => /^zh/i.test(v.lang) || /chinese|中文|普通话|国语/i.test(v.name));
  if (!zhVoices.length) return null;

  const preferredKeywords = ['Xiaoxiao', 'Xiaoyi', 'Yunxi', 'Tingting', 'Ting-Ting', 'Meijia', 'Google'];
  for (const kw of preferredKeywords) {
    const hit = zhVoices.find((v) => v.name.toLowerCase().includes(kw.toLowerCase()));
    if (hit) return hit;
  }
  return zhVoices[0];
}

export function stopGatewayTts(): void {
  if (activeAbort) {
    activeAbort.abort();
    activeAbort = null;
  }
  clearActiveMetersAndNodes();
  if (activeAudio) {
    try {
      activeAudio.pause();
      activeAudio.onplay = null;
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
  notifyTtsState(false, 0, true);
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
  audio.onplay = () => {
    startWebAudioAnalyserLoop(audio, '你好呀，我是麻薯～');
  };
  audio.onended = () => {
    if (activeAudio === audio) {
      activeAudio = null;
      clearActiveMetersAndNodes();
      notifyTtsState(false, 0, true);
    }
    onEnd?.();
  };
  audio.onerror = () => {
    if (activeAudio === audio) {
      activeAudio = null;
      clearActiveMetersAndNodes();
      notifyTtsState(false, 0, true);
    }
    onEnd?.();
  };
  audio.play().catch(() => {
    if (activeAudio === audio) {
      activeAudio = null;
      clearActiveMetersAndNodes();
      notifyTtsState(false, 0, true);
    }
    onEnd?.();
  });
}

export async function speakViaGateway(rawText: string, opts: TtsPlayCallbacks = {}): Promise<boolean> {
  const clean = rawText
    .replace(/[*_`~#]/g, '')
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
        startWebAudioAnalyserLoop(audio, clean);
        opts.onStart?.({ provider: clip.provider, voice: clip.voice, latencyMs: clip.latencyMs });
      };
      audio.onended = () => {
        if (activeAudio === audio) {
          activeAudio = null;
          clearActiveMetersAndNodes();
          notifyTtsState(false, 0, true);
        }
        opts.onEnd?.();
        resolve(true);
      };
      audio.onerror = () => {
        if (activeAudio === audio) {
          activeAudio = null;
          clearActiveMetersAndNodes();
          notifyTtsState(false, 0, true);
        }
        opts.onError?.('audio_playback_failed');
        opts.onEnd?.();
        resolve(false);
      };
      audio.play().catch((err) => {
        if (activeAudio === audio) {
          activeAudio = null;
          clearActiveMetersAndNodes();
          notifyTtsState(false, 0, true);
        }
        opts.onError?.(err instanceof Error ? err.message : 'autoplay_blocked');
        opts.onEnd?.();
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

    const estDurationMs = Math.min(11_000, Math.max(1500, Array.from(clean).length * 175));

    // Fallback 1: Native Android ModelGateway / TextToSpeech + realistic syllable rhythm envelope
    if (bridge.isNative() && bridge.speakNativeTts(clean, 1.04, speed)) {
      opts.onStart?.({ provider: 'native', voice: 'default', latencyMs: 0 });
      startSyntheticSyllableLoop(clean, estDurationMs + 1500, () => {
        opts.onEnd?.();
      });
      activeNativeUnsub = subscribeEvents((ev) => {
        if (ev.type === 'native_tts') {
          const st = String(ev.state ?? '');
          if (st === 'done' || st === 'error') {
            clearActiveMetersAndNodes();
            notifyTtsState(false, 0, true);
            opts.onEnd?.();
          }
        }
      });
      return true;
    }

    // Fallback 2: Browser Web SpeechSynthesis (natural Chinese voice) + syllable rhythm envelope
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        const voices = window.speechSynthesis.getVoices();
        const zhVoice = pickBestBrowserChineseVoice(voices);
        if (zhVoice) {
          return await new Promise<boolean>((resolve) => {
            let settled = false;
            const finish = (ok: boolean) => {
              if (settled) return;
              settled = true;
              clearActiveMetersAndNodes();
              notifyTtsState(false, 0, true);
              opts.onEnd?.();
              resolve(ok);
            };

            const utter = new SpeechSynthesisUtterance(clean);
            utter.voice = zhVoice;
            utter.lang = zhVoice.lang || 'zh-CN';
            utter.pitch = 1.08;
            utter.rate = Math.max(0.85, Math.min(1.2, speed * 1.02));
            utter.onstart = () => {
              opts.onStart?.({ provider: 'browser-tts', voice: zhVoice.name, latencyMs: 0 });
              startSyntheticSyllableLoop(clean, estDurationMs + 2400, () => finish(true));
            };
            utter.onend = () => finish(true);
            utter.onerror = () => finish(false);

            window.speechSynthesis.cancel();
            window.speechSynthesis.speak(utter);
            // Safety start in case browser delays `onstart`
            startSyntheticSyllableLoop(clean, estDurationMs + 2400, () => finish(true));
          });
        }
      } catch {
        // proceed to gentle offline cadence fallback
      }
    }

    // Fallback 3: Headless / voice-less browser — play gentle warm chime & animate mouth cadence smoothly
    cozyAudio.playChime('warm');
    opts.onStart?.({ provider: 'cadence-fallback', voice: 'warm-chime', latencyMs: 0 });
    const silentCadenceMs = Math.min(3800, Math.max(1300, Array.from(clean).length * 115));
    return await new Promise<boolean>((resolve) => {
      startSyntheticSyllableLoop(clean, silentCadenceMs, () => {
        opts.onError?.(err instanceof Error ? err.message : 'gateway_offline');
        opts.onEnd?.();
        resolve(false);
      });
    });
  }
}
