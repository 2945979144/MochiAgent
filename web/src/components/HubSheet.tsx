import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Bell,
  BookOpen,
  CalendarHeart,
  CheckCircle2,
  Delete,
  Image,
  KeyRound,
  Lock,
  MessageSquarePlus,
  Pencil,
  Plus,
  Search,
  Send,
  ShieldCheck,
  Trash2,
  Unlock,
  X,
} from 'lucide-react';
import { cozyAudio } from '../audio';
import { bridge } from '../bridge';
import type { AppSnapshotDto, MemoryDto, PersonaDto, SecretDto } from '../types';
import {
  formatRelativeTime,
  getAffinityTier,
  getMochiSprite,
  getMoodMeta,
  mediaUrl,
  toFirstPersonCoreTriple,
  toFirstPersonLoopText,
  toFirstPersonMemoryText,
} from '../utils';

export type HubTab = 'journal' | 'memory' | 'loops' | 'vault';

interface HubSheetProps {
  open: boolean;
  initialTab?: HubTab;
  snapshot: AppSnapshotDto;
  devMode?: boolean;
  onClose: () => void;
  onSavePersona: (persona: PersonaDto) => void;
  onResumeLoop: (loop: MemoryDto) => void;
  onResolveLoop: (loopId: string) => void;
  onAddMemory: (memoryType: 'semantic' | 'episodic' | 'milestone', content: string) => void;
  onEditMemory?: (memoryId: string, content: string) => void;
  onDeleteMemory: (memoryId: string) => void;
  onToggleOverlay: (enable: boolean) => void;
  onRequestOverlayPerm: () => void;
  onRequestNotifPerm: () => void;
  onRefreshPerms: () => void;
  onMinimizeToHome: () => void;
  onOpenRagAudit: (query?: string) => void;
  onSecretCountChange: (count: number) => void;
  onToast: (message: string, tone?: 'info' | 'success' | 'warn') => void;
}

const HUB_TABS: { id: HubTab; label: string; icon: React.ReactNode }[] = [
  { id: 'journal', label: '她的日常', icon: <CalendarHeart className="h-3.5 w-3.5" /> },
  { id: 'memory', label: '她记得的', icon: <BookOpen className="h-3.5 w-3.5" /> },
  { id: 'loops', label: '她惦记的', icon: <Bell className="h-3.5 w-3.5" /> },
  { id: 'vault', label: '悄悄话', icon: <Lock className="h-3.5 w-3.5" /> },
];

type MemoryFilter = 'all' | 'semantic' | 'episodic' | 'milestone';

function formatShortDate(ts: number): string {
  if (!ts) return '';
  const d = new Date(ts);
  return `${d.getMonth() + 1}月${d.getDate()}日`;
}

/**
 * Hand-drawn Warm Scrapbook Mini Sticker SVG (Replaces discordant system emojis under LXGW WenKai)
 */
const ScrapbookMiniSticker: React.FC<{ text: string }> = ({ text }) => {
  if (/咖啡|美式|拿铁|奶茶/.test(text)) {
    // Warm Coffee / Milk Tea Cup SVG
    return (
      <svg viewBox="0 0 28 28" className="h-5 w-5 shrink-0 opacity-90" fill="none" aria-hidden="true">
        <path d="M10 6C9.2 7.5 10.8 8.5 10 10" stroke="#C49160" strokeWidth="1.6" strokeLinecap="round" />
        <path d="M15 5.5C14.2 7 15.8 8 15 9.5" stroke="#C49160" strokeWidth="1.6" strokeLinecap="round" />
        <path
          d="M6 12H19V17.5C19 20.5 16.5 23 13.5 23H11.5C8.5 23 6 20.5 6 17.5V12Z"
          fill="#F9E3C6"
          stroke="#7B5443"
          strokeWidth="1.7"
        />
        <path d="M19 13.5H21C22.4 13.5 23.5 14.6 23.5 16C23.5 17.4 22.4 18.5 21 18.5H19" stroke="#7B5443" strokeWidth="1.7" />
      </svg>
    );
  }
  if (/雨|灯/.test(text)) {
    // Cozy Warm Cloud & Raindrop SVG
    return (
      <svg viewBox="0 0 28 28" className="h-5 w-5 shrink-0 opacity-90" fill="none" aria-hidden="true">
        <path
          d="M8.5 18.5H19.5C21.7 18.5 23.2 16.8 23.2 14.8C23.2 13 21.8 11.5 20 11.3C19.3 8.8 17 7 14.2 7C11.1 7 8.6 9.3 8.3 12.3C6.6 12.7 5.3 14.1 5.3 15.8C5.3 17.4 6.7 18.5 8.5 18.5Z"
          fill="#FCEAD2"
          stroke="#7B5443"
          strokeWidth="1.6"
        />
        <path d="M10.5 21.5L9.5 23.5M15 21.5L14 23.5M19.5 21.5L18.5 23.5" stroke="#D89B62" strokeWidth="1.6" strokeLinecap="round" />
      </svg>
    );
  }
  // Cute Little Four-Petal Blossom Sticker SVG
  return (
    <svg viewBox="0 0 28 28" className="h-5 w-5 shrink-0 opacity-90" fill="none" aria-hidden="true">
      <circle cx="14" cy="9" r="3.8" fill="#FFD1DC" stroke="#8C5846" strokeWidth="1.4" />
      <circle cx="19" cy="14" r="3.8" fill="#FFDCE4" stroke="#8C5846" strokeWidth="1.4" />
      <circle cx="14" cy="19" r="3.8" fill="#FFD1DC" stroke="#8C5846" strokeWidth="1.4" />
      <circle cx="9" cy="14" r="3.8" fill="#FFDCE4" stroke="#8C5846" strokeWidth="1.4" />
      <circle cx="14" cy="14" r="2.6" fill="#FFE082" stroke="#8C5846" strokeWidth="1.3" />
    </svg>
  );
};

/**
 * Hand-drawn 5-Stage Relationship Sprout -> Blooming Little Tree Illustration (No 'Stage 2' or raw scores!)
 */
const RelationshipTreeIllustration: React.FC<{ stage: number; title: string }> = ({ stage, title }) => {
  return (
    <div className="flex items-center gap-2 rounded-2xl border border-[#EFE0CE] bg-[#FFFDF9]/95 px-3 py-1.5 shadow-sm">
      <svg viewBox="0 0 44 44" className="h-8 w-8 shrink-0" fill="none">
        {/* Soft Soil Mound */}
        <path
          d="M9 36C13 33.5 31 33.5 35 36"
          stroke="#9E7356"
          strokeWidth="2.4"
          strokeLinecap="round"
        />
        {/* Stem / Trunk */}
        <path
          d={stage >= 3 ? 'M22 35V18' : 'M22 35C22 29 22 25 22 22'}
          stroke="#7E563C"
          strokeWidth={stage >= 4 ? '3' : '2.3'}
          strokeLinecap="round"
        />
        {/* Stage 1+: First Pair of Tender Sprout Leaves */}
        <path
          d="M22 27C16 26 13 21 17 19C20 18 22 22 22 27Z"
          fill="#A8DF9E"
          stroke="#5D7A4C"
          strokeWidth="1.6"
        />
        <path
          d="M22 26C28 25 31 20 27 18C24 17 22 21 22 26Z"
          fill="#B9E7B0"
          stroke="#5D7A4C"
          strokeWidth="1.6"
        />
        {/* Stage 2+: Upper Sapling Leaves */}
        {stage >= 2 && (
          <>
            <path
              d="M22 21C18 17 18 12 22 11C26 12 26 17 22 21Z"
              fill="#9ED994"
              stroke="#5D7A4C"
              strokeWidth="1.5"
            />
          </>
        )}
        {/* Stage 3+: Lush Canopy */}
        {stage >= 3 && (
          <circle
            cx="22"
            cy="15"
            r="8.5"
            fill="#ADE2A3"
            fillOpacity="0.85"
            stroke="#5D7A4C"
            strokeWidth="1.6"
          />
        )}
        {/* Stage 4+: Pink Blossoms */}
        {stage >= 4 && (
          <>
            <circle cx="17.5" cy="13.5" r="2.3" fill="#FFA6BC" />
            <circle cx="26.5" cy="15" r="2.3" fill="#FFC1D0" />
          </>
        )}
        {/* Stage 5: Warm Heart Blossom at Crown */}
        {stage >= 5 && (
          <path
            d="M22 11.5C20.5 9.6 18 10.6 19 12.6C19.7 14 22 15.4 22 15.4C22 15.4 24.3 14 25 12.6C26 10.6 23.5 9.6 22 11.5Z"
            fill="#FF7E9D"
          />
        )}
      </svg>
      <div className="leading-tight">
        <div className="text-[11px] text-[#8C654D]">心意小树</div>
        <div className="font-hand text-[13.5px] font-bold text-[#3E261C]">{title}</div>
      </div>
    </div>
  );
};

export const HubSheet: React.FC<HubSheetProps> = ({
  open,
  initialTab = 'memory',
  snapshot,
  devMode = false,
  onClose,
  onResumeLoop,
  onResolveLoop,
  onAddMemory,
  onEditMemory,
  onDeleteMemory,
  onOpenRagAudit,
  onSecretCountChange,
  onToast,
}) => {
  const [tab, setTab] = useState<HubTab>(initialTab);

  // Memory state
  const [memQuery, setMemQuery] = useState('');
  const [memFilter, setMemFilter] = useState<MemoryFilter>('all');
  const [searchResults, setSearchResults] = useState<MemoryDto[] | null>(null);
  const [showAddMem, setShowAddMem] = useState(false);
  const [newMemType, setNewMemType] = useState<'semantic' | 'episodic' | 'milestone'>('semantic');
  const [newMemText, setNewMemText] = useState('');

  // Long-press memory action menu & inline edit state
  const [actionMenuMem, setActionMenuMem] = useState<MemoryDto | null>(null);
  const [editingMem, setEditingMem] = useState<MemoryDto | null>(null);
  const [editingText, setEditingText] = useState('');
  const longPressTimerRef = useRef<number | null>(null);

  // Vault state
  const [pinInput, setPinInput] = useState('');
  const [pinError, setPinError] = useState('');
  const [unlockedPin, setUnlockedPin] = useState<string | null>(null);
  const [secrets, setSecrets] = useState<SecretDto[]>([]);
  const [secretDraft, setSecretDraft] = useState('');
  const [showChangePin, setShowChangePin] = useState(false);
  const [oldPin, setOldPin] = useState('');
  const [newPin, setNewPin] = useState('');

  useEffect(() => {
    if (open) {
      setTab(initialTab);
    }
  }, [open, initialTab]);

  useEffect(() => {
    return () => {
      if (longPressTimerRef.current !== null) {
        window.clearTimeout(longPressTimerRef.current);
      }
    };
  }, []);

  // Live memory search
  useEffect(() => {
    if (!open || tab !== 'memory') return;
    const q = memQuery.trim();
    if (!q) {
      setSearchResults(null);
      return;
    }
    const handle = window.setTimeout(() => {
      const res = bridge.queryMemories(q, false, 15);
      setSearchResults(res.hits.map((h) => h.memory));
    }, 160);
    return () => window.clearTimeout(handle);
  }, [memQuery, open, tab, snapshot.memories]);

  const activeLoopsCount = useMemo(
    () => snapshot.openLoops.filter((l) => l.status === 'active').length,
    [snapshot.openLoops],
  );

  // Hide standalone superseded rows because preference evolution is woven directly into the active memory card in first-person
  const displayedMemories = useMemo(() => {
    const base = searchResults !== null ? searchResults : snapshot.memories;
    return base
      .filter((m) => m.status !== 'superseded')
      .filter((m) => (memFilter === 'all' ? true : m.type === memFilter))
      .sort((a, b) => b.createdAt - a.createdAt);
  }, [searchResults, snapshot.memories, memFilter]);

  const sortedLoops = useMemo(() => {
    return [...snapshot.openLoops].sort((a, b) => {
      if (a.status === b.status) return b.createdAt - a.createdAt;
      return a.status === 'active' ? -1 : 1;
    });
  }, [snapshot.openLoops]);

  const photoMessages = useMemo(
    () => snapshot.messages.filter((m) => Boolean(m.imageUrl)).slice().reverse(),
    [snapshot.messages],
  );

  if (!open) return null;

  const topPad = snapshot.isNativeAndroid ? 'pt-[max(env(safe-area-inset-top),28px)]' : 'pt-4';
  const moodMeta = getMoodMeta(snapshot.affect.mood);
  const tier = getAffinityTier(snapshot.affect.affinity);
  const isFirstTimePin = snapshot.hasCustomPin === false;

  const startCardLongPress = (m: MemoryDto) => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
    }
    longPressTimerRef.current = window.setTimeout(() => {
      longPressTimerRef.current = null;
      bridge.hapticTick('soft');
      cozyAudio.playTap();
      setActionMenuMem(m);
    }, 480);
  };

  const cancelCardLongPress = () => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  };

  // Vault PIN handlers
  const tryUnlock = (code: string) => {
    if (isFirstTimePin) {
      const setRes = bridge.updateSecretPin('0000', code);
      if (setRes.ok) {
        const res = bridge.getSecrets(code);
        setUnlockedPin(code);
        setSecrets(res.secrets ?? []);
        setPinError('');
        setPinInput('');
        onToast('树洞小锁设好啦', 'success');
        return;
      }
    }
    const res = bridge.getSecrets(code);
    if (res.ok) {
      setUnlockedPin(code);
      setSecrets(res.secrets ?? []);
      setPinError('');
      setPinInput('');
    } else {
      setPinError(res.error || '口令不太对哦，再试一次吧');
      setPinInput('');
    }
  };

  const handleDigit = (d: string) => {
    if (pinInput.length >= 4) return;
    cozyAudio.playTap();
    const next = pinInput + d;
    setPinInput(next);
    setPinError('');
    if (next.length === 4) {
      window.setTimeout(() => tryUnlock(next), 90);
    }
  };

  const handleSealSecret = (e: React.FormEvent) => {
    e.preventDefault();
    if (!unlockedPin || !secretDraft.trim()) return;
    const res = bridge.saveSecret(secretDraft.trim(), unlockedPin);
    if (res.ok && res.secret) {
      setSecrets((prev) => [res.secret!, ...prev]);
      setSecretDraft('');
      if (typeof res.secretCount === 'number') {
        onSecretCountChange(res.secretCount);
      }
      onToast('已悄悄收进树洞里', 'success');
    } else {
      onToast(res.error || '封存失败', 'warn');
    }
  };

  const handleUpdatePin = (e: React.FormEvent) => {
    e.preventDefault();
    const res = bridge.updateSecretPin(oldPin.trim(), newPin.trim());
    if (res.ok) {
      if (unlockedPin) setUnlockedPin(newPin.trim());
      setOldPin('');
      setNewPin('');
      setShowChangePin(false);
      onToast('树洞口令已更新', 'success');
    } else {
      onToast(res.error || '修改口令失败', 'warn');
    }
  };

  return (
    <div className="animate-fade-in absolute inset-0 z-30 flex flex-col bg-[#3E261C]/28 backdrop-blur-sm">
      <div className={`cream-paper relative flex h-full w-full flex-col overflow-hidden ${topPad}`}>
        {/* Scrapbook Header + Relationship Sprout/Tree Illustration */}
        <div className="flex shrink-0 items-center justify-between gap-2 px-4 pb-3">
          <div className="min-w-0">
            <h2 className="font-hand truncate text-[20px] font-bold tracking-tight text-[#3E261C]">
              {snapshot.persona.name}写给你的手账
            </h2>
            <p className="mt-0.5 font-hand text-[13px] text-[#7B5443]">
              我们在一起的第 {snapshot.room.companionDays} 天
            </p>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <RelationshipTreeIllustration stage={tier.stage} title={tier.title} />
            <button
              type="button"
              onClick={onClose}
              aria-label="关闭手账"
              className="flex h-9 w-9 items-center justify-center rounded-full border border-[#EADACA] bg-white/90 text-[#5D3C2E] transition hover:bg-white active:scale-90"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* 4 Content Tabs Only: 她的日常 / 她记得的 / 她惦记的 / 悄悄话 */}
        <div className="grid shrink-0 grid-cols-4 gap-1.5 border-b border-[#EADACA] px-4 pb-3">
          {HUB_TABS.map((t) => {
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => {
                  cozyAudio.playTap();
                  setTab(t.id);
                }}
                className={`relative inline-flex items-center justify-center gap-1 rounded-full border px-2 py-2 text-[12px] font-semibold transition ${
                  active
                    ? 'border-[#F6A94B] bg-[#FFF4E4] text-[#3E261C] shadow-sm'
                    : 'border-[#EFE0CE] bg-white/88 text-[#5D3C2E] hover:border-[#DEC5AC]'
                }`}
              >
                {t.icon}
                <span className="truncate">{t.label}</span>
                {t.id === 'loops' && activeLoopsCount > 0 && (
                  <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[#ED8D2B] px-1 text-[11px] font-bold text-white shadow-sm">
                    {activeLoopsCount}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* Tab Panels */}
        <div className="hide-scrollbar flex-1 overflow-y-auto px-4 pb-[max(env(safe-area-inset-bottom),24px)] pt-4">
          {/* 1. 她的日常 (JOURNAL) */}
          {tab === 'journal' && (
            <div className="space-y-4">
              {/* Handwritten Mood Note Card with Washi Tape */}
              <div className="journal-lined-paper relative rounded-2xl border border-[#EAD8C3] p-4 pt-5 shadow-[0_6px_18px_rgba(62,38,28,0.05)]">
                <span
                  aria-hidden="true"
                  className="washi-tape pointer-events-none absolute -top-2.5 left-1/2 h-5 w-24 -translate-x-1/2 -rotate-1 rounded-sm"
                />
                <div className="flex items-center justify-between">
                  <span className="font-hand text-[15px] font-bold text-[#3E261C]">
                    今日小屋心情：{moodMeta.label}
                  </span>
                  <span className="rounded-full border border-[#EAD8C3] bg-[#FFF8EE] px-2.5 py-0.5 text-[11.5px] font-medium text-[#7B5443]">
                    {snapshot.affect.hunger >= 60 ? '肚子饱饱的' : '有点想吃松饼'}
                  </span>
                </div>
                <p className="mt-1.5 font-hand text-[14px] leading-relaxed text-[#5D3C2E]">
                  只要{snapshot.persona.userNickname || '你'}有空推门回来看看我，这一整天就都是暖洋洋的。
                </p>
              </div>

              {/* Autonomous Day Timeline */}
              <div className="relative space-y-3.5 pl-5 before:absolute before:bottom-3 before:left-[7px] before:top-3 before:w-[2px] before:border-l-2 before:border-dashed before:border-[#E2CCB2]">
                {snapshot.journal.map((j) => (
                  <div
                    key={j.id}
                    className="relative rounded-2xl border border-[#EADACA] bg-[#FFFDF9] p-3.5 shadow-[0_4px_14px_rgba(62,38,28,0.04)]"
                  >
                    <span className="absolute -left-[19px] top-4 h-3 w-3 rounded-full border-2 border-[#FFF8F0] bg-[#F6A94B] shadow-sm" />
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-hand text-[15.5px] font-bold text-[#3E261C]">
                        {j.activity}
                      </span>
                      <div className="flex items-center gap-1.5">
                        <span className="rounded-full border border-[#EFE0CE] bg-[#FFF6EA] px-2.5 py-0.5 text-[11px] font-medium text-[#6B4B3A]">
                          {j.moodLabel}
                        </span>
                        <span className="text-[11px] text-[#8C654D]">{j.timeLabel}</span>
                      </div>
                    </div>
                    <p className="mt-1.5 font-hand text-[14.5px] leading-[1.7] text-[#4A2F23]">
                      {j.note}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 2. 她记得的 (FIRST-PERSON SCRAPBOOK MEMORIES) */}
          {tab === 'memory' && (
            <div className="space-y-4">
              {/* Pinned Handwritten Card: "麻薯记在第一页的话" */}
              <div className="journal-lined-paper relative rounded-[22px] border border-[#E8D3B9] p-4 pt-5 shadow-[0_8px_22px_rgba(120,76,36,0.07)]">
                <span
                  aria-hidden="true"
                  className="washi-tape pointer-events-none absolute -top-2.5 left-8 h-5 w-24 -rotate-2 rounded-sm"
                />
                {/* Hand-drawn corner heart sticker */}
                <svg
                  viewBox="0 0 36 36"
                  aria-hidden="true"
                  className="pointer-events-none absolute right-3.5 top-3 h-6 w-6 rotate-12"
                  fill="none"
                >
                  <path
                    d="M18 29C18 29 6 21.5 6 13.5C6 9.5 9.2 7 12.6 7C15 7 17 8.4 18 10.4C19 8.4 21 7 23.4 7C26.8 7 30 9.5 30 13.5C30 21.5 18 29 18 29Z"
                    fill="#FFBAC9"
                    stroke="#8C5343"
                    strokeWidth="2"
                  />
                </svg>

                <div className="font-hand text-[16px] font-bold text-[#3E261C]">
                  关于{snapshot.persona.userNickname || '你'}，我一直记在心上的事
                </div>

                {snapshot.coreMemory?.triples && snapshot.coreMemory.triples.length > 0 ? (
                  <ul className="mt-2.5 space-y-2">
                    {snapshot.coreMemory.triples.map((t) => {
                      const line = toFirstPersonCoreTriple(t.label, t.value);
                      return (
                        <li
                          key={`${t.key}-${t.label}`}
                          className="flex items-center justify-between gap-2 font-hand text-[14.5px] leading-[1.65] text-[#4A2F23]"
                        >
                          <div className="flex items-start gap-2">
                            <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-[#ED8D2B]" />
                            <span>{line}</span>
                          </div>
                          <ScrapbookMiniSticker text={line} />
                        </li>
                      );
                    })}
                  </ul>
                ) : (
                  <p className="mt-2 font-hand text-[14px] leading-relaxed text-[#7B5443]">
                    多和我聊聊天吧，你爱喝什么、怕什么、喜欢怎样的天气，我都会一笔一划记在这里～
                  </p>
                )}
              </div>

              {/* Shared Photo Polaroid Strip (if user shared photos in chat) */}
              {photoMessages.length > 0 && (
                <div className="rounded-2xl border border-[#EADACA] bg-[#FFFDF9] p-3.5 shadow-sm">
                  <div className="mb-2 flex items-center gap-1.5 font-hand text-[14.5px] font-bold text-[#3E261C]">
                    <Image className="h-4 w-4 text-[#D67518]" />
                    <span>你拍给我看的风景</span>
                  </div>
                  <div className="hide-scrollbar flex gap-3 overflow-x-auto pb-1">
                    {photoMessages.map((pm) => (
                      <div
                        key={pm.id}
                        className="flex w-40 shrink-0 flex-col rounded-xl border border-[#EADACA] bg-white p-2 shadow-sm"
                      >
                        <img
                          src={pm.imageUrl!}
                          alt={pm.content}
                          className="h-24 w-full rounded-lg object-cover"
                        />
                        <p className="mt-1.5 line-clamp-1 font-hand text-[13px] text-[#3E261C]">
                          {pm.content}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Search + Write Note */}
              <div className="flex items-center gap-2">
                <div className="flex min-w-0 flex-1 items-center rounded-full border border-[#EADACA] bg-[#FFFDF9] px-3.5 py-2 shadow-sm focus-within:border-[#F6A94B]">
                  <Search className="h-4 w-4 shrink-0 text-[#8C654D]/60" />
                  <input
                    type="text"
                    value={memQuery}
                    onChange={(e) => setMemQuery(e.target.value)}
                    placeholder="翻翻手账里记下的小事…"
                    className="ml-2 min-w-0 flex-1 bg-transparent text-[13px] text-[#3E261C] placeholder:text-[#7B5443]/50 focus:outline-none"
                  />
                  {memQuery && (
                    <button
                      type="button"
                      onClick={() => setMemQuery('')}
                      aria-label="清空搜索"
                      className="text-[#7B5443]/60 hover:text-[#3E261C]"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => setShowAddMem((v) => !v)}
                  className="inline-flex h-9 shrink-0 items-center gap-1 rounded-full bg-gradient-to-r from-[#F6A94B] to-[#ED8D2B] px-3.5 text-[12px] font-semibold text-white shadow-sm active:scale-95"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>添一笔</span>
                </button>
              </div>

              {/* Manual Add Note Card */}
              {showAddMem && (
                <div className="animate-bubble-in space-y-2.5 rounded-2xl border border-[#F0D2A8] bg-[#FFF9F0] p-3.5">
                  <div className="flex gap-1.5">
                    {[
                      { id: 'semantic' as const, label: '你的喜好' },
                      { id: 'episodic' as const, label: '一起经历' },
                      { id: 'milestone' as const, label: '纪念拍立得' },
                    ].map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setNewMemType(opt.id)}
                        className={`rounded-full px-3 py-1 text-[11.5px] font-semibold transition ${
                          newMemType === opt.id
                            ? 'bg-[#ED8D2B] text-white shadow-sm'
                            : 'border border-[#EADACA] bg-white text-[#5D3C2E]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={newMemText}
                      onChange={(e) => setNewMemText(e.target.value)}
                      placeholder="例如：周末喜欢去安静的书店喝热拿铁"
                      className="min-w-0 flex-1 rounded-xl border border-[#EADACA] bg-white px-3 py-2 text-[13px] text-[#3E261C] focus:border-[#F6A94B] focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        if (!newMemText.trim()) return;
                        onAddMemory(newMemType, newMemText.trim());
                        setNewMemText('');
                        setShowAddMem(false);
                      }}
                      className="rounded-xl bg-[#4A2F23] px-3.5 text-[12.5px] font-semibold text-[#FFFDF9] active:scale-95"
                    >
                      写下
                    </button>
                  </div>
                </div>
              )}

              {/* Warm Category Filter Pills */}
              <div className="hide-scrollbar flex gap-1.5 overflow-x-auto pb-0.5">
                {[
                  { id: 'all' as const, label: '全部手账' },
                  { id: 'milestone' as const, label: '纪念拍立得' },
                  { id: 'semantic' as const, label: '你的小习惯' },
                  { id: 'episodic' as const, label: '共同回忆' },
                ].map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setMemFilter(f.id)}
                    className={`shrink-0 rounded-full border px-3 py-1 text-[11.5px] font-medium transition ${
                      memFilter === f.id
                        ? 'border-[#F6A94B] bg-[#FFF4E4] font-semibold text-[#3E261C]'
                        : 'border-[#EADACA] bg-white/85 text-[#6B4B3A]'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>

              {/* Vertical First-Person Memory Timeline (Milestones as Polaroid Cards, Zero Trash Icons!) */}
              {displayedMemories.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-[#E2D0BC] bg-white/60 py-10 text-center font-hand text-[14px] text-[#7B5443]">
                  这一页还空着呢，等你和我多说说话就写满啦～
                </div>
              ) : (
                <div className="relative space-y-4 pl-5 before:absolute before:bottom-4 before:left-[7px] before:top-4 before:w-[2px] before:border-l-2 before:border-dashed before:border-[#E2CCB2]">
                  {displayedMemories.map((m, idx) => {
                    const narrative = toFirstPersonMemoryText(
                      m.content,
                      m.supersedesContent,
                      snapshot.persona.userNickname,
                    );
                    const isMilestone = m.type === 'milestone';

                    if (isMilestone) {
                      return (
                        <div
                          key={m.id}
                          onPointerDown={() => startCardLongPress(m)}
                          onPointerUp={cancelCardLongPress}
                          onPointerLeave={cancelCardLongPress}
                          onPointerCancel={cancelCardLongPress}
                          onContextMenu={(e) => {
                            e.preventDefault();
                            setActionMenuMem(m);
                          }}
                          className={`relative mx-1 rounded-[18px] border border-[#E6D3BC] bg-[#FFFDF9] p-3 pb-4 shadow-[0_10px_26px_rgba(62,38,28,0.09)] transition active:scale-[0.99] ${
                            idx % 2 === 0 ? '-rotate-[0.7deg]' : 'rotate-[0.7deg]'
                          }`}
                        >
                          <span className="absolute -left-[24px] top-6 h-3.5 w-3.5 rounded-full border-2 border-[#FFF8F0] bg-rose-400 shadow-sm" />
                          {/* Washi Tape across Top of Polaroid */}
                          <span
                            aria-hidden="true"
                            className="washi-tape-pink pointer-events-none absolute -top-2.5 left-1/2 h-5 w-24 -translate-x-1/2 rotate-2 rounded-sm"
                          />

                          {/* Polaroid Mini Photo Window */}
                          <div className="relative flex h-32 w-full items-center justify-center overflow-hidden rounded-xl border border-[#EFE3D4] bg-[#F8E9D6]">
                            <img
                              src={mediaUrl(`bg_${snapshot.room.theme}.jpg`)}
                              alt=""
                              draggable={false}
                              className="absolute inset-0 h-full w-full object-cover opacity-85"
                            />
                            <div className="absolute inset-0 bg-gradient-to-t from-[#3E261C]/30 via-transparent to-white/15" />
                            <img
                              src={getMochiSprite('happy', snapshot.room.outfit)}
                              alt={snapshot.persona.name}
                              draggable={false}
                              className="sprite-shadow relative z-10 h-28 w-28 translate-y-2 object-contain"
                            />
                            <span className="absolute bottom-2 right-2.5 rounded-full bg-[#FFF8F0]/90 px-2.5 py-0.5 font-hand text-[11.5px] font-semibold text-[#5D3C2E] shadow-sm">
                              {formatShortDate(m.createdAt)} · 纪念时刻
                            </span>
                          </div>

                          {/* Handwritten Polaroid Caption */}
                          <p className="mt-3 px-1 font-hand text-[15px] leading-[1.68] text-[#3E261C]">
                            {narrative}
                          </p>
                        </div>
                      );
                    }

                    return (
                      <div
                        key={m.id}
                        onPointerDown={() => startCardLongPress(m)}
                        onPointerUp={cancelCardLongPress}
                        onPointerLeave={cancelCardLongPress}
                        onPointerCancel={cancelCardLongPress}
                        onContextMenu={(e) => {
                          e.preventDefault();
                          setActionMenuMem(m);
                        }}
                        className="journal-lined-paper relative rounded-2xl border border-[#EADACA] p-3.5 shadow-[0_4px_14px_rgba(62,38,28,0.04)] transition active:scale-[0.99]"
                      >
                        <span className="absolute -left-[19px] top-4 h-3 w-3 rounded-full border-2 border-[#FFF8F0] bg-[#F6A94B] shadow-sm" />

                        {devMode && m.topicKey && (
                          <div className="mb-1 font-mono text-[11px] text-[#7B5443]/60">
                            #{m.topicKey}
                          </div>
                        )}

                        <div className="flex items-start justify-between gap-2.5">
                          <p className="font-hand text-[15px] leading-[1.72] text-[#3E261C]">
                            {narrative}
                          </p>
                          <ScrapbookMiniSticker text={narrative} />
                        </div>

                        <div className="mt-2 flex items-center justify-between text-[11px] text-[#8C654D]">
                          <span>
                            {m.supersedesContent ? '新变化我记好啦' : m.type === 'semantic' ? '你的小习惯' : '我们的回忆'}
                          </span>
                          <span>{formatRelativeTime(m.createdAt)}</span>
                        </div>
                      </div>
                    );
                  })}

                  <p className="pt-1 text-center text-[11px] text-[#8C654D]/75">
                    长按手账卡片可以修改或轻轻擦掉
                  </p>
                </div>
              )}
            </div>
          )}

          {/* 3. 她惦记的 (STICKY-NOTE WALL · 便签墙, Zero Percentages!) */}
          {tab === 'loops' && (
            <div className="space-y-3.5">
              <div className="px-1">
                <p className="font-hand text-[15px] text-[#5D3C2E]">
                  你随口提过的小约定和小烦恼，我都贴在便签墙上惦记着呢～
                </p>
              </div>

              {sortedLoops.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-[#E2D0BC] bg-white/60 py-12 text-center font-hand text-[14.5px] text-[#7B5443]">
                  最近顺顺当当的，便签墙上还没有挂心的小事～
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-3 pt-1">
                  {sortedLoops.map((loop, idx) => {
                    const resolved = loop.status === 'resolved';
                    const noteStyle =
                      loop.category === 'promise'
                        ? 'bg-[#FFF6DA] border-[#EED9A4]'
                        : loop.category === 'vent'
                          ? 'bg-[#FFECEF] border-[#F2C8D0]'
                          : 'bg-[#EEF6EC] border-[#CBE0C6]';
                    const tapeClass = idx % 2 === 0 ? 'washi-tape' : 'washi-tape-pink';
                    const tiltClass = idx % 2 === 0 ? '-rotate-[1.2deg]' : 'rotate-[1.1deg]';
                    const categoryLabel =
                      loop.category === 'promise'
                        ? '我们的小约定'
                        : loop.category === 'vent'
                          ? '听你说的心事'
                          : '替你记挂着';

                    return (
                      <div
                        key={loop.id}
                        className={`relative flex flex-col justify-between rounded-[18px] border p-3.5 pt-5 shadow-[0_8px_18px_rgba(62,38,28,0.06)] transition ${noteStyle} ${tiltClass} ${
                          resolved ? 'opacity-65' : ''
                        }`}
                      >
                        <span
                          aria-hidden="true"
                          className={`${tapeClass} pointer-events-none absolute -top-2 left-1/2 h-4 w-16 -translate-x-1/2 rounded-sm`}
                        />

                        <div>
                          <div className="flex items-center justify-between gap-1">
                            <span className="text-[11px] font-semibold text-[#6B4B3A]">
                              {categoryLabel}
                            </span>
                            {resolved && (
                              <span className="rounded-full bg-white/80 px-2 py-0.5 text-[11px] font-semibold text-emerald-700">
                                已办妥
                              </span>
                            )}
                          </div>
                          <p
                            className={`mt-2 font-hand text-[14px] leading-[1.62] text-[#3E261C] ${
                              resolved ? 'line-through opacity-75' : ''
                            }`}
                          >
                            {toFirstPersonLoopText(loop.content, loop.category)}
                          </p>
                        </div>

                        <div className="mt-3 pt-1">
                          <div className="text-[11px] text-[#7B5443]/75">
                            {formatRelativeTime(loop.createdAt)}
                          </div>
                          {!resolved && (
                            <div className="mt-2 flex flex-wrap gap-1.5">
                              <button
                                type="button"
                                onClick={() => onResumeLoop(loop)}
                                className="inline-flex flex-1 items-center justify-center gap-1 rounded-full border border-[#E6CDA8] bg-white/90 px-2 py-1 text-[11px] font-semibold text-[#4A2F23] shadow-sm transition hover:bg-white active:scale-95"
                              >
                                <MessageSquarePlus className="h-3 w-3 text-[#D67518]" />
                                <span>聊聊</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => onResolveLoop(loop.id)}
                                className="inline-flex items-center justify-center gap-0.5 rounded-full border border-emerald-200 bg-white/90 px-2 py-1 text-[11px] font-semibold text-emerald-700 shadow-sm transition hover:bg-white active:scale-95"
                              >
                                <CheckCircle2 className="h-3 w-3" />
                                <span>办妥</span>
                              </button>
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* 4. 悄悄话 (SECRET TREEHOLE VAULT) */}
          {tab === 'vault' && (
            <div className="space-y-4">
              {!unlockedPin ? (
                <div className="flex flex-col items-center rounded-[26px] border border-[#EADACA] bg-[#FFFDF9] px-6 py-7 text-center shadow-[0_6px_24px_rgba(40,22,12,0.05)]">
                  <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-[#F0D5B8] bg-[#FFF4E4] text-[#D67518] shadow-sm">
                    <Lock className="h-5 w-5" />
                  </div>
                  <h3 className="mt-3 font-round text-[17px] font-bold text-[#3E261C]">
                    {isFirstTimePin ? '给树洞设一把 4 位数字小锁' : '输入 4 位口令打开树洞'}
                  </h3>
                  <p className="mt-1 font-hand text-[13.5px] text-[#7B5443]">
                    写在这里的悄悄话，只属于我们两个人
                  </p>

                  <div className="mt-5 flex gap-3.5">
                    {[0, 1, 2, 3].map((i) => (
                      <span
                        key={i}
                        className={`h-3.5 w-3.5 rounded-full border-2 transition-all ${
                          pinInput.length > i
                            ? 'scale-110 border-[#ED8D2B] bg-[#ED8D2B]'
                            : 'border-[#D8C7B6] bg-transparent'
                        }`}
                      />
                    ))}
                  </div>
                  {pinError && <p className="mt-2.5 text-[12px] font-medium text-rose-600">{pinError}</p>}

                  <div className="mt-5 grid w-full max-w-[232px] grid-cols-3 gap-2.5">
                    {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => (
                      <button
                        key={d}
                        type="button"
                        onClick={() => handleDigit(d)}
                        className="flex h-12 items-center justify-center rounded-2xl border border-[#EADACA] bg-[#FFF8F0] text-[17px] font-semibold text-[#3E261C] shadow-sm transition hover:bg-[#FFF2E2] active:scale-90"
                      >
                        {d}
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={() => setPinInput('')}
                      className="flex h-12 items-center justify-center rounded-2xl text-[12px] font-medium text-[#7B5443] hover:text-[#3E261C]"
                    >
                      清空
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDigit('0')}
                      className="flex h-12 items-center justify-center rounded-2xl border border-[#EADACA] bg-[#FFF8F0] text-[17px] font-semibold text-[#3E261C] shadow-sm transition hover:bg-[#FFF2E2] active:scale-90"
                    >
                      0
                    </button>
                    <button
                      type="button"
                      onClick={() => setPinInput((p) => p.slice(0, -1))}
                      aria-label="退格"
                      className="flex h-12 items-center justify-center rounded-2xl text-[#5D3C2E] transition hover:bg-[#FFF2E2] active:scale-90"
                    >
                      <Delete className="h-[18px] w-[18px]" />
                    </button>
                  </div>

                  {!isFirstTimePin && (
                    <button
                      type="button"
                      onClick={() => setShowChangePin((v) => !v)}
                      className="mt-4 inline-flex items-center gap-1 text-[12px] font-medium text-[#5D3C2E] underline-offset-4 hover:underline"
                    >
                      <KeyRound className="h-3.5 w-3.5" />
                      修改树洞口令
                    </button>
                  )}

                  {showChangePin && (
                    <form onSubmit={handleUpdatePin} className="mt-3 w-full max-w-[240px] space-y-2 text-left">
                      <input
                        type="password"
                        maxLength={4}
                        value={oldPin}
                        onChange={(e) => setOldPin(e.target.value.replace(/\D/g, ''))}
                        placeholder="当前 4 位口令"
                        className="w-full rounded-xl border border-[#EADACA] bg-[#FFF8F0] px-3 py-2 text-[12.5px] text-[#3E261C] focus:border-[#F6A94B] focus:outline-none"
                      />
                      <input
                        type="password"
                        maxLength={4}
                        value={newPin}
                        onChange={(e) => setNewPin(e.target.value.replace(/\D/g, ''))}
                        placeholder="新 4 位口令"
                        className="w-full rounded-xl border border-[#EADACA] bg-[#FFF8F0] px-3 py-2 text-[12.5px] text-[#3E261C] focus:border-[#F6A94B] focus:outline-none"
                      />
                      <button
                        type="submit"
                        className="w-full rounded-xl bg-[#4A2F23] py-2 text-[12px] font-semibold text-[#FFFDF9]"
                      >
                        保存新口令
                      </button>
                    </form>
                  )}
                </div>
              ) : (
                <div className="space-y-3.5">
                  <div className="flex items-start justify-between gap-2 rounded-2xl border border-[#EFE0CE] bg-[#FFFDF9] p-3.5 text-[#5D3C2E]">
                    <div className="flex items-start gap-2">
                      <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#ED8D2B]" />
                      <div className="text-[12.5px] leading-snug">
                        <div className="font-semibold text-[#3E261C]">只属于我们两个人的小树洞</div>
                        <p className="mt-0.5 font-hand text-[13.5px] text-[#7B5443]">
                          写在这里的话我会替你悄悄锁好，平时聊天也绝不往外提半个字。
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setUnlockedPin(null);
                        setSecrets([]);
                      }}
                      className="inline-flex shrink-0 items-center gap-1 rounded-full border border-[#EAD8C5] bg-white px-3 py-1 text-[11.5px] font-semibold text-[#5D3C2E] shadow-sm active:scale-95"
                    >
                      <Unlock className="h-3 w-3" />
                      锁上
                    </button>
                  </div>

                  <form
                    onSubmit={handleSealSecret}
                    className="rounded-2xl border border-[#EADACA] bg-[#FFFDF9] p-3.5 shadow-sm"
                  >
                    <textarea
                      rows={2}
                      value={secretDraft}
                      onChange={(e) => setSecretDraft(e.target.value)}
                      placeholder={`写一句只给${snapshot.persona.name}听的悄悄话…`}
                      className="w-full resize-none bg-transparent font-hand text-[15px] leading-relaxed text-[#3E261C] placeholder:text-[#7B5443]/50 focus:outline-none"
                    />
                    <div className="mt-2 flex items-center justify-between border-t border-[#F0E4D4] pt-2.5">
                      {devMode ? (
                        <button
                          type="button"
                          onClick={() => onOpenRagAudit(secrets[0]?.content.slice(0, 6) || '深夜')}
                          className="inline-flex items-center gap-1 text-[11.5px] font-medium text-[#7B5443] hover:underline"
                        >
                          验证检索隔离
                          <ArrowRight className="h-3 w-3" />
                        </button>
                      ) : (
                        <span className="font-hand text-[12.5px] text-[#7B5443]">她会安静听你说完</span>
                      )}
                      <button
                        type="submit"
                        disabled={!secretDraft.trim()}
                        className="inline-flex items-center gap-1 rounded-full bg-gradient-to-r from-[#F6A94B] to-[#ED8D2B] px-4 py-1.5 text-[12.5px] font-semibold text-white shadow-sm transition hover:brightness-105 disabled:opacity-40"
                      >
                        <Send className="h-3 w-3" />
                        藏进树洞
                      </button>
                    </div>
                  </form>

                  {secrets.map((s) => (
                    <div
                      key={s.id}
                      className="journal-lined-paper rounded-2xl border border-[#EADACA] p-3.5 shadow-sm"
                    >
                      <div className="flex items-center justify-between text-[11px] text-[#8C654D]">
                        <span className="font-semibold text-[#B86314]">悄悄话封存</span>
                        <span>{formatRelativeTime(s.createdAt)}</span>
                      </div>
                      <p className="mt-1.5 font-hand text-[14.5px] leading-relaxed text-[#3E261C]">
                        {s.content}
                      </p>
                      <div className="mt-2.5 rounded-xl border border-[#F0DFC8] bg-[#FFF8EE] px-3 py-2 font-hand text-[14px] leading-relaxed text-[#5D3C2E]">
                        <span className="font-bold text-[#B86314]">{snapshot.persona.name}轻声回你：</span>
                        {s.reply}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Long-Press Memory Context Popover (Edit / Erase, Hidden Out of Everyday Cards) */}
        {actionMenuMem && (
          <div
            onClick={() => setActionMenuMem(null)}
            className="animate-fade-in absolute inset-0 z-40 flex items-end justify-center bg-[#3E261C]/28 p-4 backdrop-blur-[2px]"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="animate-sheet-up w-full max-w-[350px] space-y-2 rounded-[24px] border border-white/95 bg-[#FFF8F0] p-4 shadow-[0_18px_46px_rgba(44,24,12,0.22)]"
            >
              <p className="line-clamp-2 px-1 font-hand text-[14px] text-[#7B5443]">
                「{toFirstPersonMemoryText(actionMenuMem.content, actionMenuMem.supersedesContent, snapshot.persona.userNickname)}」
              </p>
              <button
                type="button"
                onClick={() => {
                  setEditingMem(actionMenuMem);
                  setEditingText(actionMenuMem.content);
                  setActionMenuMem(null);
                }}
                className="flex w-full items-center gap-2.5 rounded-2xl border border-[#EADACA] bg-white px-4 py-3 text-[14px] font-semibold text-[#3E261C] transition hover:bg-[#FFFDF9] active:scale-[0.99]"
              >
                <Pencil className="h-4 w-4 text-[#D67518]" />
                <span>修改这句记录</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  onDeleteMemory(actionMenuMem.id);
                  setActionMenuMem(null);
                }}
                className="flex w-full items-center gap-2.5 rounded-2xl border border-rose-200 bg-rose-50/80 px-4 py-3 text-[14px] font-semibold text-rose-700 transition hover:bg-rose-50 active:scale-[0.99]"
              >
                <Trash2 className="h-4 w-4" />
                <span>从手账里轻轻擦掉</span>
              </button>
              <button
                type="button"
                onClick={() => setActionMenuMem(null)}
                className="w-full rounded-2xl py-2.5 text-[13px] font-medium text-[#7B5443]"
              >
                取消
              </button>
            </div>
          </div>
        )}

        {/* Inline Edit Memory Sheet */}
        {editingMem && (
          <div
            onClick={() => setEditingMem(null)}
            className="animate-fade-in absolute inset-0 z-40 flex items-center justify-center bg-[#3E261C]/30 p-4 backdrop-blur-[2px]"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="animate-bubble-in w-full max-w-[350px] space-y-3 rounded-[24px] border border-white/95 bg-[#FFF8F0] p-4 shadow-[0_18px_46px_rgba(44,24,12,0.22)]"
            >
              <div className="font-round text-[15.5px] font-bold text-[#3E261C]">
                修改手账记录
              </div>
              <textarea
                rows={3}
                value={editingText}
                onChange={(e) => setEditingText(e.target.value)}
                className="w-full resize-none rounded-2xl border border-[#EADACA] bg-white p-3 font-hand text-[14.5px] leading-relaxed text-[#3E261C] focus:border-[#F6A94B] focus:outline-none"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setEditingMem(null)}
                  className="rounded-full border border-[#EADACA] bg-white px-4 py-1.5 text-[12.5px] font-medium text-[#7B5443]"
                >
                  取消
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const clean = editingText.trim();
                    if (clean) {
                      onEditMemory?.(editingMem.id, clean);
                    }
                    setEditingMem(null);
                  }}
                  className="rounded-full bg-gradient-to-r from-[#F6A94B] to-[#ED8D2B] px-4 py-1.5 text-[12.5px] font-semibold text-white shadow-sm"
                >
                  保存修改
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
