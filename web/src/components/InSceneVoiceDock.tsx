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
import {
  fetchGatewayCatalog,
  loadVoiceGatewayPrefs,
  speakViaGateway,
  startGatewayAsrSession,
  stopGatewayTts,
  subscribeTtsSpeakingState,
  type ActiveAsrRecorder,
  type VoiceGatewayPrefs,
} from '../gateway';
import type {
  AgentStatusEvent,
  AppSnapshotDto,
  MessageDto,
  MochiEvent,
} from '../types';
import { formatDuration } from '../utils';

export interface InSceneVoiceDockProps {
  open: boolean;
  snapshot: AppSnapshotDto;
  agentStatus: AgentStatusEvent | null;
  streamingText: string;
  ttsEnabled: boolean;
  onToggleTts: () => void;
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

const IN_SCENE_WHISPER_CHIPS = [
  '陪我打会儿游戏',
  '今天有点累抱抱我',
  '去钻被窝睡觉吧',
] as const;

const WAVE_WEIGHTS = [0.58, 0.88, 1.0, 0.82, 0.54] as const;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as WindowWithSpeech;
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export const InSceneVoiceDock: React.FC<InSceneVoiceDockProps> = ({
  open,
  snapshot,
  agentStatus,
  streamingText,
  ttsEnabled,
  onToggleTts,
  onClose,
  onSendVoiceText,
}) => {
  const { persona, messages } = snapshot;

  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [isListening, setIsListening] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [ttsSpeaking, setTtsSpeaking] = useState(false);
  const [ttsLevel, setTtsLevel] = useState(0);
  const [listenPulseTick, setListenPulseTick] = useState(0);

  const [liveTranscript, setLiveTranscript] = useState('');
  const [lastUserWhisper, setLastUserWhisper] = useState('');
  const [micHint, setMicHint] = useState<string | null>(null);
  const [keyboardOpen, setKeyboardOpen] = useState(false);
  const [keyboardDraft, setKeyboardDraft] = useState('');
  const [voicePrefs, setVoicePrefs] = useState<VoiceGatewayPrefs>(() => loadVoiceGatewayPrefs());

  const gatewayOnlineRef = useRef<boolean | null>(null);
  const gatewayAsrRef = useRef<ActiveAsrRecorder | null>(null);
  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
  const liveTranscriptRef = useRef('');
  const sentUtteranceRef = useRef(false);
  const baselineAssistantIdRef = useRef<string | null>(null);
  const lastSpokenAssistantIdRef = useRef<string | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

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
    ttsSpeaking || streamingText.trim().length > 0 || agentStatus?.phase === 'responding',
  );

  // Subscribe to real-time WebAudio TTS speaking state & mouth amplitude
  useEffect(() => {
    return subscribeTtsSpeakingState((st) => {
      setTtsSpeaking(st.speaking);
      setTtsLevel(st.level);
    });
  }, []);

  // Gentle animation tick for 5-bar waveform while listening
  useEffect(() => {
    if (!open || (!isListening && !isTranscribing && !isAgentThinking)) return;
    const id = window.setInterval(() => {
      setListenPulseTick((t) => (t + 1) % 60);
    }, 90);
    return () => window.clearInterval(id);
  }, [open, isListening, isTranscribing, isAgentThinking]);

  const stopSpeechSynthesis = useCallback(() => {
    stopGatewayTts();
    setTtsSpeaking(false);
    setTtsLevel(0);
  }, []);

  const stopRecognition = useCallback(() => {
    if (gatewayAsrRef.current) {
      gatewayAsrRef.current.cancel();
      gatewayAsrRef.current = null;
    }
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
        // ignore
      }
    }
    setIsListening(false);
    setIsTranscribing(false);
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

  // Call lifecycle & quick gateway reachability probe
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
    setVoicePrefs(loadVoiceGatewayPrefs());
    baselineAssistantIdRef.current = latestAssistant?.id ?? null;
    lastSpokenAssistantIdRef.current = latestAssistant?.id ?? null;

    // Fast non-blocking probe so we know whether local Python SenseVoice gateway is running
    let active = true;
    const probeTimeout = window.setTimeout(() => {
      if (active && gatewayOnlineRef.current === null) {
        gatewayOnlineRef.current = false;
      }
    }, 900);
    void fetchGatewayCatalog().then((cat) => {
      window.clearTimeout(probeTimeout);
      if (active) {
        gatewayOnlineRef.current = Boolean(cat);
      }
    });

    const timer = window.setInterval(() => {
      setElapsedSeconds((prev) => prev + 1);
    }, 1000);

    return () => {
      active = false;
      window.clearTimeout(probeTimeout);
      window.clearInterval(timer);
      stopRecognition();
      stopSpeechSynthesis();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Native Android SpeechRecognizer event stream
  useEffect(() => {
    if (!open || !bridge.isNative()) return;
    return subscribeEvents((ev: MochiEvent) => {
      if (ev.type === 'native_speech') {
        const state = String(ev.state ?? '');
        const text = String(ev.text ?? '').trim();
        if (state === 'listening') {
          setIsListening(true);
          setIsTranscribing(false);
        } else if (state === 'partial') {
          liveTranscriptRef.current = text;
          setLiveTranscript(text);
        } else if (state === 'final') {
          setIsListening(false);
          setIsTranscribing(false);
          const finalTxt = text || liveTranscriptRef.current.trim();
          if (!sentUtteranceRef.current && finalTxt) {
            sentUtteranceRef.current = true;
            dispatchVoiceText(finalTxt);
          }
        } else if (state === 'error') {
          setIsListening(false);
          setIsTranscribing(false);
          const errCode = String(ev.error ?? '');
          if (errCode === 'no-speech') {
            setMicHint('没听清呢，可以再点麦克风或点下方轻语胶囊～');
          } else {
            setKeyboardOpen(true);
            setMicHint('麦克风暂未开启，可直接打字或点轻语胶囊和她说话～');
            window.setTimeout(() => inputRef.current?.focus(), 60);
          }
        }
      }
    });
  }, [open, dispatchVoiceText]);

  // Automatically speak newly arrived assistant replies in-scene while streaming 3D lip-sync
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

    void speakViaGateway(cleanSpeech, {
      provider: voicePrefs.ttsProvider,
      voice: voicePrefs.ttsVoice,
    });
  }, [
    open,
    latestAssistant,
    ttsEnabled,
    voicePrefs.ttsProvider,
    voicePrefs.ttsVoice,
    stopSpeechSynthesis,
  ]);

  const startBrowserSpeechFallback = useCallback((): boolean => {
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) return false;
    try {
      const rec = new Ctor();
      rec.lang = 'zh-CN';
      rec.continuous = false;
      rec.interimResults = true;
      rec.maxAlternatives = 1;

      liveTranscriptRef.current = '';
      sentUtteranceRef.current = false;
      recognitionRef.current = rec;

      rec.onstart = () => {
        setIsListening(true);
        setIsTranscribing(false);
        setLiveTranscript('');
      };

      rec.onresult = (ev) => {
        let interim = '';
        let finalText = '';
        for (let i = ev.resultIndex; i < ev.results.length; i++) {
          const res = ev.results[i];
          const txt = res[0]?.transcript ?? '';
          if (res.isFinal) finalText += txt;
          else interim += txt;
        }
        const combined = (finalText || interim).trim();
        if (combined) {
          liveTranscriptRef.current = combined;
          setLiveTranscript(combined);
        }
        if (finalText.trim() && !sentUtteranceRef.current) {
          sentUtteranceRef.current = true;
          setIsListening(false);
          recognitionRef.current = null;
          dispatchVoiceText(finalText.trim());
        }
      };

      rec.onerror = (ev) => {
        recognitionRef.current = null;
        setIsListening(false);
        setIsTranscribing(false);
        setLiveTranscript('');
        if (ev.error === 'no-speech') {
          setMicHint('没听清呢，靠近一点再说一句吧～');
        } else {
          setKeyboardOpen(true);
          setMicHint('浏览器麦克风不可用，可直接打字或点轻语胶囊～');
          window.setTimeout(() => inputRef.current?.focus(), 60);
        }
      };

      rec.onend = () => {
        recognitionRef.current = null;
        setIsListening(false);
        setIsTranscribing(false);
        const leftover = liveTranscriptRef.current.trim();
        if (!sentUtteranceRef.current && leftover) {
          sentUtteranceRef.current = true;
          dispatchVoiceText(leftover);
        } else if (!sentUtteranceRef.current) {
          setLiveTranscript('');
        }
      };

      rec.start();
      return true;
    } catch {
      recognitionRef.current = null;
      return false;
    }
  }, [dispatchVoiceText]);

  const handleToggleMic = useCallback(() => {
    cozyAudio.playTap();
    bridge.hapticTick('soft');
    // Barge-in: immediately interrupt Mochi's TTS when user taps mic
    stopSpeechSynthesis();
    setMicHint(null);

    if (isListening) {
      if (gatewayAsrRef.current) {
        const rec = gatewayAsrRef.current;
        gatewayAsrRef.current = null;
        rec.stopAndTranscribe();
        return;
      }
      if (recognitionRef.current) {
        try {
          recognitionRef.current.stop();
        } catch {
          stopRecognition();
        }
        return;
      }
      const pending = liveTranscriptRef.current.trim();
      sentUtteranceRef.current = true;
      stopRecognition();
      if (pending) {
        dispatchVoiceText(pending);
      }
      return;
    }

    // Fast fallback when Python Gateway is already known to be offline
    if (gatewayOnlineRef.current === false) {
      if (bridge.isNative() && bridge.isNativeVoiceAvailable()) {
        liveTranscriptRef.current = '';
        setLiveTranscript('');
        sentUtteranceRef.current = false;
        setIsListening(true);
        bridge.startNativeVoiceListening();
        return;
      }
      if (startBrowserSpeechFallback()) {
        return;
      }
    }

    // Primary Path: Mochi Model Gateway Neural ASR (SenseVoiceSmall / Paraformer-zh)
    void (async () => {
      const session = await startGatewayAsrSession({
        provider: voicePrefs.asrProvider,
        onListening: () => {
          liveTranscriptRef.current = '';
          setLiveTranscript('');
          sentUtteranceRef.current = false;
          setIsTranscribing(false);
          setIsListening(true);
        },
        onTranscribing: () => {
          setIsListening(false);
          setIsTranscribing(true);
        },
        onResult: (res) => {
          gatewayAsrRef.current = null;
          gatewayOnlineRef.current = true;
          setIsListening(false);
          setIsTranscribing(false);
          sentUtteranceRef.current = true;
          dispatchVoiceText(res.text);
        },
        onError: (code, hint) => {
          gatewayAsrRef.current = null;
          setIsListening(false);
          setIsTranscribing(false);
          if (code === 'no-speech') {
            setLiveTranscript('');
            setMicHint(hint);
            return;
          }
          if (code === 'gateway_offline' || code === 'gateway_error') {
            gatewayOnlineRef.current = false;
            if (bridge.isNative() && bridge.isNativeVoiceAvailable()) {
              liveTranscriptRef.current = '';
              setLiveTranscript('');
              sentUtteranceRef.current = false;
              setIsListening(true);
              bridge.startNativeVoiceListening();
              return;
            }
            if (startBrowserSpeechFallback()) {
              return;
            }
          }
          setLiveTranscript('');
          setKeyboardOpen(true);
          setMicHint(`${hint}，可直接打字或点轻语胶囊告诉她～`);
          window.setTimeout(() => inputRef.current?.focus(), 60);
        },
      });
      gatewayAsrRef.current = session;
    })();
  }, [
    dispatchVoiceText,
    isListening,
    startBrowserSpeechFallback,
    stopRecognition,
    stopSpeechSynthesis,
    voicePrefs.asrProvider,
  ]);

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

  const statusText = isListening
    ? '正在听你说…'
    : isTranscribing
      ? '正在识别声音…'
      : isAgentThinking
        ? '思考中…'
        : isAgentResponding
          ? `${persona.name}正在回答…`
          : '轻点麦克风说话';

  const floatingTranscriptPill = isListening
    ? liveTranscript || '正在倾听你的声音，说完停顿或再点麦克风…'
    : isTranscribing
      ? '正在识别刚才那句话…'
      : lastUserWhisper && isAgentThinking
        ? `「${lastUserWhisper}」`
        : micHint;

  return (
    <div className="pointer-events-none relative z-[25] mx-3 mb-[max(env(safe-area-inset-bottom),12px)] flex flex-col items-center gap-2">
      {/* Live Partial ASR Transcript / Whisper Hint Pill Right Above Bar */}
      {floatingTranscriptPill && (
        <div className="pointer-events-auto animate-bubble-in max-w-[94%] rounded-full border border-[#F0D9BE] bg-[#FFFDF9]/94 px-3.5 py-1.5 text-center text-[12px] font-medium text-[#3E261C] shadow-[0_8px_22px_rgba(44,24,12,0.14)] backdrop-blur-xl">
          <span className="line-clamp-2">{floatingTranscriptPill}</span>
        </div>
      )}

      {/* Toggleable Compact Text-Input Fallback for Mic-less Desktop Browsers */}
      {keyboardOpen && (
        <form
          onSubmit={handleKeyboardSubmit}
          className="pointer-events-auto animate-bubble-in flex w-full items-center gap-1.5 rounded-full border border-[#DFB98C] bg-[#FFFDF9] p-1.5 pl-3.5 shadow-[0_10px_28px_rgba(44,24,12,0.22)]"
        >
          <input
            ref={inputRef}
            type="text"
            value={keyboardDraft}
            onChange={(e) => setKeyboardDraft(e.target.value)}
            placeholder={`轻声对${persona.name}说…（如：陪我打会儿游戏）`}
            maxLength={100}
            className="min-w-0 flex-1 bg-transparent text-[13px] font-medium text-[#3E261C] placeholder:text-[#7B5443]/85 focus:outline-none"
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
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[#7B5443] hover:bg-[#FFF3E2]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </form>
      )}

      {/* Quick Whisper Prompt Chips */}
      <div className="pointer-events-auto hide-scrollbar flex max-w-full items-center gap-1.5 overflow-x-auto px-1">
        {IN_SCENE_WHISPER_CHIPS.map((chip) => (
          <button
            key={chip}
            type="button"
            onClick={() => dispatchVoiceText(chip)}
            className="shrink-0 rounded-full border border-white/85 bg-[#FFF8F0]/88 px-3 py-1 text-[11.5px] font-semibold text-[#4A2F23] shadow-[0_4px_14px_rgba(44,24,12,0.12)] backdrop-blur-xl transition hover:border-[#F6A94B] hover:bg-[#FFFDF9] active:scale-95"
          >
            {chip}
          </button>
        ))}
      </div>

      {/* Warm Frosted Cream-Glass Spatial Call Capsule (Zero Full-Screen Overlay!) */}
      <div className="pointer-events-auto flex w-full items-center justify-between gap-2 rounded-[28px] border border-white/92 bg-[#FFF8F0]/90 px-2.5 py-2 shadow-[inset_0_1px_0_rgba(255,255,255,0.96),0_16px_38px_rgba(52,28,14,0.20)] backdrop-blur-2xl">
        {/* Left: Mic Toggle + Animated 5-Bar Warm Amber Waveform + Call Status & Timer */}
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          <div className="relative flex shrink-0 items-center justify-center">
            {isListening && (
              <span className="animate-ping pointer-events-none absolute h-11 w-11 rounded-full bg-emerald-400/30" />
            )}
            <button
              type="button"
              onClick={handleToggleMic}
              title={isListening ? '点一下结束说话并发送' : '点一下开口说话'}
              aria-label={isListening ? '结束说话并发送' : '开口说话'}
              className={`relative flex h-11 w-11 items-center justify-center rounded-full border border-white/90 text-white transition active:scale-90 ${
                isListening
                  ? 'bg-gradient-to-b from-emerald-400 to-teal-500 shadow-[0_6px_18px_rgba(16,185,129,0.36)]'
                  : 'bg-gradient-to-br from-[#F7B955] via-[#ED8D2B] to-[#E06D3B] shadow-[0_6px_16px_rgba(224,109,59,0.32)] hover:brightness-105'
              }`}
            >
              {isListening ? (
                <Square className="h-4 w-4 fill-current" />
              ) : (
                <Mic className="h-5 w-5 stroke-[2.2]" />
              )}
            </button>
          </div>

          {/* 5-Bar Animated Warm Orange/Amber Audio Waveform */}
          <div
            aria-hidden="true"
            className="flex h-6 shrink-0 items-center gap-[3px]"
          >
            {WAVE_WEIGHTS.map((w, idx) => {
              let barRatio = 0.22;
              if (ttsSpeaking) {
                const ripple = 0.85 + 0.15 * Math.sin(ttsLevel * 12 + idx * 1.3);
                barRatio = Math.max(0.2, Math.min(1, ttsLevel * w * 1.18 * ripple));
              } else if (isListening) {
                const wave = 0.5 + 0.5 * Math.sin(listenPulseTick * 0.55 + idx * 1.1);
                barRatio = 0.28 + 0.64 * w * wave;
              } else if (isAgentThinking || isTranscribing) {
                const wave = 0.5 + 0.5 * Math.sin(listenPulseTick * 0.35 + idx * 0.9);
                barRatio = 0.22 + 0.35 * wave;
              }
              const heightPx = Math.round(5 + barRatio * 17);
              return (
                <span
                  key={idx}
                  style={{ height: `${heightPx}px` }}
                  className={`w-[3px] rounded-full transition-[height] duration-75 ${
                    isListening
                      ? 'bg-emerald-500'
                      : ttsSpeaking
                        ? 'bg-gradient-to-t from-[#E06D3B] to-[#F7B955]'
                        : 'bg-[#D89B60]/70'
                  }`}
                />
              );
            })}
          </div>

          {/* Call Timer & Natural Chinese Status (strictly single-line, never wrapping vertically) */}
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 whitespace-nowrap text-[12px] font-bold leading-tight text-[#3E261C]">
              <span className="shrink-0 font-round">通话中</span>
              <span className="shrink-0 tabular-nums text-[#8C583A]">
                {formatDuration(elapsedSeconds)}
              </span>
            </div>
            <p className="truncate whitespace-nowrap text-[11px] font-medium leading-tight text-[#6B4B3A]">
              {statusText}
            </p>
          </div>
        </div>

        {/* Right Controls: Barge-In Stop TTS (when speaking), Mute Toggle, Keyboard Toggle, Hang-Up */}
        <div className="flex shrink-0 items-center gap-1">
          {ttsSpeaking && (
            <button
              type="button"
              onClick={() => {
                cozyAudio.playTap();
                stopSpeechSynthesis();
              }}
              title="打断语音播报"
              aria-label="打断语音播报"
              className="flex h-8 w-8 items-center justify-center rounded-full border border-[#F0CFA8] bg-[#FFF3E0] text-[#D67518] shadow-sm transition hover:bg-[#FFE8C8] active:scale-90"
            >
              <Square className="h-3 w-3 fill-current" />
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              cozyAudio.playTap();
              if (ttsEnabled) stopSpeechSynthesis();
              onToggleTts();
            }}
            title={ttsEnabled ? '静音她的语音' : '开启她的语音'}
            aria-label={ttsEnabled ? '静音她的语音' : '开启她的语音'}
            className={`flex h-8 w-8 items-center justify-center rounded-full border transition active:scale-90 ${
              ttsEnabled
                ? 'border-[#EADACA] bg-white/90 text-[#ED8D2B]'
                : 'border-[#EADACA] bg-[#F5EBE0] text-[#8C6D5B]'
            }`}
          >
            {ttsEnabled ? (
              <Volume2 className="h-3.5 w-3.5" />
            ) : (
              <VolumeX className="h-3.5 w-3.5" />
            )}
          </button>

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
            title="打字轻语输入"
            aria-label="打字轻语输入"
            className={`flex h-8 w-8 items-center justify-center rounded-full border transition active:scale-90 ${
              keyboardOpen
                ? 'border-[#F6A94B] bg-[#FFF3E0] text-[#D67518]'
                : 'border-[#EADACA] bg-white/90 text-[#5D3C2E]'
            }`}
          >
            <Keyboard className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            onClick={handleHangUp}
            title="挂断通话"
            aria-label="挂断通话"
            className="inline-flex h-8 shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-rose-300/80 bg-rose-500 px-2.5 text-[11.5px] font-bold text-white shadow-[0_6px_16px_rgba(244,63,94,0.32)] transition hover:bg-rose-600 active:scale-95"
          >
            <PhoneOff className="h-3 w-3" />
            <span>挂断</span>
          </button>
        </div>
      </div>
    </div>
  );
};
