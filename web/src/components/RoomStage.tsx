import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AudioLines,
  BellRing,
  BookOpen,
  Camera,
  Cpu,
  Heart,
  Loader2,
  Music,
  Pause,
  PictureInPicture2,
  Play,
  Settings,
  Sparkles,
  Square,
  Volume2,
  X,
} from 'lucide-react';
import { cozyAudio } from '../audio';
import type {
  AgentStatusEvent,
  AppSnapshotDto,
  FoodItemDto,
  MessageDto,
  Mood,
  RoomTheme,
} from '../types';
import {
  formatDuration,
  getAffinityTier,
  getMochiSprite,
  getMoodMeta,
  getOutfitAura,
  getSourceMeta,
  getTimeGreeting,
  mediaUrl,
} from '../utils';
import { AmbientParticles } from './AmbientParticles';

type AutonomousActivity = 'center' | 'window' | 'console' | 'doze';

interface HeartBurst {
  id: number;
  x: number;
  y: number;
  hx: string;
  hr: string;
  color: string;
  size: number;
  glyph: string;
}

interface FeedBurst {
  id: number;
  cx: string;
  cy: string;
  cr: string;
  color: string;
  size: number;
  glyph: string;
}

interface DragSnackState {
  item: FoodItemDto;
  pointerId: number;
  startX: number;
  startY: number;
  clientX: number;
  clientY: number;
  moved: boolean;
  isNear: boolean;
}

const FALLBACK_FOODS: FoodItemDto[] = [
  { id: 'honey_pancake', name: '蜂蜜松饼', emoji: '🥞', tag: '最爱', hungerGain: 26, affinityHint: '好感 +3' },
  { id: 'strawberry_shake', name: '草莓奶昔', emoji: '🍓', tag: '超喜欢', hungerGain: 18, affinityHint: '心情大好' },
  { id: 'bear_cookie', name: '熊掌曲奇', emoji: '🍪', tag: '爱吃', hungerGain: 14, affinityHint: '活力 +6' },
  { id: 'bitter_juice', name: '苦瓜青汁', emoji: '🥬', tag: '讨厌', hungerGain: 6, affinityHint: '会炸毛' },
];

const ACTIVITY_X: Record<AutonomousActivity, number> = {
  center: 0,
  window: 46,
  console: -48,
  doze: 12,
};

function getActivityThought(activity: AutonomousActivity, theme: RoomTheme): string | null {
  if (activity === 'console') return '差一点就通关啦 🎮';
  if (activity === 'window') {
    switch (theme) {
      case 'rainy':
        return '听雨滴敲窗户 🌧';
      case 'sakura':
        return '有花瓣飘过去啦 🌸';
      case 'starry':
        return '今晚有流星吗 ✦';
      default:
        return '晚霞好软呀…';
    }
  }
  return null;
}

export interface RoomStageProps {
  snapshot: AppSnapshotDto;
  agentStatus: AgentStatusEvent | null;
  streamingText: string;
  proactiveCountdown: number | null;
  chatOpen: boolean;
  onOpenChat: () => void;
  onOpenInteract: () => void;
  onOpenHub: () => void;
  onOpenBrain: (traceId?: string | null) => void;
  onOpenSettings: () => void;
  onToggleOverlay: () => void;
  onPatMochi: () => void;
  onTapGift: (giftId: string) => void;
  onTimerAction: (action: 'pause' | 'resume' | 'stop') => void;
  onFeed?: (itemId: string) => void;
  honeyDrops?: number;
  isPlus?: boolean;
  ambientPlaying?: boolean;
  onToggleAmbient?: () => void;
  onOpenVoice?: () => void;
  onOpenPolaroid?: () => void;
  onOpenPlus?: () => void;
}

const THEMES: RoomTheme[] = ['sunset', 'sakura', 'starry', 'rainy'];

const GIFT_SLOTS: Record<
  string,
  { file: string; label: string; className: string; shadowClass: string; glow?: boolean }
> = {
  retro_console: {
    file: 'gift_console.png',
    label: '复古掌机',
    className: 'left-4 bottom-[106px] w-[66px]',
    shadowClass: '-mt-1.5 h-2.5 w-[74%]',
  },
  teddy_bear: {
    file: 'gift_teddy.png',
    label: '泰迪小熊',
    className: 'left-5 bottom-[174px] w-[78px]',
    shadowClass: '-mt-2 h-3 w-[78%]',
  },
  lop_bunny: {
    file: 'gift_bunny.png',
    label: '垂耳兔玩偶',
    className: 'right-4 bottom-[132px] w-[80px]',
    shadowClass: '-mt-2 h-3 w-[76%]',
  },
  star_lamp: {
    file: 'gift_lamp.png',
    label: '星空夜灯',
    className: 'right-5 bottom-[244px] w-[62px]',
    shadowClass: '-mt-1.5 h-2.5 w-[68%]',
    glow: true,
  },
};

function getWindowBeamStyle(theme: RoomTheme): string {
  switch (theme) {
    case 'sakura':
      return 'linear-gradient(128deg, rgba(255,232,240,0.24) 0%, rgba(251,182,206,0.09) 38%, rgba(255,255,255,0) 70%)';
    case 'starry':
      return 'linear-gradient(132deg, rgba(199,210,254,0.18) 0%, rgba(129,140,248,0.07) 42%, rgba(15,23,42,0) 72%)';
    case 'rainy':
      return 'radial-gradient(ellipse at 74% 38%, rgba(251,191,36,0.16) 0%, rgba(245,158,11,0.05) 45%, transparent 72%)';
    default:
      return 'linear-gradient(126deg, rgba(255,216,155,0.24) 0%, rgba(251,146,60,0.09) 40%, rgba(255,255,255,0) 72%)';
  }
}

export const RoomStage: React.FC<RoomStageProps> = ({
  snapshot,
  agentStatus,
  streamingText,
  proactiveCountdown,
  chatOpen,
  onOpenChat,
  onOpenInteract,
  onOpenHub,
  onOpenBrain,
  onOpenSettings,
  onToggleOverlay,
  onPatMochi,
  onTapGift,
  onTimerAction,
  onFeed,
  honeyDrops,
  isPlus = false,
  ambientPlaying,
  onToggleAmbient,
  onOpenVoice,
  onOpenPolaroid,
  onOpenPlus,
}) => {
  const { persona, affect, room, messages, openLoops, overlayState, isNativeAndroid } = snapshot;
  const foods = snapshot.foods && snapshot.foods.length > 0 ? snapshot.foods : FALLBACK_FOODS;

  const [bouncing, setBouncing] = useState(false);
  const [chewing, setChewing] = useState(false);
  const [patGlow, setPatGlow] = useState(false);
  const [patTilt, setPatTilt] = useState(3.5);
  const [hearts, setHearts] = useState<HeartBurst[]>([]);
  const [feedBursts, setFeedBursts] = useState<FeedBurst[]>([]);
  const [poppedGift, setPoppedGift] = useState<string | null>(null);
  const [parallax, setParallax] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [localAmbient, setLocalAmbient] = useState(() => cozyAudio.isAmbientPlaying());

  // Living Rig: Natural Resting & Expressive Decay + Blinking + Speaking + Pose Cushion
  const [expressiveActive, setExpressiveActive] = useState(false);
  const [transientMood, setTransientMood] = useState<Mood | null>(null);
  const [isBlinking, setIsBlinking] = useState(false);
  const [speakingHold, setSpeakingHold] = useState(false);
  const [poseSettling, setPoseSettling] = useState(false);

  // Autonomous Room Life FSM
  const [activity, setActivity] = useState<AutonomousActivity>('center');
  const [isWalking, setIsWalking] = useState(false);
  const [thoughtReady, setThoughtReady] = useState(false);

  // Direct Tactile Drag-to-Mouth Snack Feeding
  const [snackTrayOpen, setSnackTrayOpen] = useState(false);
  const [dragSnack, setDragSnack] = useState<DragSnackState | null>(null);
  const [tipPulse, setTipPulse] = useState(false);
  const [fedBanner, setFedBanner] = useState<{ text: string; tone: 'warm' | 'sassy' } | null>(null);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const mochiRef = useRef<HTMLDivElement | null>(null);
  const heartIdRef = useRef(0);
  const lastPatRef = useRef(0);
  const expressiveTimerRef = useRef<number | null>(null);
  const lastInteractionAtRef = useRef<number>(Date.now());
  const cycleCountRef = useRef<number>(0);
  const lastSpotRef = useRef<AutonomousActivity>('center');
  const prevXRef = useRef<number>(0);
  const initialMsgCountRef = useRef<number>(messages.length);
  const mountedAffectRef = useRef<{ mood: Mood; updatedAt: number }>({
    mood: affect.mood,
    updatedAt: affect.updatedAt,
  });

  const isAmbientOn = ambientPlaying ?? localAmbient;

  const isDislikedFood = useCallback(
    (item: FoodItemDto) => item.id === 'bitter_juice' || persona.dislikedFoodIds.includes(item.id),
    [persona.dislikedFoodIds],
  );

  const triggerExpressiveWindow = useCallback((overrideMood?: Mood | null, durationMs = 7500) => {
    if (overrideMood !== undefined) {
      setTransientMood(overrideMood);
    }
    setExpressiveActive(true);
    if (expressiveTimerRef.current !== null) {
      window.clearTimeout(expressiveTimerRef.current);
    }
    expressiveTimerRef.current = window.setTimeout(() => {
      setExpressiveActive(false);
      setTransientMood(null);
      expressiveTimerRef.current = null;
    }, durationMs);
  }, []);

  const noteUserInteraction = useCallback(() => {
    lastInteractionAtRef.current = Date.now();
    setActivity((prev) => (prev === 'center' ? prev : 'center'));
  }, []);

  useEffect(() => {
    return () => {
      if (expressiveTimerRef.current !== null) {
        window.clearTimeout(expressiveTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    cozyAudio.setTheme(room.theme);
  }, [room.theme]);

  // Subtle mobile gyroscope tilt fallback when available
  useEffect(() => {
    const handleOrientation = (ev: DeviceOrientationEvent) => {
      if (ev.gamma === null || ev.beta === null) return;
      const nx = Math.max(-1, Math.min(1, ev.gamma / 28));
      const ny = Math.max(-1, Math.min(1, (ev.beta - 42) / 28));
      setParallax({ x: nx * 0.75, y: ny * 0.75 });
    };
    window.addEventListener('deviceorientation', handleOrientation, { passive: true });
    return () => window.removeEventListener('deviceorientation', handleOrientation);
  }, []);

  // Natural Periodic Blinking (every 3.2s – 5.8s, crisp 130ms blink + occasional double-blink)
  useEffect(() => {
    let mainTimer: number | null = null;
    let closeTimer: number | null = null;
    let dblOpenTimer: number | null = null;
    let dblCloseTimer: number | null = null;
    let cancelled = false;

    const scheduleNext = () => {
      const delay = 3200 + Math.random() * 2600;
      mainTimer = window.setTimeout(() => {
        if (cancelled) return;
        setIsBlinking(true);
        closeTimer = window.setTimeout(() => {
          if (cancelled) return;
          setIsBlinking(false);
          if (Math.random() < 0.18) {
            dblOpenTimer = window.setTimeout(() => {
              if (cancelled) return;
              setIsBlinking(true);
              dblCloseTimer = window.setTimeout(() => {
                if (cancelled) return;
                setIsBlinking(false);
                scheduleNext();
              }, 115);
            }, 110);
          } else {
            scheduleNext();
          }
        }, 130);
      }, delay);
    };

    scheduleNext();
    return () => {
      cancelled = true;
      if (mainTimer !== null) window.clearTimeout(mainTimer);
      if (closeTimer !== null) window.clearTimeout(closeTimer);
      if (dblOpenTimer !== null) window.clearTimeout(dblOpenTimer);
      if (dblCloseTimer !== null) window.clearTimeout(dblCloseTimer);
    };
  }, []);

  const latestAssistant: MessageDto | null = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i].role === 'assistant') return messages[i];
    }
    return null;
  }, [messages]);

  // Subtle typewriter cadence for newly arriving assistant messages
  const initialMsgIdRef = useRef<string | null>(latestAssistant?.id ?? null);
  const [typedText, setTypedText] = useState<string>(latestAssistant?.content ?? '');

  useEffect(() => {
    if (!latestAssistant) {
      setTypedText('');
      return;
    }
    if (latestAssistant.id === initialMsgIdRef.current) {
      setTypedText(latestAssistant.content);
      return;
    }
    // New assistant reply arrived after initial mount: return center, express emotion & pulse speaking rhythm
    noteUserInteraction();
    triggerExpressiveWindow(latestAssistant.mood ?? null, 7500);
    setSpeakingHold(true);
    const holdTimer = window.setTimeout(() => setSpeakingHold(false), 480);

    const full = latestAssistant.content;
    if (full.length <= 2) {
      setTypedText(full);
      return () => window.clearTimeout(holdTimer);
    }
    let idx = Math.min(4, full.length);
    setTypedText(full.slice(0, idx));
    const timer = window.setInterval(() => {
      idx += 3;
      if (idx >= full.length) {
        setTypedText(full);
        window.clearInterval(timer);
      } else {
        setTypedText(full.slice(0, idx));
      }
    }, 22);
    return () => {
      window.clearInterval(timer);
      window.clearTimeout(holdTimer);
    };
  }, [latestAssistant?.id, latestAssistant?.content, latestAssistant?.mood, noteUserInteraction, triggerExpressiveWindow]);

  // React to newly added user/system messages or live affect updates after initial load
  useEffect(() => {
    if (messages.length !== initialMsgCountRef.current) {
      initialMsgCountRef.current = messages.length;
      noteUserInteraction();
      triggerExpressiveWindow(undefined, 7500);
    }
  }, [messages.length, noteUserInteraction, triggerExpressiveWindow]);

  useEffect(() => {
    const prev = mountedAffectRef.current;
    if (affect.mood !== prev.mood || affect.updatedAt !== prev.updatedAt) {
      mountedAffectRef.current = { mood: affect.mood, updatedAt: affect.updatedAt };
      if (affect.mood !== 'idle') {
        triggerExpressiveWindow(null, 7500);
      }
    }
  }, [affect.mood, affect.updatedAt, triggerExpressiveWindow]);

  const activeLoopsCount = useMemo(
    () => openLoops.filter((l) => l.status === 'active').length,
    [openLoops],
  );

  const isBusy = Boolean(agentStatus && agentStatus.phase !== 'idle');
  const isTypingReply = Boolean(latestAssistant && typedText !== latestAssistant.content);
  const isSpeaking = streamingText.length > 0 || isTypingReply || speakingHold;

  // Keep expressive pose active during streaming/speaking/busy, then start ~7.5s decay back to calm idle
  const wasActiveCommRef = useRef(false);
  useEffect(() => {
    const activeComm = isBusy || isSpeaking;
    if (activeComm) {
      wasActiveCommRef.current = true;
      noteUserInteraction();
      setExpressiveActive(true);
      if (expressiveTimerRef.current !== null) {
        window.clearTimeout(expressiveTimerRef.current);
        expressiveTimerRef.current = null;
      }
    } else if (wasActiveCommRef.current) {
      wasActiveCommRef.current = false;
      triggerExpressiveWindow(undefined, 7500);
    }
  }, [isBusy, isSpeaking, noteUserInteraction, triggerExpressiveWindow]);

  // Close snack tray and return to center whenever Chat opens
  useEffect(() => {
    if (chatOpen) {
      setSnackTrayOpen(false);
      setDragSnack(null);
      noteUserInteraction();
    }
  }, [chatOpen, noteUserInteraction]);

  // Return to center if retro_console is no longer placed while visiting console
  const hasRetroConsole = room.placedGifts.includes('retro_console');
  useEffect(() => {
    if (activity === 'console' && !hasRetroConsole) {
      setActivity('center');
    }
  }, [activity, hasRetroConsole]);

  // Autonomous Room Life State Machine (10s+ quiet idle, cycles every 11s – 16s)
  const canRoam = !chatOpen && !snackTrayOpen && !isBusy && !isSpeaking && dragSnack === null;
  useEffect(() => {
    if (!canRoam) {
      setActivity((prev) => (prev === 'center' ? prev : 'center'));
      return;
    }

    const elapsed = Date.now() - lastInteractionAtRef.current;
    const waitMs =
      activity === 'center' && elapsed < 10_000
        ? Math.max(900, 10_200 - elapsed) + Math.random() * 1100
        : 11_000 + Math.random() * 5_000;

    const timer = window.setTimeout(() => {
      const hour = new Date().getHours();
      const isNightish = hour >= 22 || hour < 6 || room.theme === 'starry' || affect.energy <= 42;
      const step = ++cycleCountRef.current;

      setActivity((current) => {
        const spots: AutonomousActivity[] = ['window'];
        if (hasRetroConsole) spots.push('console');
        if (isNightish || step % 3 === 0) spots.push('doze');

        if (current === 'center') {
          const fresh = spots.filter((s) => s !== lastSpotRef.current);
          const pool = fresh.length > 0 ? fresh : spots;
          const next = pool[Math.floor(Math.random() * pool.length)];
          lastSpotRef.current = next;
          return next;
        }

        // From a room spot: either stroll back to center or glide to another spot
        if (Math.random() < 0.42) {
          return 'center';
        }
        const others = spots.filter((s) => s !== current);
        if (others.length === 0) return 'center';
        const next = others[Math.floor(Math.random() * others.length)];
        lastSpotRef.current = next;
        return next;
      });
    }, waitMs);

    return () => window.clearTimeout(timer);
  }, [canRoam, activity, hasRetroConsole, room.theme, affect.energy]);

  const effectiveActivity: AutonomousActivity = canRoam ? activity : 'center';
  const targetActivityX = ACTIVITY_X[effectiveActivity];

  // Trigger walking step-bob & delayed arrival micro-thought bubble on horizontal glide
  useEffect(() => {
    const moved = targetActivityX !== prevXRef.current;
    prevXRef.current = targetActivityX;

    let walkTimer: number | null = null;
    let thoughtTimer: number | null = null;

    if (moved) {
      setIsWalking(true);
      setThoughtReady(false);
      walkTimer = window.setTimeout(() => setIsWalking(false), 2200);
    }

    if (effectiveActivity === 'window' || effectiveActivity === 'console') {
      thoughtTimer = window.setTimeout(() => setThoughtReady(true), moved ? 1150 : 150);
    } else {
      setThoughtReady(false);
    }

    return () => {
      if (walkTimer !== null) window.clearTimeout(walkTimer);
      if (thoughtTimer !== null) window.clearTimeout(thoughtTimer);
    };
  }, [effectiveActivity, targetActivityX]);

  // Resolve Mochi's live sprite mood (natural resting 'idle' decay vs immediate expressive snap)
  const nearDragDisliked = Boolean(dragSnack?.isNear && dragSnack && isDislikedFood(dragSnack.item));
  const nearDragFavorite = Boolean(dragSnack?.isNear && dragSnack && !isDislikedFood(dragSnack.item));

  const rigMood: Mood = useMemo(() => {
    if (nearDragDisliked) return 'sassy';
    if (nearDragFavorite) return 'happy';
    if (isBusy && agentStatus?.phase !== 'responding') return 'thinking';
    if (transientMood) return transientMood;
    if (expressiveActive || isBusy || isSpeaking) {
      if (affect.mood !== 'idle') return affect.mood;
      if (streamingText.length > 0) return latestAssistant?.mood ?? 'happy';
      return 'idle';
    }
    if (effectiveActivity === 'doze') return 'sleepy';
    if (effectiveActivity === 'console') return 'thinking';
    return 'idle';
  }, [
    nearDragDisliked,
    nearDragFavorite,
    isBusy,
    agentStatus?.phase,
    transientMood,
    expressiveActive,
    isSpeaking,
    affect.mood,
    streamingText.length,
    latestAssistant?.mood,
    effectiveActivity,
  ]);

  // Soft spring settle micro-cushion when Mochi transitions poses
  const prevRigMoodRef = useRef<Mood>(rigMood);
  useEffect(() => {
    if (prevRigMoodRef.current !== rigMood) {
      prevRigMoodRef.current = rigMood;
      setPoseSettling(false);
      const raf = window.requestAnimationFrame(() => setPoseSettling(true));
      const t = window.setTimeout(() => setPoseSettling(false), 260);
      return () => {
        window.cancelAnimationFrame(raf);
        window.clearTimeout(t);
      };
    }
  }, [rigMood]);

  const cardMood: Mood =
    isBusy && agentStatus?.phase !== 'responding'
      ? 'thinking'
      : latestAssistant?.mood || affect.mood;
  const spriteSrc = getMochiSprite(rigMood, room.outfit);
  const rigMoodMeta = getMoodMeta(rigMood);
  const moodMeta = getMoodMeta(cardMood);
  const outfitAura = getOutfitAura(room.outfit);
  const tier = getAffinityTier(affect.affinity);
  const greeting = getTimeGreeting();

  const activityThought =
    !chatOpen && canRoam && thoughtReady ? getActivityThought(effectiveActivity, room.theme) : null;

  const computeNearMochi = useCallback((clientX: number, clientY: number, currentlyNear: boolean): boolean => {
    const el = mochiRef.current;
    if (!el) return false;
    const rect = el.getBoundingClientRect();
    if (!rect.width || !rect.height) return false;
    const mouthX = rect.left + rect.width * 0.5;
    const mouthY = rect.top + rect.height * 0.46;
    const dist = Math.hypot(clientX - mouthX, clientY - mouthY);
    return dist <= (currentlyNear ? 103 : 95);
  }, []);

  const completeFeed = useCallback(
    (item: FoodItemDto) => {
      noteUserInteraction();
      const disliked = isDislikedFood(item);

      cozyAudio.playPat();
      if (!disliked) {
        window.setTimeout(() => cozyAudio.playChime('warm'), 65);
      }

      const glyphs = disliked
        ? ['💢', '💦', '✦', '💢', '💦', '>_<', '✦', '💢']
        : ['✨', '♥', item.emoji, '✦', '♥', '✨', '•', '♥', '✦', '✨'];
      const palette = disliked
        ? ['#FB7185', '#E879F9', '#F43F5E', '#FDA4AF']
        : ['#FBBF24', '#FB7185', '#FDE68A', '#F472B6', '#FDBA74'];
      const count = glyphs.length;
      const burst: FeedBurst[] = Array.from({ length: count }, (_, i) => {
        const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.35;
        const dist = 44 + Math.random() * 44;
        return {
          id: ++heartIdRef.current,
          cx: `${(Math.cos(angle) * dist).toFixed(1)}px`,
          cy: `${(Math.sin(angle) * dist - 14).toFixed(1)}px`,
          cr: `${((Math.random() - 0.5) * 42).toFixed(1)}deg`,
          color: palette[i % palette.length],
          size: glyphs[i] === item.emoji ? 18 : 12 + (i % 3) * 3,
          glyph: glyphs[i],
        };
      });
      setFeedBursts((prev) => [...prev.slice(-12), ...burst]);
      window.setTimeout(() => {
        const ids = new Set(burst.map((b) => b.id));
        setFeedBursts((prev) => prev.filter((p) => !ids.has(p.id)));
      }, 920);

      setChewing(false);
      if (!disliked) setPatGlow(true);
      window.requestAnimationFrame(() => setChewing(true));
      window.setTimeout(() => setChewing(false), 700);
      if (!disliked) {
        window.setTimeout(() => setPatGlow(false), 760);
      }

      triggerExpressiveWindow(disliked ? 'sassy' : 'happy', 7500);
      setFedBanner({
        text: disliked ? `唔…不要${item.name}啦 >_<` : `啊呜～${item.name}超好吃 ✨`,
        tone: disliked ? 'sassy' : 'warm',
      });
      window.setTimeout(() => setFedBanner(null), 1700);

      onFeed?.(item.id);
    },
    [isDislikedFood, noteUserInteraction, onFeed, triggerExpressiveWindow],
  );

  const handleSnackPointerDown = (item: FoodItemDto, e: React.PointerEvent<HTMLButtonElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    cozyAudio.playTap();
    noteUserInteraction();
    setDragSnack({
      item,
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      clientX: e.clientX,
      clientY: e.clientY,
      moved: false,
      isNear: false,
    });
  };

  const handleSnackPointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (!dragSnack || dragSnack.pointerId !== e.pointerId) return;
    const distMoved = Math.hypot(e.clientX - dragSnack.startX, e.clientY - dragSnack.startY);
    const moved = dragSnack.moved || distMoved > 6;
    const isNear = moved ? computeNearMochi(e.clientX, e.clientY, dragSnack.isNear) : false;
    setDragSnack((prev) =>
      prev && prev.pointerId === e.pointerId
        ? { ...prev, clientX: e.clientX, clientY: e.clientY, moved, isNear }
        : prev,
    );
  };

  const handleSnackPointerUp = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (!dragSnack || dragSnack.pointerId !== e.pointerId) return;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    const shouldFeed = dragSnack.moved && computeNearMochi(e.clientX, e.clientY, dragSnack.isNear);
    const wasTap = !dragSnack.moved;
    const droppedItem = dragSnack.item;
    setDragSnack(null);

    if (shouldFeed) {
      completeFeed(droppedItem);
    } else if (wasTap) {
      setTipPulse(true);
      window.setTimeout(() => setTipPulse(false), 1250);
    }
  };

  const handleSnackPointerCancel = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (!dragSnack || dragSnack.pointerId !== e.pointerId) return;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    setDragSnack(null);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = containerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const nx = Math.max(-1, Math.min(1, ((e.clientX - rect.left) / rect.width - 0.5) * 2));
    const ny = Math.max(-1, Math.min(1, ((e.clientY - rect.top) / rect.height - 0.5) * 2));
    setParallax({ x: nx, y: ny });
  };

  const handlePointerLeave = () => {
    setParallax({ x: 0, y: 0 });
  };

  const handleToggleAmbient = () => {
    if (onToggleAmbient) {
      onToggleAmbient();
    } else {
      const next = cozyAudio.toggleAmbient(room.theme);
      setLocalAmbient(next);
    }
  };

  const handlePat = (e: React.MouseEvent<HTMLButtonElement>) => {
    noteUserInteraction();
    cozyAudio.playPat();
    triggerExpressiveWindow(affect.mood === 'idle' ? 'happy' : null, 7500);

    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = Math.min(rect.height * 0.55, Math.max(24, e.clientY - rect.top));
    const tilt = x < rect.width * 0.5 ? -4.2 : 4.2;
    setPatTilt(tilt);

    const palette = ['#FB7185', '#FBBF24', '#F472B6', '#FDBA74', '#FDE68A', '#FDA4AF'];
    const glyphs = ['♥', '♥', '✦', '♥', '♥', '✦'];
    const burst: HeartBurst[] = Array.from({ length: 6 }, (_, i) => ({
      id: ++heartIdRef.current,
      x: x + (Math.random() - 0.5) * 46,
      y: y + (Math.random() - 0.5) * 20,
      hx: `${(i - 2.5) * 22 + (Math.random() - 0.5) * 18}px`,
      hr: `${(Math.random() - 0.5) * 32}deg`,
      color: palette[i % palette.length],
      size: 13 + (i % 3) * 4,
      glyph: glyphs[i % glyphs.length],
    }));
    setHearts((prev) => [...prev.slice(-14), ...burst]);
    window.setTimeout(() => {
      const ids = new Set(burst.map((b) => b.id));
      setHearts((prev) => prev.filter((h) => !ids.has(h.id)));
    }, 1100);

    setBouncing(false);
    setPatGlow(true);
    window.requestAnimationFrame(() => setBouncing(true));
    window.setTimeout(() => setBouncing(false), 600);
    window.setTimeout(() => setPatGlow(false), 720);

    const now = Date.now();
    if (now - lastPatRef.current > 1200) {
      lastPatRef.current = now;
      onPatMochi();
    }
  };

  const handleGiftClick = (giftId: string) => {
    noteUserInteraction();
    cozyAudio.playTap();
    setPoppedGift(giftId);
    window.setTimeout(() => setPoppedGift((prev) => (prev === giftId ? null : prev)), 460);
    onTapGift(giftId);
  };

  const gazeTiltDeg = parallax.x * 2.4 + (effectiveActivity === 'window' ? -2 : 0);
  const bodyReactionTransform = nearDragDisliked
    ? 'translateX(14px) rotate(5deg)'
    : nearDragFavorite
      ? `translateY(-3px) scale(1.05) rotate(${(parallax.x * 1.6).toFixed(2)}deg)`
      : `rotate(${gazeTiltDeg.toFixed(2)}deg)`;

  const rigAnimClass = chewing
    ? 'animate-mochi-chew'
    : bouncing
      ? 'animate-pat-bounce'
      : isSpeaking
        ? 'animate-mochi-talk'
        : 'animate-breathe';

  const bubbleSource = latestAssistant ? getSourceMeta(latestAssistant.source) : null;
  const bubbleText = streamingText.length > 0 ? streamingText : typedText;
  const topPad = isNativeAndroid ? 'pt-[max(env(safe-area-inset-top),28px)]' : 'pt-4';

  const jewelBtnBase =
    'relative flex h-9 w-9 items-center justify-center rounded-full border border-white/20 bg-[#18100C]/55 text-cream-50/95 shadow-[inset_0_1px_0_rgba(255,255,255,0.28),0_6px_18px_rgba(0,0,0,0.22)] backdrop-blur-xl transition-all duration-200 hover:bg-[#18100C]/70 active:scale-90';

  return (
    <div
      ref={containerRef}
      onPointerMove={handlePointerMove}
      onPointerLeave={handlePointerLeave}
      className="relative flex h-full w-full flex-col overflow-hidden bg-[#1e130e] select-none"
    >
      {/* Layer 1: 2.5D Parallax Cross-Fading Room Backgrounds */}
      <div
        className="parallax-layer absolute inset-0"
        style={{
          transform: `translate3d(${(-parallax.x * 5).toFixed(2)}px, ${(-parallax.y * 3).toFixed(2)}px, 0) scale(1.035)`,
        }}
      >
        {THEMES.map((t) => (
          <img
            key={t}
            src={mediaUrl(`bg_${t}.jpg`)}
            alt={t}
            draggable={false}
            className={`absolute inset-0 h-full w-full object-cover transition-opacity duration-700 ease-out ${
              room.theme === t ? 'opacity-100' : 'opacity-0'
            }`}
          />
        ))}
      </div>

      {/* Layer 2: Shifting Diagonal Window Sunbeam / Moonlight Atmospheric Glow */}
      <div
        className="parallax-layer pointer-events-none absolute -inset-8 opacity-90 mix-blend-screen transition-opacity duration-700"
        style={{
          background: getWindowBeamStyle(room.theme),
          transform: `translate3d(${(parallax.x * 9).toFixed(2)}px, ${(parallax.y * 5).toFixed(2)}px, 0)`,
        }}
      />

      {/* Subtle Ambient Particles */}
      <AmbientParticles theme={room.theme} />

      {/* Gentle Editorial Vignette Scrims */}
      <div className="pointer-events-none absolute inset-x-0 top-0 h-44 bg-gradient-to-b from-[#170e09]/70 via-[#170e09]/30 to-transparent" />
      <div className="pointer-events-none absolute inset-x-0 bottom-0 h-52 bg-gradient-to-t from-[#190f0a]/80 via-[#190f0a]/25 to-transparent" />

      {/* Top Header Row: Editorial Greeting + Quartet of Warm-Obsidian Jewel Buttons */}
      <header className={`relative z-20 flex items-start justify-between gap-2 px-4 ${topPad}`}>
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h1 className="truncate text-[20px] font-semibold tracking-[-0.02em] text-cream-50 drop-shadow-[0_2px_10px_rgba(10,5,2,0.55)]">
              {greeting}，{persona.userNickname || '阿眠'}
            </h1>
            {isPlus && (
              <span className="inline-flex shrink-0 items-center rounded-full border border-amber-200/45 bg-gradient-to-r from-amber-300/25 via-amber-200/20 to-amber-400/25 px-1.5 py-[1px] text-[9px] font-bold tracking-[0.12em] text-amber-100 shadow-[inset_0_1px_0_rgba(255,255,255,0.35),0_2px_8px_rgba(245,158,11,0.22)] backdrop-blur-md">
                PLUS
              </span>
            )}
          </div>

          {/* Dark-Glass Relationship & Honey-Drop Economy Strip */}
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                cozyAudio.playTap();
                onOpenHub();
              }}
              className="inline-flex items-center gap-1.5 rounded-full border border-white/20 bg-[#18100C]/55 px-2.5 py-0.5 text-[11px] font-medium text-cream-50/95 shadow-[inset_0_1px_0_rgba(255,255,255,0.22),0_4px_12px_rgba(0,0,0,0.2)] backdrop-blur-xl transition hover:bg-[#18100C]/70 active:scale-95"
            >
              <Heart className="h-2.5 w-2.5 fill-rose-400 text-rose-400" />
              <span className="tracking-tight">
                Day {room.companionDays} · {tier.level}
              </span>
            </button>

            <button
              type="button"
              onClick={() => {
                cozyAudio.playTap();
                if (onOpenPlus) onOpenPlus();
                else onOpenInteract();
              }}
              className="inline-flex items-center gap-1 rounded-full border border-amber-300/35 bg-[#18100C]/65 px-2.5 py-0.5 text-[11px] font-semibold text-amber-200 shadow-[inset_0_1px_0_rgba(253,230,138,0.3),0_4px_12px_rgba(0,0,0,0.22)] backdrop-blur-xl transition hover:bg-[#18100C]/80 active:scale-95"
            >
              <span className="text-[10.5px] leading-none">🍯</span>
              <span className="tabular-nums">{honeyDrops ?? 180}</span>
            </button>
          </div>
        </div>

        {/* Cohesive Quartet of Identical Jewel-Like Circular Glass Buttons */}
        <div className="flex shrink-0 items-center gap-1.5 pt-0.5">
          {/* 1. Ambient Soundscape */}
          <button
            type="button"
            onClick={handleToggleAmbient}
            title={isAmbientOn ? '关闭环境白噪音' : '开启环境白噪音'}
            aria-label="环境音景"
            className={`${jewelBtnBase} ${
              isAmbientOn
                ? 'border-amber-200/45 text-amber-200 shadow-[inset_0_1px_0_rgba(255,255,255,0.36),0_0_18px_rgba(251,191,36,0.3)]'
                : ''
            }`}
          >
            {isAmbientOn ? (
              <Volume2 className="h-[16px] w-[16px]" />
            ) : (
              <Music className="h-[15.5px] w-[15.5px]" />
            )}
          </button>

          {/* 2. Desktop Pet */}
          <button
            type="button"
            onClick={() => {
              cozyAudio.playTap();
              onToggleOverlay();
            }}
            title="桌面悬浮陪伴"
            aria-label="切换悬浮桌宠"
            className={jewelBtnBase}
          >
            <PictureInPicture2 className="h-[16px] w-[16px]" />
            {overlayState.running && (
              <span className="absolute right-0.5 top-0.5 flex h-2.5 w-2.5">
                <span className="animate-pulse-ring absolute inline-flex h-full w-full rounded-full bg-emerald-400" />
                <span className="relative inline-flex h-2.5 w-2.5 rounded-full border border-[#18100C] bg-emerald-400" />
              </span>
            )}
          </button>

          {/* 3. Cognitive Engine (Understated Warm Glass Button — Zero Neon DevTools Clutter) */}
          <button
            type="button"
            onClick={() => {
              cozyAudio.playTap();
              onOpenBrain(null);
            }}
            title="Cognitive Engine"
            aria-label="打开 Cognitive Engine"
            className={jewelBtnBase}
          >
            <Cpu className="h-[16px] w-[16px]" />
          </button>

          {/* 4. Settings */}
          <button
            type="button"
            onClick={() => {
              cozyAudio.playTap();
              onOpenSettings();
            }}
            title="设置"
            aria-label="打开设置"
            className={jewelBtnBase}
          >
            <Settings className="h-[16px] w-[16px]" />
          </button>
        </div>
      </header>

      {/* Dynamic-Island Live Companion Pill */}
      <div className="relative z-20 mt-2.5 flex justify-center px-4">
        {isBusy && agentStatus ? (
          <button
            type="button"
            onClick={() => onOpenBrain(agentStatus.traceId)}
            className="inline-flex max-w-full items-center gap-2 rounded-full border border-amber-200/30 bg-[#18100C]/80 px-3.5 py-1.5 text-[11.5px] font-medium text-cream-50 shadow-[inset_0_1px_0_rgba(255,255,255,0.2),0_8px_22px_rgba(0,0,0,0.28)] backdrop-blur-xl transition active:scale-95"
          >
            <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-amber-300" />
            <span className="truncate">
              {agentStatus.detail || `正在认真回应…`}
            </span>
          </button>
        ) : room.timer.active ? (
          <div className="inline-flex items-center gap-2 rounded-full border border-amber-200/35 bg-[#160E0A]/85 py-1 pl-3.5 pr-1.5 text-[12px] font-medium text-amber-50 shadow-[inset_0_1px_0_rgba(255,255,255,0.22),0_10px_26px_rgba(0,0,0,0.3)] backdrop-blur-xl">
            <span className="relative flex h-2 w-2">
              {!room.timer.paused && (
                <span className="animate-pulse-ring absolute inline-flex h-full w-full rounded-full bg-amber-300" />
              )}
              <span className={`relative inline-flex h-2 w-2 rounded-full ${room.timer.paused ? 'bg-stone-400' : 'bg-amber-300'}`} />
            </span>
            <span className="text-cream-100/95">{room.timer.label}</span>
            <span className="font-mono text-[12.5px] font-semibold tracking-tight text-amber-200 tabular-nums">
              {formatDuration(room.timer.remainingSeconds)}
            </span>
            <button
              type="button"
              onClick={() => onTimerAction(room.timer.paused ? 'resume' : 'pause')}
              className="flex h-6 w-6 items-center justify-center rounded-full bg-white/15 text-cream-50 transition hover:bg-white/25 active:scale-90"
              aria-label={room.timer.paused ? '继续计时' : '暂停计时'}
            >
              {room.timer.paused ? <Play className="h-3 w-3 fill-current" /> : <Pause className="h-3 w-3 fill-current" />}
            </button>
            <button
              type="button"
              onClick={() => onTimerAction('stop')}
              className="flex h-6 w-6 items-center justify-center rounded-full bg-rose-500/25 text-rose-200 transition hover:bg-rose-500/40 active:scale-90"
              aria-label="结束计时"
            >
              <Square className="h-2.5 w-2.5 fill-current" />
            </button>
          </div>
        ) : proactiveCountdown !== null && proactiveCountdown > 0 ? (
          <div className="inline-flex items-center gap-2 rounded-full border border-amber-300/40 bg-[#1B120C]/85 px-3.5 py-1.5 text-[11.5px] font-medium text-amber-100 shadow-lg backdrop-blur-xl">
            <BellRing className="h-3.5 w-3.5 animate-pulse text-amber-300" />
            <span>桌面轻声问候准备中</span>
            <span className="font-mono font-semibold text-amber-200 tabular-nums">{proactiveCountdown}s</span>
          </div>
        ) : (
          <div className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-[#18100C]/50 px-3.5 py-1 text-[11px] font-medium text-cream-100/90 shadow-[inset_0_1px_0_rgba(255,255,255,0.2),0_4px_14px_rgba(0,0,0,0.2)] backdrop-blur-xl">
            <span className="h-1.5 w-1.5 rounded-full bg-amber-300 shadow-[0_0_8px_rgba(252,211,77,0.9)]" />
            <span>{room.statusPill || '窗边等晚霞'}</span>
          </div>
        )}
      </div>

      {/* Layer 3: Placed Permanent Gifts with 2.5D Midground Parallax & Grounded Contact Shadows */}
      <div
        className={`parallax-layer pointer-events-none absolute inset-0 z-[12] transition-opacity duration-300 ${
          chatOpen ? 'opacity-25' : 'opacity-100'
        }`}
        style={{
          transform: `translate3d(${(-parallax.x * 8).toFixed(2)}px, ${(-parallax.y * 4).toFixed(2)}px, 0)`,
        }}
      >
        {Object.entries(GIFT_SLOTS).map(([giftId, slot]) => {
          if (!room.placedGifts.includes(giftId)) return null;
          return (
            <button
              key={giftId}
              type="button"
              onClick={() => handleGiftClick(giftId)}
              title={slot.label}
              className={`pointer-events-auto absolute flex flex-col items-center transition-transform duration-200 hover:scale-105 active:scale-95 ${slot.className} ${
                poppedGift === giftId ? 'animate-gift-pop' : ''
              }`}
            >
              {slot.glow && (
                <span
                  className="pointer-events-none absolute -inset-4 rounded-full opacity-80 blur-xl"
                  style={{ background: 'radial-gradient(circle, rgba(253,224,71,0.52) 0%, transparent 72%)' }}
                />
              )}
              <img
                src={mediaUrl(slot.file)}
                alt={slot.label}
                draggable={false}
                className="gift-shadow relative z-10 h-auto w-full object-contain"
              />
              {/* Grounded 3D Elliptical Floor/Surface Contact Shadow */}
              <span
                aria-hidden="true"
                className={`pointer-events-none rounded-full bg-black/30 blur-[5px] ${slot.shadowClass}`}
              />
            </button>
          );
        })}
      </div>

      {/* Layer 4: Foreground Stage — Editorial Whisper Speech Card + Living Mochi Rig */}
      <main className="pointer-events-none relative z-[14] flex flex-1 flex-col items-center justify-end pb-[88px]">
        {/* Editorial Porcelain Whisper Speech Card */}
        {!chatOpen && (bubbleText || isBusy) && (
          <div
            key={latestAssistant?.id ?? 'live'}
            className={`animate-bubble-in relative w-[86%] max-w-[350px] transition-all duration-300 ${
              activityThought || dragSnack?.isNear || fedBanner ? 'mb-9' : 'mb-3'
            } ${
              dragSnack
                ? 'pointer-events-none scale-95 opacity-0'
                : 'pointer-events-auto scale-100 opacity-100'
            }`}
          >
            <div className="glass-porcelain relative rounded-[24px] border border-white/80 px-4 py-3.5">
              {/* Intimate Header Row */}
              <div className="mb-1.5 flex items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="inline-flex items-center gap-1 rounded-full border border-[#EADCCB] bg-[#FBF6EE]/95 px-2.5 py-0.5 text-[10.5px] font-medium text-[#5A3D2E]">
                    <span>{moodMeta.emoji}</span>
                    <span>{moodMeta.label}</span>
                  </span>
                  {bubbleSource && (
                    <span className="inline-flex items-center rounded-full border border-[#E6D6C5] bg-[#F7EFE4]/90 px-2 py-0.5 text-[10px] font-medium text-[#6F4E3D]">
                      {bubbleSource.shortLabel}
                    </span>
                  )}
                </div>
              </div>

              {/* Clean Editorial Prose */}
              <p
                onClick={onOpenChat}
                className="cursor-pointer text-[14px] leading-[1.68] tracking-[0.005em] text-[#2B1A12] line-clamp-4"
              >
                {bubbleText || '正在认真整理思绪…'}
                {streamingText.length > 0 && (
                  <span className="ml-0.5 inline-block h-3.5 w-1 animate-pulse rounded-sm bg-amber-500 align-middle" />
                )}
              </p>

              {/* Understated Delicate Whisper Tags (1-Tap Trace Access for Engineers Without Visual Clutter) */}
              {latestAssistant && latestAssistant.badges.length > 0 && (
                <div className="mt-2.5 flex flex-wrap gap-1.5">
                  {latestAssistant.badges.slice(0, 3).map((b, i) => (
                    <button
                      key={`${b.tool}-${i}`}
                      type="button"
                      onClick={() => onOpenBrain(latestAssistant.traceId)}
                      className="inline-flex items-center gap-1 rounded-full border border-[#E8DACB]/90 bg-[#FAF3E9]/90 px-2.5 py-0.5 text-[10.5px] font-medium text-[#6B4A39] transition hover:border-amber-300/80 hover:bg-[#F5E9D9] active:scale-95"
                    >
                      <span className="text-amber-600/90">✦</span>
                      <span>{b.label}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
            {/* Porcelain Pointer Tail */}
            <div className="mx-auto -mt-[5px] h-2.5 w-2.5 rotate-45 border-b border-r border-white/80 bg-[#FFFCF7]/90" />
          </div>
        )}

        {/* Foreground Parallax Wrapper for Mochi */}
        <div
          className="parallax-layer flex flex-col items-center"
          style={{
            transform: `translate3d(${(-parallax.x * 11).toFixed(2)}px, ${(-parallax.y * 5).toFixed(2)}px, 0)`,
          }}
        >
          {/* Chat-Sheet Scale & Vertical Lift Wrapper */}
          <div
            className={`pointer-events-auto relative flex flex-col items-center transition-all duration-300 ease-out ${
              chatOpen ? '-translate-y-[42vh] scale-[0.68]' : 'translate-y-0 scale-100'
            }`}
          >
            {/* Layer A: Autonomous Horizontal Room Glide Wrapper */}
            <div
              className="relative flex flex-col items-center"
              style={{
                transform: `translate3d(${targetActivityX}px, 0, 0)`,
                transition: 'transform 2.4s cubic-bezier(0.34, 1.2, 0.64, 1)',
              }}
            >
              {/* Ambient Outfit Aura */}
              <div
                className="pointer-events-none absolute -inset-6 rounded-full transition-all duration-500"
                style={{ background: outfitAura.glow }}
              />

              {/* Warm Rim-Glow on Head-Pat / Happy Feed */}
              <div
                className={`pointer-events-none absolute -inset-3 rounded-full transition-opacity duration-500 ${
                  patGlow || nearDragFavorite ? 'opacity-95' : 'opacity-0'
                }`}
                style={{
                  background:
                    'radial-gradient(circle, rgba(253,224,71,0.34) 0%, rgba(251,113,133,0.18) 46%, transparent 72%)',
                }}
              />

              {/* Subtle Warm Sound-Ripple Aura While Speaking */}
              {isSpeaking && (
                <>
                  <div
                    aria-hidden="true"
                    className="animate-talk-ripple pointer-events-none absolute inset-5 rounded-full border border-amber-200/35 bg-amber-200/5"
                  />
                  <div
                    aria-hidden="true"
                    className="animate-talk-ripple pointer-events-none absolute inset-5 rounded-full border border-amber-100/25"
                    style={{ animationDelay: '0.55s' }}
                  />
                </>
              )}

              {/* Subtle Warm Halo While Thinking */}
              {isBusy && (
                <div className="animate-aura-orbit pointer-events-none absolute inset-4 rounded-full border border-dashed border-amber-200/45" />
              )}

              {/* Autonomous Micro-Thought Bubble (Window Gazing / Retro Console Gaming) */}
              {activityThought && !dragSnack?.isNear && !fedBanner && (
                <div
                  key={effectiveActivity}
                  className="animate-bubble-in pointer-events-none absolute -top-7 left-1/2 z-30 flex -translate-x-1/2 flex-col items-center whitespace-nowrap"
                >
                  <div className="rounded-full border border-white/30 bg-[#1B120D]/70 px-3 py-1 text-[11px] font-medium tracking-[0.01em] text-cream-50/95 shadow-[inset_0_1px_0_rgba(255,255,255,0.24),0_8px_20px_rgba(0,0,0,0.26)] backdrop-blur-xl">
                    {activityThought}
                  </div>
                  <div className="mt-0.5 flex flex-col items-center gap-0.5" aria-hidden="true">
                    <span className="h-1.5 w-1.5 rounded-full bg-white/60" />
                    <span className="h-1 w-1 rounded-full bg-white/45" />
                  </div>
                </div>
              )}

              {/* Drag-to-Mouth Reaction Prompt Pill & Post-Chomp Micro-Pill */}
              {!chatOpen && (dragSnack?.isNear || fedBanner) && (
                <div className="animate-bubble-in pointer-events-none absolute -top-7 left-1/2 z-30 -translate-x-1/2 whitespace-nowrap">
                  {nearDragDisliked ? (
                    <div className="rounded-full border border-rose-300/80 bg-[#FFF3F4]/95 px-3 py-1 text-[11.5px] font-semibold text-rose-700 shadow-[0_8px_20px_rgba(225,29,72,0.22)] backdrop-blur-md">
                      不要苦瓜汁 &gt;_&lt;
                    </div>
                  ) : nearDragFavorite ? (
                    <div className="rounded-full border border-amber-300/85 bg-[#FFFBF2]/95 px-3 py-1 text-[11.5px] font-semibold text-[#6B421B] shadow-[0_8px_22px_rgba(245,158,11,0.28)] backdrop-blur-md">
                      啊——张嘴等你投喂 ✨
                    </div>
                  ) : fedBanner ? (
                    <div
                      className={`rounded-full border px-3 py-1 text-[11.5px] font-semibold shadow-md backdrop-blur-md ${
                        fedBanner.tone === 'sassy'
                          ? 'border-rose-300/80 bg-[#FFF3F4]/95 text-rose-700'
                          : 'border-amber-300/85 bg-[#FFFBF2]/95 text-[#6B421B]'
                      }`}
                    >
                      {fedBanner.text}
                    </div>
                  ) : null}
                </div>
              )}

              {/* Soft Sleepy 'z · Z' Particles During Autonomous Doze */}
              {!chatOpen && effectiveActivity === 'doze' && !dragSnack && (
                <div className="pointer-events-none absolute right-6 top-4 z-20" aria-hidden="true">
                  <span
                    className="animate-sleep-z absolute right-0 top-3 font-serif text-[12px] font-semibold text-indigo-100/90 drop-shadow-[0_2px_8px_rgba(129,140,248,0.5)]"
                    style={{ '--zx': '12px', '--zdur': '3.1s', '--zdelay': '0s' } as React.CSSProperties}
                  >
                    z
                  </span>
                  <span
                    className="animate-sleep-z absolute -right-2 top-1 font-serif text-[15px] font-semibold text-amber-100/85 drop-shadow-[0_2px_8px_rgba(251,191,36,0.45)]"
                    style={{ '--zx': '18px', '--zdur': '3.5s', '--zdelay': '1.05s' } as React.CSSProperties}
                  >
                    Z
                  </span>
                  <span
                    className="animate-sleep-z absolute right-2 top-5 font-serif text-[11px] font-medium text-indigo-200/85"
                    style={{ '--zx': '8px', '--zdur': '3.3s', '--zdelay': '2.1s' } as React.CSSProperties}
                  >
                    ·
                  </span>
                </div>
              )}

              {/* Delicate Floating Musical Notes Near Her Hood When Ambient Soundscape Plays */}
              {isAmbientOn && (
                <div className="pointer-events-none absolute inset-x-0 top-3 z-20 flex justify-between px-9" aria-hidden="true">
                  <span
                    className="animate-note-float font-serif text-[15px] text-amber-200/90 drop-shadow-[0_2px_8px_rgba(251,191,36,0.55)]"
                    style={{ '--nx': '-14px', '--ndur': '3.5s', '--ndelay': '0s' } as React.CSSProperties}
                  >
                    ♪
                  </span>
                  <span
                    className="animate-note-float font-serif text-[14px] text-rose-200/90 drop-shadow-[0_2px_8px_rgba(251,113,133,0.45)]"
                    style={{ '--nx': '16px', '--ndur': '3.9s', '--ndelay': '1.6s' } as React.CSSProperties}
                  >
                    ♫
                  </span>
                </div>
              )}

              {/* Layer B: Stable Hit-Box Reference (mochiRef) + Walking Step-Bob Wrapper */}
              <div ref={mochiRef} className={isWalking ? 'animate-mochi-walk' : ''}>
                {/* Layer C: Gaze Tilt Toward Pointer + Drag-to-Mouth Eager Lean / Dodge */}
                <div
                  className="transition-transform duration-200 ease-out"
                  style={{
                    transformOrigin: '50% 88%',
                    transform: bodyReactionTransform,
                  }}
                >
                  {/* Layer D: Breathing / Speaking / Patting / Chewing Keyframe Button */}
                  <button
                    type="button"
                    onClick={handlePat}
                    aria-label={`摸摸${persona.name}的头`}
                    style={{ '--pat-tilt': `${patTilt}deg` } as React.CSSProperties}
                    className={`relative z-10 h-[266px] w-[240px] cursor-pointer touch-manipulation focus:outline-none sm:h-[288px] sm:w-[258px] ${rigAnimClass}`}
                  >
                    {/* Layer E: Pose Settle Cushion + Natural Periodic Blink Micro-Nod */}
                    <div className={`relative h-full w-full ${poseSettling ? 'animate-pose-settle' : ''}`}>
                      <div
                        className="relative h-full w-full transition-transform duration-75 ease-out"
                        style={{
                          transformOrigin: '50% 60%',
                          transform:
                            isBlinking && !bouncing && !chewing
                              ? 'translateY(1.5px) scaleX(1.008) scaleY(0.985)'
                              : 'translateY(0) scale(1)',
                        }}
                      >
                        <img
                          src={spriteSrc}
                          alt={`${persona.name} (${rigMoodMeta.label})`}
                          draggable={false}
                          className={`sprite-shadow h-full w-full object-contain transition-all duration-150 ${
                            isBlinking && !bouncing && !chewing ? 'brightness-[0.985]' : 'brightness-100'
                          }`}
                        />
                        {/* Subtle Warm Eyelid Micro-Pulse During 130ms Blink */}
                        <span
                          aria-hidden="true"
                          className={`pointer-events-none absolute left-1/2 top-[37%] h-[7%] w-[44%] -translate-x-1/2 rounded-full bg-amber-950/10 blur-[4px] transition-opacity duration-75 ${
                            isBlinking && !bouncing && !chewing ? 'opacity-100' : 'opacity-0'
                          }`}
                        />
                      </div>
                    </div>

                    {/* Warm Golden Target Ring Around Her Mouth When Holding Favorite Snack Near Her */}
                    {nearDragFavorite && (
                      <div
                        aria-hidden="true"
                        className="animate-mouth-ring pointer-events-none absolute left-1/2 top-[47.5%] z-20 flex h-14 w-14 items-center justify-center rounded-full border-2 border-dashed border-amber-300/90 bg-amber-300/15 shadow-[0_0_24px_rgba(251,191,36,0.55)]"
                      >
                        <span className="h-7 w-7 rounded-full border border-amber-200/75 bg-amber-200/15" />
                      </div>
                    )}

                    {/* Juicy Chomp Burst Particles Around Mochi's Mouth */}
                    {feedBursts.map((p) => (
                      <span
                        key={p.id}
                        className="animate-chomp-burst pointer-events-none absolute left-1/2 top-[47.5%] z-30 -ml-2 -mt-2"
                        style={
                          {
                            color: p.color,
                            fontSize: `${p.size}px`,
                            '--cx': p.cx,
                            '--cy': p.cy,
                            '--cr': p.cr,
                          } as React.CSSProperties
                        }
                      >
                        {p.glyph}
                      </span>
                    ))}

                    {/* Warm Rose/Gold Heart Burst Particles */}
                    {hearts.map((h) => (
                      <span
                        key={h.id}
                        className="animate-heart-rise pointer-events-none absolute"
                        style={
                          {
                            left: `${h.x}px`,
                            top: `${h.y}px`,
                            color: h.color,
                            fontSize: `${h.size}px`,
                            '--hx': h.hx,
                            '--hr': h.hr,
                          } as React.CSSProperties
                        }
                      >
                        {h.glyph}
                      </span>
                    ))}
                  </button>
                </div>
              </div>

              {/* Layered Realistic Elliptical Contact Shadow Directly Beneath Mochi's Boots */}
              <div className="pointer-events-none relative -mt-4 flex flex-col items-center" aria-hidden="true">
                <div
                  className={`h-5 w-32 rounded-full bg-[#241309]/35 blur-[6px] transition-all duration-300 ${
                    bouncing || chewing ? 'scale-x-125 scale-y-90 opacity-50' : 'animate-shadow-breathe'
                  }`}
                />
                <div
                  className={`-mt-3.5 h-2.5 w-20 rounded-full bg-[#160B05]/35 blur-[3px] transition-transform duration-300 ${
                    bouncing || chewing ? 'scale-x-125' : ''
                  }`}
                />
              </div>

              {/* Subtle Outfit Aura Pill */}
              {!chatOpen && room.outfit !== 'classic_cream' && (
                <div
                  className={`mt-1 inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[10px] font-medium backdrop-blur-md ${outfitAura.pill}`}
                >
                  <span className={`h-1.5 w-1.5 rounded-full ${outfitAura.dot}`} />
                  <span>{outfitAura.label}</span>
                </div>
              )}
            </div>
          </div>
        </div>
      </main>

      {/* Warm Tactile Snack Feeding Micro-Pill (Tucked Cleanly Above Dock at Bottom-Right) */}
      {!chatOpen && !snackTrayOpen && (
        <div className="pointer-events-none absolute inset-x-0 bottom-[78px] z-20 flex justify-end px-4">
          <button
            type="button"
            onClick={() => {
              cozyAudio.playTap();
              noteUserInteraction();
              setSnackTrayOpen(true);
            }}
            title="投喂麻薯小点心"
            aria-label="打开投喂点心托盘"
            className="pointer-events-auto inline-flex items-center gap-1.5 rounded-full border border-amber-200/35 bg-[#18100C]/65 px-3 py-1.5 text-[11.5px] font-medium text-cream-50/95 shadow-[inset_0_1px_0_rgba(255,255,255,0.26),0_8px_20px_rgba(0,0,0,0.26)] backdrop-blur-xl transition-all duration-200 hover:bg-[#18100C]/80 active:scale-95"
          >
            <span className="text-[13px] leading-none">🥞</span>
            <span>投喂</span>
          </button>
        </div>
      )}

      {/* Inline Floating Snack Tray Right Over the Lower Rug */}
      {!chatOpen && snackTrayOpen && (
        <div
          className={`animate-bubble-in absolute inset-x-3.5 bottom-[76px] z-30 mx-auto max-w-[368px] transition-opacity duration-150 ${
            dragSnack?.moved ? 'opacity-45' : 'opacity-100'
          }`}
        >
          <div className="rounded-[24px] border border-white/60 bg-[#FFFDF9]/90 px-3 pb-2.5 pt-2 shadow-[inset_0_1px_0_rgba(255,255,255,0.95),0_18px_40px_rgba(20,10,5,0.3)] backdrop-blur-2xl">
            <div className="mb-1.5 flex items-center justify-between gap-2 px-1">
              <span
                className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-medium transition-colors duration-200 ${
                  tipPulse
                    ? 'bg-amber-200/85 text-[#5A3412]'
                    : 'bg-amber-100/65 text-[#6B4A39]/90'
                }`}
              >
                <span>✨</span>
                <span>按住拖到麻薯嘴边喂她</span>
              </span>
              <button
                type="button"
                onClick={() => {
                  cozyAudio.playTap();
                  setSnackTrayOpen(false);
                  setDragSnack(null);
                }}
                aria-label="收起点心托盘"
                className="flex h-6 w-6 items-center justify-center rounded-full text-[#6B4A39]/80 transition hover:bg-[#3E261C]/10 active:scale-90"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>

            <div className="grid grid-cols-4 gap-1.5">
              {foods.slice(0, 4).map((item) => {
                const disliked = isDislikedFood(item);
                const isThisDragged = dragSnack?.item.id === item.id && dragSnack.moved;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onPointerDown={(e) => handleSnackPointerDown(item, e)}
                    onPointerMove={handleSnackPointerMove}
                    onPointerUp={handleSnackPointerUp}
                    onPointerCancel={handleSnackPointerCancel}
                    onDoubleClick={() => completeFeed(item)}
                    className={`group flex touch-none cursor-grab flex-col items-center rounded-2xl border border-[#EADCCB]/80 bg-white/80 px-1.5 py-2 transition-all duration-150 hover:border-amber-300/80 hover:bg-white/95 active:cursor-grabbing active:scale-95 ${
                      isThisDragged ? 'scale-95 opacity-35' : 'opacity-100'
                    }`}
                  >
                    <span className="text-[24px] leading-none drop-shadow-sm transition-transform duration-150 group-hover:-translate-y-0.5">
                      {item.emoji}
                    </span>
                    <span className="mt-1.5 truncate text-[10.5px] font-medium leading-none text-[#4A2F23]/95">
                      {item.name}
                    </span>
                    <span
                      className={`mt-1 rounded-full px-1.5 py-[1px] text-[9px] font-medium leading-tight ${
                        disliked
                          ? 'bg-rose-100/80 text-rose-600/90'
                          : 'bg-amber-100/75 text-amber-800/90'
                      }`}
                    >
                      {item.tag}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Floating 44px Dragged Food Emoji Following User Finger/Cursor */}
      {dragSnack && dragSnack.moved && (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed left-0 top-0 z-50"
          style={{
            transform: `translate3d(${dragSnack.clientX}px, ${dragSnack.clientY}px, 0) translate(-50%, -58%) scale(${
              dragSnack.isNear ? 1.15 : 1
            })`,
          }}
        >
          <span className="block text-[44px] leading-none drop-shadow-[0_12px_20px_rgba(24,12,6,0.38)] transition-transform duration-150">
            {dragSnack.item.emoji}
          </span>
        </div>
      )}

      {/* Unified VisionOS Jewel-Like Floating Bottom Capsule Dock */}
      <footer
        className={`relative z-20 transition-all duration-200 ${
          chatOpen ? 'pointer-events-none translate-y-6 opacity-0' : 'translate-y-0 opacity-100'
        }`}
      >
        <div className="mx-3.5 mb-[max(env(safe-area-inset-bottom),14px)] flex items-center gap-1.5 rounded-[28px] border border-white/45 bg-[#FFFDF9]/80 p-1.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.95),0_20px_45px_rgba(20,10,5,0.32)] backdrop-blur-2xl">
          {/* Left: Tactile Warm-Gradient Live Voice Button */}
          <button
            type="button"
            onClick={() => {
              cozyAudio.playTap();
              if (onOpenVoice) onOpenVoice();
              else onOpenChat();
            }}
            title="实时语音陪伴"
            aria-label="开启实时语音陪伴"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-[#F7B955] via-[#ED8242] to-[#DC5643] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.48),0_8px_18px_rgba(220,86,67,0.32)] transition hover:brightness-105 active:scale-95"
          >
            <AudioLines className="h-[19px] w-[19px]" />
          </button>

          {/* Center: Clean Minimal Editorial Prompt Trigger */}
          <button
            type="button"
            onClick={() => {
              cozyAudio.playTap();
              onOpenChat();
            }}
            className="flex h-11 min-w-0 flex-1 items-center rounded-full px-2.5 text-left transition hover:bg-[#3E261C]/[0.045] active:scale-[0.99]"
          >
            <span className="truncate text-[13.5px] font-medium tracking-[-0.01em] text-[#5C3D2E]/80">
              和{persona.name}聊聊今天…
            </span>
          </button>

          {/* Subtle Hairline Divider */}
          <span className="h-5 w-px shrink-0 bg-[#3E261C]/10" aria-hidden="true" />

          {/* Right Cluster: 工坊 · 拍立得 · 手账 */}
          <div className="flex shrink-0 items-center gap-0.5 pr-0.5">
            <button
              type="button"
              onClick={() => {
                cozyAudio.playTap();
                onOpenInteract();
              }}
              title="互动工坊"
              className="flex h-11 w-[42px] flex-col items-center justify-center rounded-2xl text-[#4A2F23] transition hover:bg-[#3E261C]/[0.06] active:scale-95"
            >
              <Sparkles className="h-[16px] w-[16px] text-amber-600" />
              <span className="mt-0.5 text-[9.5px] font-medium leading-none text-[#5D3C2E]/85">工坊</span>
            </button>

            <button
              type="button"
              onClick={() => {
                cozyAudio.playTap();
                if (onOpenPolaroid) onOpenPolaroid();
                else onOpenInteract();
              }}
              title="拍立得纪念"
              className="flex h-11 w-[42px] flex-col items-center justify-center rounded-2xl text-[#4A2F23] transition hover:bg-[#3E261C]/[0.06] active:scale-95"
            >
              <Camera className="h-[16px] w-[16px] text-[#7B5443]" />
              <span className="mt-0.5 text-[9.5px] font-medium leading-none text-[#5D3C2E]/85">拍立得</span>
            </button>

            <button
              type="button"
              onClick={() => {
                cozyAudio.playTap();
                onOpenHub();
              }}
              title="陪伴手账"
              className="relative flex h-11 w-[42px] flex-col items-center justify-center rounded-2xl text-[#4A2F23] transition hover:bg-[#3E261C]/[0.06] active:scale-95"
            >
              <div className="relative">
                <BookOpen className="h-[16px] w-[16px] text-rose-500/90" />
                {activeLoopsCount > 0 && (
                  <span
                    aria-label={`${activeLoopsCount} 项待关心约定`}
                    className=" -right-1 -top-0.5 absolute h-[7px] w-[7px] rounded-full bg-gradient-to-br from-amber-400 to-rose-500 ring-[1.5px] ring-[#FFFDF9]"
                  />
                )}
              </div>
              <span className="mt-0.5 text-[9.5px] font-medium leading-none text-[#5D3C2E]/85">手账</span>
            </button>
          </div>
        </div>
      </footer>
    </div>
  );
};
