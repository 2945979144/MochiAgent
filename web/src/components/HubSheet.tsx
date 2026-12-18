import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  BatteryFull,
  Bell,
  BookHeart,
  BookOpen,
  Calendar,
  CalendarHeart,
  Camera,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Compass,
  Cpu,
  Delete,
  ExternalLink,
  FileText,
  GitBranch,
  Headphones,
  Heart,
  Image,
  KeyRound,
  Lock,
  MessageCircle,
  MessageSquarePlus,
  Music,
  Phone,
  PictureInPicture2,
  Plus,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  Signal,
  Sparkles,
  Trash2,
  Unlock,
  UserRound,
  Wifi,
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
} from '../utils';

export type HubTab = 'persona' | 'loops' | 'memory' | 'journal' | 'vault' | 'overlay';

interface HubSheetProps {
  open: boolean;
  initialTab?: HubTab;
  snapshot: AppSnapshotDto;
  onClose: () => void;
  onSavePersona: (persona: PersonaDto) => void;
  onResumeLoop: (loop: MemoryDto) => void;
  onResolveLoop: (loopId: string) => void;
  onAddMemory: (memoryType: 'semantic' | 'episodic' | 'milestone', content: string) => void;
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
  { id: 'persona', label: '人设', icon: <UserRound className="h-3 w-3" /> },
  { id: 'loops', label: '关心', icon: <Bell className="h-3 w-3" /> },
  { id: 'memory', label: '记忆', icon: <BookOpen className="h-3 w-3" /> },
  { id: 'journal', label: '日常', icon: <CalendarHeart className="h-3 w-3" /> },
  { id: 'vault', label: '树洞', icon: <Lock className="h-3 w-3" /> },
  { id: 'overlay', label: '桌宠', icon: <PictureInPicture2 className="h-3 w-3" /> },
];

type MemoryFilter = 'all' | 'semantic' | 'episodic' | 'milestone' | 'superseded';

const LOOP_GROUPS: { key: string; title: string; badge: string; empty: string }[] = [
  {
    key: 'promise',
    title: '记下的小约定',
    badge: 'bg-amber-50 text-amber-800 border-amber-200/80',
    empty: '还没有未完成的小约定',
  },
  {
    key: 'vent',
    title: '倾听过的心事',
    badge: 'bg-rose-50 text-rose-700 border-rose-200/80',
    empty: '最近心情顺顺的，暂无烦恼记录',
  },
  {
    key: 'issue',
    title: '待跟进的事项',
    badge: 'bg-sky-50 text-sky-800 border-sky-200/80',
    empty: '所有待办小事都已经妥善闭环啦',
  },
];

const PREVIEW_SPEECH_LINES = [
  '偷偷看你刷手机好久啦～',
  '点我就可以在任何 App 上层聊天哦',
  '要不要拖我去屏幕边缘躲起来？',
];

const MOCK_HOME_APPS: {
  name: string;
  gradient: string;
  iconColor?: string;
  icon: React.ReactNode;
}[] = [
  {
    name: '微信',
    gradient: 'from-[#34D399] to-[#059669]',
    icon: <MessageCircle className="h-[17px] w-[17px] fill-white/20" />,
  },
  {
    name: '小红书',
    gradient: 'from-[#FB7185] to-[#E11D48]',
    icon: <BookHeart className="h-[17px] w-[17px]" />,
  },
  {
    name: '音乐',
    gradient: 'from-[#F43F5E] to-[#FB923C]',
    icon: <Music className="h-[17px] w-[17px]" />,
  },
  {
    name: '相册',
    gradient: 'from-[#38BDF8] via-[#818CF8] to-[#F472B6]',
    icon: <Image className="h-[17px] w-[17px]" />,
  },
  {
    name: '日历',
    gradient: 'from-[#FFFFFF] to-[#EAECEF]',
    iconColor: 'text-rose-500',
    icon: <Calendar className="h-[17px] w-[17px]" />,
  },
  {
    name: '备忘录',
    gradient: 'from-[#FBBF24] to-[#D97706]',
    icon: <FileText className="h-[17px] w-[17px]" />,
  },
  {
    name: '播客',
    gradient: 'from-[#A855F7] to-[#6D28D9]',
    icon: <Headphones className="h-[17px] w-[17px]" />,
  },
  {
    name: 'Mochi',
    gradient: 'from-[#F6AD55] via-[#ED8936] to-[#C05621]',
    icon: <Heart className="h-[17px] w-[17px] fill-white/90" />,
  },
];

const MOCK_DOCK_ICONS: { gradient: string; icon: React.ReactNode; label: string }[] = [
  { gradient: 'from-[#4ADE80] to-[#16A34A]', icon: <Phone className="h-3.5 w-3.5 fill-white/20" />, label: '电话' },
  { gradient: 'from-[#38BDF8] to-[#2563EB]', icon: <Compass className="h-3.5 w-3.5" />, label: '浏览' },
  { gradient: 'from-[#34D399] to-[#0D9488]', icon: <MessageCircle className="h-3.5 w-3.5" />, label: '信息' },
  { gradient: 'from-[#94A3B8] to-[#475569]', icon: <Camera className="h-3.5 w-3.5" />, label: '相机' },
];

export const HubSheet: React.FC<HubSheetProps> = ({
  open,
  initialTab = 'persona',
  snapshot,
  onClose,
  onSavePersona,
  onResumeLoop,
  onResolveLoop,
  onAddMemory,
  onDeleteMemory,
  onToggleOverlay,
  onRequestOverlayPerm,
  onRequestNotifPerm,
  onRefreshPerms,
  onMinimizeToHome,
  onOpenRagAudit,
  onSecretCountChange,
  onToast,
}) => {
  const [tab, setTab] = useState<HubTab>(initialTab);

  // Persona state
  const [personaDraft, setPersonaDraft] = useState<PersonaDto>(snapshot.persona);
  const [policyExpanded, setPolicyExpanded] = useState(false);

  // Memory state
  const [memQuery, setMemQuery] = useState('');
  const [memFilter, setMemFilter] = useState<MemoryFilter>('all');
  const [searchResults, setSearchResults] = useState<MemoryDto[] | null>(null);
  const [showAddMem, setShowAddMem] = useState(false);
  const [newMemType, setNewMemType] = useState<'semantic' | 'episodic' | 'milestone'>('semantic');
  const [newMemText, setNewMemText] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Vault state
  const [pinInput, setPinInput] = useState('');
  const [pinError, setPinError] = useState('');
  const [unlockedPin, setUnlockedPin] = useState<string | null>(null);
  const [secrets, setSecrets] = useState<SecretDto[]>([]);
  const [secretDraft, setSecretDraft] = useState('');
  const [showChangePin, setShowChangePin] = useState(false);
  const [oldPin, setOldPin] = useState('');
  const [newPin, setNewPin] = useState('');

  // Mock desktop preview state
  const [mockMode, setMockMode] = useState<'left' | 'center' | 'right'>('right');
  const [petPos, setPetPos] = useState<{ x: number; y: number }>({ x: 242, y: 126 });
  const [isDraggingPet, setIsDraggingPet] = useState(false);
  const [previewBubbleIdx, setPreviewBubbleIdx] = useState<number | null>(null);
  const [previewBubbleSeq, setPreviewBubbleSeq] = useState(0);
  const [petTapBounce, setPetTapBounce] = useState(false);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{
    active: boolean;
    moved: boolean;
    startX: number;
    startY: number;
    offsetX: number;
    offsetY: number;
  }>({
    active: false,
    moved: false,
    startX: 0,
    startY: 0,
    offsetX: 0,
    offsetY: 0,
  });

  useEffect(() => {
    if (open) {
      setTab(initialTab);
      setPersonaDraft(snapshot.persona);
    }
  }, [open, initialTab]);

  useEffect(() => {
    setPersonaDraft(snapshot.persona);
  }, [snapshot.persona]);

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

  // Sync mock pet coordinates when mode or tab changes
  useEffect(() => {
    const w = stageRef.current?.clientWidth ?? 320;
    if (mockMode === 'left') setPetPos({ x: 0, y: 124 });
    else if (mockMode === 'right') setPetPos({ x: Math.max(0, w - 58), y: 124 });
    else setPetPos({ x: Math.round(w / 2 - 36), y: 132 });
  }, [mockMode, tab]);

  const activeLoopsCount = useMemo(
    () => snapshot.openLoops.filter((l) => l.status === 'active').length,
    [snapshot.openLoops],
  );

  const displayedMemories = useMemo(() => {
    const base = searchResults !== null ? searchResults : snapshot.memories;
    return base.filter((m) => {
      if (memFilter === 'all') return true;
      if (memFilter === 'superseded') return m.status === 'superseded';
      return m.type === memFilter && m.status !== 'superseded';
    });
  }, [searchResults, snapshot.memories, memFilter]);

  const photoMessages = useMemo(
    () => snapshot.messages.filter((m) => Boolean(m.imageUrl)).slice().reverse(),
    [snapshot.messages],
  );

  if (!open) return null;

  const topPad = snapshot.isNativeAndroid ? 'pt-[max(env(safe-area-inset-top),28px)]' : 'pt-4';
  const moodMeta = getMoodMeta(snapshot.affect.mood);
  const tier = getAffinityTier(snapshot.affect.affinity);

  // Vault PIN handlers
  const tryUnlock = (code: string) => {
    const res = bridge.getSecrets(code);
    if (res.ok) {
      setUnlockedPin(code);
      setSecrets(res.secrets ?? []);
      setPinError('');
      setPinInput('');
    } else {
      setPinError(res.error || '保护码不正确');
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
      onToast('已封存进悄悄话树洞（检索层硬隔离）', 'success');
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
      onToast('树洞保护码已更新', 'success');
    } else {
      onToast(res.error || '修改保护码失败', 'warn');
    }
  };

  // Mock desktop pointer drag + tap-to-speak
  const handlePetPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    dragRef.current = {
      active: true,
      moved: false,
      startX: e.clientX,
      startY: e.clientY,
      offsetX: e.clientX - rect.left,
      offsetY: e.clientY - rect.top,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePetPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current.active || !stageRef.current) return;
    const dist = Math.hypot(e.clientX - dragRef.current.startX, e.clientY - dragRef.current.startY);
    if (!dragRef.current.moved && dist < 5) return;

    if (!dragRef.current.moved) {
      dragRef.current.moved = true;
      setIsDraggingPet(true);
      setMockMode('center');
    }

    const stage = stageRef.current.getBoundingClientRect();
    const nx = Math.max(-12, Math.min(stage.width - 58, e.clientX - stage.left - dragRef.current.offsetX));
    const ny = Math.max(26, Math.min(stage.height - 90, e.clientY - stage.top - dragRef.current.offsetY));
    setPetPos({ x: nx, y: ny });
  };

  const handlePetPointerUp = () => {
    if (!dragRef.current.active) return;
    const wasMoved = dragRef.current.moved;
    dragRef.current.active = false;
    dragRef.current.moved = false;
    setIsDraggingPet(false);

    if (!wasMoved) {
      cozyAudio.playPat();
      setPreviewBubbleIdx((prev) => (prev === null ? 0 : (prev + 1) % PREVIEW_SPEECH_LINES.length));
      setPreviewBubbleSeq((s) => s + 1);
      setPetTapBounce(false);
      window.requestAnimationFrame(() => setPetTapBounce(true));
      window.setTimeout(() => setPetTapBounce(false), 540);
      return;
    }

    if (!stageRef.current) return;
    const w = stageRef.current.clientWidth;
    if (petPos.x < 36) {
      setMockMode('left');
      setPetPos((p) => ({ ...p, x: 0 }));
    } else if (petPos.x > w - 110) {
      setMockMode('right');
      setPetPos((p) => ({ ...p, x: Math.max(0, w - 58) }));
    } else {
      setMockMode('center');
    }
  };

  const stageWidth = stageRef.current?.clientWidth ?? 320;
  const clampedCenterBubbleLeft = Math.max(10, Math.min(stageWidth - 186, petPos.x - 52));

  return (
    <div className="animate-fade-in absolute inset-0 z-30 flex flex-col bg-[#1b100b]/50 backdrop-blur-sm">
      <div className={`flex h-full w-full flex-col overflow-hidden bg-[#FCF9F4] ${topPad}`}>
        {/* Editorial Header */}
        <div className="flex shrink-0 items-center justify-between px-4 pb-3">
          <div>
            <h2 className="text-[17.5px] font-semibold tracking-[-0.015em] text-[#2B1A12]">
              {snapshot.persona.name}的陪伴手账
            </h2>
            <p className="mt-0.5 text-[11px] text-[#7B5443]/80">
              相识于 {snapshot.room.metDate} · {snapshot.memories.length} 条长期记忆 · {snapshot.secretCount} 封私密树洞
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭手账"
            className="flex h-8 w-8 items-center justify-center rounded-full border border-[#EADFD4] bg-white/85 text-[#5D3C2E] transition hover:bg-white active:scale-90"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* 6-Tab Editorial Strip */}
        <div className="grid shrink-0 grid-cols-6 gap-1 border-b border-[#EADFD4]/85 px-3 pb-2.5">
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
                className={`relative inline-flex items-center justify-center gap-0.5 rounded-full border px-1 py-1.5 text-[11px] font-semibold transition ${
                  active
                    ? 'border-[#382218] bg-[#382218] text-[#FFFBF7] shadow-[0_4px_12px_rgba(56,34,24,0.2)]'
                    : 'border-[#EADFD4] bg-white/85 text-[#5D3C2E] hover:border-[#D7C3AF]'
                }`}
              >
                {t.icon}
                <span className="truncate">{t.label}</span>
                {t.id === 'loops' && activeLoopsCount > 0 && (
                  <span
                    className={`absolute -right-0.5 -top-0.5 flex h-4 min-w-[16px] items-center justify-center rounded-full px-1 text-[9px] font-bold shadow-sm ${
                      active ? 'bg-amber-400 text-[#2B1A12]' : 'bg-gradient-to-br from-amber-500 to-rose-500 text-white'
                    }`}
                  >
                    {activeLoopsCount}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* Tab Panels */}
        <div className="hide-scrollbar flex-1 overflow-y-auto px-4 pb-[max(env(safe-area-inset-bottom),24px)] pt-3.5">
          {/* 1. PERSONA */}
          {tab === 'persona' && (
            <div className="space-y-3.5">
              {/* Preset Pills */}
              <div>
                <p className="mb-2 text-[11.5px] font-semibold text-[#5D3C2E]">灵魂气质预设</p>
                <div className="grid grid-cols-3 gap-2">
                  {snapshot.personaPresets.map((preset) => {
                    const selected = personaDraft.presetKey === preset.key;
                    return (
                      <button
                        key={preset.key}
                        type="button"
                        onClick={() => {
                          cozyAudio.playTap();
                          setPersonaDraft({
                            ...preset.persona,
                            userNickname: personaDraft.userNickname || preset.persona.userNickname,
                          });
                        }}
                        className={`rounded-2xl border p-2.5 text-left transition active:scale-95 ${
                          selected
                            ? 'border-amber-400/90 bg-[#FFF9F0] shadow-[0_4px_14px_rgba(245,158,11,0.12)] ring-1 ring-amber-300/70'
                            : 'border-[#EADFD4] bg-white/90 hover:border-[#D7C3AF]'
                        }`}
                      >
                        <div className="flex items-center gap-1.5">
                          <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: preset.color }} />
                          <span className="text-[12.5px] font-semibold text-[#2B1A12]">{preset.label}</span>
                        </div>
                        <p className="mt-1 line-clamp-2 text-[10px] leading-snug text-[#7B5443]/80">{preset.tagline}</p>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Editable Fields */}
              <div className="space-y-3 rounded-2xl border border-[#EADFD4] bg-white/95 p-3.5 shadow-[0_4px_16px_rgba(40,22,12,0.04)]">
                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="text-[11px] font-semibold text-[#5D3C2E]">伴侣昵称</label>
                    <input
                      type="text"
                      value={personaDraft.name}
                      onChange={(e) => setPersonaDraft((p) => ({ ...p, name: e.target.value }))}
                      className="mt-1 w-full rounded-xl border border-[#E6D8C9] bg-[#FCF9F4] px-3 py-2 text-[13px] text-[#2B1A12] focus:border-amber-400 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] font-semibold text-[#5D3C2E]">对你的称呼</label>
                    <input
                      type="text"
                      value={personaDraft.userNickname}
                      onChange={(e) => setPersonaDraft((p) => ({ ...p, userNickname: e.target.value }))}
                      className="mt-1 w-full rounded-xl border border-[#E6D8C9] bg-[#FCF9F4] px-3 py-2 text-[13px] text-[#2B1A12] focus:border-amber-400 focus:outline-none"
                    />
                  </div>
                </div>

                <div>
                  <label className="text-[11px] font-semibold text-[#5D3C2E]">性格底色</label>
                  <textarea
                    rows={3}
                    value={personaDraft.personality}
                    onChange={(e) => setPersonaDraft((p) => ({ ...p, personality: e.target.value }))}
                    className="mt-1 w-full resize-none rounded-xl border border-[#E6D8C9] bg-[#FCF9F4] px-3 py-2 text-[12.5px] leading-relaxed text-[#2B1A12] focus:border-amber-400 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="text-[11px] font-semibold text-[#5D3C2E]">共同故事与背景</label>
                  <textarea
                    rows={3}
                    value={personaDraft.backstory}
                    onChange={(e) => setPersonaDraft((p) => ({ ...p, backstory: e.target.value }))}
                    className="mt-1 w-full resize-none rounded-xl border border-[#E6D8C9] bg-[#FCF9F4] px-3 py-2 text-[12.5px] leading-relaxed text-[#2B1A12] focus:border-amber-400 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="text-[11px] font-semibold text-[#5D3C2E]">语气与表达习惯</label>
                  <textarea
                    rows={2}
                    value={personaDraft.speechStyle}
                    onChange={(e) => setPersonaDraft((p) => ({ ...p, speechStyle: e.target.value }))}
                    className="mt-1 w-full resize-none rounded-xl border border-[#E6D8C9] bg-[#FCF9F4] px-3 py-2 text-[12.5px] leading-relaxed text-[#2B1A12] focus:border-amber-400 focus:outline-none"
                  />
                </div>
              </div>

              {/* Expandable Compiled Soul Policy */}
              <div className="overflow-hidden rounded-2xl border border-white/[0.08] bg-[#0B0E14] text-slate-200 shadow-sm">
                <button
                  type="button"
                  onClick={() => setPolicyExpanded((v) => !v)}
                  className="flex w-full items-center justify-between px-3.5 py-2.5 text-left"
                >
                  <div className="flex items-center gap-2">
                    <Cpu className="h-3.5 w-3.5 text-amber-300" />
                    <span className="text-[11.5px] font-semibold text-slate-100">灵魂行为内核策略</span>
                    <span className="font-mono text-[10px] text-slate-400">Soul Policy</span>
                  </div>
                  {policyExpanded ? (
                    <ChevronUp className="h-4 w-4 text-slate-400" />
                  ) : (
                    <ChevronDown className="h-4 w-4 text-slate-400" />
                  )}
                </button>
                {policyExpanded && (
                  <pre className="whitespace-pre-wrap border-t border-white/[0.08] bg-[#080A0F] px-3.5 py-3 font-mono text-[10.5px] leading-relaxed text-slate-300">
                    {personaDraft.compiledPolicy || '保存后将由 Soul Compiler 自动编译…'}
                  </pre>
                )}
              </div>

              {/* Save / AI Soul Re-Sync */}
              <button
                type="button"
                onClick={() => onSavePersona(personaDraft)}
                className="flex w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-[#4A2F23] to-[#2F1B12] py-3.5 text-[13.5px] font-semibold text-[#FFFBF7] shadow-[0_10px_26px_rgba(56,34,24,0.24)] transition hover:brightness-110 active:scale-[0.99]"
              >
                <Sparkles className="h-4 w-4 text-amber-300" />
                <span>保存并同步灵魂设定</span>
              </button>
            </div>
          )}

          {/* 2. OPEN LOOPS */}
          {tab === 'loops' && (
            <div className="space-y-4">
              {LOOP_GROUPS.map((group) => {
                const items = snapshot.openLoops.filter((l) => l.category === group.key);
                return (
                  <section key={group.key}>
                    <div className="mb-2 flex items-center justify-between">
                      <span className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${group.badge}`}>
                        {group.title}
                      </span>
                      <span className="font-mono text-[10.5px] text-[#7B5443]/65">{items.length} 项</span>
                    </div>
                    {items.length === 0 ? (
                      <div className="rounded-2xl border border-dashed border-[#E2D4C5] bg-white/55 py-5 text-center text-[11.5px] text-[#7B5443]/65">
                        {group.empty}
                      </div>
                    ) : (
                      <div className="space-y-2">
                        {items.map((loop) => {
                          const resolved = loop.status === 'resolved';
                          const urgencyPct = Math.round(loop.urgency * 100);
                          return (
                            <div
                              key={loop.id}
                              className={`rounded-2xl border p-3.5 transition ${
                                resolved
                                  ? 'border-stone-200/80 bg-stone-50/75 opacity-65'
                                  : 'border-[#EADFD4] bg-white/95 shadow-[0_4px_16px_rgba(40,22,12,0.04)]'
                              }`}
                            >
                              <div className="flex items-start justify-between gap-2">
                                <p className={`text-[13.5px] font-medium leading-snug ${resolved ? 'text-stone-500 line-through' : 'text-[#2B1A12]'}`}>
                                  {loop.content}
                                </p>
                                <span
                                  className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                                    resolved
                                      ? 'bg-emerald-50 text-emerald-700'
                                      : urgencyPct >= 75
                                        ? 'bg-rose-50 text-rose-700'
                                        : 'bg-amber-50 text-amber-800'
                                  }`}
                                >
                                  {resolved ? '已闭环' : `牵挂度 ${urgencyPct}%`}
                                </span>
                              </div>
                              <div className="mt-2.5 flex items-center justify-between gap-2">
                                <span className="text-[10.5px] text-[#7B5443]/60">
                                  记于 {formatRelativeTime(loop.createdAt)}
                                </span>
                                {!resolved && (
                                  <div className="flex items-center gap-1.5">
                                    <button
                                      type="button"
                                      onClick={() => onResumeLoop(loop)}
                                      className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50/90 px-2.5 py-1 text-[10.5px] font-semibold text-amber-900 transition hover:bg-amber-100 active:scale-95"
                                    >
                                      <MessageSquarePlus className="h-3 w-3" />
                                      继续聊聊
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => onResolveLoop(loop.id)}
                                      className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50/90 px-2.5 py-1 text-[10.5px] font-semibold text-emerald-700 transition hover:bg-emerald-100 active:scale-95"
                                    >
                                      <CheckCircle2 className="h-3 w-3" />
                                      已完成
                                    </button>
                                  </div>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </section>
                );
              })}
            </div>
          )}

          {/* 3. MEMORIES */}
          {tab === 'memory' && (
            <div className="space-y-3">
              {/* Warm Editorial Pinned Core Memory Card */}
              <div className="rounded-2xl border border-amber-300/75 bg-gradient-to-br from-[#FFFBF4] via-[#FFFDF9] to-[#F8EFE2] p-3.5 shadow-[0_6px_20px_rgba(180,120,40,0.08)]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <Sparkles className="h-3.5 w-3.5 text-amber-600" />
                    <span className="text-[13px] font-semibold text-[#2B1A12]">
                      常驻核心画像 (Core Memory)
                    </span>
                  </div>
                  <span className="rounded-full border border-amber-300/70 bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-900">
                    {snapshot.coreMemory?.relationshipStage || '常驻注入 · 跨轮守护'}
                  </span>
                </div>

                {snapshot.coreMemory?.userSummary && (
                  <p className="mt-1.5 text-[11.5px] leading-relaxed text-[#6B4B3A]/90">
                    {snapshot.coreMemory.userSummary}
                  </p>
                )}

                <div className="mt-2.5 space-y-1.5">
                  {snapshot.coreMemory?.triples && snapshot.coreMemory.triples.length > 0 ? (
                    snapshot.coreMemory.triples.map((t) => {
                      const isTaboo =
                        t.key.includes('allergy') ||
                        t.label.includes('禁忌') ||
                        t.label.includes('过敏') ||
                        t.value.includes('过敏');
                      return (
                        <div
                          key={`${t.key}-${t.label}`}
                          className="flex items-start gap-2 rounded-xl border border-[#EADFD4] bg-white/90 px-2.5 py-2 text-[11.5px]"
                        >
                          <span
                            className={`shrink-0 rounded-md px-1.5 py-0.5 text-[10px] font-semibold ${
                              isTaboo
                                ? 'bg-rose-100/90 text-rose-800'
                                : 'bg-[#F5EDE3] text-[#5D3C2E]'
                            }`}
                          >
                            {t.label}
                          </span>
                          <span className="min-w-0 flex-1 leading-snug text-[#2B1A12]">
                            {t.value}
                          </span>
                        </div>
                      );
                    })
                  ) : (
                    <p className="rounded-xl border border-dashed border-[#E2D4C5] bg-white/60 px-3 py-2 text-[11px] text-[#7B5443]/75">
                      与{snapshot.persona.name}提及饮食忌口、核心喜好后，将永久钉在此处跨轮提醒。
                    </p>
                  )}
                </div>
              </div>

              {/* Shared Photo Memory Thumbnails (if present) */}
              {photoMessages.length > 0 && (
                <div className="rounded-2xl border border-[#EADFD4] bg-white/95 p-3 shadow-[0_4px_16px_rgba(40,22,12,0.04)]">
                  <div className="mb-2 flex items-center justify-between">
                    <div className="flex items-center gap-1.5 text-[12px] font-semibold text-[#2B1A12]">
                      <Image className="h-3.5 w-3.5 text-amber-700" />
                      <span>共同定格的实景照片</span>
                    </div>
                    <span className="font-mono text-[10px] text-[#7B5443]/65">
                      {photoMessages.length} 张
                    </span>
                  </div>
                  <div className="hide-scrollbar flex gap-2.5 overflow-x-auto pb-1">
                    {photoMessages.map((pm) => (
                      <div
                        key={pm.id}
                        className="flex w-44 shrink-0 flex-col overflow-hidden rounded-xl border border-[#EADFD4] bg-[#FCF9F4] p-2"
                      >
                        <img
                          src={pm.imageUrl!}
                          alt={pm.content}
                          className="h-24 w-full rounded-lg border border-white/80 object-cover shadow-sm"
                        />
                        <p className="mt-1.5 line-clamp-1 text-[11px] font-semibold text-[#2B1A12]">
                          {pm.content}
                        </p>
                        {pm.visualSummary && (
                          <p className="mt-0.5 line-clamp-1 text-[9.5px] text-[#7B5443]/75">
                            {pm.visualSummary}
                          </p>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Search + Add button */}
              <div className="flex items-center gap-2">
                <div className="flex min-w-0 flex-1 items-center rounded-2xl border border-[#E6D8C9] bg-white px-3 py-2 shadow-[0_2px_10px_rgba(40,22,12,0.03)] focus-within:border-amber-400">
                  <Search className="h-4 w-4 shrink-0 text-[#7B5443]/50" />
                  <input
                    type="text"
                    value={memQuery}
                    onChange={(e) => setMemQuery(e.target.value)}
                    placeholder="检索长期记忆（私密树洞已隔离）…"
                    className="ml-2 min-w-0 flex-1 bg-transparent text-[12.5px] text-[#2B1A12] placeholder:text-[#7B5443]/45 focus:outline-none"
                  />
                  {memQuery && (
                    <button type="button" onClick={() => setMemQuery('')} className="text-[#7B5443]/50 hover:text-[#2B1A12]">
                      <X className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => setShowAddMem((v) => !v)}
                  className="flex h-10 shrink-0 items-center gap-1 rounded-2xl bg-[#382218] px-3 text-[11.5px] font-semibold text-[#FFFBF7] shadow-sm active:scale-95"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>记一笔</span>
                </button>
              </div>

              {/* Manual Add Form */}
              {showAddMem && (
                <div className="animate-bubble-in space-y-2.5 rounded-2xl border border-amber-300/70 bg-[#FFF9F0] p-3">
                  <div className="flex gap-1.5">
                    {[
                      { id: 'semantic' as const, label: '日常偏好' },
                      { id: 'episodic' as const, label: '共同经历' },
                      { id: 'milestone' as const, label: '纪念时刻' },
                    ].map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setNewMemType(opt.id)}
                        className={`rounded-full px-2.5 py-1 text-[10.5px] font-semibold transition ${
                          newMemType === opt.id ? 'bg-[#382218] text-[#FFFBF7]' : 'border border-[#EADFD4] bg-white text-[#5D3C2E]'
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
                      placeholder="例如：周末喜欢去安静的独立书店"
                      className="min-w-0 flex-1 rounded-xl border border-[#E6D8C9] bg-white px-3 py-2 text-[12.5px] text-[#2B1A12] focus:border-amber-400 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        if (!newMemText.trim()) return;
                        onAddMemory(newMemType, newMemText.trim());
                        setNewMemText('');
                        setShowAddMem(false);
                      }}
                      className="rounded-xl bg-[#382218] px-3.5 text-[12px] font-semibold text-[#FFFBF7] active:scale-95"
                    >
                      存入
                    </button>
                  </div>
                </div>
              )}

              {/* Filter Pills */}
              <div className="hide-scrollbar flex gap-1.5 overflow-x-auto pb-0.5">
                {[
                  { id: 'all' as const, label: '全部' },
                  { id: 'semantic' as const, label: '日常偏好' },
                  { id: 'episodic' as const, label: '共同经历' },
                  { id: 'milestone' as const, label: '纪念时刻' },
                  { id: 'superseded' as const, label: '历史演进' },
                ].map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setMemFilter(f.id)}
                    className={`shrink-0 rounded-full border px-2.5 py-1 text-[11px] font-medium transition ${
                      memFilter === f.id
                        ? 'border-amber-400 bg-[#FFF5E6] font-semibold text-[#2B1A12]'
                        : 'border-[#EADFD4] bg-white/80 text-[#6B4B3A]'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>

              {/* Memory Cards */}
              {displayedMemories.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-[#E2D4C5] bg-white/55 py-10 text-center text-[12px] text-[#7B5443]/70">
                  没有找到匹配的记忆条目
                </div>
              ) : (
                <div className="space-y-2.5">
                  {displayedMemories.map((m) => {
                    const isSuperseded = m.status === 'superseded';
                    const typeLabel =
                      m.type === 'semantic'
                        ? '日常偏好'
                        : m.type === 'milestone'
                          ? '纪念时刻'
                          : m.type === 'open_loop'
                            ? '待跟进'
                            : '共同经历';
                    return (
                      <div
                        key={m.id}
                        className={`rounded-2xl border p-3.5 ${
                          isSuperseded
                            ? 'border-stone-200/80 bg-stone-100/70 opacity-75'
                            : m.type === 'milestone'
                              ? 'border-amber-300/70 bg-gradient-to-br from-[#FFF8EB] to-white shadow-[0_4px_16px_rgba(245,158,11,0.06)]'
                              : 'border-[#EADFD4] bg-white/95 shadow-[0_4px_16px_rgba(40,22,12,0.04)]'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span
                              className={`rounded-full px-2 py-0.5 text-[9.5px] font-semibold ${
                                m.type === 'milestone'
                                  ? 'bg-amber-400/25 text-amber-900'
                                  : m.type === 'semantic'
                                    ? 'bg-[#F5EDE3] text-[#5D3C2E]'
                                    : 'bg-orange-100/75 text-[#6B4A39]'
                              }`}
                            >
                              {typeLabel}
                            </span>
                            {isSuperseded && (
                              <span className="rounded-full bg-stone-200 px-2 py-0.5 text-[9.5px] font-semibold text-stone-600">
                                已随近况更新
                              </span>
                            )}
                            {m.topicKey && (
                              <span className="font-mono text-[9.5px] text-[#7B5443]/55">#{m.topicKey}</span>
                            )}
                          </div>
                          {confirmDeleteId === m.id ? (
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(null)}
                                className="rounded px-1.5 py-0.5 text-[10px] text-[#7B5443]"
                              >
                                取消
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  onDeleteMemory(m.id);
                                  setConfirmDeleteId(null);
                                }}
                                className="rounded bg-rose-500 px-1.5 py-0.5 text-[10px] font-semibold text-white"
                              >
                                删除
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(m.id)}
                              aria-label="删除记忆"
                              className="text-[#7B5443]/40 transition hover:text-rose-500"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>

                        {Boolean((m as MemoryDto & { imageUrl?: string | null }).imageUrl) && (
                          <img
                            src={(m as MemoryDto & { imageUrl?: string | null }).imageUrl!}
                            alt={m.content}
                            className="mt-2 max-h-36 w-auto rounded-xl border border-[#EADFD4] object-cover shadow-sm"
                          />
                        )}

                        <p className={`mt-2 text-[13.5px] leading-relaxed ${isSuperseded ? 'text-stone-500 line-through' : 'text-[#2B1A12]'}`}>
                          {m.content}
                        </p>

                        {/* Conflict Resolution Lineage */}
                        {m.supersedesContent && (
                          <div className="mt-2 flex items-start gap-1.5 rounded-xl border border-amber-200/80 bg-[#FFF9F0] px-2.5 py-1.5 text-[11px] text-amber-900">
                            <GitBranch className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" />
                            <span>
                              <strong className="font-semibold">偏好演进：</strong>
                              <span className="line-through opacity-75">{m.supersedesContent}</span>
                            </span>
                          </div>
                        )}

                        <div className="mt-2.5 flex items-center justify-between text-[10px] text-[#7B5443]/60">
                          <div className="flex flex-wrap gap-1">
                            {m.tags.slice(0, 3).map((tag, i) => (
                              <span key={i} className="rounded-md bg-[#F7F1E8] px-1.5 py-0.5 text-[#6B4B3A]">
                                {tag}
                              </span>
                            ))}
                          </div>
                          <span className="font-mono">
                            权重 {m.importance.toFixed(2)} · 回忆 {m.accessCount} 次 · {formatRelativeTime(m.createdAt)}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* 4. JOURNAL */}
          {tab === 'journal' && (
            <div className="space-y-4">
              {/* Live Affect Summary Strip */}
              <div className="grid grid-cols-4 gap-2 rounded-2xl border border-[#EADFD4] bg-white/95 p-3 shadow-[0_4px_16px_rgba(40,22,12,0.04)]">
                <div className="text-center">
                  <div className="text-[10px] text-[#7B5443]/70">此刻心绪</div>
                  <div className="mt-1 text-[12px] font-semibold text-[#2B1A12]">
                    {moodMeta.emoji} {moodMeta.label}
                  </div>
                </div>
                <div className="text-center">
                  <div className="text-[10px] text-[#7B5443]/70">羁绊等级</div>
                  <div className="mt-1 inline-flex items-center gap-0.5 font-mono text-[12px] font-semibold text-rose-600">
                    <Heart className="h-3 w-3 fill-rose-500 text-rose-500" />
                    {tier.level}
                  </div>
                </div>
                <div className="text-center">
                  <div className="text-[10px] text-[#7B5443]/70">活力值</div>
                  <div className="mt-1 font-mono text-[12px] font-semibold text-emerald-700">
                    {Math.round(snapshot.affect.energy)}%
                  </div>
                </div>
                <div className="text-center">
                  <div className="text-[10px] text-[#7B5443]/70">饱腹度</div>
                  <div className="mt-1 font-mono text-[12px] font-semibold text-amber-700">
                    {Math.round(snapshot.affect.hunger)}%
                  </div>
                </div>
              </div>

              {/* Autonomous Day Timeline */}
              <div className="relative space-y-3 pl-5 before:absolute before:bottom-3 before:left-[7px] before:top-3 before:w-[1.5px] before:rounded-full before:bg-[#E5D4C0]">
                {snapshot.journal.map((j) => (
                  <div
                    key={j.id}
                    className="relative rounded-2xl border border-[#EADFD4] bg-white/95 p-3.5 shadow-[0_4px_16px_rgba(40,22,12,0.04)]"
                  >
                    <span className="absolute -left-[18px] top-4 h-2.5 w-2.5 rounded-full border-2 border-[#FCF9F4] bg-amber-500 shadow-sm" />
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[13.5px] font-semibold text-[#2B1A12]">{j.activity}</span>
                      <div className="flex items-center gap-1.5">
                        <span className="rounded-full border border-[#EADFD4] bg-[#FAF5EE] px-2 py-0.5 text-[10px] font-medium text-[#6B4B3A]">
                          {j.moodLabel}
                        </span>
                        <span className="font-mono text-[10.5px] text-[#7B5443]/65">{j.timeLabel}</span>
                      </div>
                    </div>
                    <p className="mt-1.5 text-[13px] leading-relaxed text-[#4A2F23]/90">{j.note}</p>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 5. SECRET VAULT */}
          {tab === 'vault' && (
            <div className="space-y-4">
              {!unlockedPin ? (
                <div className="flex flex-col items-center rounded-[26px] border border-[#EADFD4] bg-white/95 px-6 py-7 text-center shadow-[0_6px_24px_rgba(40,22,12,0.05)]">
                  <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-[#E6DCF5] bg-[#F6F2FC] text-violet-700 shadow-sm">
                    <Lock className="h-5 w-5" />
                  </div>
                  <h3 className="mt-3 text-[16.5px] font-semibold tracking-[-0.01em] text-[#2B1A12]">
                    悄悄话私密树洞
                  </h3>
                  <p className="mt-1 text-[11.5px] text-[#7B5443]/75">
                    端侧数据库物理隔离 · 日常对话与桌宠绝不触碰
                  </p>

                  {/* 4 PIN dots */}
                  <div className="mt-5 flex gap-3.5">
                    {[0, 1, 2, 3].map((i) => (
                      <span
                        key={i}
                        className={`h-3.5 w-3.5 rounded-full border-2 transition-all ${
                          pinInput.length > i
                            ? 'scale-110 border-[#4A2F23] bg-[#4A2F23]'
                            : 'border-[#D8C7B6] bg-transparent'
                        }`}
                      />
                    ))}
                  </div>
                  {pinError && <p className="mt-2.5 text-[11.5px] font-medium text-rose-600">{pinError}</p>}

                  {/* Tactile Jewel Keypad */}
                  <div className="mt-5 grid w-full max-w-[232px] grid-cols-3 gap-2.5">
                    {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => (
                      <button
                        key={d}
                        type="button"
                        onClick={() => handleDigit(d)}
                        className="flex h-12 items-center justify-center rounded-2xl border border-[#EADFD4] bg-[#FCF9F4] font-mono text-[17px] font-semibold text-[#2B1A12] shadow-[0_2px_6px_rgba(40,22,12,0.03)] transition hover:bg-[#F5EFE6] active:scale-90"
                      >
                        {d}
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={() => setPinInput('')}
                      className="flex h-12 items-center justify-center rounded-2xl text-[11px] font-medium text-[#7B5443]/75 hover:text-[#2B1A12]"
                    >
                      清空
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDigit('0')}
                      className="flex h-12 items-center justify-center rounded-2xl border border-[#EADFD4] bg-[#FCF9F4] font-mono text-[17px] font-semibold text-[#2B1A12] shadow-[0_2px_6px_rgba(40,22,12,0.03)] transition hover:bg-[#F5EFE6] active:scale-90"
                    >
                      0
                    </button>
                    <button
                      type="button"
                      onClick={() => setPinInput((p) => p.slice(0, -1))}
                      aria-label="退格"
                      className="flex h-12 items-center justify-center rounded-2xl text-[#5D3C2E] transition hover:bg-[#F5EFE6] active:scale-90"
                    >
                      <Delete className="h-[18px] w-[18px]" />
                    </button>
                  </div>

                  <p className="mt-4 text-[11px] text-[#7B5443]/70">
                    初始保护码 <span className="font-mono font-semibold text-[#2B1A12]">0000</span>，可随时修改
                  </p>
                  <button
                    type="button"
                    onClick={() => setShowChangePin((v) => !v)}
                    className="mt-2 inline-flex items-center gap-1 text-[11px] font-medium text-[#5D3C2E] underline-offset-4 hover:underline"
                  >
                    <KeyRound className="h-3 w-3" />
                    修改保护码
                  </button>

                  {showChangePin && (
                    <form onSubmit={handleUpdatePin} className="mt-3 w-full max-w-[240px] space-y-2 text-left">
                      <input
                        type="password"
                        maxLength={4}
                        value={oldPin}
                        onChange={(e) => setOldPin(e.target.value.replace(/\D/g, ''))}
                        placeholder="当前 4 位保护码"
                        className="w-full rounded-xl border border-[#E6D8C9] bg-[#FCF9F4] px-3 py-1.5 font-mono text-[12px] text-[#2B1A12] focus:border-amber-400 focus:outline-none"
                      />
                      <input
                        type="password"
                        maxLength={4}
                        value={newPin}
                        onChange={(e) => setNewPin(e.target.value.replace(/\D/g, ''))}
                        placeholder="新 4 位保护码"
                        className="w-full rounded-xl border border-[#E6D8C9] bg-[#FCF9F4] px-3 py-1.5 font-mono text-[12px] text-[#2B1A12] focus:border-amber-400 focus:outline-none"
                      />
                      <button
                        type="submit"
                        className="w-full rounded-xl bg-[#382218] py-2 text-[11.5px] font-semibold text-[#FFFBF7] transition hover:brightness-110"
                      >
                        保存新保护码
                      </button>
                    </form>
                  )}
                </div>
              ) : (
                <div className="space-y-3">
                  {/* Security Isolation Badge */}
                  <div className="flex items-start justify-between gap-2 rounded-2xl border border-[#E3D8F4] bg-[#F8F5FD] p-3 text-[#3B2667]">
                    <div className="flex items-start gap-2">
                      <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-violet-600" />
                      <div className="text-[11px] leading-snug">
                        <div className="font-semibold">私密检索层硬隔离已启用</div>
                        <p className="mt-0.5 text-[#533A82]/85">
                          日常对话、桌面悬浮窗与主动关怀均在数据库层强制排除树洞记忆。
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setUnlockedPin(null);
                        setSecrets([]);
                      }}
                      className="inline-flex shrink-0 items-center gap-1 rounded-full border border-[#E3D8F4] bg-white px-2.5 py-1 text-[10.5px] font-semibold text-violet-700 shadow-sm active:scale-95"
                    >
                      <Unlock className="h-3 w-3" />
                      锁定
                    </button>
                  </div>

                  {/* Seal New Secret */}
                  <form
                    onSubmit={handleSealSecret}
                    className="rounded-2xl border border-[#EADFD4] bg-white/95 p-3.5 shadow-[0_4px_16px_rgba(40,22,12,0.04)]"
                  >
                    <textarea
                      rows={2}
                      value={secretDraft}
                      onChange={(e) => setSecretDraft(e.target.value)}
                      placeholder={`写一句只给${snapshot.persona.name}听的悄悄话…`}
                      className="w-full resize-none bg-transparent text-[13.5px] leading-relaxed text-[#2B1A12] placeholder:text-[#7B5443]/45 focus:outline-none"
                    />
                    <div className="mt-2 flex items-center justify-between border-t border-[#F0E6DC] pt-2.5">
                      <button
                        type="button"
                        onClick={() => onOpenRagAudit(secrets[0]?.content.slice(0, 6) || '紧张')}
                        className="inline-flex items-center gap-1 text-[10.5px] font-medium text-violet-700 hover:underline"
                      >
                        在检索审计台验证零泄露
                        <ArrowRight className="h-3 w-3" />
                      </button>
                      <button
                        type="submit"
                        disabled={!secretDraft.trim()}
                        className="inline-flex items-center gap-1 rounded-full bg-[#382218] px-3.5 py-1.5 text-[11.5px] font-semibold text-[#FFFBF7] shadow-sm transition hover:brightness-110 disabled:opacity-40"
                      >
                        <Send className="h-3 w-3" />
                        封存心事
                      </button>
                    </div>
                  </form>

                  {/* Secret Cards */}
                  {secrets.map((s) => (
                    <div
                      key={s.id}
                      className="rounded-2xl border border-[#EADFD4] bg-white/95 p-3.5 shadow-[0_4px_16px_rgba(40,22,12,0.04)]"
                    >
                      <div className="flex items-center justify-between text-[10px] text-[#7B5443]/60">
                        <span className="font-semibold text-violet-700">树洞封存</span>
                        <span>{formatRelativeTime(s.createdAt)}</span>
                      </div>
                      <p className="mt-1.5 text-[13.5px] leading-relaxed text-[#2B1A12]">{s.content}</p>
                      <div className="mt-2.5 rounded-xl border border-[#EFE8FA] bg-[#FAF7FE] px-3 py-2 text-[12.5px] leading-relaxed text-[#3B2667]">
                        <span className="font-semibold text-violet-700">{snapshot.persona.name}轻声回应：</span>
                        {s.reply}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* 6. OVERLAY DESK PET */}
          {tab === 'overlay' && (
            <div className="space-y-4">
              {/* Card 1: Android Native Overlay */}
              <section className="rounded-2xl border border-[#EADFD4] bg-white/95 p-4 shadow-[0_4px_16px_rgba(40,22,12,0.04)]">
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="text-[14.5px] font-semibold text-[#2B1A12]">跨应用桌面悬浮陪伴</h3>
                    <p className="mt-0.5 text-[11px] text-[#7B5443]/75">回到系统桌面或切换应用时依然温柔守候</p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={snapshot.overlayState.running}
                    onClick={() => onToggleOverlay(!snapshot.overlayState.running)}
                    className={`relative h-7 w-12 shrink-0 rounded-full transition-colors ${
                      snapshot.overlayState.running ? 'bg-emerald-500' : 'bg-[#D8CCC0]'
                    }`}
                  >
                    <span
                      className={`absolute top-1 h-5 w-5 rounded-full bg-white shadow transition-transform ${
                        snapshot.overlayState.running ? 'left-[24px]' : 'left-1'
                      }`}
                    />
                  </button>
                </div>

                {/* Permission rows */}
                <div className="mt-3 space-y-2 rounded-xl border border-[#EFE6DC] bg-[#FAF6F0] p-2.5">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2 text-[12px] text-[#2B1A12]">
                      <span
                        className={`h-2 w-2 rounded-full ${
                          snapshot.permissions.overlay ? 'bg-emerald-500' : 'bg-amber-500'
                        }`}
                      />
                      <span>上层悬浮显示权限</span>
                    </div>
                    {snapshot.permissions.overlay ? (
                      <span className="inline-flex items-center gap-0.5 text-[10.5px] font-semibold text-emerald-700">
                        <Check className="h-3 w-3" /> 已就绪
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={onRequestOverlayPerm}
                        className="rounded-full bg-[#382218] px-2.5 py-0.5 text-[10.5px] font-semibold text-[#FFFBF7]"
                      >
                        开启权限
                      </button>
                    )}
                  </div>
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2 text-[12px] text-[#2B1A12]">
                      <span
                        className={`h-2 w-2 rounded-full ${
                          snapshot.permissions.notification ? 'bg-emerald-500' : 'bg-amber-500'
                        }`}
                      />
                      <span>常驻陪伴通知权限</span>
                    </div>
                    {snapshot.permissions.notification ? (
                      <span className="inline-flex items-center gap-0.5 text-[10.5px] font-semibold text-emerald-700">
                        <Check className="h-3 w-3" /> 已就绪
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={onRequestNotifPerm}
                        className="rounded-full bg-[#382218] px-2.5 py-0.5 text-[10.5px] font-semibold text-[#FFFBF7]"
                      >
                        开启权限
                      </button>
                    )}
                  </div>
                </div>

                <div className="mt-3 flex gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      if (!snapshot.overlayState.running) onToggleOverlay(true);
                      onMinimizeToHome();
                    }}
                    className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-[#4A2F23] to-[#2F1B12] py-2.5 text-[12px] font-semibold text-[#FFFBF7] shadow-sm active:scale-[0.98]"
                  >
                    <ExternalLink className="h-3.5 w-3.5 text-amber-300" />
                    回到手机桌面体验
                  </button>
                  <button
                    type="button"
                    onClick={onRefreshPerms}
                    aria-label="刷新权限状态"
                    className="flex h-10 w-10 items-center justify-center rounded-xl border border-[#E6D8C9] bg-[#FCF9F4] text-[#5D3C2E] active:scale-90"
                  >
                    <RefreshCw className="h-4 w-4" />
                  </button>
                </div>

                <p className="mt-2.5 text-center text-[10.5px] text-[#7B5443]/75">
                  拖拽贴边自动探头 · 轻点展开微聊窗 · 双击摸头互动
                </p>
              </section>

              {/* Card 2: Realistic Miniature Glassmorphic Smartphone Home Screen Preview */}
              <section className="rounded-2xl border border-[#EADFD4] bg-white/95 p-4 shadow-[0_4px_16px_rgba(40,22,12,0.04)]">
                <div className="mb-3 flex items-center justify-between gap-2">
                  <div>
                    <h3 className="text-[14px] font-semibold text-[#2B1A12]">App 内模拟桌面预览</h3>
                    <p className="text-[10.5px] text-[#7B5443]/75">拖拽贴边自动探头 · 点击{snapshot.persona.name}触发悄悄话</p>
                  </div>
                  <div className="flex shrink-0 rounded-full border border-[#EADFD4] bg-[#F8F3EC] p-0.5 text-[10px] font-semibold">
                    {[
                      { id: 'left' as const, label: '左探头' },
                      { id: 'center' as const, label: '居中' },
                      { id: 'right' as const, label: '右探头' },
                    ].map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => {
                          cozyAudio.playTap();
                          setMockMode(m.id);
                        }}
                        className={`rounded-full px-2.5 py-1 transition ${
                          mockMode === m.id ? 'bg-[#382218] text-[#FFFBF7] shadow-sm' : 'text-[#6B4B3A]'
                        }`}
                      >
                        {m.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Realistic Miniature Smartphone Bezel & Atmospheric Mesh Wallpaper */}
                <div
                  ref={stageRef}
                  className="relative h-[306px] w-full overflow-hidden rounded-[28px] border-[3px] border-[#241E2C] bg-gradient-to-br from-[#19162B] via-[#2A1E39] to-[#172334] px-4 pb-3 pt-2.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.22),0_18px_40px_rgba(20,12,30,0.24)] select-none"
                >
                  {/* Atmospheric Mesh Light Layers */}
                  <div
                    className="pointer-events-none absolute -right-10 -top-10 h-44 w-44 rounded-full opacity-45 blur-2xl"
                    style={{ background: 'radial-gradient(circle, rgba(251,146,60,0.65) 0%, rgba(244,114,182,0.25) 50%, transparent 75%)' }}
                  />
                  <div
                    className="pointer-events-none absolute -bottom-12 -left-10 h-48 w-48 rounded-full opacity-45 blur-2xl"
                    style={{ background: 'radial-gradient(circle, rgba(99,102,241,0.6) 0%, rgba(56,189,248,0.2) 55%, transparent 75%)' }}
                  />

                  {/* iOS / OriginOS Status Bar */}
                  <div className="relative z-10 flex items-center justify-between px-0.5 text-[10px] font-semibold tracking-tight text-white/90">
                    <span className="font-mono">20:42</span>
                    <span className="h-3 w-14 rounded-full bg-black/70 shadow-[inset_0_0.5px_0_rgba(255,255,255,0.14)]" />
                    <div className="flex items-center gap-1.5 text-white/85">
                      <Signal className="h-2.5 w-2.5" />
                      <Wifi className="h-2.5 w-2.5" />
                      <BatteryFull className="h-3 w-3" />
                    </div>
                  </div>

                  {/* Top-Left Frosted-Glass Mochi Desktop Widget Card */}
                  <div className="relative z-10 mt-2.5 w-[208px] rounded-[18px] border border-white/20 bg-white/[0.14] px-3 py-2 text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.32),0_10px_24px_rgba(0,0,0,0.2)] backdrop-blur-xl">
                    <div className="flex items-center justify-between text-[9.5px] text-white/80">
                      <div className="flex items-center gap-1.5 font-medium">
                        <span className="h-1.5 w-1.5 rounded-full bg-amber-300 shadow-[0_0_6px_rgba(252,211,77,0.95)]" />
                        <span>{snapshot.persona.name}小便签</span>
                      </div>
                      <span className="font-mono text-[9px] text-white/65">20:42</span>
                    </div>
                    <p className="mt-1 text-[11px] font-medium leading-snug text-white/95">
                      “忙完记得喝口温水呀”
                    </p>
                  </div>

                  {/* 8 Refined Squircle App Icons with Inner Specular Bevels & Clean 9px Labels */}
                  <div className="relative z-10 mt-3 grid w-[208px] grid-cols-4 gap-x-2.5 gap-y-2">
                    {MOCK_HOME_APPS.map((app) => (
                      <div key={app.name} className="flex flex-col items-center">
                        <div
                          className={`flex h-[36px] w-[36px] items-center justify-center rounded-[10px] bg-gradient-to-br ${app.gradient} ${
                            app.iconColor ?? 'text-white'
                          } shadow-[inset_0_1px_0_rgba(255,255,255,0.45),0_5px_12px_rgba(0,0,0,0.24)]`}
                        >
                          {app.icon}
                        </div>
                        <span className="mt-1 truncate text-[9px] font-medium leading-none text-white/90 drop-shadow-[0_1px_2px_rgba(0,0,0,0.45)]">
                          {app.name}
                        </span>
                      </div>
                    ))}
                  </div>

                  {/* Translucent Frosted Bottom Dock */}
                  <div className="pointer-events-none absolute inset-x-3.5 bottom-2.5 z-10 flex items-center justify-around rounded-[20px] border border-white/20 bg-white/[0.14] px-3 py-1.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.28),0_10px_24px_rgba(0,0,0,0.28)] backdrop-blur-xl">
                    {MOCK_DOCK_ICONS.map((d) => (
                      <div
                        key={d.label}
                        className={`flex h-7 w-7 items-center justify-center rounded-[9px] bg-gradient-to-br ${d.gradient} text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.4),0_3px_8px_rgba(0,0,0,0.22)]`}
                      >
                        {d.icon}
                      </div>
                    ))}
                  </div>

                  {/* Mini Floating Speech Bubble When User Taps Mochi Inside Simulated Phone Screen */}
                  {previewBubbleIdx !== null && !isDraggingPet && (
                    <div
                      key={previewBubbleSeq}
                      style={
                        mockMode === 'right'
                          ? { right: '54px', top: `${Math.max(24, petPos.y - 34)}px` }
                          : mockMode === 'left'
                            ? { left: '54px', top: `${Math.max(24, petPos.y - 34)}px` }
                            : { left: `${clampedCenterBubbleLeft}px`, top: `${Math.max(28, petPos.y - 44)}px` }
                      }
                      className="animate-bubble-in pointer-events-none absolute z-30 max-w-[174px] rounded-2xl border border-white/85 bg-[#FFFCF7]/95 px-2.5 py-1.5 text-[10.5px] font-medium leading-snug text-[#2B1A12] shadow-[inset_0_1px_0_rgba(255,255,255,0.95),0_10px_24px_rgba(12,6,18,0.34)] backdrop-blur-xl"
                    >
                      <span>{PREVIEW_SPEECH_LINES[previewBubbleIdx]}</span>
                      {mockMode === 'right' && (
                        <span className="absolute -right-1 top-3.5 h-2 w-2 rotate-45 border-r border-t border-white/85 bg-[#FFFCF7]/95" />
                      )}
                      {mockMode === 'left' && (
                        <span className="absolute -left-1 top-3.5 h-2 w-2 rotate-45 border-b border-l border-white/85 bg-[#FFFCF7]/95" />
                      )}
                      {mockMode === 'center' && (
                        <span className="absolute -bottom-1 left-1/2 h-2 w-2 -translate-x-1/2 rotate-45 border-b border-r border-white/85 bg-[#FFFCF7]/95" />
                      )}
                    </div>
                  )}

                  {/* Interactive Draggable & Tappable Mochi Sprite */}
                  <div
                    onPointerDown={handlePetPointerDown}
                    onPointerMove={handlePetPointerMove}
                    onPointerUp={handlePetPointerUp}
                    title={`点击与${snapshot.persona.name}互动，或拖拽至边缘`}
                    style={
                      !isDraggingPet && mockMode === 'right'
                        ? { right: 0, left: 'auto', top: `${petPos.y}px`, touchAction: 'none' }
                        : !isDraggingPet && mockMode === 'left'
                          ? { left: 0, right: 'auto', top: `${petPos.y}px`, touchAction: 'none' }
                          : {
                              left: `${petPos.x}px`,
                              top: `${petPos.y}px`,
                              touchAction: 'none',
                            }
                    }
                    className={`absolute z-20 cursor-grab active:cursor-grabbing ${
                      !isDraggingPet && mockMode !== 'center' ? 'h-[86px] w-[58px]' : 'h-[84px] w-[74px]'
                    } ${isDraggingPet ? '' : 'transition-all duration-300 ease-out'} ${
                      petTapBounce ? 'animate-pat-bounce' : ''
                    }`}
                  >
                    {/* Subtle pulsing invite dot before first tap */}
                    {previewBubbleIdx === null && !isDraggingPet && (
                      <span
                        className={`pointer-events-none absolute top-1 z-30 flex h-2.5 w-2.5 ${
                          mockMode === 'right' ? 'left-1' : 'right-1'
                        }`}
                      >
                        <span className="animate-pulse-ring absolute inline-flex h-full w-full rounded-full bg-amber-300" />
                        <span className="relative inline-flex h-2.5 w-2.5 rounded-full border border-[#241E2C] bg-amber-300" />
                      </span>
                    )}
                    <img
                      src={
                        mockMode === 'center' || isDraggingPet
                          ? getMochiSprite(snapshot.affect.mood, snapshot.room.outfit)
                          : mediaUrl('mochi_peek_right.png')
                      }
                      alt="桌宠预览"
                      draggable={false}
                      className={`sprite-shadow h-full w-full ${
                        mockMode === 'center' || isDraggingPet ? 'object-contain' : 'object-cover object-right'
                      } ${!isDraggingPet && mockMode === 'left' ? '-scale-x-100' : ''}`}
                    />
                  </div>
                </div>
              </section>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
