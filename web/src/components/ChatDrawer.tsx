import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUp,
  ChevronDown,
  ImagePlus,
  Loader2,
  PictureInPicture2,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import { cozyAudio } from '../audio';
import type { AgentStatusEvent, AppSnapshotDto, SurfaceSource } from '../types';
import { getMoodMeta } from '../utils';
import { analyzeUploadedImageFile, PHOTO_PRESETS, type AnalyzedPhoto } from '../vision';

interface ChatDrawerProps {
  open: boolean;
  snapshot: AppSnapshotDto;
  agentStatus: AgentStatusEvent | null;
  streamingText: string;
  onClose: () => void;
  onSend: (text: string) => void;
  onSendPhoto?: (caption: string, imageUrl: string, visualSummary: string) => void;
  onOpenTrace: (traceId: string) => void;
  onSwitchToOverlay: () => void;
}

const PRESET_SHORT_LABELS: Record<string, string> = {
  souffle: '草莓舒芙蕾',
  ramen: '深夜豚骨拉面',
  sunset_street: '下班橘紫晚霞',
};

const DEFAULT_REPLIES = [
  '今天过得有点累，陪我聊聊',
  '帮我记个周末小约定',
  '换雨夜背景陪我看剧 25 分钟',
];

function getEditorialSourceTag(source: SurfaceSource | string): string | null {
  switch (source) {
    case 'overlay':
      return '桌面';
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
  onClose,
  onSend,
  onSendPhoto,
  onOpenTrace,
  onSwitchToOverlay,
}) => {
  const { messages, persona, affect } = snapshot;
  const [draft, setDraft] = useState('');
  const [photoTrayOpen, setPhotoTrayOpen] = useState(false);
  const [stagedPhoto, setStagedPhoto] = useState<AnalyzedPhoto | null>(null);
  const [analyzingPhoto, setAnalyzingPhoto] = useState(false);

  const listRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const isBusy = Boolean(agentStatus && agentStatus.phase !== 'idle');
  const moodMeta = getMoodMeta(affect.mood);

  const presetCards = useMemo(() => {
    if (!photoTrayOpen) return [];
    return PHOTO_PRESETS.map((preset) => ({
      preset,
      shortLabel: PRESET_SHORT_LABELS[preset.id] ?? preset.title,
      previewUrl: preset.renderCard(),
    }));
  }, [photoTrayOpen]);

  const quickReplies = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i].role === 'assistant' && messages[i].quickReplies.length > 0) {
        return messages[i].quickReplies.slice(0, 3);
      }
    }
    return DEFAULT_REPLIES;
  }, [messages]);

  useEffect(() => {
    if (!open) {
      setPhotoTrayOpen(false);
      return;
    }
    const el = listRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [open, messages.length, isBusy, streamingText]);

  if (!open) return null;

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
    <div className="absolute inset-0 z-30 flex flex-col justify-end">
      {/* Top translucent backdrop so Mochi peeks gently above the sheet */}
      <button
        type="button"
        aria-label="收起聊天抽屉"
        onClick={onClose}
        className="animate-fade-in h-[27%] w-full cursor-pointer bg-gradient-to-b from-transparent via-[#1c100a]/20 to-[#1c100a]/45 focus:outline-none"
      />

      {/* Slide-up Warm Alabaster-Linen Editorial Sheet */}
      <section className="animate-sheet-up flex h-[73%] w-full flex-col overflow-hidden rounded-t-[30px] border-t border-white/90 bg-[#FCF9F4]/95 shadow-[0_-20px_54px_rgba(22,12,6,0.34)] backdrop-blur-2xl">
        {/* Grab Handle + Editorial Header */}
        <div className="shrink-0 border-b border-[#EADFD4]/80 px-4 pb-3 pt-2">
          <div className="mx-auto mb-2.5 h-1 w-9 rounded-full bg-[#3E261C]/15" />
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <span className="truncate text-[15.5px] font-semibold tracking-[-0.01em] text-[#2B1A12]">
                {persona.name}
              </span>
              <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-[#EADFD4] bg-white/85 px-2.5 py-0.5 text-[10.5px] font-medium text-[#6B4B3A]">
                <span>{moodMeta.emoji}</span>
                <span>{moodMeta.label}</span>
              </span>
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  cozyAudio.playTap();
                  onSwitchToOverlay();
                }}
                className="inline-flex items-center gap-1.5 rounded-full border border-[#E5D7C8] bg-white/90 px-2.5 py-1 text-[11px] font-medium text-[#4A2F23] shadow-[0_1px_4px_rgba(40,22,12,0.04)] transition hover:border-[#D5C1AD] hover:bg-white active:scale-95"
              >
                <PictureInPicture2 className="h-3 w-3 text-[#7B5443]" />
                <span>桌面悬浮聊</span>
              </button>
              <button
                type="button"
                onClick={onClose}
                aria-label="关闭聊天"
                className="flex h-8 w-8 items-center justify-center rounded-full border border-[#EADFD4] bg-white/80 text-[#5D3C2E] transition hover:bg-white active:scale-90"
              >
                <ChevronDown className="h-[17px] w-[17px]" />
              </button>
            </div>
          </div>
        </div>

        {/* Cross-Surface Conversation Timeline */}
        <div
          ref={listRef}
          className="hide-scrollbar flex-1 space-y-4 overflow-y-auto px-4 py-4"
        >
          {messages.length === 0 && (
            <div className="py-14 text-center text-[13.5px] text-[#7B5443]/70">
              和{persona.name}打声招呼吧，今天有什么想分享的小事？
            </div>
          )}

          {messages.map((msg) => {
            const isUser = msg.role === 'user';
            const isSystem = msg.role === 'system';
            const sourceTag = msg.source !== 'room' ? getEditorialSourceTag(msg.source) : null;

            if (isSystem) {
              return (
                <div key={msg.id} className="flex justify-center">
                  <span className="rounded-full border border-[#EADFD4]/80 bg-[#F5EFE6]/80 px-3 py-1 text-[11px] text-[#7B5443]/85">
                    {msg.content}
                  </span>
                </div>
              );
            }

            return (
              <div
                key={msg.id}
                className={`flex flex-col ${isUser ? 'items-end' : 'items-start'}`}
              >
                {/* Subtle Source Whisper Tag Only When Non-Room */}
                {sourceTag && (
                  <div className={`mb-1 flex items-center px-1 ${isUser ? 'justify-end' : 'justify-start'}`}>
                    <span className="inline-flex items-center gap-1 rounded-full border border-[#E7DACB] bg-[#F7F1E8] px-2 py-[1px] text-[10px] font-medium text-[#755342]">
                      <span className="h-1 w-1 rounded-full bg-amber-500/80" />
                      <span>{sourceTag}</span>
                    </span>
                  </div>
                )}

                {/* Editorial Message Card / Bubble */}
                <div
                  className={`max-w-[85%] rounded-[22px] px-4 py-2.5 text-[14px] ${
                    isUser
                      ? 'rounded-br-[7px] bg-gradient-to-br from-[#4A2F23] to-[#382218] leading-[1.62] text-[#FFFBF7] shadow-[inset_0_1px_0_rgba(255,255,255,0.14),0_6px_16px_rgba(40,20,10,0.14)]'
                      : 'rounded-bl-[7px] border border-[#EADFD4] bg-white/95 leading-[1.66] text-[#2B1A12] shadow-[0_4px_16px_rgba(40,22,12,0.05)]'
                  }`}
                >
                  {msg.imageUrl && (
                    <img
                      src={msg.imageUrl}
                      alt={msg.content || '分享的实拍照片'}
                      title={msg.visualSummary || undefined}
                      onLoad={() => {
                        if (listRef.current) {
                          listRef.current.scrollTop = listRef.current.scrollHeight;
                        }
                      }}
                      className="max-h-44 w-auto rounded-2xl object-cover border border-white/25 mb-1.5 shadow-sm"
                    />
                  )}
                  <p className="whitespace-pre-wrap break-words">{msg.content}</p>
                </div>

                {/* Understated Clickable Memory / Action Whisper Chips */}
                {!isUser && msg.badges.length > 0 && (
                  <div className="mt-1.5 flex max-w-[88%] flex-wrap gap-1.5 pl-0.5">
                    {msg.badges.map((b, idx) => (
                      <button
                        key={`${b.tool}-${idx}`}
                        type="button"
                        onClick={() => msg.traceId && onOpenTrace(msg.traceId)}
                        className="inline-flex items-center gap-1 rounded-full border border-[#E8DACB] bg-[#F9F4EC] px-2.5 py-0.5 text-[10.5px] font-medium text-[#6B4A39] transition hover:border-amber-300/90 hover:bg-[#F4EBDD] active:scale-95"
                      >
                        <span className="text-amber-600/90">✦</span>
                        <span>{b.label}</span>
                        {b.summary && (
                          <span className="max-w-[135px] truncate text-[#7B5443]/75">· {b.summary}</span>
                        )}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            );
          })}

          {/* Streaming Assistant Prose */}
          {streamingText.length > 0 && (
            <div className="flex flex-col items-start">
              <div className="max-w-[85%] rounded-[22px] rounded-bl-[7px] border border-[#EADFD4] bg-white/95 px-4 py-2.5 text-[14px] leading-[1.66] text-[#2B1A12] shadow-[0_4px_16px_rgba(40,22,12,0.05)]">
                {streamingText}
                <span className="ml-0.5 inline-block h-3.5 w-1 animate-pulse rounded-sm bg-amber-500 align-middle" />
              </div>
            </div>
          )}

          {/* Warm Editorial Thinking State */}
          {isBusy && agentStatus && streamingText.length === 0 && (
            <div className="flex items-start">
              <button
                type="button"
                onClick={() => agentStatus.traceId && onOpenTrace(agentStatus.traceId)}
                className="inline-flex items-center gap-2 rounded-2xl rounded-bl-[7px] border border-[#EADFD4] bg-white/90 px-3.5 py-2 text-[12.5px] font-medium text-[#5D3C2E] shadow-[0_4px_14px_rgba(40,22,12,0.04)] transition hover:bg-white"
              >
                <Loader2 className="h-3.5 w-3.5 animate-spin text-amber-600" />
                <span>{agentStatus.detail || '正在整理心绪…'}</span>
              </button>
            </div>
          )}
        </div>

        {/* Quick Reply Suggestion Pills */}
        {!isBusy && !photoTrayOpen && !stagedPhoto && quickReplies.length > 0 && (
          <div className="hide-scrollbar flex shrink-0 gap-1.5 overflow-x-auto px-4 pb-1.5 pt-1">
            {quickReplies.map((q, i) => (
              <button
                key={i}
                type="button"
                onClick={() => {
                  cozyAudio.playTap();
                  onSend(q);
                }}
                className="shrink-0 rounded-full border border-[#E6D8C9] bg-white/90 px-3 py-1 text-[11.5px] font-medium text-[#4A2F23] shadow-[0_2px_8px_rgba(40,22,12,0.03)] transition hover:border-amber-400/70 hover:bg-[#FFFDF9] active:scale-95"
              >
                {q}
              </button>
            ))}
          </div>
        )}

        {/* Multimodal Photo Tray (Above Input Bar) */}
        {photoTrayOpen && (
          <div className="animate-bubble-in mx-3.5 mt-1 shrink-0 rounded-2xl border border-[#EADFD4] bg-white/95 p-2.5 shadow-[0_8px_24px_rgba(40,22,12,0.09)]">
            <div className="mb-2 flex items-center justify-between px-0.5">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[#4A2F23]">
                <Sparkles className="h-3 w-3 text-amber-600" />
                <span>分享眼前实景 · 端侧视觉感知</span>
              </div>
              <button
                type="button"
                onClick={() => setPhotoTrayOpen(false)}
                aria-label="收起相册托盘"
                className="flex h-5 w-5 items-center justify-center rounded-full text-[#7B5443]/70 hover:bg-[#F5EFE6] hover:text-[#2B1A12]"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>

            <div className="hide-scrollbar flex items-center gap-2 overflow-x-auto pb-0.5">
              {/* Real Photo Upload Button */}
              <button
                type="button"
                disabled={analyzingPhoto}
                onClick={() => {
                  cozyAudio.playTap();
                  fileInputRef.current?.click();
                }}
                className="flex h-[58px] shrink-0 flex-col items-center justify-center gap-1 rounded-xl border border-dashed border-amber-500/60 bg-amber-50/70 px-3 text-[11px] font-semibold text-[#4A2F23] transition hover:border-amber-500 hover:bg-amber-50 active:scale-95 disabled:opacity-60"
              >
                {analyzingPhoto ? (
                  <Loader2 className="h-4 w-4 animate-spin text-amber-600" />
                ) : (
                  <Upload className="h-4 w-4 text-amber-700" />
                )}
                <span>{analyzingPhoto ? '感知中…' : '上传实拍照片'}</span>
              </button>

              {/* 3 Instant Curated Life-Photo Cards */}
              {presetCards.map(({ preset, shortLabel, previewUrl }) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => handleSelectPresetPhoto(preset.id)}
                  className="group flex h-[58px] shrink-0 items-center gap-2 rounded-xl border border-[#EADFD4] bg-[#FCF9F4] p-1.5 pr-2.5 text-left transition hover:border-amber-400/80 hover:bg-[#FFF9F0] active:scale-95"
                >
                  <img
                    src={previewUrl}
                    alt={shortLabel}
                    className="h-11 w-12 shrink-0 rounded-lg border border-white/80 object-cover shadow-sm transition-transform group-hover:scale-105"
                  />
                  <div className="min-w-0">
                    <div className="whitespace-nowrap text-[11.5px] font-semibold text-[#2B1A12]">
                      {preset.emoji} {shortLabel}
                    </div>
                    <div className="mt-0.5 text-[9.5px] text-[#7B5443]/75">一键实景卡片</div>
                  </div>
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Hidden File Input for Real Life Photos */}
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          hidden
          onChange={handleUploadFile}
        />

        {/* Staged Photo Preview Strip (Above Input Bar) */}
        {stagedPhoto && (
          <div className="animate-bubble-in mx-3.5 mt-1.5 flex shrink-0 items-center gap-2.5 rounded-2xl border border-amber-300/75 bg-[#FFFBF5] p-2 shadow-[0_6px_18px_rgba(62,38,28,0.07)]">
            <img
              src={stagedPhoto.thumbnailDataUrl}
              alt="待发送照片预览"
              className="h-12 w-14 shrink-0 rounded-xl border border-white/90 object-cover shadow-sm"
            />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1 text-[10.5px] font-semibold text-amber-800">
                <span>📷 待发送照片</span>
                <span className="text-[#7B5443]/55">· 下方配文可自由修改</span>
              </div>
              <p className="mt-0.5 truncate text-[10.5px] text-[#7B5443]/85">
                {stagedPhoto.visualSummary}
              </p>
            </div>
            <button
              type="button"
              onClick={handleClearStagedPhoto}
              aria-label="移除已选照片"
              className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-[#EADFD4] bg-white text-[#5D3C2E] transition hover:bg-rose-50 hover:text-rose-600 active:scale-90"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {/* Sleek Floating Pill Input Bar */}
        <form
          onSubmit={handleSubmit}
          className="shrink-0 px-3.5 pb-[max(env(safe-area-inset-bottom),14px)] pt-2"
        >
          <div className="flex items-center gap-2 rounded-full border border-[#E5D7C8] bg-white/95 py-1.5 pl-2 pr-1.5 shadow-[0_10px_28px_rgba(36,18,10,0.08)] transition-all duration-200 focus-within:border-[#C8AD93] focus-within:shadow-[0_12px_32px_rgba(36,18,10,0.12)]">
            <button
              type="button"
              onClick={() => {
                cozyAudio.playTap();
                setPhotoTrayOpen((prev) => !prev);
              }}
              aria-label="分享照片"
              title="分享实拍照片"
              className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full border transition active:scale-90 ${
                photoTrayOpen || stagedPhoto
                  ? 'border-amber-400/80 bg-amber-50 text-amber-700 shadow-sm'
                  : 'border-[#EADFD4] bg-[#FCF9F4] text-[#6B4B3A] hover:border-amber-300 hover:bg-amber-50/50'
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
                  ? `给这张照片配句悄悄话（可直接发送）…`
                  : `和${persona.name}聊聊此刻…`
              }
              className="min-w-0 flex-1 bg-transparent py-1 text-[14px] text-[#2B1A12] placeholder:text-[#7B5443]/45 focus:outline-none"
            />
            <button
              type="submit"
              disabled={!canSend}
              aria-label="发送消息"
              className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition-all duration-200 ${
                canSend
                  ? 'scale-100 bg-gradient-to-br from-[#4A2F23] to-[#2F1B12] text-[#FFFBF7] shadow-[0_4px_12px_rgba(56,34,24,0.28)] hover:brightness-110 active:scale-90'
                  : 'scale-95 bg-[#EFE8DF] text-[#7B5443]/40'
              }`}
            >
              <ArrowUp className="h-[17px] w-[17px] stroke-[2.25]" />
            </button>
          </div>
        </form>
      </section>
    </div>
  );
};
