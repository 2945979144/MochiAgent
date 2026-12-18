import React, { useCallback, useEffect, useRef, useState } from 'react';
import { BellRing, CheckCircle2, Info, MessageCircle, TriangleAlert, X } from 'lucide-react';
import { cozyAudio } from './audio';
import { bridge, subscribeEvents, type SimulationRequest } from './bridge';
import { BrainInspector, type BrainTab } from './components/BrainInspector';
import type { DemoScenarioId } from './components/brain/DemoScriptTab';
import { ChatDrawer } from './components/ChatDrawer';
import { HubSheet, type HubTab } from './components/HubSheet';
import { InteractSheet } from './components/InteractSheet';
import { PlusModal } from './components/PlusModal';
import { PolaroidModal } from './components/PolaroidModal';
import { RoomStage } from './components/RoomStage';
import { SettingsModal, type ConnectionTestResult } from './components/SettingsModal';
import { SoulSyncOverlay, type SoulSyncState } from './components/SoulSyncOverlay';
import { VoiceCallModal } from './components/VoiceCallModal';
import {
  activateMochiPlus,
  grantHoneyDrops,
  isCheckedInToday,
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

export const App: React.FC = () => {
  const [snapshot, setSnapshot] = useState<AppSnapshotDto>(() => bridge.getBootstrapState());
  const [agentStatus, setAgentStatus] = useState<AgentStatusEvent | null>(null);
  const [streamingText, setStreamingText] = useState('');
  const streamTraceRef = useRef<string>('');

  // Sheets & Modals
  const [chatOpen, setChatOpen] = useState(false);
  const [interactOpen, setInteractOpen] = useState(false);
  const [hubOpen, setHubOpen] = useState(false);
  const [hubTab, setHubTab] = useState<HubTab>('persona');
  const [brainOpen, setBrainOpen] = useState(false);
  const [brainTab, setBrainTab] = useState<BrainTab>('trace');
  const [brainTraceId, setBrainTraceId] = useState<string | null>(null);
  const [brainRagQuery, setBrainRagQuery] = useState<string>('');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [voiceOpen, setVoiceOpen] = useState(false);
  const [polaroidOpen, setPolaroidOpen] = useState(false);
  const [plusOpen, setPlusOpen] = useState(false);

  // Commercial economy & ambient soundscape
  const [economy, setEconomy] = useState<EconomyState>(() => loadEconomy());
  const [unlockedGifts, setUnlockedGifts] = useState<string[]>(() => ['retro_console', 'teddy_bear']);
  const [ambientPlaying, setAmbientPlaying] = useState<boolean>(() => cozyAudio.isAmbientPlaying());

  useEffect(() => {
    cozyAudio.setTheme(snapshot.room.theme);
  }, [snapshot.room.theme]);

  // Sync, Connection, Toasts, Proactive
  const [soulSync, setSoulSync] = useState<SoulSyncState>({ visible: false, step: 0, label: '', done: false });
  const [testingConn, setTestingConn] = useState(false);
  const [connResult, setConnResult] = useState<ConnectionTestResult | null>(null);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const toastIdRef = useRef(0);

  const [proactiveTargetAt, setProactiveTargetAt] = useState<number | null>(null);
  const [proactiveCountdown, setProactiveCountdown] = useState<number | null>(null);
  const [proactiveBanner, setProactiveBanner] = useState<ProactiveBannerState | null>(null);

  const pendingAfterSyncRef = useRef<(() => void) | null>(null);
  const syncFallbackTimerRef = useRef<number | null>(null);

  const pushToast = useCallback((message: string, tone: 'info' | 'success' | 'warn' = 'info') => {
    const id = ++toastIdRef.current;
    setToasts((prev) => [...prev.slice(-2), { id, message, tone }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3000);
  }, []);

  const openBrain = useCallback((tab: BrainTab = 'trace', traceId?: string | null, ragQuery?: string) => {
    setChatOpen(false);
    setInteractOpen(false);
    setHubOpen(false);
    setSettingsOpen(false);
    setBrainTab(tab);
    if (traceId !== undefined) setBrainTraceId(traceId);
    if (ragQuery !== undefined) setBrainRagQuery(ragQuery);
    setBrainOpen(true);
  }, []);

  const openHub = useCallback((tab: HubTab = 'persona') => {
    setChatOpen(false);
    setInteractOpen(false);
    setBrainOpen(false);
    setSettingsOpen(false);
    setHubTab(tab);
    setHubOpen(true);
  }, []);

  // Deep link handling (?traceId=... or window.__mochiDeepLinkTraceId / __mochiOpenTrace)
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

  // Refresh permissions & state when returning from Android system settings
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
          pushToast(`已预约 ${delay} 秒后触发主动关心，可先切回桌面观察！`, 'info');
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
          const defaultLabels = ['', '解析性格与经历', '编译语感与行为策略', '同步至记忆与桌面悬浮窗'];
          const label = String(ev.label ?? ev.detail ?? defaultLabels[step] ?? '');
          const done = Boolean(ev.done);
          const updatedPersona = ev.persona as PersonaDto | undefined;
          if (updatedPersona) {
            setSnapshot((prev) => ({ ...prev, persona: updatedPersona }));
          }
          setSoulSync({ visible: true, step, label: done ? '灵魂同步完成' : label, done });
          if (done) {
            window.setTimeout(() => {
              setSoulSync({ visible: false, step: 0, label: '', done: false });
              const cb = pendingAfterSyncRef.current;
              pendingAfterSyncRef.current = null;
              if (cb) cb();
            }, 680);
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
  }, [openBrain, pushToast]);

  // Action Handlers
  const handleSendMessage = useCallback((text: string) => {
    const clean = text.trim();
    if (!clean) return;
    bridge.sendMessage(clean, 'room');
  }, []);

  const handleToggleOverlay = useCallback(
    (explicit?: boolean) => {
      const target = typeof explicit === 'boolean' ? explicit : !snapshot.overlayState.running;
      const res = bridge.toggleOverlay(target);
      if (res.needsPermission) {
        pushToast('请先授予悬浮窗权限后再开启桌宠', 'warn');
        openHub('overlay');
      } else {
        setSnapshot((prev) => ({
          ...prev,
          overlayState: { ...prev.overlayState, running: res.running },
        }));
      }
    },
    [snapshot.overlayState.running, pushToast, openHub],
  );

  const handleSwitchToOverlay = useCallback(() => {
    const res = bridge.toggleOverlay(true);
    if (res.needsPermission) {
      pushToast('请先在桌宠页授予悬浮窗权限', 'warn');
      openHub('overlay');
      return;
    }
    setSnapshot((prev) => ({ ...prev, overlayState: { ...prev.overlayState, running: true } }));
    bridge.minimizeToHome();
  }, [pushToast, openHub]);

  const handleSavePersona = useCallback(
    (persona: PersonaDto) => {
      setSoulSync({ visible: true, step: 1, label: '解析性格与经历', done: false });
      bridge.savePersona(persona);
      // Safety fallback in case native backend finishes without emitting done
      if (syncFallbackTimerRef.current !== null) window.clearTimeout(syncFallbackTimerRef.current);
      syncFallbackTimerRef.current = window.setTimeout(() => {
        setSoulSync({ visible: false, step: 0, label: '', done: false });
        const fresh = bridge.getBootstrapState();
        setSnapshot(fresh);
        const cb = pendingAfterSyncRef.current;
        pendingAfterSyncRef.current = null;
        if (cb) cb();
      }, 12000);
    },
    [],
  );

  const handleSaveSettings = useCallback(
    (next: SettingsDto) => {
      const res = bridge.updateSettings(next);
      if (res.settings) {
        setSnapshot((prev) => ({ ...prev, settings: res.settings! }));
      } else {
        setSnapshot((prev) => ({ ...prev, settings: next }));
      }
      if (!bridge.isNative()) {
        pushToast('配置已保存', 'success');
      }
      setSettingsOpen(false);
    },
    [pushToast],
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
      if (!res.scheduled && res.eval) {
        const ev = res.eval;
        pushToast(
          ev.triggered
            ? `已触发主动关心 (${ev.score.toFixed(2)} ≥ ${ev.threshold.toFixed(2)})`
            : `已克制抑制 (${ev.score.toFixed(2)} < ${ev.threshold.toFixed(2)})`,
          ev.triggered ? 'success' : 'info',
        );
      }
    },
    [pushToast],
  );

  const handleSimulateIgnore = useCallback(() => {
    const res = bridge.dismissProactive(true);
    if (res.proactiveStatus) {
      setSnapshot((prev) => ({ ...prev, proactiveStatus: res.proactiveStatus! }));
      pushToast(
        `连续忽略 +1 (streak=${res.proactiveStatus.ignoredStreak})，有效冷却 ${res.proactiveStatus.effectiveCooldownMin}m`,
        'warn',
      );
    }
  }, [pushToast]);

  const handleResetStreak = useCallback(() => {
    const res = bridge.resetIgnoredStreak();
    if (res.proactiveStatus) {
      setSnapshot((prev) => ({ ...prev, proactiveStatus: res.proactiveStatus! }));
      pushToast('已重置 ignored_streak 与冷却时间', 'success');
    }
  }, [pushToast]);

  const handleExportTraces = useCallback(() => {
    const raw = bridge.exportTraces();
    if (!bridge.isNative()) {
      bridge.copyToClipboard(raw);
      pushToast(`已复制 ${snapshot.traces.length} 条 Trace JSON 到剪贴板`, 'success');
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
          const before = bridge.queryMemories('咖啡', false, 3);
          const old = before.hits.find((h) => h.memory.status === 'active');
          if (old) {
            pushToast(`更新前记忆：「${old.memory.content.slice(0, 18)}」`, 'info');
          }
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
          pushToast('初始保护码为 0000，封存后可点击跳转验证 SQL 层 0 泄露', 'info');
          break;
        }
      }
    },
    [snapshot.personaPresets, snapshot.persona.presetKey, snapshot.persona.userNickname, handleSavePersona, pushToast, handleSimulateProactive, openHub],
  );

  const handleTimerAction = useCallback((action: 'pause' | 'resume' | 'stop') => {
    bridge.interact({ type: 'timer', action });
  }, []);

  return (
    <div className="flex h-full w-full items-center justify-center">
      {/* Edge-to-edge on mobile/WebView; sleek phone viewport frame on desktop */}
      <div className="relative h-[100dvh] w-full overflow-hidden bg-[#1f1410] md:mx-auto md:my-3 md:h-[calc(100vh-24px)] md:max-w-[430px] md:rounded-[40px] md:border md:border-white/20 md:shadow-[0_30px_90px_rgba(0,0,0,0.65)]">
        {/* Primary Companion Room Stage */}
        <RoomStage
          snapshot={snapshot}
          agentStatus={agentStatus}
          streamingText={streamingText}
          proactiveCountdown={proactiveCountdown}
          chatOpen={chatOpen}
          honeyDrops={economy.honeyDrops}
          isPlus={economy.isPlus}
          ambientPlaying={ambientPlaying}
          onToggleAmbient={() => {
            const playing = cozyAudio.toggleAmbient(snapshot.room.theme);
            setAmbientPlaying(playing);
            pushToast(playing ? '已开启小屋环境声景' : '已静音环境声景', 'info');
          }}
          onOpenVoice={() => {
            setChatOpen(false);
            setInteractOpen(false);
            setHubOpen(false);
            setVoiceOpen(true);
          }}
          onOpenPolaroid={() => {
            setInteractOpen(false);
            setPolaroidOpen(true);
          }}
          onOpenPlus={() => setPlusOpen(true)}
          onOpenChat={() => setChatOpen(true)}
          onOpenInteract={() => setInteractOpen(true)}
          onOpenHub={() => openHub('persona')}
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
            if (bridge.isNative()) {
              const gift = snapshot.gifts.find((g) => g.id === giftId);
              pushToast(`轻轻碰了碰「${gift?.name ?? '小礼物'}」`, 'info');
              bridge.interact({ type: 'poke', source: 'room' });
            } else {
              bridge.interact({ type: 'tap_gift', itemId: giftId });
            }
          }}
          onTimerAction={handleTimerAction}
        />

        {/* Chat Drawer */}
        <ChatDrawer
          open={chatOpen}
          snapshot={snapshot}
          agentStatus={agentStatus}
          streamingText={streamingText}
          onClose={() => setChatOpen(false)}
          onSend={handleSendMessage}
          onSendPhoto={(caption, imageUrl, visualSummary) => {
            bridge.sendPhotoMessage(caption, imageUrl, visualSummary, 'room');
            setEconomy((prev) => grantHoneyDrops(prev, 10));
          }}
          onOpenTrace={(traceId) => openBrain('trace', traceId)}
          onSwitchToOverlay={handleSwitchToOverlay}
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
              pushToast(`心意琥珀不足（需 ${res.cost} 🍯），每日签到或专注即可获取`, 'warn');
              setPlusOpen(true);
              return false;
            }
            setEconomy(res.next);
            if (kind === 'gift') {
              setUnlockedGifts((prev) => (prev.includes(id) ? prev : [...prev, id]));
            }
            pushToast(res.cost > 0 ? `解锁成功 · 消耗 ${res.cost} 🍯` : 'Mochi Plus 尊享免费解锁 ✦', 'success');
            return true;
          }}
          onClose={() => setInteractOpen(false)}
          onOpenPolaroid={() => {
            setInteractOpen(false);
            setPolaroidOpen(true);
          }}
          onStartTimer={(activity: TimerActivity, minutes: number) => {
            bridge.interact({ type: 'timer', action: 'start', activity, minutes });
            setEconomy((prev) => grantHoneyDrops(prev, 10));
          }}
          onTimerAction={handleTimerAction}
          onFeed={(itemId) => {
            bridge.interact({ type: 'feed', itemId });
            setEconomy((prev) => grantHoneyDrops(prev, 5));
          }}
          onGift={(itemId) => bridge.interact({ type: 'gift', itemId })}
          onChangeOutfit={(outfit: OutfitId) => bridge.interact({ type: 'outfit', outfit })}
          onChangeTheme={(theme: RoomTheme) => bridge.interact({ type: 'theme', theme })}
        />

        {/* Hub / Archive Full Sheet */}
        <HubSheet
          open={hubOpen}
          initialTab={hubTab}
          snapshot={snapshot}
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
          onDeleteMemory={(memoryId) => bridge.interact({ type: 'delete_memory', memoryId })}
          onToggleOverlay={(enable) => handleToggleOverlay(enable)}
          onRequestOverlayPerm={() => bridge.requestOverlayPermission()}
          onRequestNotifPerm={() => bridge.requestNotificationPermission()}
          onRefreshPerms={() => {
            const perms = bridge.refreshPermissions();
            setSnapshot((prev) => ({ ...prev, permissions: perms }));
            pushToast('已刷新权限状态', 'info');
          }}
          onMinimizeToHome={() => bridge.minimizeToHome()}
          onOpenRagAudit={(q) => openBrain('rag', null, q ?? '')}
          onSecretCountChange={(count) => setSnapshot((prev) => ({ ...prev, secretCount: count }))}
          onToast={pushToast}
        />

        {/* Agent Brain Inspector (Obsidian Observatory) */}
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
          isNativeAndroid={snapshot.isNativeAndroid}
          connectionResult={connResult}
          testingConnection={testingConn}
          onClose={() => setSettingsOpen(false)}
          onSave={handleSaveSettings}
          onTestConnection={handleTestConnection}
          onResetDemoData={() => {
            bridge.resetDemoData();
            setEconomy(resetEconomy());
            setUnlockedGifts(['retro_console', 'teddy_bear']);
            if (bridge.isNative()) {
              setSnapshot(bridge.getBootstrapState());
            }
          }}
        />

        {/* AI Soul Re-Sync Modal */}
        <SoulSyncOverlay state={soulSync} />

        {/* Live Voice Companionship Cabin */}
        <VoiceCallModal
          open={voiceOpen}
          snapshot={snapshot}
          agentStatus={agentStatus}
          streamingText={streamingText}
          onClose={() => setVoiceOpen(false)}
          onSendVoiceText={(text) => {
            bridge.sendMessage(text, 'room');
          }}
        />

        {/* Polaroid Keepsake Card Generator */}
        <PolaroidModal
          open={polaroidOpen}
          snapshot={snapshot}
          onClose={() => setPolaroidOpen(false)}
          onToast={pushToast}
        />

        {/* Mochi Plus & Honey Drops Center */}
        <PlusModal
          open={plusOpen}
          honeyDrops={economy.honeyDrops}
          isPlus={economy.isPlus}
          checkedInToday={isCheckedInToday(economy)}
          onCheckIn={() => {
            const { next, gained } = performDailyCheckIn(economy);
            setEconomy(next);
            if (gained > 0) {
              cozyAudio.playChime('sparkle');
              pushToast(`今日签到成功 · 心意琥珀 +${gained} 🍯`, 'success');
            }
          }}
          onActivatePlus={(plan) => {
            const next = activateMochiPlus(economy, plan);
            setEconomy(next);
            pushToast(
              `欢迎加入 Mochi Plus（${plan === 'annual' ? '年度灵魂伴侣' : '月度灵魂伴侣'}）✦`,
              'success',
            );
          }}
          onClose={() => setPlusOpen(false)}
        />

        {/* Scheduled Proactive Countdown Banner (when inside sheets/BrainInspector) */}
        {proactiveCountdown !== null && proactiveCountdown > 0 && (brainOpen || hubOpen || chatOpen) && (
          <div className="pointer-events-none absolute inset-x-4 bottom-5 z-50 flex justify-center">
            <div className="inline-flex items-center gap-2 rounded-full border border-amber-400/45 bg-[#120d08]/95 px-4 py-2 text-[11.5px] font-medium text-amber-100 shadow-2xl backdrop-blur-xl">
              <BellRing className="h-3.5 w-3.5 animate-pulse text-amber-300" />
              <span>桌宠主动提醒</span>
              <span className="font-mono font-bold text-amber-300 tabular-nums">{proactiveCountdown}s</span>
              <span className="text-[10px] text-amber-200/75">· 可切回桌面</span>
            </div>
          </div>
        )}

        {/* Proactive Fired Floating Card */}
        {proactiveBanner && (
          <div className="animate-bubble-in absolute inset-x-3.5 top-[max(env(safe-area-inset-top),18px)] z-50">
            <div className="rounded-2xl border border-amber-300/60 bg-[#17110d]/95 p-3.5 text-cream-50 shadow-[0_18px_48px_rgba(0,0,0,0.55)] backdrop-blur-2xl">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-1.5 text-[11px] font-semibold text-amber-300">
                  <BellRing className="h-3.5 w-3.5" />
                  <span>{snapshot.persona.name}的主动关心</span>
                  {proactiveBanner.deliveryMode && (
                    <span className="rounded bg-amber-400/15 px-1.5 py-[1px] font-mono text-[9px] text-amber-200">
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
                  aria-label="忽略提醒"
                  className="text-cream-100/60 hover:text-cream-50"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
              <p className="mt-1.5 text-[12.5px] leading-relaxed text-cream-100">{proactiveBanner.text}</p>
              <div className="mt-2.5 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setProactiveBanner(null);
                    handleSimulateIgnore();
                  }}
                  className="rounded-full border border-white/15 px-3 py-1 text-[11px] text-cream-100/80 hover:bg-white/10"
                >
                  先忽略 (+退避)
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
                  className="inline-flex items-center gap-1 rounded-full bg-amber-400 px-3 py-1 text-[11px] font-semibold text-cocoa-900"
                >
                  <MessageCircle className="h-3 w-3" />
                  去聊聊
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Toast Stack */}
        {toasts.length > 0 && (
          <div className="pointer-events-none absolute inset-x-4 bottom-[84px] z-50 flex flex-col items-center gap-1.5">
            {toasts.map((t) => (
              <div
                key={t.id}
                className={`animate-bubble-in inline-flex max-w-[92%] items-center gap-1.5 rounded-full border px-3.5 py-2 text-[11.5px] font-medium shadow-xl backdrop-blur-xl ${
                  t.tone === 'success'
                    ? 'border-emerald-300/45 bg-[#0e1f19]/95 text-emerald-100'
                    : t.tone === 'warn'
                      ? 'border-amber-300/45 bg-[#23180d]/95 text-amber-100'
                      : 'border-white/20 bg-[#141720]/90 text-slate-100'
                }`}
              >
                {t.tone === 'success' ? (
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                ) : t.tone === 'warn' ? (
                  <TriangleAlert className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                ) : (
                  <Info className="h-3.5 w-3.5 shrink-0 text-cyan-300" />
                )}
                <span className="truncate">{t.message}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};

export default App;
