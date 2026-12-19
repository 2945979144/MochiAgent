import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUp,
  ChevronDown,
  ImagePlus,
  Loader2,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import { cozyAudio } from '../audio';
import type { AgentStatusEvent, AppSnapshotDto, MessageDto, Mood, SurfaceSource } from '../types';
import {
  deriveShortQuickReplies,
  getMochiSprite,
  splitIntoChatBubbles,
} from '../utils';
import { analyzeUploadedImageFile, PHOTO_PRESETS, type AnalyzedPhoto } from '../gateway/visionGateway';

export interface ChatVisualState {
  userTyping: boolean;
  speaking: boolean;
  overrideMood: Mood | null;
}

interface ChatDrawerProps {
  open: boolean;
  snapshot: AppSnapshotDto;
  agentStatus: AgentStatusEvent | null;
  streamingText: string;
  devMode?: boolean;
  onClose: () => void;
  onSend: (text: string) => void;
  onSendPhoto?: (caption: string, imageUrl: string, visualSummary: string) => void;
  onOpenTrace: (traceId: string) => void;
  onSwitchToOverlay: () => void;
  onVisualStateChange?: (state: ChatVisualState) => void;
}

const PRESET_SHORT_LABELS: Record<string, string> = {
  souffle: '草莓舒芙蕾',
  ramen: '深夜豚骨拉面',
  sunset_street: '街角暖色天空',
};

function getEditorialSourceTag(source: SurfaceSource | string): string | null {
  switch (source) {
    case 'overlay':
      return '桌宠';
    case 'proactive':
      return '主动关心';
    case 'vault':
      return '树洞';
    case 'system':
      return '系统';
    default:
      return null;
  }
}

export const ChatDrawer: React.FC<ChatDrawerProps> = ({
  open,
  snapshot,
  agentStatus,
  streamingText,
  devMode = false,
  onClose,
  onSend,
  onSendPhoto,
  onOpenTrace,
  onVisualStateChange,
}) => {
  const { messages, persona, affect, room } = snapshot;
  const [draft, setDraft] = useState('');
  const [photoTrayOpen, setPhotoTrayOpen] = useState(false);
  const [stagedPhoto, setStagedPhoto] = useState<AnalyzedPhoto | null>(null);
  const [analyzingPhoto, setAnalyzingPhoto] = useState(false);

  // Staggered multi-bubble reveal state for newly arrived assistant messages
  const [revealingMsgId, setRevealingMsgId] = useState<string | null>(null);
  const [revealedCount, setRevealedCount] = useState<number>(99);
  const [betweenBubbleTyping, setBetweenBubbleTyping] = useState<boolean>(false);

  const listRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const seenMsgIdsRef = useRef<Set<string>>(new Set(messages.map((m) => m.id)));
  const revealTimersRef = useRef<number[]>([]);

  const isBusy = Boolean(agentStatus && agentStatus.phase !== 'idle');

  const latestAssistant: MessageDto | null = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i].role === 'assistant') return messages[i];
    }
    return null;
  }, [messages]);

  // Clear timers on unmount
  useEffect(() => {
    return () => {
      revealTimersRef.current.forEach((t) => window.clearTimeout(t));
      revealTimersRef.current = [];
    };
  }, []);

  // Detect newly arrived assistant messages and reveal their 2-3 bubbles sequentially (550ms intervals)
  useEffect(() => {
    const known = seenMsgIdsRef.current;
    let newestAssistant: MessageDto | null = null;
    for (const m of messages) {
      if (!known.has(m.id)) {
        known.add(m.id);
        if (m.role === 'assistant') {
          newestAssistant = m;
        }
      }
    }

    if (!newestAssistant) return;

    revealTimersRef.current.forEach((t) => window.clearTimeout(t));
    revealTimersRef.current = [];

    const chunks = splitIntoChatBubbles(newestAssistant.content);
    if (!open || chunks.length <= 1) {
      setRevealingMsgId(null);
      setRevealedCount(99);
      setBetweenBubbleTyping(false);
      return;
    }

    const targetId = newestAssistant.id;
    setRevealingMsgId(targetId);
    setRevealedCount(1);
    setBetweenBubbleTyping(true);

    for (let idx = 2; idx <= chunks.length; idx++) {
      const delayMs = (idx - 1) * 580;
      const isLast = idx === chunks.length;
      const timer = window.setTimeout(() => {
        setRevealedCount(idx);
        cozyAudio.playTap();
        if (isLast) {
          setBetweenBubbleTyping(false);
          setRevealingMsgId((cur) => (cur === targetId ? null : cur));
        }
      }, delayMs);
      revealTimersRef.current.push(timer);
    }
  }, [messages, open]);

  // Synchronize live character posture & expression back to RoomStage
  const userTyping = open && draft.trim().length > 0 && !isBusy;
  const isMultiBubbleRevealing = Boolean(revealingMsgId && betweenBubbleTyping);
  const speakingNow = open && (streamingText.length > 0 || isMultiBubbleRevealing);
  const activeChatMood: Mood | null = useMemo(() => {
    if (!open) return null;
    if (isBusy && streamingText.length === 0) return 'thinking';
    return latestAssistant?.mood ?? affect.mood ?? 'idle';
  }, [open, isBusy, streamingText.length, latestAssistant?.mood, affect.mood]);

  useEffect(() => {
    onVisualStateChange?.({
      userTyping,
      speaking: speakingNow,
      overrideMood: open ? activeChatMood : null,
    });
  }, [open, userTyping, speakingNow, activeChatMood, onVisualStateChange]);

  const presetCards = useMemo(() => {
    if (!photoTrayOpen) return [];
    return PHOTO_PRESETS.map((preset) => ({
      preset,
      shortLabel: PRESET_SHORT_LABELS[preset.id] ?? preset.title,
      previewUrl: preset.renderCard(),
    }));
  }, [photoTrayOpen]);

  const quickReplies = useMemo(() => {
    return deriveShortQuickReplies(
      latestAssistant?.content ?? '',
      latestAssistant?.quickReplies ?? [],
    );
  }, [latestAssistant]);

  useEffect(() => {
    if (!open) {
      setPhotoTrayOpen(false);
      return;
    }
    const el = listRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [open, messages.length, isBusy, streamingText, revealedCount, betweenBubbleTyping]);

  if (!open) return null;

  const avatarSprite = getMochiSprite(activeChatMood ?? affect.mood, room.outfit);

  const handleSelectPresetPhoto = (presetId: string) => {
    const preset = PHOTO_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    cozyAudio.playChime('warm');
    const cardUrl = preset.renderCard();
    setStagedPhoto({
      thumbnailDataUrl: cardUrl,
      visualSummary: preset.visualSummary,
      defaultCaption: preset.caption,
    });
    setDraft(preset.caption);
    setPhotoTrayOpen(false);
    window.setTimeout(() => inputRef.current?.focus(), 40);
  };

  const handleUploadFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setAnalyzingPhoto(true);
    try {
      const analyzed = await analyzeUploadedImageFile(file);
      cozyAudio.playChime('warm');
      setStagedPhoto(analyzed);
      setPhotoTrayOpen(false);
      window.setTimeout(() => inputRef.current?.focus(), 40);
    } catch {
      // ignore malformed image selection
    } finally {
      setAnalyzingPhoto(false);
    }
  };

  const handleClearStagedPhoto = () => {
    cozyAudio.playTap();
    if (stagedPhoto?.defaultCaption && draft === stagedPhoto.defaultCaption) {
      setDraft('');
    }
    setStagedPhoto(null);
  };

  const handleSubmit = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (isBusy) return;
    const text = draft.trim();

    if (stagedPhoto) {
      const finalCaption = text || stagedPhoto.defaultCaption || '拍了一张照片给你看';
      cozyAudio.playChime('sparkle');
      if (onSendPhoto) {
        onSendPhoto(finalCaption, stagedPhoto.thumbnailDataUrl, stagedPhoto.visualSummary);
      } else {
        onSend(finalCaption);
      }
      setStagedPhoto(null);
      setPhotoTrayOpen(false);
      setDraft('');
      inputRef.current?.focus();
      return;
    }

    if (!text) return;
    cozyAudio.playTap();
    setDraft('');
    onSend(text);
    inputRef.current?.focus();
  };

  const canSend = (draft.trim().length > 0 || Boolean(stagedPhoto)) && !isBusy;

  return (
    <div className="pointer-events-none absolute inset-0 z-30 flex flex-col justify-end">
      {/* Top 39% Stage Window: Completely Unobstructed so Mochi's Face & Shoulders Shine Brightly */}
      <div className="pointer-events-auto relative h-[39%] w-full">
        <button
          type="button"
          onClick={onClose}
          aria-label="收起聊天回到小屋"
          className="h-full w-full cursor-pointer bg-transparent focus:outline-none"
        />
        {/* Floating Soft Cream Collapse Button */}
        <button
          type="button"
          onClick={() => {
            cozyAudio.playTap();
            onClose();
          }}
          aria-label="收起聊天"
          className="absolute right-4 top-[max(env(safe-area-inset-top),14px)] z-20 flex h-9 w-9 items-center justify-center rounded-full border border-white/85 bg-[#FFF8F0]/88 text-[#4A2F23] shadow-[0_6px_18px_rgba(42,22,12,0.16)] backdrop-blur-xl transition hover:bg-[#FFF8F0] active:scale-90"
        >
          <ChevronDown className="h-[18px] w-[18px]" />
        </button>
      </div>

      {/* Bottom 61% Co-Frame Message Stream with Seamless Soft Gradient Top Transition + Grounding Contact Shadow */}
      <section
        className="pointer-events-auto animate-sheet-up relative flex h-[61%] w-full flex-col overflow-hidden"
        style={{
          background:
            'linear-gradient(180deg, rgba(255,248,240,0) 0px, rgba(255,248,240,0.82) 34px, rgba(255,248,240,0.96) 68px, #FFF8F0 110px)',
        }}
      >
        {/* Subtle Elliptical Ground Contact Shadow Under Mochi's Feet at the Upper Gradient Edge */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute left-1/2 top-[12px] z-10 h-4 w-44 -translate-x-1/2 rounded-full bg-[#4A2A16]/20 blur-[6px]"
        />
        {/* Conversation Timeline with Soft Top Fade Mask */}
        <div
          ref={listRef}
          style={{
            WebkitMaskImage:
              'linear-gradient(180deg, transparent 0px, rgba(0,0,0,0.75) 22px, #000 44px)',
            maskImage:
              'linear-gradient(180deg, transparent 0px, rgba(0,0,0,0.75) 22px, #000 44px)',
          }}
          className="hide-scrollbar flex-1 space-y-3.5 overflow-y-auto px-4 pb-3 pt-7"
        >
          {messages.length === 0 && (
            <div className="py-10 text-center text-[14px] text-[#7B5443]/75">
              和{persona.name}说说话吧，今天过得怎么样呀？
            </div>
          )}

          {messages.map((msg) => {
            const isUser = msg.role === 'user';
            const isSystem = msg.role === 'system';
            const sourceTag = msg.source !== 'room' ? getEditorialSourceTag(msg.source) : null;

            if (isSystem) {
              return (
                <div key={msg.id} className="flex justify-center">
                  <span className="rounded-full border border-[#EADACA] bg-[#FFFDF9]/90 px-3 py-1 text-[11.5px] text-[#7B5443]">
                    {msg.content}
                  </span>
                </div>
              );
            }

            if (isUser) {
              return (
                <div key={msg.id} className="flex flex-col items-end">
                  {devMode && sourceTag && (
                    <div className="mb-1 flex items-center justify-end px-1">
                      <span className="inline-flex items-center gap-1 rounded-full border border-[#E7DACB] bg-[#F7F1E8] px-2 py-[1px] text-[11px] font-medium text-[#755342]">
                        <span>{sourceTag}</span>
                      </span>
                    </div>
                  )}

                  {/* Light Peach-Caramel User Bubble + Dark Cocoa Text */}
                  <div className="max-w-[80%] rounded-[20px] rounded-br-[6px] border border-[#F0CFAF] bg-[#FCE5CE] px-3.5 py-2.5 text-[14px] leading-[1.58] text-[#3E261C] shadow-[0_4px_12px_rgba(140,84,40,0.07)]">
                    {msg.imageUrl && (
                      <img
                        src={msg.imageUrl}
                        alt={msg.content || '分享的照片'}
                        onLoad={() => {
                          if (listRef.current) {
                            listRef.current.scrollTop = listRef.current.scrollHeight;
                          }
                        }}
                        className="mb-1.5 max-h-40 w-auto rounded-2xl border border-white/75 object-cover shadow-sm"
                      />
                    )}
                    <p className="whitespace-pre-wrap break-words">{msg.content}</p>
                  </div>
                </div>
              );
            }

            // Assistant message: split into 1–3 short bubbles (<=30 chars each) with small avatar
            const allBubbles = splitIntoChatBubbles(msg.content);
            const isRevealingThis = revealingMsgId === msg.id;
            const visibleBubbles = isRevealingThis
              ? allBubbles.slice(0, revealedCount)
              : allBubbles;
            const msgAvatar = getMochiSprite(msg.mood ?? affect.mood, room.outfit);

            return (
              <div key={msg.id} className="flex flex-col items-start">
                {devMode && sourceTag && (
                  <div className="mb-1 flex items-center justify-start pl-10">
                    <span className="inline-flex items-center gap-1 rounded-full border border-[#E7DACB] bg-[#F7F1E8] px-2 py-[1px] text-[11px] font-medium text-[#755342]">
                      <span>{sourceTag}</span>
                    </span>
                  </div>
                )}

                <div className="flex max-w-[88%] items-end gap-2">
                  {/* Small Mochi Avatar */}
                  <div className="h-8 w-8 shrink-0 overflow-hidden rounded-full border border-[#EAD6C0] bg-[#FFF4E6] shadow-sm">
                    <img
                      src={msgAvatar}
                      alt={persona.name}
                      className="h-11 w-full translate-y-0.5 scale-125 object-cover object-top"
                    />
                  </div>

                  <div className="flex flex-col items-start gap-1.5">
                    {visibleBubbles.map((chunk, bIdx) => (
                      <div
                        key={`${msg.id}-b-${bIdx}`}
                        className="animate-bubble-in rounded-[20px] rounded-bl-[6px] border border-[#EFE1D1] bg-[#FFFDF9] px-3.5 py-2 font-round text-[14px] leading-[1.58] text-[#3E261C] shadow-[0_4px_14px_rgba(52,28,14,0.05)]"
                      >
                        <p className="whitespace-pre-wrap break-words">{chunk}</p>
                      </div>
                    ))}

                    {/* Typing Dots Between Sequential Short Bubbles */}
                    {isRevealingThis && betweenBubbleTyping && (
                      <div className="animate-fade-in inline-flex items-center gap-1.5 rounded-2xl rounded-bl-[6px] border border-[#EFE1D1] bg-[#FFFDF9] px-3 py-2 shadow-sm">
                        <span className="animate-typing-dot h-1.5 w-1.5 rounded-full bg-[#ED8D2B]" />
                        <span
                          className="animate-typing-dot h-1.5 w-1.5 rounded-full bg-[#ED8D2B]"
                          style={{ animationDelay: '0.2s' }}
                        />
                        <span
                          className="animate-typing-dot h-1.5 w-1.5 rounded-full bg-[#ED8D2B]"
                          style={{ animationDelay: '0.4s' }}
                        />
                      </div>
                    )}
                  </div>
                </div>

                {/* Developer-only Trace Badges */}
                {devMode && msg.badges.length > 0 && (
                  <div className="mt-1.5 flex max-w-[88%] flex-wrap gap-1.5 pl-10">
                    {msg.badges.map((b, idx) => (
                      <button
                        key={`${b.tool}-${idx}`}
                        type="button"
                        onClick={() => msg.traceId && onOpenTrace(msg.traceId)}
                        className="inline-flex items-center gap-1 rounded-full border border-[#E8DACB] bg-[#F9F4EC] px-2.5 py-0.5 text-[11px] font-medium text-[#6B4A39]"
                      >
                        <span className="text-amber-600/90">✦</span>
                        <span>{b.label}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            );
          })}

          {/* Streaming Assistant Prose */}
          {streamingText.length > 0 && (
            <div className="flex items-end gap-2">
              <div className="h-8 w-8 shrink-0 overflow-hidden rounded-full border border-[#EAD6C0] bg-[#FFF4E6] shadow-sm">
                <img
                  src={avatarSprite}
                  alt={persona.name}
                  className="h-11 w-full translate-y-0.5 scale-125 object-cover object-top"
                />
              </div>
              <div className="max-w-[80%] rounded-[20px] rounded-bl-[6px] border border-[#EFE1D1] bg-[#FFFDF9] px-3.5 py-2 font-round text-[14px] leading-[1.58] text-[#3E261C] shadow-[0_4px_14px_rgba(52,28,14,0.05)]">
                {streamingText}
                <span className="ml-0.5 inline-block h-3.5 w-1 animate-pulse rounded-sm bg-[#ED8D2B] align-middle" />
              </div>
            </div>
          )}

          {/* Warm Typing Dots State */}
          {isBusy && agentStatus && streamingText.length === 0 && (
            <div className="flex items-end gap-2">
              <div className="h-8 w-8 shrink-0 overflow-hidden rounded-full border border-[#EAD6C0] bg-[#FFF4E6] shadow-sm">
                <img
                  src={avatarSprite}
                  alt={persona.name}
                  className="h-11 w-full translate-y-0.5 scale-125 object-cover object-top"
                />
              </div>
              <div className="inline-flex items-center gap-2 rounded-2xl rounded-bl-[6px] border border-[#EFE1D1] bg-[#FFFDF9] px-3.5 py-2 text-[13px] font-medium text-[#5D3C2E] shadow-sm">
                <span className="font-round">{persona.name}正在打字</span>
                <span className="inline-flex items-center gap-1">
                  <span className="animate-typing-dot h-1.5 w-1.5 rounded-full bg-[#ED8D2B]" />
                  <span
                    className="animate-typing-dot h-1.5 w-1.5 rounded-full bg-[#ED8D2B]"
                    style={{ animationDelay: '0.2s' }}
                  />
                  <span
                    className="animate-typing-dot h-1.5 w-1.5 rounded-full bg-[#ED8D2B]"
                    style={{ animationDelay: '0.4s' }}
                  />
                </span>
              </div>
            </div>
          )}
        </div>

        {/* Short Colloquial Quick Reply Pills (2-3 items, <=8 chars, Never Truncated) */}
        {!isBusy && !betweenBubbleTyping && !photoTrayOpen && !stagedPhoto && quickReplies.length > 0 && (
          <div className="flex shrink-0 flex-wrap gap-1.5 px-4 pb-1.5 pt-1">
            {quickReplies.map((q, i) => (
              <button
                key={`${q}-${i}`}
                type="button"
                onClick={() => {
                  cozyAudio.playTap();
                  onSend(q);
                }}
                className="whitespace-nowrap rounded-full border border-[#EAD8C4] bg-[#FFFDF9] px-3.5 py-1.5 text-[12.5px] font-medium text-[#4A2F23] shadow-[0_2px_8px_rgba(40,22,12,0.04)] transition hover:border-[#F6A94B] hover:bg-[#FFF8EE] active:scale-95"
              >
                {q}
              </button>
            ))}
          </div>
        )}

        {/* Multimodal Photo Tray (Above Input Bar) */}
        {photoTrayOpen && (
          <div className="animate-bubble-in mx-3.5 mt-1 shrink-0 rounded-2xl border border-[#EADACA] bg-[#FFFDF9] p-2.5 shadow-[0_8px_24px_rgba(40,22,12,0.09)]">
            <div className="mb-2 flex items-center justify-between px-0.5">
              <div className="flex items-center gap-1.5 text-[12px] font-semibold text-[#4A2F23]">
                <Sparkles className="h-3.5 w-3.5 text-[#ED8D2B]" />
                <span>发张照片给她看看</span>
              </div>
              <button
                type="button"
                onClick={() => setPhotoTrayOpen(false)}
                aria-label="收起相册托盘"
                className="flex h-6 w-6 items-center justify-center rounded-full text-[#7B5443]/70 hover:bg-[#F5EFE6] hover:text-[#2B1A12]"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>

            <div className="hide-scrollbar flex items-center gap-2 overflow-x-auto pb-0.5">
              <button
                type="button"
                disabled={analyzingPhoto}
                onClick={() => {
                  cozyAudio.playTap();
                  fileInputRef.current?.click();
                }}
                className="flex h-[58px] shrink-0 flex-col items-center justify-center gap-1 rounded-xl border border-dashed border-[#F6A94B] bg-[#FFF5E6] px-3 text-[11.5px] font-semibold text-[#4A2F23] transition hover:bg-[#FFEED6] active:scale-95 disabled:opacity-60"
              >
                {analyzingPhoto ? (
                  <Loader2 className="h-4 w-4 animate-spin text-[#D67518]" />
                ) : (
                  <Upload className="h-4 w-4 text-[#D67518]" />
                )}
                <span>{analyzingPhoto ? '读取中…' : '拍照或选图'}</span>
              </button>

              {presetCards.map(({ preset, shortLabel, previewUrl }) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => handleSelectPresetPhoto(preset.id)}
                  className="group flex h-[58px] shrink-0 items-center gap-2 rounded-xl border border-[#EADACA] bg-[#FFF8F0] p-1.5 pr-2.5 text-left transition hover:border-[#F6A94B] active:scale-95"
                >
                  <img
                    src={previewUrl}
                    alt={shortLabel}
                    className="h-11 w-12 shrink-0 rounded-lg border border-white/80 object-cover shadow-sm transition-transform group-hover:scale-105"
                  />
                  <div className="min-w-0">
                    <div className="whitespace-nowrap text-[12px] font-semibold text-[#3E261C]">
                      {shortLabel}
                    </div>
                    <div className="mt-0.5 text-[11px] text-[#7B5443]">随手拍分享</div>
                  </div>
                </button>
              ))}
            </div>
          </div>
        )}

        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          hidden
          onChange={handleUploadFile}
        />

        {stagedPhoto && (
          <div className="animate-bubble-in mx-3.5 mt-1.5 flex shrink-0 items-center gap-2.5 rounded-2xl border border-[#F6A94B]/75 bg-[#FFFBF5] p-2 shadow-sm">
            <img
              src={stagedPhoto.thumbnailDataUrl}
              alt="待发送照片预览"
              className="h-12 w-14 shrink-0 rounded-xl border border-white/90 object-cover shadow-sm"
            />
            <div className="min-w-0 flex-1">
              <div className="text-[12px] font-semibold text-[#5D3C2E]">
                已选好照片 · 配句话发给她吧
              </div>
            </div>
            <button
              type="button"
              onClick={handleClearStagedPhoto}
              aria-label="移除已选照片"
              className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-[#EADACA] bg-white text-[#5D3C2E] transition hover:bg-rose-50 hover:text-rose-600 active:scale-90"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {/* Warm Cream Input Bar */}
        <form
          onSubmit={handleSubmit}
          className="shrink-0 px-3.5 pb-[max(env(safe-area-inset-bottom),12px)] pt-1.5"
        >
          <div className="flex items-center gap-2 rounded-full border border-[#E6D6C3] bg-[#FFFDF9] py-1.5 pl-2 pr-1.5 shadow-[0_8px_24px_rgba(44,24,12,0.07)] transition-all duration-200 focus-within:border-[#F6A94B]">
            <button
              type="button"
              onClick={() => {
                cozyAudio.playTap();
                setPhotoTrayOpen((prev) => !prev);
              }}
              aria-label="分享照片"
              title="拍照或选图"
              className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full border transition active:scale-90 ${
                photoTrayOpen || stagedPhoto
                  ? 'border-[#F6A94B] bg-[#FFF4E4] text-[#D67518]'
                  : 'border-[#EADACA] bg-[#FFF8F0] text-[#6B4B3A] hover:border-[#F6A94B]'
              }`}
            >
              <ImagePlus className="h-[17px] w-[17px]" />
            </button>
            <input
              ref={inputRef}
              type="text"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder={
                stagedPhoto
                  ? '给这张照片配句悄悄话…'
                  : `和${persona.name}聊聊此刻…`
              }
              className="min-w-0 flex-1 bg-transparent py-1 text-[14px] text-[#3E261C] placeholder:text-[#7B5443]/50 focus:outline-none"
            />
            <button
              type="submit"
              disabled={!canSend}
              aria-label="发送消息"
              className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition-all duration-200 ${
                canSend
                  ? 'scale-100 bg-gradient-to-br from-[#F6A94B] to-[#ED8D2B] text-white shadow-[0_4px_12px_rgba(237,141,43,0.34)] hover:brightness-105 active:scale-90'
                  : 'scale-95 bg-[#F2E7DA] text-[#7B5443]/40'
              }`}
            >
              <ArrowUp className="h-[17px] w-[17px] stroke-[2.4]" />
            </button>
          </div>
        </form>
      </section>
    </div>
  );
};
