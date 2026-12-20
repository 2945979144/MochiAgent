import React, { useCallback, useEffect, useRef, useState } from 'react';
import { BellRing, CheckCircle2, Heart, MessageCircle, TriangleAlert, X } from 'lucide-react';
import { cozyAudio } from './audio';
import { bridge, subscribeEvents, type SimulationRequest } from './bridge';
import { BrainInspector, type BrainTab } from './components/BrainInspector';
import type { DemoScenarioId } from './components/brain/DemoScriptTab';
import { ChatDrawer, type ChatVisualState } from './components/ChatDrawer';
import { DressingRoomModal } from './components/DressingRoomModal';
import { HubSheet, type HubTab } from './components/HubSheet';
import { InteractSheet } from './components/InteractSheet';
import { OnboardingOverlay } from './components/OnboardingOverlay';
import { PlusModal } from './components/PlusModal';
import { PolaroidModal } from './components/PolaroidModal';
import { RoomStage } from './components/RoomStage';
import { SettingsModal, type ConnectionTestResult } from './components/SettingsModal';
import { SoulSyncOverlay, type SoulSyncState } from './components/SoulSyncOverlay';
import { pickWhileAwayStory, WhileAwayCard, type WhileAwayInfo } from './components/WhileAwayCard';
import { loadVoiceGatewayPrefs, speakViaGateway, stopGatewayTts } from './gateway';
import { getDayPeriodByHour, getDefaultThemeByHour } from './utils';
import {
  activateMochiPlus,
  equipAccessory,
  grantHoneyDrops,
  isCheckedInToday,
  loadDemoEconomy,
  loadEconomy,
  performDailyCheckIn,
  resetEconomy,
  unlockWithHoneyDrops,
  type EconomyState,
} from './economy';
import type {
  AffectDto,
  AgentStatusEvent,
  AppSnapshotDto,
  CoreMemoryDto,
  JournalEntryDto,
  MemoryDto,
  MessageDto,
  MochiEvent,
  OnboardingPayload,
  OutfitId,
  OverlayStateDto,
  PersonaDto,
  ProactiveEvalDto,
  ProactiveStatusDto,
  RoomDto,
  RoomTheme,
  SettingsDto,
  TimerActivity,
  TimerDto,
  TraceDto,
} from './types';

interface ToastItem {
  id: number;
  message: string;
  tone: 'info' | 'success' | 'warn';
}

interface ProactiveBannerState {
  text: string;
  traceId?: string | null;
  deliveryMode?: string;
}

const DEV_MODE_STORAGE_KEY = 'mochi_dev_mode_v1';
const AUTO_TTS_STORAGE_KEY = 'mochi_auto_tts_v1';
const LAST_VISIT_STORAGE_KEY = 'mochi_last_visit_at_v1';
const MANUAL_THEME_STORAGE_KEY = 'mochi_manual_theme_v2';
const LEGACY_MANUAL_THEME_KEY = 'mochi_manual_theme_v1';
const SKIPPED_NICK_STORAGE_KEY = 'mochi_skipped_nick_state_v1'; // 'need_ask' | 'await_reply' | 'done'

function readFreshManualThemeOverride(): RoomTheme | null {
  try {
    localStorage.removeItem(LEGACY_MANUAL_THEME_KEY);
    const raw = localStorage.getItem(MANUAL_THEME_STORAGE_KEY);
    if (!raw) return null;
    const saved = JSON.parse(raw) as { theme?: RoomTheme; period?: string; ts?: number };
    const currentPeriod = getDayPeriodByHour().period;
    if (
      saved &&
      typeof saved.theme === 'string' &&
      saved.period === currentPeriod &&
      typeof saved.ts === 'number' &&
      Date.now() - saved.ts < 3 * 3600_000
    ) {
      return saved.theme;
    }
    localStorage.removeItem(MANUAL_THEME_STORAGE_KEY);
  } catch {
    try {
      localStorage.removeItem(MANUAL_THEME_STORAGE_KEY);
    } catch {
      // ignore
    }
  }
  return null;
}

export const App: React.FC = () => {
  const [snapshot, setSnapshot] = useState<AppSnapshotDto>(() => bridge.getBootstrapState());
  const [agentStatus, setAgentStatus] = useState<AgentStatusEvent | null>(null);
  const [streamingText, setStreamingText] = useState('');
  const streamTraceRef = useRef<string>('');

  // Developer Mode (Hidden by default; unlocked via 5x version tap or 2s greeting long-press)
  const [devMode, setDevMode] = useState<boolean>(() => {
    try {
      return localStorage.getItem(DEV_MODE_STORAGE_KEY) === '1';
    } catch {
      return false;
    }
  });

  // Sheets & Modals
  const [chatOpen, setChatOpen] = useState(false);
  const [chatVisualState, setChatVisualState] = useState<ChatVisualState>({
    userTyping: false,
    speaking: false,
    overrideMood: null,
  });
  const [interactOpen, setInteractOpen] = useState(false);
  const [feedTrayOpen, setFeedTrayOpen] = useState(false);
  const [dressOpen, setDressOpen] = useState(false);
  const [hubOpen, setHubOpen] = useState(false);
  const [hubTab, setHubTab] = useState<HubTab>('journal');
  const [brainOpen, setBrainOpen] = useState(false);
  const [brainTab, setBrainTab] = useState<BrainTab>('trace');
  const [brainTraceId, setBrainTraceId] = useState<string | null>(null);
  const [brainRagQuery, setBrainRagQuery] = useState<string>('');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [voiceOpen, setVoiceOpen] = useState(false);
  const [ttsEnabled, setTtsEnabled] = useState<boolean>(() => {
    try {
      return localStorage.getItem(AUTO_TTS_STORAGE_KEY) !== '0';
    } catch {
      return true;
    }
  });
  const [polaroidOpen, setPolaroidOpen] = useState(false);
  const [plusOpen, setPlusOpen] = useState(false);

  const voiceOpenRef = useRef(voiceOpen);
  voiceOpenRef.current = voiceOpen;
  const ttsEnabledRef = useRef(ttsEnabled);
  ttsEnabledRef.current = ttsEnabled;
  const onboardedRef = useRef(snapshot.onboarded !== false);
  onboardedRef.current = snapshot.onboarded !== false;
  const lastAutoSpokenIdRef = useRef<string | null>(null);

  const handleToggleTts = useCallback(() => {
    setTtsEnabled((prev) => {
      const next = !prev;
      if (!next) {
        stopGatewayTts();
      }
      try {
        localStorage.setItem(AUTO_TTS_STORAGE_KEY, next ? '1' : '0');
      } catch {
        // ignore
      }
      return next;
    });
  }, []);

  // Commercial economy & ambient soundscape
  const [economy, setEconomy] = useState<EconomyState>(() => loadEconomy());
  const [unlockedGifts, setUnlockedGifts] = useState<string[]>(() => ['teddy_bear']);
  const [ambientPlaying, setAmbientPlaying] = useState<boolean>(() => cozyAudio.isAmbientPlaying());

  useEffect(() => {
    cozyAudio.setTheme(snapshot.room.theme);
  }, [snapshot.room.theme]);

  // Sync, Connection, Single Warm Toast, Proactive
  const [soulSync, setSoulSync] = useState<SoulSyncState>({ visible: false, step: 0, label: '', done: false });
  const [testingConn, setTestingConn] = useState(false);
  const [connResult, setConnResult] = useState<ConnectionTestResult | null>(null);
  const [toast, setToast] = useState<ToastItem | null>(null);
  const toastIdRef = useRef(0);
  const toastTimerRef = useRef<number | null>(null);

  const [proactiveTargetAt, setProactiveTargetAt] = useState<number | null>(null);
  const [proactiveCountdown, setProactiveCountdown] = useState<number | null>(null);
  const [proactiveBanner, setProactiveBanner] = useState<ProactiveBannerState | null>(null);
  const [whileAwayInfo, setWhileAwayInfo] = useState<WhileAwayInfo | null>(null);

  const pendingAfterSyncRef = useRef<(() => void) | null>(null);
  const syncFallbackTimerRef = useRef<number | null>(null);

  // Single-toast policy: at most 1 warm toast visible at any moment
  const pushToast = useCallback((message: string, tone: 'info' | 'success' | 'warn' = 'info') => {
    const id = ++toastIdRef.current;
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    setToast({ id, message, tone });
    toastTimerRef.current = window.setTimeout(() => {
      setToast((prev) => (prev?.id === id ? null : prev));
      toastTimerRef.current = null;
    }, 2600);
  }, []);

  const handleToggleDevMode = useCallback(
    (explicit?: boolean) => {
      setDevMode((prev) => {
        const next = typeof explicit === 'boolean' ? explicit : !prev;
        try {
          if (next) localStorage.setItem(DEV_MODE_STORAGE_KEY, '1');
          else localStorage.removeItem(DEV_MODE_STORAGE_KEY);
        } catch {
          // ignore
        }
        pushToast(next ? '已开启开发者模式' : '已退出开发者模式', 'info');
        return next;
      });
    },
    [pushToast],
  );

  const openBrain = useCallback((tab: BrainTab = 'trace', traceId?: string | null, ragQuery?: string) => {
    setChatOpen(false);
    setInteractOpen(false);
    setFeedTrayOpen(false);
    setDressOpen(false);
    setHubOpen(false);
    setSettingsOpen(false);
    setBrainTab(tab);
    if (traceId !== undefined) setBrainTraceId(traceId);
    if (ragQuery !== undefined) setBrainRagQuery(ragQuery);
    setBrainOpen(true);
  }, []);

  const openHub = useCallback((tab: HubTab = 'journal') => {
    setChatOpen(false);
    setInteractOpen(false);
    setFeedTrayOpen(false);
    setDressOpen(false);
    setBrainOpen(false);
    setSettingsOpen(false);
    setHubTab(tab);
    setHubOpen(true);
  }, []);

  // Deep link handling
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const paramTrace = params.get('traceId') || window.__mochiDeepLinkTraceId;
    if (paramTrace) {
      openBrain('trace', paramTrace);
      window.__mochiDeepLinkTraceId = undefined;
    } else if (params.get('tab') === 'brain') {
      openBrain('trace');
    }

    window.__mochiOpenTrace = (traceId: string) => {
      if (traceId) openBrain('trace', traceId);
    };
    return () => {
      window.__mochiOpenTrace = undefined;
    };
  }, [openBrain]);

  // Proactive scheduled countdown ticker
  useEffect(() => {
    if (!proactiveTargetAt) {
      setProactiveCountdown(null);
      return;
    }
    const update = () => {
      const rem = Math.ceil((proactiveTargetAt - Date.now()) / 1000);
      if (rem <= 0) {
        setProactiveCountdown(null);
        setProactiveTargetAt(null);
      } else {
        setProactiveCountdown(rem);
      }
    };
    update();
    const handle = window.setInterval(update, 300);
    return () => window.clearInterval(handle);
  }, [proactiveTargetAt]);

  // Time-of-day default ambiance + ">2 hours away" welcome-back card (P2-4)
  useEffect(() => {
    if (snapshot.onboarded === false) return;

    const checkVisitAndLighting = () => {
      const now = Date.now();
      try {
        const manualTheme = readFreshManualThemeOverride();
        if (!manualTheme) {
          const auto = getDefaultThemeByHour();
          if (snapshot.room.theme !== auto.theme && !snapshot.room.timer.active) {
            bridge.interact({ type: 'theme', theme: auto.theme });
          }
        }

        const params = new URLSearchParams(window.location.search);
        const forceAway = params.get('away') === '1';
        const rawLast = localStorage.getItem(LAST_VISIT_STORAGE_KEY);
        const lastAt = rawLast ? parseInt(rawLast, 10) : 0;

        if (forceAway) {
          setWhileAwayInfo(pickWhileAwayStory(3));
        } else if (lastAt > 0 && now - lastAt >= 2 * 3600 * 1000) {
          const hrs = Math.max(2, Math.round((now - lastAt) / (3600 * 1000)));
          setWhileAwayInfo(pickWhileAwayStory(hrs));
        }
        localStorage.setItem(LAST_VISIT_STORAGE_KEY, String(now));
      } catch {
        // ignore storage errors
      }
    };

    checkVisitAndLighting();

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        checkVisitAndLighting();
      }
    };

    let lastTouchWrite = Date.now();
    const touchActiveVisit = () => {
      const now = Date.now();
      if (now - lastTouchWrite < 30_000) return;
      lastTouchWrite = now;
      try {
        localStorage.setItem(LAST_VISIT_STORAGE_KEY, String(now));
      } catch {
        // ignore
      }
    };

    const heartbeatId = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        try {
          localStorage.setItem(LAST_VISIT_STORAGE_KEY, String(Date.now()));
        } catch {
          // ignore
        }
      }
    }, 60_000);

    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pointerdown', touchActiveVisit, { passive: true });
    return () => {
      window.clearInterval(heartbeatId);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pointerdown', touchActiveVisit);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [snapshot.onboarded]);

  // Reviewer Fix #7: When user skipped onboarding ('朋友'), gently ask how to address them on first chat open
  useEffect(() => {
    if (!chatOpen || snapshot.onboarded === false) return;
    try {
      const st = localStorage.getItem(SKIPPED_NICK_STORAGE_KEY);
      if (st === 'need_ask' && snapshot.persona.userNickname === '朋友') {
        localStorage.setItem(SKIPPED_NICK_STORAGE_KEY, 'await_reply');
        bridge.interact({ type: 'ask_nickname_if_skipped' });
      }
    } catch {
      // ignore
    }
  }, [chatOpen, snapshot.onboarded, snapshot.persona.userNickname]);

  // Refresh permissions when returning from Android system settings
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible' && bridge.isNative()) {
        const perms = bridge.refreshPermissions();
        setSnapshot((prev) => ({ ...prev, permissions: perms }));
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, []);

  // Global Kotlin -> JS event subscription
  useEffect(() => {
    return subscribeEvents((ev: MochiEvent) => {
      switch (ev.type) {
        case 'snapshot': {
          const next = (ev.data as AppSnapshotDto | undefined) ?? (ev.snapshot as AppSnapshotDto | undefined) ?? null;
          if (next) {
            setSnapshot(next);
            const deepId =
              (typeof ev.deepLinkTraceId === 'string' && ev.deepLinkTraceId) ||
              (typeof (next as unknown as Record<string, unknown>).deepLinkTraceId === 'string' &&
                ((next as unknown as Record<string, unknown>).deepLinkTraceId as string));
            if (deepId) openBrain('trace', deepId);
          }
          break;
        }

        case 'agent_status': {
          const nested = ev.status as AgentStatusEvent | undefined;
          const phase = (nested?.phase ?? ev.phase ?? 'idle') as AgentStatusEvent['phase'];
          const traceId = String(nested?.traceId ?? ev.traceId ?? '');
          const detail = String(nested?.detail ?? ev.detail ?? '');
          const toolName = (nested?.toolName ?? ev.toolName) as string | undefined;
          if (phase === 'idle') {
            setAgentStatus(null);
            setStreamingText('');
          } else {
            setAgentStatus({ traceId, phase, detail, toolName });
          }
          break;
        }

        case 'agent_token': {
          const tid = String(ev.traceId ?? '');
          const chunk = String(ev.token ?? ev.delta ?? ev.text ?? '');
          if (tid && tid !== streamTraceRef.current) {
            streamTraceRef.current = tid;
            setStreamingText(chunk);
          } else if (ev.reset) {
            setStreamingText(chunk);
          } else if (chunk) {
            setStreamingText((prev) => prev + chunk);
          }
          break;
        }

        case 'message_added': {
          const msg = ev.message as MessageDto | undefined;
          if (!msg) break;
          if (msg.role === 'assistant') {
            setStreamingText('');
            // When not in InSceneVoiceDock (which manages its own call TTS),
            // auto-speak assistant replies when TTS toggle is active so Mochi's 3D mouth lip-syncs!
            if (
              !voiceOpenRef.current &&
              ttsEnabledRef.current &&
              onboardedRef.current &&
              lastAutoSpokenIdRef.current !== msg.id
            ) {
              lastAutoSpokenIdRef.current = msg.id;
              const prefs = loadVoiceGatewayPrefs();
              void speakViaGateway(msg.content, {
                provider: prefs.ttsProvider,
                voice: prefs.ttsVoice,
              });
            }
          }
          setSnapshot((prev) => {
            if (prev.messages.some((m) => m.id === msg.id)) return prev;
            return { ...prev, messages: [...prev.messages, msg] };
          });
          break;
        }

        case 'affect_updated': {
          const affect = ev.affect as AffectDto | undefined;
          if (affect) setSnapshot((prev) => ({ ...prev, affect }));
          break;
        }

        case 'room_updated': {
          const room = ev.room as RoomDto | undefined;
          if (room) setSnapshot((prev) => ({ ...prev, room }));
          break;
        }

        case 'timer_tick': {
          const timer = ev.timer as TimerDto | undefined;
          const rem = typeof ev.remainingSeconds === 'number' ? ev.remainingSeconds : undefined;
          setSnapshot((prev) => ({
            ...prev,
            room: {
              ...prev.room,
              timer: timer ?? (rem !== undefined ? { ...prev.room.timer, remainingSeconds: rem } : prev.room.timer),
            },
          }));
          break;
        }

        case 'trace_updated': {
          const trace = ev.trace as TraceDto | undefined;
          if (!trace) break;
          setSnapshot((prev) => {
            const exists = prev.traces.some((t) => t.id === trace.id);
            const next = exists
              ? prev.traces.map((t) => (t.id === trace.id ? trace : t))
              : [trace, ...prev.traces].slice(0, 40);
            return { ...prev, traces: next };
          });
          break;
        }

        case 'memory_updated': {
          const memories = ev.memories as MemoryDto[] | undefined;
          const openLoops = ev.openLoops as MemoryDto[] | undefined;
          const secretCount = typeof ev.secretCount === 'number' ? ev.secretCount : undefined;
          setSnapshot((prev) => ({
            ...prev,
            memories: memories ?? prev.memories,
            openLoops: openLoops ?? prev.openLoops,
            secretCount: secretCount ?? prev.secretCount,
          }));
          break;
        }

        case 'core_memory_updated': {
          const cm = ev.coreMemory as CoreMemoryDto | undefined;
          if (cm) setSnapshot((prev) => ({ ...prev, coreMemory: cm }));
          break;
        }

        case 'journal_updated': {
          const journal = ev.journal as JournalEntryDto[] | undefined;
          if (journal) setSnapshot((prev) => ({ ...prev, journal }));
          break;
        }

        case 'proactive_scheduled': {
          const delay = typeof ev.delaySeconds === 'number' ? ev.delaySeconds : 10;
          const fireAt = typeof ev.fireAt === 'number' ? ev.fireAt : Date.now() + delay * 1000;
          setProactiveTargetAt(fireAt);
          if (devMode) {
            pushToast(`已预约 ${delay} 秒后触发主动关心`, 'info');
          }
          break;
        }

        case 'proactive_fired': {
          setProactiveTargetAt(null);
          const evalDto = ev.eval as ProactiveEvalDto | undefined;
          const msg = (ev.message as MessageDto | null | undefined) ?? undefined;
          const pStatus = ev.proactiveStatus as ProactiveStatusDto | undefined;
          const traceId = (ev.traceId as string | undefined) ?? msg?.traceId ?? null;
          setSnapshot((prev) => {
            const nextStatus = pStatus
              ? pStatus
              : evalDto
                ? {
                    ...prev.proactiveStatus,
                    lastTriggeredAt: evalDto.triggered ? evalDto.timestamp : prev.proactiveStatus.lastTriggeredAt,
                    recentEvals: [
                      evalDto,
                      ...prev.proactiveStatus.recentEvals.filter((x) => x.id !== evalDto.id),
                    ].slice(0, 16),
                  }
                : prev.proactiveStatus;
            const nextMsgs =
              msg && !prev.messages.some((m) => m.id === msg.id)
                ? [...prev.messages, msg]
                : prev.messages;
            return { ...prev, proactiveStatus: nextStatus, messages: nextMsgs };
          });
          const triggered = evalDto ? evalDto.triggered : Boolean(msg);
          const text = evalDto?.generatedText ?? msg?.content;
          if (triggered && text) {
            setProactiveBanner({ text, traceId, deliveryMode: evalDto?.deliveryMode });
          }
          break;
        }

        case 'sync_progress': {
          if (syncFallbackTimerRef.current !== null) {
            window.clearTimeout(syncFallbackTimerRef.current);
            syncFallbackTimerRef.current = null;
          }
          const step = Number(ev.step ?? ev.index ?? 1);
          const defaultLabels = ['', '记住你的称呼与偏好', '调整说话的语气', '写进小屋手账里'];
          const label = String(ev.label ?? ev.detail ?? defaultLabels[step] ?? '');
          const done = Boolean(ev.done);
          const updatedPersona = ev.persona as PersonaDto | undefined;
          if (updatedPersona) {
            setSnapshot((prev) => ({ ...prev, persona: updatedPersona }));
          }
          setSoulSync({ visible: true, step, label: done ? '好啦，我都记住了～' : label, done });
          if (done) {
            window.setTimeout(() => {
              setSoulSync({ visible: false, step: 0, label: '', done: false });
              const cb = pendingAfterSyncRef.current;
              pendingAfterSyncRef.current = null;
              if (cb) cb();
            }, 560);
          }
          break;
        }

        case 'overlay_updated': {
          const st = ev.overlayState as OverlayStateDto | undefined;
          setSnapshot((prev) => ({
            ...prev,
            overlayState: st ?? {
              running: typeof ev.running === 'boolean' ? ev.running : prev.overlayState.running,
              mode: (ev.mode as OverlayStateDto['mode']) ?? prev.overlayState.mode,
            },
          }));
          break;
        }

        case 'connection_test': {
          setTestingConn(false);
          setConnResult({
            ok: Boolean(ev.ok),
            latencyMs: typeof ev.latencyMs === 'number' ? ev.latencyMs : undefined,
            message: String(ev.message ?? (ev.ok ? '连接成功' : '连接失败')),
          });
          break;
        }

        case 'toast': {
          const msg = String(ev.message ?? '');
          const toneRaw = String(ev.tone ?? 'info');
          const tone = toneRaw === 'success' || toneRaw === 'warn' ? toneRaw : 'info';
          if (msg) pushToast(msg, tone);
          break;
        }
      }
    });
  }, [openBrain, pushToast, devMode]);

  // Onboarding completion handler
  const handleCompleteOnboarding = useCallback((payload: OnboardingPayload) => {
    const res = bridge.completeOnboarding(payload);
    setEconomy(resetEconomy());
    setUnlockedGifts(['teddy_bear']);
    try {
      localStorage.removeItem(MANUAL_THEME_STORAGE_KEY);
      localStorage.setItem(LAST_VISIT_STORAGE_KEY, String(Date.now()));
      if ((payload.userNickname || '').trim() === '朋友' || !(payload.userNickname || '').trim()) {
        localStorage.setItem(SKIPPED_NICK_STORAGE_KEY, 'need_ask');
      } else {
        localStorage.setItem(SKIPPED_NICK_STORAGE_KEY, 'done');
      }
    } catch {
      // ignore
    }
    if (res.snapshot) {
      setSnapshot(res.snapshot);
    } else if (bridge.isNative()) {
      setSnapshot(bridge.getBootstrapState());
    }
  }, []);

  const handleLoadDemoArchive = useCallback(() => {
    bridge.loadDemoArchive();
    setEconomy(loadDemoEconomy());
    setUnlockedGifts(['retro_console', 'teddy_bear']);
    try {
      localStorage.removeItem(LEGACY_MANUAL_THEME_KEY);
      localStorage.removeItem(MANUAL_THEME_STORAGE_KEY);
      localStorage.setItem(SKIPPED_NICK_STORAGE_KEY, 'done');
    } catch {
      // ignore
    }
    const auto = getDefaultThemeByHour();
    bridge.interact({ type: 'theme', theme: auto.theme });
    setSettingsOpen(false);
    if (bridge.isNative()) {
      setSnapshot(bridge.getBootstrapState());
    }
  }, []);

  // Action Handlers
  const handleSendMessage = useCallback((text: string) => {
    const clean = text.trim();
    if (!clean) return;
    stopGatewayTts();
    try {
      if (localStorage.getItem(SKIPPED_NICK_STORAGE_KEY) === 'await_reply') {
        localStorage.setItem(SKIPPED_NICK_STORAGE_KEY, 'done');
        bridge.interact({ type: 'reply_nickname', rawInput: clean });
        return;
      }
    } catch {
      // ignore
    }
    bridge.sendMessage(clean, 'room');
  }, []);

  const handleToggleOverlay = useCallback(
    (explicit?: boolean) => {
      const target = typeof explicit === 'boolean' ? explicit : !snapshot.overlayState.running;
      const res = bridge.toggleOverlay(target);
      if (res.needsPermission) {
        pushToast('请先开启悬浮窗权限哦', 'warn');
        setSettingsOpen(true);
      } else {
        setSnapshot((prev) => ({
          ...prev,
          overlayState: { ...prev.overlayState, running: res.running },
        }));
      }
    },
    [snapshot.overlayState.running, pushToast],
  );

  const handleSwitchToOverlay = useCallback(() => {
    const res = bridge.toggleOverlay(true);
    if (res.needsPermission) {
      pushToast('请先在偏好页开启悬浮窗权限', 'warn');
      setSettingsOpen(true);
      return;
    }
    setSnapshot((prev) => ({ ...prev, overlayState: { ...prev.overlayState, running: true } }));
    bridge.minimizeToHome();
  }, [pushToast]);

  const handleSavePersona = useCallback((persona: PersonaDto) => {
    setSoulSync({ visible: true, step: 1, label: '记住你的称呼与偏好', done: false });
    bridge.savePersona(persona);
    if (syncFallbackTimerRef.current !== null) window.clearTimeout(syncFallbackTimerRef.current);
    syncFallbackTimerRef.current = window.setTimeout(() => {
      setSoulSync({ visible: false, step: 0, label: '', done: false });
      const fresh = bridge.getBootstrapState();
      setSnapshot(fresh);
      const cb = pendingAfterSyncRef.current;
      pendingAfterSyncRef.current = null;
      if (cb) cb();
    }, 10000);
  }, []);

  const handleSaveSettings = useCallback(
    (next: SettingsDto, nextPersona?: PersonaDto) => {
      const res = bridge.updateSettings(next);
      if (res.settings) {
        setSnapshot((prev) => ({ ...prev, settings: res.settings! }));
      } else {
        setSnapshot((prev) => ({ ...prev, settings: next }));
      }
      if (nextPersona) {
        handleSavePersona(nextPersona);
      } else if (!bridge.isNative()) {
        pushToast('偏好已保存', 'success');
      }
      setSettingsOpen(false);
    },
    [pushToast, handleSavePersona],
  );

  const handleTestConnection = useCallback((draft: SettingsDto) => {
    bridge.updateSettings(draft);
    setTestingConn(true);
    setConnResult(null);
    bridge.testConnection();
  }, []);

  const handleSimulateProactive = useCallback(
    (sim: SimulationRequest) => {
      const res = bridge.evaluateProactive(sim);
      if (res.proactiveStatus) {
        setSnapshot((prev) => ({ ...prev, proactiveStatus: res.proactiveStatus! }));
      }
      if (devMode && !res.scheduled && res.eval) {
        const ev = res.eval;
        pushToast(
          ev.triggered
            ? `已触发主动关心 (${ev.score.toFixed(2)} ≥ ${ev.threshold.toFixed(2)})`
            : `已克制抑制 (${ev.score.toFixed(2)} < ${ev.threshold.toFixed(2)})`,
          ev.triggered ? 'success' : 'info',
        );
      }
    },
    [pushToast, devMode],
  );

  const handleSimulateIgnore = useCallback(() => {
    const res = bridge.dismissProactive(true);
    if (res.proactiveStatus) {
      setSnapshot((prev) => ({ ...prev, proactiveStatus: res.proactiveStatus! }));
      if (devMode) {
        pushToast(
          `连续忽略 +1，当前冷却 ${res.proactiveStatus.effectiveCooldownMin} 分钟`,
          'warn',
        );
      }
    }
  }, [pushToast, devMode]);

  const handleResetStreak = useCallback(() => {
    const res = bridge.resetIgnoredStreak();
    if (res.proactiveStatus) {
      setSnapshot((prev) => ({ ...prev, proactiveStatus: res.proactiveStatus! }));
      if (devMode) {
        pushToast('已重置冷却时间', 'success');
      }
    }
  }, [pushToast, devMode]);

  const handleExportTraces = useCallback(() => {
    const raw = bridge.exportTraces();
    if (!bridge.isNative()) {
      bridge.copyToClipboard(raw);
      pushToast(`已复制 ${snapshot.traces.length} 条记录`, 'success');
    }
  }, [snapshot.traces.length, pushToast]);

  const handleRunScenario = useCallback(
    (id: DemoScenarioId) => {
      switch (id) {
        case 'tsundere': {
          const preset = snapshot.personaPresets.find((p) => p.key === 'tsundere');
          setBrainOpen(false);
          if (preset && snapshot.persona.presetKey !== 'tsundere') {
            pendingAfterSyncRef.current = () => {
              setChatOpen(true);
              bridge.sendMessage('你个小傻子', 'room');
            };
            handleSavePersona({
              ...preset.persona,
              userNickname: snapshot.persona.userNickname || preset.persona.userNickname,
            });
          } else {
            setChatOpen(true);
            bridge.sendMessage('你个小傻子', 'room');
          }
          break;
        }
        case 'memory_loops': {
          setBrainOpen(false);
          setChatOpen(true);
          bridge.sendMessage('好想这周末去吃城西那家草莓舒芙蕾呀，明天还要早起准备面试', 'room');
          break;
        }
        case 'conflict_override': {
          setBrainOpen(false);
          setChatOpen(true);
          bridge.sendMessage('我最近戒掉美式了，现在只喝无糖燕麦拿铁', 'room');
          break;
        }
        case 'multi_tool': {
          setBrainOpen(false);
          setChatOpen(false);
          bridge.sendMessage('今天加班好累，能换成雨夜背景陪我看剧 25 分钟吗', 'room');
          break;
        }
        case 'proactive_backoff': {
          setBrainTab('proactive');
          handleSimulateProactive({
            delaySeconds: 10,
            ignoreCooldown: true,
            ignoreQuietHours: true,
            label: '10秒后桌宠主动提醒',
          });
          break;
        }
        case 'privacy_isolation': {
          openHub('vault');
          break;
        }
      }
    },
    [snapshot.personaPresets, snapshot.persona.presetKey, snapshot.persona.userNickname, handleSavePersona, handleSimulateProactive, openHub],
  );

  const handleTimerAction = useCallback((action: 'pause' | 'resume' | 'stop') => {
    bridge.interact({ type: 'timer', action });
  }, []);

  const showOnboarding = snapshot.onboarded === false;

  return (
    <div className="flex h-full w-full items-center justify-center">
      {/* Edge-to-edge on mobile/WebView; warm phone viewport frame on desktop */}
      <div className="relative h-[100dvh] w-full overflow-hidden bg-[#FFF8F0] md:mx-auto md:my-3 md:h-[calc(100vh-24px)] md:max-w-[430px] md:rounded-[40px] md:border md:border-white/75 md:shadow-[0_28px_80px_rgba(62,38,28,0.22)]">
        {/* Primary Companion Room Stage */}
        <RoomStage
          snapshot={snapshot}
          agentStatus={agentStatus}
          streamingText={streamingText}
          proactiveCountdown={proactiveCountdown}
          chatOpen={chatOpen}
          chatVisualState={chatVisualState}
          feedTrayOpen={feedTrayOpen}
          onCloseFeedTray={() => setFeedTrayOpen(false)}
          onBackToInteractFromFeed={() => {
            setFeedTrayOpen(false);
            setInteractOpen(true);
          }}
          equippedHeadwear={economy.equippedHeadwear}
          equippedProp={economy.equippedProp}
          honeyDrops={economy.honeyDrops}
          isPlus={economy.isPlus}
          ambientPlaying={ambientPlaying}
          onToggleAmbient={() => {
            const playing = cozyAudio.toggleAmbient(snapshot.room.theme);
            setAmbientPlaying(playing);
            pushToast(playing ? '已开启小屋环境声音' : '已关闭小屋环境声音', 'info');
          }}
          onLongPressGreeting={() => handleToggleDevMode()}
          voiceOpen={voiceOpen}
          ttsEnabled={ttsEnabled}
          onToggleTts={handleToggleTts}
          onOpenVoice={() => {
            setChatOpen(false);
            setInteractOpen(false);
            setFeedTrayOpen(false);
            setDressOpen(false);
            setHubOpen(false);
            setVoiceOpen(true);
          }}
          onCloseVoice={() => setVoiceOpen(false)}
          onSendVoiceText={handleSendMessage}
          onOpenPolaroid={() => {
            setInteractOpen(false);
            setDressOpen(false);
            setPolaroidOpen(true);
          }}
          onOpenPlus={() => setPlusOpen(true)}
          onOpenChat={() => {
            setVoiceOpen(false);
            setFeedTrayOpen(false);
            setDressOpen(false);
            setChatOpen(true);
          }}
          onOpenInteract={() => {
            setFeedTrayOpen(false);
            setInteractOpen(true);
          }}
          onOpenHub={() => openHub('journal')}
          onOpenBrain={(traceId) => openBrain('trace', traceId ?? null)}
          onOpenSettings={() => {
            setConnResult(null);
            setSettingsOpen(true);
          }}
          onToggleOverlay={() => handleToggleOverlay()}
          onPatMochi={() => bridge.interact({ type: 'poke', source: 'room' })}
          onFeed={(itemId) => {
            bridge.interact({ type: 'feed', itemId });
            setEconomy((prev) => grantHoneyDrops(prev, 5));
          }}
          onTapGift={(giftId) => {
            bridge.interact({ type: 'tap_gift', itemId: giftId });
          }}
          onTimerAction={handleTimerAction}
        />

        {/* First-Time Meeting Ceremony (P0-1) */}
        <OnboardingOverlay visible={showOnboarding} onComplete={handleCompleteOnboarding} />

        {/* Co-Frame Chat Drawer (P1-1) */}
        <ChatDrawer
          open={chatOpen}
          snapshot={snapshot}
          agentStatus={agentStatus}
          streamingText={streamingText}
          devMode={devMode}
          onClose={() => setChatOpen(false)}
          onSend={handleSendMessage}
          onSendPhoto={(caption, imageUrl, visualSummary) => {
            bridge.sendPhotoMessage(caption, imageUrl, visualSummary, 'room');
            setEconomy((prev) => grantHoneyDrops(prev, 10));
          }}
          onOpenTrace={(traceId) => openBrain('trace', traceId)}
          onSwitchToOverlay={handleSwitchToOverlay}
          onVisualStateChange={setChatVisualState}
        />

        {/* Interact Bottom Sheet */}
        <InteractSheet
          open={interactOpen}
          snapshot={snapshot}
          economy={economy}
          unlockedGifts={[...new Set([...unlockedGifts, ...snapshot.room.placedGifts])]}
          onUnlockItem={(kind, id) => {
            const res = unlockWithHoneyDrops(economy, kind, id);
            if (!res.ok) {
              pushToast(`还差一点心意琥珀（需要 ${res.cost} 🍯），去签到领一点吧`, 'warn');
              setPlusOpen(true);
              return false;
            }
            setEconomy(res.next);
            if (kind === 'gift') {
              setUnlockedGifts((prev) => (prev.includes(id) ? prev : [...prev, id]));
            }
            return true;
          }}
          onClose={() => setInteractOpen(false)}
          onOpenFeedingTray={() => setFeedTrayOpen(true)}
          onOpenDressingRoom={() => setDressOpen(true)}
          onOpenPolaroid={() => {
            setInteractOpen(false);
            setPolaroidOpen(true);
          }}
          onOpenPlus={() => setPlusOpen(true)}
          onStartTimer={(activity: TimerActivity, minutes: number) => {
            bridge.interact({ type: 'timer', action: 'start', activity, minutes });
            setEconomy((prev) => grantHoneyDrops(prev, 10));
          }}
          onTimerAction={handleTimerAction}
          onGift={(itemId) => bridge.interact({ type: 'gift', itemId })}
        />

        {/* Full-Screen Dressing Room (P1-2) */}
        <DressingRoomModal
          open={dressOpen}
          snapshot={snapshot}
          economy={economy}
          unlockedGifts={[...new Set([...unlockedGifts, ...snapshot.room.placedGifts])]}
          onClose={() => setDressOpen(false)}
          onChangeOutfit={(outfit: OutfitId) => bridge.interact({ type: 'outfit', outfit })}
          onChangeTheme={(theme: RoomTheme) => {
            try {
              localStorage.removeItem(LEGACY_MANUAL_THEME_KEY);
              localStorage.setItem(
                MANUAL_THEME_STORAGE_KEY,
                JSON.stringify({
                  theme,
                  period: getDayPeriodByHour().period,
                  ts: Date.now(),
                }),
              );
            } catch {
              // ignore
            }
            bridge.interact({ type: 'theme', theme });
          }}
          onEquipAccessory={(slot, id) => {
            setEconomy((prev) => equipAccessory(prev, slot, id));
          }}
          onUnlockItem={(kind, id) => {
            const res = unlockWithHoneyDrops(economy, kind, id);
            if (!res.ok) {
              pushToast(`还差一点心意琥珀（需要 ${res.cost} 🍯），去签到领一点吧`, 'warn');
              setPlusOpen(true);
              return false;
            }
            setEconomy(res.next);
            return true;
          }}
          onOpenPolaroid={() => {
            setDressOpen(false);
            setPolaroidOpen(true);
          }}
        />

        {/* Hub / Scrapbook Sheet (P1-3) */}
        <HubSheet
          open={hubOpen}
          initialTab={hubTab}
          snapshot={snapshot}
          devMode={devMode}
          onClose={() => setHubOpen(false)}
          onSavePersona={handleSavePersona}
          onResumeLoop={(loop) => {
            setHubOpen(false);
            setChatOpen(true);
            bridge.interact({ type: 'resume_loop', loopId: loop.id, content: loop.content });
          }}
          onResolveLoop={(loopId) => {
            bridge.interact({ type: 'resolve_loop', loopId });
            setEconomy((prev) => grantHoneyDrops(prev, 15));
          }}
          onAddMemory={(memoryType, content) => {
            bridge.interact({ type: 'add_memory', memoryType, content });
            setEconomy((prev) => grantHoneyDrops(prev, 10));
          }}
          onEditMemory={(memoryId, content) => {
            bridge.interact({ type: 'edit_memory', memoryId, content });
          }}
          onDeleteMemory={(memoryId) => bridge.interact({ type: 'delete_memory', memoryId })}
          onToggleOverlay={(enable) => handleToggleOverlay(enable)}
          onRequestOverlayPerm={() => bridge.requestOverlayPermission()}
          onRequestNotifPerm={() => bridge.requestNotificationPermission()}
          onRefreshPerms={() => {
            const perms = bridge.refreshPermissions();
            setSnapshot((prev) => ({ ...prev, permissions: perms }));
          }}
          onMinimizeToHome={() => bridge.minimizeToHome()}
          onOpenRagAudit={(q) => openBrain('rag', null, q ?? '')}
          onSecretCountChange={(count) => setSnapshot((prev) => ({ ...prev, secretCount: count }))}
          onToast={pushToast}
        />

        {/* Agent Brain Inspector (Developer Mode Only) */}
        <BrainInspector
          open={brainOpen}
          initialTab={brainTab}
          initialTraceId={brainTraceId}
          initialRagQuery={brainRagQuery}
          snapshot={snapshot}
          proactiveCountdown={proactiveCountdown}
          onClose={() => setBrainOpen(false)}
          onExportTraces={handleExportTraces}
          onSimulateProactive={handleSimulateProactive}
          onSimulateIgnore={handleSimulateIgnore}
          onResetStreak={handleResetStreak}
          onToggleUsageStats={(enable) => {
            const next = { ...snapshot.settings, enableUsageStats: enable };
            bridge.updateSettings(next);
            setSnapshot((prev) => ({ ...prev, settings: next }));
          }}
          onRequestUsageStatsPerm={() => bridge.requestUsageStatsPermission()}
          onRunScenario={handleRunScenario}
        />

        {/* Settings Modal */}
        <SettingsModal
          open={settingsOpen}
          settings={snapshot.settings}
          persona={snapshot.persona}
          personaPresets={snapshot.personaPresets}
          overlayState={snapshot.overlayState}
          permissions={snapshot.permissions}
          ambientPlaying={ambientPlaying}
          isNativeAndroid={snapshot.isNativeAndroid}
          devMode={devMode}
          honeyDrops={economy.honeyDrops}
          isPlus={economy.isPlus}
          connectionResult={connResult}
          testingConnection={testingConn}
          onClose={() => setSettingsOpen(false)}
          onSave={handleSaveSettings}
          onToggleAmbient={() => {
            const playing = cozyAudio.toggleAmbient(snapshot.room.theme);
            setAmbientPlaying(playing);
          }}
          onToggleOverlay={(enable) => handleToggleOverlay(enable)}
          onRequestOverlayPerm={() => bridge.requestOverlayPermission()}
          onOpenPlus={() => setPlusOpen(true)}
          onToggleDevMode={handleToggleDevMode}
          onOpenBrain={() => openBrain('trace', null)}
          onLoadDemoArchive={handleLoadDemoArchive}
          onTestConnection={handleTestConnection}
          onResetDemoData={() => {
            bridge.resetDemoData();
            setEconomy(resetEconomy());
            setUnlockedGifts([]);
            if (bridge.isNative()) {
              setSnapshot(bridge.getBootstrapState());
            }
          }}
        />

        {/* Warm Persona Sync Overlay */}
        <SoulSyncOverlay state={soulSync} />

        {/* "While You Were Away" Illustrated Welcome-Back Card (P2-4) */}
        <WhileAwayCard
          info={whileAwayInfo}
          petName={snapshot.persona.name}
          onDismiss={() => setWhileAwayInfo(null)}
        />

        {/* Polaroid Social Keepsake Creator (P2-2) */}
        <PolaroidModal
          open={polaroidOpen}
          snapshot={snapshot}
          onClose={() => setPolaroidOpen(false)}
          onToast={pushToast}
        />

        {/* Mochi Plus & Honey Drops Center (P2-3) */}
        <PlusModal
          open={plusOpen}
          honeyDrops={economy.honeyDrops}
          isPlus={economy.isPlus}
          checkedInToday={isCheckedInToday(economy)}
          petName={snapshot.persona.name}
          onCheckIn={() => {
            const { next, gained } = performDailyCheckIn(economy);
            setEconomy(next);
            if (gained > 0) {
              cozyAudio.playChime('sparkle');
              pushToast(`今日签到好心情 · 心意琥珀 +${gained} 🍯`, 'success');
            }
          }}
          onActivatePlus={(plan) => {
            const next = activateMochiPlus(economy, plan);
            setEconomy(next);
            pushToast(
              `已开启${plan === 'annual' ? '年度' : '月度'}长久陪伴礼遇`,
              'success',
            );
          }}
          onOpenDressingRoom={() => setDressOpen(true)}
          onClose={() => setPlusOpen(false)}
        />

        {/* Proactive Care Floating Card (Warm Cream Aesthetic, Zero Technical Tags) */}
        {proactiveBanner && (
          <div className="animate-bubble-in absolute inset-x-3.5 top-[max(env(safe-area-inset-top),18px)] z-50">
            <div className="rounded-[24px] border border-[#F0D9BE] bg-[#FFF8F0]/95 p-4 text-[#3E261C] shadow-[0_18px_46px_rgba(44,24,12,0.18)] backdrop-blur-2xl">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-1.5 text-[12px] font-semibold text-[#D67518]">
                  <BellRing className="h-3.5 w-3.5" />
                  <span>{snapshot.persona.name}惦记着你</span>
                  {devMode && proactiveBanner.deliveryMode && (
                    <span className="rounded bg-amber-100 px-1.5 py-[1px] font-mono text-[11px] text-amber-800">
                      {proactiveBanner.deliveryMode}
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setProactiveBanner(null);
                    handleSimulateIgnore();
                  }}
                  aria-label="关闭提醒"
                  className="text-[#7B5443]/60 hover:text-[#3E261C]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <p className="mt-1.5 text-[14px] leading-relaxed text-[#3E261C]">{proactiveBanner.text}</p>
              <div className="mt-3 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setProactiveBanner(null);
                    handleSimulateIgnore();
                  }}
                  className="rounded-full border border-[#EAD8C5] bg-white px-3.5 py-1.5 text-[12px] font-medium text-[#7B5443] hover:bg-[#FFFDF9]"
                >
                  稍后再说
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setProactiveBanner(null);
                    bridge.dismissProactive(false);
                    setBrainOpen(false);
                    setHubOpen(false);
                    setChatOpen(true);
                  }}
                  className="inline-flex items-center gap-1 rounded-full bg-gradient-to-r from-[#F6A94B] to-[#ED8D2B] px-3.5 py-1.5 text-[12px] font-semibold text-white shadow-sm"
                >
                  <MessageCircle className="h-3.5 w-3.5" />
                  <span>去聊聊</span>
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Single Warm Cream Toast (Never Stacks, Never Dark Neon) */}
        {toast && (
          <div className="pointer-events-none absolute inset-x-4 top-[max(env(safe-area-inset-top),64px)] z-50 flex justify-center">
            <div
              key={toast.id}
              className="animate-bubble-in inline-flex max-w-[90%] items-center gap-2 rounded-full border border-[#EAD6BE] bg-[#FFF8F0]/95 px-4 py-2 text-[12.5px] font-medium text-[#3E261C] shadow-[0_10px_28px_rgba(44,24,12,0.14)] backdrop-blur-xl"
            >
              {toast.tone === 'success' ? (
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#ED8D2B]" />
              ) : toast.tone === 'warn' ? (
                <TriangleAlert className="h-3.5 w-3.5 shrink-0 text-rose-500" />
              ) : (
                <Heart className="h-3.5 w-3.5 shrink-0 fill-[#F6A94B] text-[#F6A94B]" />
              )}
              <span className="truncate">{toast.message}</span>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default App;
