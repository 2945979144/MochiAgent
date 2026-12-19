import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Keyboard,
  Mic,
  PhoneOff,
  Send,
  Square,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { cozyAudio } from '../audio';
import { bridge, subscribeEvents } from '../bridge';
import type {
  AgentStatusEvent,
  AppSnapshotDto,
  HeadwearId,
  MessageDto,
  MochiEvent,
  Mood,
  PropAccessoryId,
} from '../types';
import { formatDuration, getMochiSprite, mediaUrl } from '../utils';
import { MochiAccessoryLayer } from './MochiAccessoryLayer';

export interface VoiceCallModalProps {
  open: boolean;
  snapshot: AppSnapshotDto;
  agentStatus: AgentStatusEvent | null;
  streamingText: string;
  equippedHeadwear?: HeadwearId;
  equippedProp?: PropAccessoryId;
  onClose: () => void;
  onSendVoiceText: (text: string) => void;
}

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

const WHISPER_PROMPTS = [
  '今天有点累，抱抱我',
  '陪我安静待一会儿',
  '你在干嘛呀',
] as const;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as WindowWithSpeech;
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

function getPersonaVoiceTuning(presetKey: string): { pitch: number; rate: number } {
  const key = (presetKey || '').toLowerCase();
  if (key.includes('tsundere')) return { pitch: 1.06, rate: 1.04 };
  if (key.includes('genki')) return { pitch: 1.18, rate: 1.05 };
  return { pitch: 1.12, rate: 0.96 };
}

export const VoiceCallModal: React.FC<VoiceCallModalProps> = ({
  open,
  snapshot,
  agentStatus,
  streamingText,
  equippedHeadwear = 'none',
  equippedProp = 'none',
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

  // 150ms cross-fade sprite transition state
  const [prevSprite, setPrevSprite] = useState<string | null>(null);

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

  const displayMood: Mood = isAgentThinking
    ? 'thinking'
    : isAgentResponding
      ? latestAssistant?.mood && latestAssistant.mood !== 'idle'
        ? latestAssistant.mood
        : 'happy'
      : isListening
        ? 'idle'
        : affect.mood;

  const spriteSrc = getMochiSprite(displayMood, room.outfit);
  const lastSpriteRef = useRef(spriteSrc);

  useEffect(() => {
    if (lastSpriteRef.current !== spriteSrc) {
      setPrevSprite(lastSpriteRef.current);
      lastSpriteRef.current = spriteSrc;
      const t = window.setTimeout(() => setPrevSprite(null), 160);
      return () => window.clearTimeout(t);
    }
  }, [spriteSrc]);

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
        // Ignore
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
        // Ignore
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Native Android SpeechRecognizer & TextToSpeech event listener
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
            setMicHint('麦克风暂未开启，可以直接点下方轻语或打字告诉她～');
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

  // Speak newly arrived assistant replies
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

    if (!ttsEnabled) return;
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

    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;

    try {
      const utterance = new SpeechSynthesisUtterance(cleanSpeech);
      utterance.lang = 'zh-CN';
      utterance.pitch = tuning.pitch;
      utterance.rate = tuning.rate;
      utterance.volume = 0.96;

      const voices = window.speechSynthesis.getVoices();
      const zhVoice =
        voices.find((v) => v.lang.toLowerCase() === 'zh-cn' && !v.localService) ??
        voices.find((v) => v.lang.toLowerCase().startsWith('zh')) ??
        null;
      if (zhVoice) utterance.voice = zhVoice;

      setIsSpeaking(true);
      const estimatedMs = Math.min(15000, Math.max(2200, cleanSpeech.length * 235));
      speakFallbackTimerRef.current = window.setTimeout(() => {
        setIsSpeaking(false);
        speakFallbackTimerRef.current = null;
      }, estimatedMs);

      utterance.onstart = () => setIsSpeaking(true);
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

  const handleToggleMic = useCallback(() => {
    cozyAudio.playTap();
    bridge.hapticTick('soft');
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
      setMicHint('当前环境未接通麦克风，已为你展开轻语输入框～');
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

      rec.onstart = () => setIsListening(true);
      rec.onresult = (ev: SpeechRecognitionEventLike) => {
        let combined = '';
        for (let i = 0; i < ev.results.length; i++) {
          combined += ev.results[i]?.[0]?.transcript ?? '';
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
          setMicHint('没听清呢，可以再点一下麦克风或点下方轻语胶囊～');
          return;
        }
        setKeyboardOpen(true);
        setMicHint('麦克风暂未开启，可直接点击轻语胶囊或打字和她说话～');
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
      setMicHint('麦克风权限未开启，已切换为轻语输入～');
      window.setTimeout(() => inputRef.current?.focus(), 60);
    }
  }, [dispatchVoiceText, isListening, stopRecognition, stopSpeechSynthesis]);

  const handleToggleTts = () => {
    cozyAudio.playTap();
    setTtsEnabled((prev) => {
      const next = !prev;
      if (!next) stopSpeechSynthesis();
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

  const topSafeClass = isNativeAndroid ? 'pt-[max(env(safe-area-inset-top),24px)]' : 'pt-3.5';
  const isNightTheme = room.theme === 'starry' || room.theme === 'rainy';

  const activeCaption: { speaker: 'user' | 'assistant'; text: string } = (() => {
    if (isListening) {
      return {
        speaker: 'user',
        text: liveTranscript || `${persona.name}正看着你，慢慢说就好…`,
      };
    }
    if (streamingText.trim()) {
      return { speaker: 'assistant', text: streamingText.trim() };
    }
    if (lastUserWhisper && isAgentThinking) {
      return { speaker: 'user', text: `「${lastUserWhisper}」` };
    }
    if (latestAssistant) {
      return { speaker: 'assistant', text: latestAssistant.content };
    }
    return {
      speaker: 'assistant',
      text: `${persona.userNickname || '你'}，我在听呢～今天有什么想和我说的吗？`,
    };
  })();

  const stateHint = isListening
    ? '她在认真听你说（微点头中）'
    : isAgentThinking
      ? `${persona.name}正在想怎么回你…`
      : isAgentResponding
        ? `${persona.name}正在轻声对你说`
        : '面对面连线中';

  const characterMotionClass = isListening
    ? 'animate-listen-nod'
    : isAgentResponding
      ? 'animate-mochi-talk'
      : 'animate-breathe';

  return (
    <div className="animate-fade-in absolute inset-0 z-50 flex select-none flex-col justify-between overflow-hidden bg-[#FFF8F0]">
      {/* Current Room Background with Gentle Soft-Focus */}
      <img
        src={mediaUrl(`bg_${room.theme}.jpg`)}
        alt=""
        draggable={false}
        className="pointer-events-none absolute inset-0 h-full w-full scale-[1.04] object-cover blur-[6px] saturate-[1.05] transition-all duration-700"
      />

      {/* Warm Soft Vignette Cohesive with Home Palette (Light Warm Glow by Day, Cozy Lamp Glow at Night) */}
      <div
        className="pointer-events-none absolute inset-0"
        style={{
          background: isNightTheme
            ? 'radial-gradient(ellipse 76% 62% at 50% 42%, rgba(255, 224, 166, 0.22) 0%, rgba(30, 24, 42, 0.36) 62%, rgba(18, 14, 26, 0.65) 100%)'
            : 'radial-gradient(ellipse 78% 64% at 50% 42%, rgba(255, 252, 245, 0.24) 0%, rgba(255, 236, 212, 0.30) 60%, rgba(112, 66, 38, 0.34) 100%)',
        }}
      />

      {/* Top Bar: 100% Warm Cream Frosted Pills & Pure Chinese */}
      <header className={`relative z-20 flex items-center justify-between px-4 ${topSafeClass}`}>
        <div className="inline-flex items-center gap-2 rounded-full border border-white/85 bg-[#FFF8F0]/90 px-3.5 py-1.5 text-[#3E261C] shadow-[0_6px_18px_rgba(48,26,14,0.12)] backdrop-blur-xl">
          <span
            className={`h-2 w-2 rounded-full ${
              isListening
                ? 'animate-ping bg-emerald-500'
                : isAgentResponding
                  ? 'animate-pulse bg-[#ED8D2B]'
                  : 'bg-emerald-500'
            }`}
          />
          <span className="font-round text-[13px] font-bold">和{persona.name}通话中</span>
          <span className="h-3 w-px bg-[#3E261C]/15" />
          <span className="text-[12.5px] font-semibold text-[#8C583A] tabular-nums">
            {formatDuration(elapsedSeconds)}
          </span>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleToggleTts}
            title={ttsEnabled ? '关闭她的声音' : '开启她的声音'}
            aria-label={ttsEnabled ? '关闭她的声音' : '开启她的声音'}
            className={`inline-flex h-9 items-center gap-1.5 rounded-full border px-3 text-[12px] font-semibold shadow-sm backdrop-blur-xl transition active:scale-95 ${
              ttsEnabled
                ? 'border-white/85 bg-[#FFF8F0]/90 text-[#3E261C]'
                : 'border-white/70 bg-[#FFF8F0]/75 text-[#7B5443]'
            }`}
          >
            {ttsEnabled ? (
              <Volume2 className="h-3.5 w-3.5 text-[#ED8D2B]" />
            ) : (
              <VolumeX className="h-3.5 w-3.5 text-[#7B5443]" />
            )}
            <span>{ttsEnabled ? '声音已开' : '已静音'}</span>
          </button>

          <button
            type="button"
            onClick={handleHangUp}
            title="结束通话"
            aria-label="结束通话"
            className="flex h-9 w-9 items-center justify-center rounded-full border border-rose-200 bg-rose-500 text-white shadow-[0_6px_16px_rgba(244,63,94,0.34)] transition hover:bg-rose-600 active:scale-90"
          >
            <PhoneOff className="h-4 w-4" />
          </button>
        </div>
      </header>

      {/* Face-to-Face Close-Up Character (~60% of Screen Height!) Looking Directly at User */}
      <main className="relative z-10 flex flex-1 flex-col items-center justify-end overflow-visible px-4">
        <div className="relative flex flex-col items-center">
          {/* Warm Breathing Aura Halo When Speaking or Listening */}
          <div
            aria-hidden="true"
            className={`pointer-events-none absolute -inset-8 rounded-full blur-2xl transition-all duration-500 ${
              isAgentResponding
                ? 'animate-breath-halo opacity-95'
                : isListening
                  ? 'animate-pulse opacity-80'
                  : 'opacity-45'
            }`}
            style={{
              background: isListening
                ? 'radial-gradient(circle, rgba(167, 243, 208, 0.55) 0%, rgba(255, 236, 196, 0.32) 52%, transparent 74%)'
                : 'radial-gradient(circle, rgba(255, 224, 152, 0.72) 0%, rgba(253, 178, 132, 0.34) 52%, transparent 74%)',
            }}
          />

          {/* Speaking Soft Breath Ripple Ring */}
          {isAgentResponding && (
            <div
              aria-hidden="true"
              className="animate-talk-ripple pointer-events-none absolute top-[18%] h-[280px] w-[280px] rounded-full border-2 border-[#FFF6E4]/75"
            />
          )}

          {/* Close-up Character Figure (~56% of Screen Height, Grounded on Warm Stage Halo) */}
          <div className={`relative z-10 h-[438px] w-[336px] ${characterMotionClass}`}>
            {prevSprite && (
              <img
                src={prevSprite}
                alt=""
                aria-hidden="true"
                draggable={false}
                className="pointer-events-none absolute inset-0 h-full w-full object-contain opacity-0 transition-opacity duration-150"
              />
            )}
            <img
              src={spriteSrc}
              alt={persona.name}
              draggable={false}
              className="sprite-shadow h-full w-full object-contain transition-opacity duration-150"
            />
            <MochiAccessoryLayer headwear={equippedHeadwear} prop={equippedProp} />
          </div>

          {/* Ground Halo Ring + Soft Elliptical Contact Shadow Under Her Feet */}
          <div
            aria-hidden="true"
            className="pointer-events-none relative z-[5] -mt-5 flex flex-col items-center"
          >
            <div
              className="h-11 w-[236px] rounded-[50%] border border-white/75 shadow-[0_0_24px_rgba(255,220,156,0.45)]"
              style={{
                background:
                  'radial-gradient(ellipse at center, rgba(255,248,232,0.72) 0%, rgba(248,196,124,0.28) 58%, rgba(255,248,240,0) 82%)',
              }}
            />
            <div className="-mt-8 h-4 w-36 rounded-full bg-[#3A1F10]/30 blur-[5px]" />
          </div>
        </div>
      </main>

      {/* Lower One-Third: Clean Warm Cream Subtitle Card + Whisper Prompts + Tactile Mic Control */}
      <footer className="relative z-20 flex flex-col items-center bg-gradient-to-t from-[#FFF8F0] via-[#FFF8F0]/92 to-transparent px-4 pb-[max(env(safe-area-inset-bottom),18px)] pt-3">
        {/* Lower-Third Subtitle Card (Clean & Minimal — No Redundant Status Badge) */}
        <div className="w-full max-w-[358px] rounded-[24px] border border-white/95 bg-[#FFFDF9]/92 px-4 py-3.5 text-center shadow-[0_12px_32px_rgba(52,28,14,0.12)] backdrop-blur-xl">
          <p className="font-round line-clamp-3 text-[15px] font-medium leading-[1.6] text-[#3E261C]">
            {activeCaption.text}
          </p>
        </div>

        {micHint && (
          <p className="mt-2 text-center text-[11.5px] font-medium text-[#8C583A]">{micHint}</p>
        )}

        {/* Quick Whisper Pills + Keyboard Input Toggle */}
        <div className="mt-2.5 flex w-full max-w-[364px] flex-col items-center gap-2">
          <div className="flex flex-wrap items-center justify-center gap-1.5">
            {WHISPER_PROMPTS.map((prompt) => (
              <button
                key={prompt}
                type="button"
                onClick={() => dispatchVoiceText(prompt)}
                className="rounded-full border border-[#EADACA] bg-white/92 px-3 py-1 text-[12px] font-medium text-[#4A2F23] shadow-sm transition hover:border-[#F6A94B] hover:bg-[#FFFDF9] active:scale-95"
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
                  if (next) window.setTimeout(() => inputRef.current?.focus(), 50);
                  return next;
                });
              }}
              className={`inline-flex items-center gap-1 rounded-full border px-3 py-1 text-[12px] font-medium shadow-sm transition active:scale-95 ${
                keyboardOpen
                  ? 'border-[#F6A94B] bg-[#FFF3E0] text-[#3E261C]'
                  : 'border-[#EADACA] bg-white/92 text-[#5D3C2E]'
              }`}
            >
              <Keyboard className="h-3.5 w-3.5 text-[#D67518]" />
              <span>打字轻语</span>
            </button>
          </div>

          {keyboardOpen && (
            <form
              onSubmit={handleKeyboardSubmit}
              className="animate-bubble-in flex w-full items-center gap-1.5 rounded-full border border-[#F0CFA8] bg-white p-1.5 pl-3.5 shadow-md"
            >
              <input
                ref={inputRef}
                type="text"
                value={keyboardDraft}
                onChange={(e) => setKeyboardDraft(e.target.value)}
                placeholder={`轻声对${persona.name}说…`}
                maxLength={100}
                className="flex-1 bg-transparent text-[13.5px] text-[#3E261C] placeholder:text-[#7B5443]/50 focus:outline-none"
              />
              {keyboardDraft.trim() ? (
                <button
                  type="submit"
                  aria-label="发送轻语"
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-[#F6A94B] to-[#ED8D2B] text-white shadow-sm transition active:scale-90"
                >
                  <Send className="h-3.5 w-3.5" />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setKeyboardOpen(false)}
                  aria-label="收起输入框"
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[#7B5443] hover:bg-[#FFF5E8]"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </form>
          )}
        </div>

        {/* Tactile Warm Honey Mic Button */}
        <div className="mt-3 flex flex-col items-center">
          <div className="relative flex items-center justify-center">
            {isListening && (
              <span className="animate-pulse-ring pointer-events-none absolute h-20 w-20 rounded-full border-2 border-emerald-400/60 bg-emerald-300/20" />
            )}
            <button
              type="button"
              onClick={handleToggleMic}
              aria-label={isListening ? '正在听你说，点一下发送' : '点一下开口说话'}
              className={`relative flex h-16 w-16 items-center justify-center rounded-full border-2 border-white/90 transition-all duration-300 active:scale-90 ${
                isListening
                  ? 'bg-gradient-to-b from-emerald-400 to-teal-500 text-white shadow-[0_10px_26px_rgba(16,185,129,0.38)]'
                  : 'bg-gradient-to-b from-[#F7B955] via-[#ED8D2B] to-[#E07226] text-white shadow-[0_10px_26px_rgba(237,141,43,0.36)] hover:brightness-105'
              }`}
            >
              {isListening ? (
                <Square className="h-5 w-5 fill-current" />
              ) : (
                <Mic className="h-6 w-6 stroke-[2.2]" />
              )}
            </button>
          </div>
          <span className="mt-1.5 text-[12px] font-medium text-[#6B4B3A]">
            {isListening
              ? '正在听你说，点一下发送'
              : isSpeaking
                ? '轻点打断并开口'
                : speechSupported
                  ? '点一下开口和她说话'
                  : '点一下开启轻语输入'}
          </span>
        </div>
      </footer>
    </div>
  );
};
