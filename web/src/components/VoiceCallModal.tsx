import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Keyboard,
  Mic,
  PhoneOff,
  Send,
  Sparkles,
  Square,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { cozyAudio } from '../audio';
import { bridge, subscribeEvents } from '../bridge';
import type { AgentStatusEvent, AppSnapshotDto, MessageDto, MochiEvent, Mood } from '../types';
import { formatDuration, getMochiSprite, getMoodMeta, mediaUrl } from '../utils';

export interface VoiceCallModalProps {
  open: boolean;
  snapshot: AppSnapshotDto;
  agentStatus: AgentStatusEvent | null;
  streamingText: string;
  onClose: () => void;
  onSendVoiceText: (text: string) => void;
}

// Minimal strict Web Speech API types for browser & Android WebView compatibility
interface SpeechRecognitionAlternativeLike {
  transcript: string;
  confidence: number;
}

interface SpeechRecognitionResultLike {
  readonly isFinal: boolean;
  readonly length: number;
  [index: number]: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionResultListLike {
  readonly length: number;
  [index: number]: SpeechRecognitionResultLike;
}

interface SpeechRecognitionEventLike {
  readonly resultIndex: number;
  readonly results: SpeechRecognitionResultListLike;
}

interface SpeechRecognitionErrorEventLike {
  readonly error: string;
  readonly message?: string;
}

interface SpeechRecognitionInstance {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onstart: (() => void) | null;
  onresult: ((ev: SpeechRecognitionEventLike) => void) | null;
  onerror: ((ev: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionInstance;

interface WindowWithSpeech extends Window {
  SpeechRecognition?: SpeechRecognitionCtor;
  webkitSpeechRecognition?: SpeechRecognitionCtor;
}

type OrbState = 'idle' | 'listening' | 'thinking' | 'speaking';

const WHISPER_PROMPTS = [
  '今天有点累，抱抱我',
  '陪我安静待一会儿',
  '换个雨夜氛围吧',
] as const;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as WindowWithSpeech;
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

function getPersonaVoiceTuning(presetKey: string): { pitch: number; rate: number } {
  const key = (presetKey || '').toLowerCase();
  if (key.includes('tsundere')) {
    return { pitch: 1.06, rate: 1.05 };
  }
  if (key.includes('genki')) {
    return { pitch: 1.18, rate: 1.06 };
  }
  // Default & 'gentle'
  return { pitch: 1.12, rate: 0.96 };
}

function getPhaseCaption(status: AgentStatusEvent | null, personaName: string): string | null {
  if (!status || status.phase === 'idle') return null;
  switch (status.phase) {
    case 'perceiving':
      return `${personaName} 正在感知你的语气…`;
    case 'retrieving':
      return `${personaName} 正在翻阅共同记忆…`;
    case 'thinking':
      return `${personaName} 正在认真构思回应…`;
    case 'tool_calling':
      return status.detail || `${personaName} 正在为你布置小屋…`;
    case 'responding':
      return `${personaName} 正在轻声回应…`;
    case 'consolidating':
      return `${personaName} 正在珍藏这段心意…`;
    default:
      return null;
  }
}

export const VoiceCallModal: React.FC<VoiceCallModalProps> = ({
  open,
  snapshot,
  agentStatus,
  streamingText,
  onClose,
  onSendVoiceText,
}) => {
  const { persona, affect, room, messages, isNativeAndroid } = snapshot;

  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [ttsEnabled, setTtsEnabled] = useState(true);
  const [isListening, setIsListening] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [liveTranscript, setLiveTranscript] = useState('');
  const [lastUserWhisper, setLastUserWhisper] = useState('');
  const [micHint, setMicHint] = useState<string | null>(null);
  const [keyboardOpen, setKeyboardOpen] = useState(false);
  const [keyboardDraft, setKeyboardDraft] = useState('');

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
  const liveTranscriptRef = useRef('');
  const sentUtteranceRef = useRef(false);
  const baselineAssistantIdRef = useRef<string | null>(null);
  const lastSpokenAssistantIdRef = useRef<string | null>(null);
  const speakFallbackTimerRef = useRef<number | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const speechSupported = useMemo(
    () => Boolean(getSpeechRecognitionCtor()) || bridge.isNativeVoiceAvailable(),
    [],
  );

  const latestAssistant: MessageDto | null = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i].role === 'assistant') return messages[i];
    }
    return null;
  }, [messages]);

  const isAgentThinking = Boolean(
    agentStatus && agentStatus.phase !== 'idle' && agentStatus.phase !== 'responding',
  );
  const isAgentResponding = Boolean(
    isSpeaking || streamingText.trim().length > 0 || agentStatus?.phase === 'responding',
  );

  const orbState: OrbState = isListening
    ? 'listening'
    : isAgentThinking
      ? 'thinking'
      : isAgentResponding
        ? 'speaking'
        : 'idle';

  const orbStateRef = useRef<OrbState>(orbState);
  orbStateRef.current = orbState;

  const displayMood: Mood = isAgentThinking ? 'thinking' : affect.mood;
  const spriteSrc = getMochiSprite(displayMood, room.outfit);
  const moodMeta = getMoodMeta(displayMood);

  const stopSpeechSynthesis = useCallback(() => {
    if (speakFallbackTimerRef.current !== null) {
      window.clearTimeout(speakFallbackTimerRef.current);
      speakFallbackTimerRef.current = null;
    }
    if (bridge.isNative()) {
      bridge.stopNativeTts();
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // Ignore WebView synthesis cancel quirks
      }
    }
    setIsSpeaking(false);
  }, []);

  const stopRecognition = useCallback(() => {
    if (bridge.isNative()) {
      bridge.stopNativeVoiceListening();
    }
    const rec = recognitionRef.current;
    recognitionRef.current = null;
    if (rec) {
      try {
        rec.onresult = null;
        rec.onend = null;
        rec.onerror = null;
        rec.abort();
      } catch {
        // Ignore abort errors
      }
    }
    setIsListening(false);
  }, []);

  const dispatchVoiceText = useCallback(
    (raw: string) => {
      const text = raw.trim();
      if (!text) return;
      stopSpeechSynthesis();
      cozyAudio.playTap();
      setLastUserWhisper(text);
      setLiveTranscript('');
      liveTranscriptRef.current = '';
      setMicHint(null);
      onSendVoiceText(text);
    },
    [onSendVoiceText, stopSpeechSynthesis],
  );

  // Initialize & clean up session lifecycle when modal opens/closes
  useEffect(() => {
    if (!open) {
      stopRecognition();
      stopSpeechSynthesis();
      setLiveTranscript('');
      liveTranscriptRef.current = '';
      setLastUserWhisper('');
      setMicHint(null);
      setKeyboardOpen(false);
      setKeyboardDraft('');
      return;
    }

    setElapsedSeconds(0);
    baselineAssistantIdRef.current = latestAssistant?.id ?? null;
    lastSpokenAssistantIdRef.current = latestAssistant?.id ?? null;

    // Warm up speechSynthesis voice list if available
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.getVoices();
      } catch {
        // Ignore
      }
    }

    const timer = window.setInterval(() => {
      setElapsedSeconds((prev) => prev + 1);
    }, 1000);

    return () => {
      window.clearInterval(timer);
      stopRecognition();
      stopSpeechSynthesis();
    };
    // Intentionally keyed only to `open` so call session baseline stays stable during active call
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Subscribe to native Android SpeechRecognizer & TextToSpeech events
  useEffect(() => {
    if (!open || !bridge.isNative()) return;
    return subscribeEvents((ev: MochiEvent) => {
      if (ev.type === 'native_speech') {
        const state = String(ev.state ?? '');
        const text = String(ev.text ?? '').trim();
        if (state === 'listening') {
          setIsListening(true);
        } else if (state === 'partial') {
          liveTranscriptRef.current = text;
          setLiveTranscript(text);
        } else if (state === 'final') {
          setIsListening(false);
          const finalTxt = text || liveTranscriptRef.current.trim();
          if (!sentUtteranceRef.current && finalTxt) {
            sentUtteranceRef.current = true;
            dispatchVoiceText(finalTxt);
          }
        } else if (state === 'error') {
          setIsListening(false);
          const errCode = String(ev.error ?? '');
          if (errCode === 'no-speech') {
            setMicHint('没听清呢，可以再点一下麦克风或用下方轻语胶囊～');
          } else {
            setKeyboardOpen(true);
            setMicHint('麦克风暂未就绪，可直接点击轻语胶囊或打字和她说话～');
            window.setTimeout(() => inputRef.current?.focus(), 60);
          }
        }
      } else if (ev.type === 'native_tts') {
        const state = String(ev.state ?? '');
        if (state === 'start') {
          setIsSpeaking(true);
        } else if (state === 'done' || state === 'error') {
          if (speakFallbackTimerRef.current !== null) {
            window.clearTimeout(speakFallbackTimerRef.current);
            speakFallbackTimerRef.current = null;
          }
          setIsSpeaking(false);
        }
      }
    });
  }, [open, dispatchVoiceText]);

  // Speak newly arrived assistant replies during the live voice session
  useEffect(() => {
    if (!open || !latestAssistant) return;
    if (
      latestAssistant.id === baselineAssistantIdRef.current ||
      latestAssistant.id === lastSpokenAssistantIdRef.current
    ) {
      return;
    }

    lastSpokenAssistantIdRef.current = latestAssistant.id;
    setLastUserWhisper('');

    if (!ttsEnabled) {
      return;
    }

    stopSpeechSynthesis();

    const cleanSpeech = latestAssistant.content
      .replace(/[*_`~#]/g, '')
      .replace(/\s+/g, ' ')
      .trim();

    if (!cleanSpeech) return;

    const tuning = getPersonaVoiceTuning(persona.presetKey);

    if (bridge.isNative()) {
      const started = bridge.speakNativeTts(cleanSpeech, tuning.pitch, tuning.rate);
      if (started) {
        setIsSpeaking(true);
        const estimatedMs = Math.min(15000, Math.max(2200, cleanSpeech.length * 235));
        speakFallbackTimerRef.current = window.setTimeout(() => {
          setIsSpeaking(false);
          speakFallbackTimerRef.current = null;
        }, estimatedMs);
        return;
      }
    }

    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      return;
    }

    try {
      const utterance = new SpeechSynthesisUtterance(cleanSpeech);
      utterance.lang = 'zh-CN';
      const tuning = getPersonaVoiceTuning(persona.presetKey);
      utterance.pitch = tuning.pitch;
      utterance.rate = tuning.rate;
      utterance.volume = 0.96;

      const voices = window.speechSynthesis.getVoices();
      const zhVoice =
        voices.find((v) => v.lang.toLowerCase() === 'zh-cn' && !v.localService) ??
        voices.find((v) => v.lang.toLowerCase().startsWith('zh')) ??
        null;
      if (zhVoice) {
        utterance.voice = zhVoice;
      }

      setIsSpeaking(true);
      const estimatedMs = Math.min(15000, Math.max(2200, cleanSpeech.length * 235));
      speakFallbackTimerRef.current = window.setTimeout(() => {
        setIsSpeaking(false);
        speakFallbackTimerRef.current = null;
      }, estimatedMs);

      utterance.onstart = () => {
        setIsSpeaking(true);
      };
      utterance.onend = () => {
        if (speakFallbackTimerRef.current !== null) {
          window.clearTimeout(speakFallbackTimerRef.current);
          speakFallbackTimerRef.current = null;
        }
        setIsSpeaking(false);
      };
      utterance.onerror = () => {
        if (speakFallbackTimerRef.current !== null) {
          window.clearTimeout(speakFallbackTimerRef.current);
          speakFallbackTimerRef.current = null;
        }
        setIsSpeaking(false);
      };

      window.speechSynthesis.speak(utterance);
    } catch {
      setIsSpeaking(false);
    }
  }, [open, latestAssistant, ttsEnabled, persona.presetKey, stopSpeechSynthesis]);

  // 60fps Organic Multi-Harmonic Fluid Orb Canvas Renderer
  useEffect(() => {
    if (!open) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const cssSize = 310;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = cssSize * dpr;
    canvas.height = cssSize * dpr;

    let rafId = 0;
    let phase = 0;

    // Smoothly interpolated visual parameters
    let sAmp = 7;
    let sSpeed = 0.018;
    let sRadius = 92;
    let sListen = 0;
    let sThink = 0;
    let sSpeak = 0;

    const layers = [
      {
        // Warm Honey Gold
        r: 251,
        g: 191,
        b: 36,
        alpha: 0.28,
        strokeAlpha: 0.62,
        f1: 3,
        f2: 5,
        speedMul: 1.0,
        offset: 0.0,
        radiusOffset: 0,
      },
      {
        // Soft Storybook Peach
        r: 253,
        g: 186,
        b: 116,
        alpha: 0.22,
        strokeAlpha: 0.52,
        f1: 2,
        f2: 4,
        speedMul: -0.78,
        offset: 1.3,
        radiusOffset: 6,
      },
      {
        // Warm Rose Blush
        r: 251,
        g: 113,
        b: 133,
        alpha: 0.17,
        strokeAlpha: 0.44,
        f1: 4,
        f2: 6,
        speedMul: 1.24,
        offset: 2.6,
        radiusOffset: -4,
      },
      {
        // Dreamy Soft Lavender
        r: 196,
        g: 181,
        b: 253,
        alpha: 0.16,
        strokeAlpha: 0.48,
        f1: 5,
        f2: 7,
        speedMul: -1.42,
        offset: 4.1,
        radiusOffset: 9,
      },
    ];

    const render = (now: number) => {
      const t = now * 0.001;
      const mode = orbStateRef.current;

      const targetListen = mode === 'listening' ? 1 : 0;
      const targetThink = mode === 'thinking' ? 1 : 0;
      const targetSpeak = mode === 'speaking' ? 1 : 0;

      const syllabicWave =
        mode === 'speaking'
          ? 0.5 + 0.5 * Math.sin(t * 9.2) * Math.cos(t * 3.6)
          : mode === 'listening'
            ? 0.5 + 0.5 * Math.sin(t * 7.4) * Math.sin(t * 2.9)
            : 0;

      const targetAmp =
        mode === 'listening'
          ? 12.5 + syllabicWave * 6.5
          : mode === 'thinking'
            ? 10.5
            : mode === 'speaking'
              ? 11.0 + syllabicWave * 7.5
              : 5.2;

      const targetSpeed =
        mode === 'thinking'
          ? 0.056
          : mode === 'listening'
            ? 0.038
            : mode === 'speaking'
              ? 0.034
              : 0.014;

      const targetRadius =
        mode === 'speaking'
          ? 99 + syllabicWave * 8
          : mode === 'listening'
            ? 96 + syllabicWave * 5
            : mode === 'thinking'
              ? 91
              : 90 + Math.sin(t * 1.45) * 2.5;

      const ease = 0.085;
      sAmp += (targetAmp - sAmp) * ease;
      sSpeed += (targetSpeed - sSpeed) * ease;
      sRadius += (targetRadius - sRadius) * ease;
      sListen += (targetListen - sListen) * 0.08;
      sThink += (targetThink - sThink) * 0.08;
      sSpeak += (targetSpeak - sSpeak) * 0.08;

      phase += sSpeed;

      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, cssSize, cssSize);

      const cx = cssSize / 2;
      const cy = cssSize / 2;

      // Outer atmospheric halo
      const haloGrad = ctx.createRadialGradient(cx, cy, sRadius * 0.25, cx, cy, sRadius * 1.55);
      haloGrad.addColorStop(0, `rgba(253, 215, 155, ${0.24 + sSpeak * 0.14})`);
      haloGrad.addColorStop(
        0.52,
        `rgba(${Math.round(248 - sThink * 45)}, ${Math.round(168 + sListen * 38)}, ${Math.round(138 + sThink * 95)}, 0.14)`,
      );
      haloGrad.addColorStop(1, 'rgba(251, 191, 36, 0)');
      ctx.fillStyle = haloGrad;
      ctx.beginPath();
      ctx.arc(cx, cy, sRadius * 1.55, 0, Math.PI * 2);
      ctx.fill();

      // Multi-harmonic Lissajous / polar sine-wave fluid rings
      const steps = 120;
      layers.forEach((layer, idx) => {
        ctx.beginPath();
        for (let i = 0; i <= steps; i++) {
          const theta = (i / steps) * Math.PI * 2;
          const p = phase * layer.speedMul + layer.offset;

          const h1 = Math.sin(theta * layer.f1 + p) * sAmp * 0.62;
          const h2 = Math.cos(theta * layer.f2 - p * 1.28) * sAmp * 0.38;
          const lissajous =
            Math.sin(theta * (layer.f1 + 2) + p * 1.85) * (sThink * 4.6 + sListen * 3.2);

          const r = sRadius + layer.radiusOffset + h1 + h2 + lissajous;
          const x = cx + Math.cos(theta) * r;
          const y = cy + Math.sin(theta) * r;

          if (i === 0) {
            ctx.moveTo(x, y);
          } else {
            ctx.lineTo(x, y);
          }
        }
        ctx.closePath();

        // Subtle emerald-mint harmonic tint blend when actively listening to user's voice
        const rCol =
          idx === 0 && sListen > 0.05
            ? Math.round(layer.r * (1 - sListen * 0.38) + 110 * (sListen * 0.38))
            : layer.r;
        const gCol =
          idx === 0 && sListen > 0.05
            ? Math.round(layer.g * (1 - sListen * 0.38) + 231 * (sListen * 0.38))
            : layer.g;
        const bCol =
          idx === 0 && sListen > 0.05
            ? Math.round(layer.b * (1 - sListen * 0.38) + 183 * (sListen * 0.38))
            : layer.b;

        const fillAlpha = layer.alpha + sSpeak * 0.05 + (idx === 3 ? sThink * 0.1 : 0);
        const ringGrad = ctx.createRadialGradient(
          cx - 14,
          cy - 18,
          sRadius * 0.18,
          cx,
          cy,
          sRadius + sAmp + 16,
        );
        ringGrad.addColorStop(0, `rgba(255, 248, 235, ${fillAlpha * 0.45})`);
        ringGrad.addColorStop(0.72, `rgba(${rCol}, ${gCol}, ${bCol}, ${fillAlpha})`);
        ringGrad.addColorStop(1, `rgba(${rCol}, ${gCol}, ${bCol}, ${fillAlpha * 0.25})`);

        ctx.fillStyle = ringGrad;
        ctx.fill();

        ctx.lineWidth = 1.35 + (idx === 0 ? sSpeak * 0.45 + sListen * 0.45 : 0);
        ctx.strokeStyle = `rgba(${rCol}, ${gCol}, ${bCol}, ${Math.min(0.88, layer.strokeAlpha + sThink * 0.16 + sSpeak * 0.12)})`;
        ctx.stroke();
      });

      // Orbiting warm harmonic stardust motes
      const moteCount = 8;
      for (let m = 0; m < moteCount; m++) {
        const angle = (m / moteCount) * Math.PI * 2 + phase * (m % 2 === 0 ? 0.55 : -0.42);
        const orbitR = sRadius + 16 + Math.sin(t * 1.9 + m * 1.7) * (7 + sThink * 6 + sSpeak * 5);
        const mx = cx + Math.cos(angle) * orbitR;
        const my = cy + Math.sin(angle) * orbitR;
        const mr = 1.5 + (m % 3) * 0.65 + sThink * 0.7 + sSpeak * 0.5;
        const mAlpha = 0.28 + 0.25 * Math.sin(t * 2.6 + m) + sThink * 0.2;

        ctx.fillStyle =
          m % 2 === 0
            ? `rgba(253, 224, 171, ${Math.min(0.85, mAlpha)})`
            : `rgba(233, 213, 255, ${Math.min(0.8, mAlpha)})`;
        ctx.beginPath();
        ctx.arc(mx, my, mr, 0, Math.PI * 2);
        ctx.fill();
      }

      ctx.restore();
      rafId = window.requestAnimationFrame(render);
    };

    rafId = window.requestAnimationFrame(render);
    return () => {
      window.cancelAnimationFrame(rafId);
    };
  }, [open]);

  const handleToggleMic = useCallback(() => {
    cozyAudio.playTap();
    stopSpeechSynthesis();
    setMicHint(null);

    if (isListening) {
      const pending = liveTranscriptRef.current.trim();
      sentUtteranceRef.current = true;
      stopRecognition();
      if (pending) {
        dispatchVoiceText(pending);
      }
      return;
    }

    if (bridge.isNative() && bridge.isNativeVoiceAvailable()) {
      liveTranscriptRef.current = '';
      setLiveTranscript('');
      sentUtteranceRef.current = false;
      setIsListening(true);
      bridge.startNativeVoiceListening();
      return;
    }

    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      setKeyboardOpen(true);
      setMicHint('当前环境暂不支持原生语音识别，已为你展开轻语键盘 ✨');
      window.setTimeout(() => inputRef.current?.focus(), 60);
      return;
    }

    try {
      const rec = new Ctor();
      rec.lang = 'zh-CN';
      rec.continuous = false;
      rec.interimResults = true;
      rec.maxAlternatives = 1;

      liveTranscriptRef.current = '';
      setLiveTranscript('');
      sentUtteranceRef.current = false;

      rec.onstart = () => {
        setIsListening(true);
      };

      rec.onresult = (ev: SpeechRecognitionEventLike) => {
        let combined = '';
        for (let i = 0; i < ev.results.length; i++) {
          const piece = ev.results[i]?.[0]?.transcript ?? '';
          combined += piece;
        }
        const cleaned = combined.trim();
        liveTranscriptRef.current = cleaned;
        setLiveTranscript(cleaned);
      };

      rec.onerror = (ev: SpeechRecognitionErrorEventLike) => {
        setIsListening(false);
        recognitionRef.current = null;
        if (ev.error === 'aborted') return;
        if (ev.error === 'no-speech') {
          setMicHint('没听清呢，可以再点一下麦克风或用下方轻语胶囊～');
          return;
        }
        setKeyboardOpen(true);
        setMicHint('麦克风暂未就绪，可直接点击轻语胶囊或打字与麻薯通话 ✨');
        window.setTimeout(() => inputRef.current?.focus(), 60);
      };

      rec.onend = () => {
        setIsListening(false);
        recognitionRef.current = null;
        const finalTranscript = liveTranscriptRef.current.trim();
        if (!sentUtteranceRef.current && finalTranscript) {
          sentUtteranceRef.current = true;
          dispatchVoiceText(finalTranscript);
        }
      };

      recognitionRef.current = rec;
      rec.start();
      setIsListening(true);
    } catch {
      setIsListening(false);
      setKeyboardOpen(true);
      setMicHint('麦克风权限未开启，已切换为轻语输入模式 ✨');
      window.setTimeout(() => inputRef.current?.focus(), 60);
    }
  }, [dispatchVoiceText, isListening, stopRecognition, stopSpeechSynthesis]);

  const handleToggleTts = () => {
    cozyAudio.playTap();
    setTtsEnabled((prev) => {
      const next = !prev;
      if (!next) {
        stopSpeechSynthesis();
      }
      return next;
    });
  };

  const handleHangUp = () => {
    cozyAudio.playTap();
    stopRecognition();
    stopSpeechSynthesis();
    onClose();
  };

  const handleKeyboardSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = keyboardDraft.trim();
    if (!trimmed) return;
    setKeyboardDraft('');
    dispatchVoiceText(trimmed);
  };

  if (!open) return null;

  const topSafeClass = isNativeAndroid ? 'pt-[max(env(safe-area-inset-top),26px)]' : 'pt-4';
  const phaseText = getPhaseCaption(agentStatus, persona.name);

  // Determine editorial caption text & speaker tag
  const activeCaption: { speaker: 'user' | 'assistant'; text: string } = (() => {
    if (isListening) {
      return {
        speaker: 'user',
        text: liveTranscript || '正在倾听你的声音…',
      };
    }
    if (streamingText.trim()) {
      return {
        speaker: 'assistant',
        text: streamingText.trim(),
      };
    }
    if (lastUserWhisper && isAgentThinking) {
      return {
        speaker: 'user',
        text: `“${lastUserWhisper}”`,
      };
    }
    if (latestAssistant && latestAssistant.id !== baselineAssistantIdRef.current) {
      return {
        speaker: 'assistant',
        text: latestAssistant.content,
      };
    }
    if (latestAssistant) {
      return {
        speaker: 'assistant',
        text: latestAssistant.content,
      };
    }
    return {
      speaker: 'assistant',
      text: `${persona.userNickname || '你'}，我在呢，不管是开心还是疲惫都可以慢慢跟我说。`,
    };
  })();

  const statusDotClass = isListening
    ? 'bg-emerald-400 shadow-[0_0_10px_rgba(52,211,153,0.9)]'
    : isAgentThinking
      ? 'bg-amber-300 shadow-[0_0_10px_rgba(252,211,77,0.9)]'
      : 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.75)]';

  return (
    <div className="animate-fade-in absolute inset-0 z-50 flex select-none flex-col justify-between overflow-hidden bg-[#120b09] text-cream-50">
      {/* Heavily Blurred Breathing Ambient Room Background */}
      <img
        src={mediaUrl(`bg_${room.theme}.jpg`)}
        alt=""
        className="pointer-events-none absolute inset-0 h-full w-full scale-110 object-cover blur-2xl brightness-[0.42] transition-all duration-1000"
      />

      {/* Warm Dark Espresso-Obsidian Radial Vignette */}
      <div
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            'radial-gradient(circle at 50% 38%, rgba(62, 35, 24, 0.22) 0%, rgba(22, 13, 10, 0.74) 56%, rgba(10, 7, 8, 0.94) 100%)',
        }}
      />

      {/* Top Bar */}
      <header className={`relative z-10 flex items-center justify-between px-4 ${topSafeClass}`}>
        <div className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/[0.07] px-3 py-1.5 backdrop-blur-xl">
          <span className={`h-2 w-2 animate-pulse rounded-full ${statusDotClass}`} />
          <span className="text-[12px] font-semibold tracking-wide text-cream-100/90">
            和{persona.name}语音通话中
          </span>
          <span className="h-3 w-[1px] bg-white/15" />
          <span className="font-mono text-[11.5px] font-semibold text-amber-200 tabular-nums">
            {formatDuration(elapsedSeconds)}
          </span>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleToggleTts}
            title={ttsEnabled ? '静音语音朗读' : '开启语音朗读'}
            aria-label={ttsEnabled ? '静音语音朗读' : '开启语音朗读'}
            className={`inline-flex h-9 items-center gap-1.5 rounded-full border px-3 text-[11px] font-medium backdrop-blur-xl transition active:scale-95 ${
              ttsEnabled
                ? 'border-amber-200/30 bg-amber-300/15 text-amber-100 hover:bg-amber-300/25'
                : 'border-white/15 bg-white/[0.06] text-cream-100/65 hover:bg-white/10'
            }`}
          >
            {ttsEnabled ? <Volume2 className="h-3.5 w-3.5" /> : <VolumeX className="h-3.5 w-3.5" />}
            <span className="hidden sm:inline">{ttsEnabled ? '语音朗读' : '已静音'}</span>
          </button>

          <button
            type="button"
            onClick={handleHangUp}
            title="挂断通话"
            aria-label="挂断通话"
            className="flex h-9 w-9 items-center justify-center rounded-full border border-rose-300/35 bg-rose-500/25 text-rose-100 shadow-lg backdrop-blur-xl transition hover:bg-rose-500/40 active:scale-90"
          >
            <PhoneOff className="h-4 w-4" />
          </button>
        </div>
      </header>

      {/* Centerpiece: 60fps Multi-Harmonic Fluid Orb + Expressive Mochi Sprite + Live Editorial Captions */}
      <main className="relative z-10 flex flex-1 flex-col items-center justify-center px-5">
        <div className="relative flex h-[286px] w-[286px] items-center justify-center">
          <canvas
            ref={canvasRef}
            className="pointer-events-none absolute left-1/2 top-1/2 h-[310px] w-[310px] -translate-x-1/2 -translate-y-1/2"
          />

          {/* Soft Rim Glow Behind Mochi */}
          <div
            className="pointer-events-none absolute h-36 w-36 rounded-full blur-2xl transition-opacity duration-500"
            style={{
              background:
                orbState === 'listening'
                  ? 'radial-gradient(circle, rgba(110,231,183,0.34) 0%, rgba(251,191,36,0.12) 65%, transparent 100%)'
                  : 'radial-gradient(circle, rgba(253,224,171,0.38) 0%, rgba(251,146,60,0.12) 65%, transparent 100%)',
            }}
          />

          {/* Ground Contact Shadow inside Orb */}
          <div className="pointer-events-none absolute bottom-[62px] h-5 w-28 rounded-full bg-[#120906]/55 blur-[6px]" />

          {/* Expressive Live Mochi Sprite */}
          <div
            className={`relative flex flex-col items-center transition-transform duration-500 ${
              isSpeaking ? 'scale-[1.05]' : 'animate-breathe'
            }`}
          >
            <img
              src={spriteSrc}
              alt={persona.name}
              className="h-[146px] w-[146px] object-contain drop-shadow-[0_12px_26px_rgba(18,9,5,0.52)]"
            />
          </div>

          {/* Subtle Floating Mood & Persona Pill */}
          <div className="absolute bottom-3 inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-[#1a110d]/70 px-3 py-1 text-[11px] font-medium text-cream-100/90 shadow-md backdrop-blur-md">
            <span>{moodMeta.emoji}</span>
            <span>{persona.name}</span>
            <span className="text-white/30">·</span>
            <span className="text-amber-200/90">{moodMeta.label}</span>
          </div>
        </div>

        {/* Subtle Cognitive Phase Indicator */}
        <div className="mt-1 flex h-6 items-center justify-center">
          {phaseText ? (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-300/25 bg-amber-400/10 px-3 py-0.5 text-[11px] text-amber-200/95">
              <Sparkles className="h-3 w-3 animate-spin" />
              <span>{phaseText}</span>
            </span>
          ) : (
            <span className="text-[12px] tracking-wide text-cream-200/65">
              {ttsEnabled ? '她在安静听你说 · 随时可以开口' : '静音字幕模式 · 右上角可开启声音'}
            </span>
          )}
        </div>

        {/* Editorial Live Captions (Max 3-4 lines, zero clutter) */}
        <div className="mt-3 flex min-h-[88px] w-full max-w-[340px] flex-col items-center justify-center px-2 text-center">
          {activeCaption.speaker === 'user' && (
            <span className="mb-1.5 rounded-full border border-emerald-300/25 bg-emerald-400/10 px-2.5 py-0.5 text-[10px] font-medium tracking-wider text-emerald-200">
              {isListening ? '正在聆听你的倾诉' : '你的轻语'}
            </span>
          )}
          <p
            className={`line-clamp-4 text-center text-[15.5px] leading-[1.68] tracking-[0.01em] transition-all ${
              activeCaption.speaker === 'user'
                ? 'font-medium text-emerald-100'
                : 'font-normal text-cream-50/95'
            }`}
          >
            {activeCaption.text}
          </p>
        </div>
      </main>

      {/* Bottom Controls: Whisper Prompt Pills + Expandable Inline Keyboard + Jewel Tactile Mic */}
      <footer className="relative z-10 flex flex-col items-center px-4 pb-[max(env(safe-area-inset-bottom),24px)]">
        {micHint && (
          <p className="mb-2 text-center text-[11px] text-amber-200/85">{micHint}</p>
        )}

        {/* 3 Translucent Whisper-Prompt Pills + Discreet Expandable Inline Text Pill */}
        <div className="mb-3.5 flex w-full max-w-[368px] flex-col items-center gap-2">
          <div className="flex flex-wrap items-center justify-center gap-1.5">
            {WHISPER_PROMPTS.map((prompt) => (
              <button
                key={prompt}
                type="button"
                onClick={() => dispatchVoiceText(prompt)}
                className="rounded-full border border-white/15 bg-white/[0.07] px-3 py-1.5 text-[11.5px] text-cream-100/90 backdrop-blur-md transition hover:border-amber-200/40 hover:bg-white/[0.13] active:scale-95"
              >
                {prompt}
              </button>
            ))}

            <button
              type="button"
              onClick={() => {
                cozyAudio.playTap();
                setKeyboardOpen((prev) => {
                  const next = !prev;
                  if (next) {
                    window.setTimeout(() => inputRef.current?.focus(), 50);
                  }
                  return next;
                });
              }}
              className={`inline-flex items-center gap-1 rounded-full border px-3 py-1.5 text-[11.5px] backdrop-blur-md transition active:scale-95 ${
                keyboardOpen
                  ? 'border-amber-300/50 bg-amber-400/20 text-amber-100'
                  : 'border-white/15 bg-white/[0.06] text-cream-200/80 hover:bg-white/[0.12]'
              }`}
            >
              <Keyboard className="h-3 w-3" />
              <span>键盘轻语</span>
            </button>
          </div>

          {keyboardOpen && (
            <form
              onSubmit={handleKeyboardSubmit}
              className="animate-bubble-in flex w-full items-center gap-1.5 rounded-full border border-amber-200/30 bg-[#1e1410]/85 p-1.5 pl-3.5 shadow-xl backdrop-blur-2xl"
            >
              <input
                ref={inputRef}
                type="text"
                value={keyboardDraft}
                onChange={(e) => setKeyboardDraft(e.target.value)}
                placeholder={`轻声告诉${persona.name}…`}
                maxLength={120}
                className="flex-1 bg-transparent text-[13px] text-cream-50 placeholder:text-cream-200/40 focus:outline-none"
              />
              {keyboardDraft.trim() ? (
                <button
                  type="submit"
                  aria-label="发送轻语"
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-amber-300 to-amber-500 text-cocoa-900 shadow-sm transition active:scale-90"
                >
                  <Send className="h-3.5 w-3.5" />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setKeyboardOpen(false)}
                  aria-label="收起键盘轻语"
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-cream-200/60 hover:bg-white/10"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </form>
          )}
        </div>

        {/* Central Jewel-Like Tactile Tap-to-Speak / Stop Mic Button */}
        <div className="relative flex flex-col items-center">
          <div className="relative flex items-center justify-center">
            {isListening && (
              <>
                <span className="animate-pulse-ring pointer-events-none absolute h-20 w-20 rounded-full border border-emerald-300/55 bg-emerald-400/15" />
                <span
                  className="animate-pulse-ring pointer-events-none absolute h-24 w-24 rounded-full border border-amber-200/35"
                  style={{ animationDelay: '0.55s' }}
                />
              </>
            )}

            <button
              type="button"
              onClick={handleToggleMic}
              aria-label={isListening ? '正在聆听，点击发送' : '点击开口倾诉'}
              className={`relative flex h-[70px] w-[70px] items-center justify-center rounded-full border transition-all duration-300 active:scale-90 ${
                isListening
                  ? 'border-emerald-200/80 bg-gradient-to-b from-emerald-300 via-emerald-400 to-teal-500 text-[#09221b] shadow-[0_0_34px_rgba(52,211,153,0.55),inset_0_1px_1px_rgba(255,255,255,0.8)]'
                  : 'border-amber-100/60 bg-gradient-to-b from-[#FFE5B4] via-[#F6C47B] to-[#DF9B4B] text-cocoa-900 shadow-[0_12px_32px_rgba(245,158,11,0.38),inset_0_1.5px_1px_rgba(255,255,255,0.85)] hover:brightness-105'
              }`}
            >
              {isListening ? (
                <Square className="h-6 w-6 fill-current" />
              ) : (
                <Mic className="h-7 w-7 stroke-[2.2]" />
              )}
            </button>
          </div>

          <span className="mt-2.5 text-[12px] font-medium tracking-wide text-cream-100/80">
            {isListening
              ? '正在聆听，点击发送'
              : isSpeaking
                ? '轻触打断并开口'
                : speechSupported
                  ? '点击开口倾诉'
                  : '点击开启轻语倾诉'}
          </span>
        </div>
      </footer>
    </div>
  );
};
