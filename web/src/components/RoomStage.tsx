import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, X } from 'lucide-react';
import { cozyAudio } from '../audio';
import { bridge } from '../bridge';
import type {
  AgentStatusEvent,
  AppSnapshotDto,
  FoodItemDto,
  HeadwearId,
  MessageDto,
  Mood,
  PropAccessoryId,
  RoomTheme,
} from '../types';
import {
  formatDuration,
  getDayPeriodByHour,
  getMochiSprite,
  getMoodMeta,
  getOutfitAura,
  getTimeGreeting,
  mediaUrl,
  toHomeBubbleSnippet,
} from '../utils';
import { AmbientParticles } from './AmbientParticles';
import type { ChatVisualState } from './ChatDrawer';
import { MochiAccessoryLayer } from './MochiAccessoryLayer';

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

interface FlyingSnack {
  id: number;
  emoji: string;
  startDx: number;
  startDy: number;
}

interface MouthRewardParticle {
  id: number;
  label: string;
}

const ACTIVITY_X: Record<AutonomousActivity, number> = {
  center: 0,
  window: 34,
  console: -34,
  doze: 10,
};

function getActivityThought(activity: AutonomousActivity, theme: RoomTheme): string | null {
  if (activity === 'console') return '差一点就过关啦';
  if (activity === 'window') {
    switch (theme) {
      case 'rainy':
        return '听雨滴敲窗户…';
      case 'sakura':
        return '有花瓣飘过去啦';
      case 'starry':
        return '今晚会有流星吗';
      default:
        return '云朵软绵绵的…';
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
  chatVisualState?: ChatVisualState;
  feedTrayOpen?: boolean;
  onCloseFeedTray?: () => void;
  onBackToInteractFromFeed?: () => void;
  equippedHeadwear?: HeadwearId;
  equippedProp?: PropAccessoryId;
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
  onLongPressGreeting?: () => void;
  honeyDrops?: number;
  isPlus?: boolean;
  ambientPlaying?: boolean;
  onToggleAmbient?: () => void;
  onOpenVoice?: () => void;
  onOpenPolaroid?: () => void;
  onOpenPlus?: () => void;
}

const THEMES: RoomTheme[] = ['sunset', 'sakura', 'starry', 'rainy'];

// Fixed architectural scene anchors: 书架 (bookshelf), 窗台 (windowsill), 地毯角 (rug corner), 床头 (bedside)
const GIFT_SLOTS: Record<
  string,
  {
    file: string;
    label: string;
    anchorClass: string;
    imgTransformClass: string;
    shadowClass: string;
    glow?: boolean;
  }
> = {
  star_lamp: {
    file: 'gift_lamp.png',
    label: '星空夜灯',
    anchorClass: 'left-[13%] top-[39.5%] w-[40px]',
    imgTransformClass: 'scale-100',
    shadowClass: '-mt-1 h-2 w-[74%] bg-[#2B170C]/35 blur-[3px]',
    glow: true,
  },
  lop_bunny: {
    file: 'gift_bunny.png',
    label: '垂耳兔玩偶',
    anchorClass: 'right-[13.5%] bottom-[23.5%] w-[54px]',
    imgTransformClass: '-rotate-[2deg]',
    shadowClass: '-mt-2 h-3 w-[80%] bg-[#261309]/35 blur-[4px]',
  },
  retro_console: {
    file: 'gift_console.png',
    label: '复古掌机',
    anchorClass: 'left-[15.5%] bottom-[15.5%] w-[44px]',
    imgTransformClass: 'rotate-[10deg] scale-y-[0.93]',
    shadowClass: '-mt-1.5 h-2.5 w-[86%] bg-[#261309]/38 blur-[4px]',
  },
  teddy_bear: {
    file: 'gift_teddy.png',
    label: '泰迪小熊',
    anchorClass: 'left-[9.5%] bottom-[24.5%] w-[54px]',
    imgTransformClass: 'rotate-[2deg]',
    shadowClass: '-mt-2 h-3 w-[82%] bg-[#261309]/36 blur-[4px]',
  },
};

function getWindowBeamStyle(theme: RoomTheme): string {
  switch (theme) {
    case 'sakura':
      return 'linear-gradient(128deg, rgba(255,236,242,0.28) 0%, rgba(251,182,206,0.10) 38%, rgba(255,255,255,0) 70%)';
    case 'starry':
      return 'linear-gradient(132deg, rgba(199,210,254,0.18) 0%, rgba(129,140,248,0.07) 42%, rgba(15,23,42,0) 72%)';
    case 'rainy':
      return 'radial-gradient(ellipse at 22% 56%, rgba(251,191,36,0.22) 0%, rgba(245,158,11,0.07) 45%, transparent 72%)';
    default:
      return 'linear-gradient(126deg, rgba(255,216,155,0.28) 0%, rgba(251,146,60,0.11) 42%, rgba(255,255,255,0) 74%)';
  }
}

function getCharacterThemeFilter(theme: RoomTheme): string {
  switch (theme) {
    case 'rainy':
      return 'saturate(0.95) brightness(0.93) contrast(1.03) drop-shadow(-4px 2px 12px rgba(255,198,105,0.42)) drop-shadow(4px 12px 22px rgba(15,23,42,0.44))';
    case 'starry':
      return 'saturate(0.93) brightness(0.90) contrast(1.04) drop-shadow(-2px -1px 10px rgba(253,224,145,0.34)) drop-shadow(0 14px 24px rgba(12,16,38,0.50))';
    case 'sakura':
      return 'saturate(1.04) brightness(1.01) drop-shadow(0 -2px 10px rgba(255,222,232,0.52)) drop-shadow(0 14px 22px rgba(74,42,36,0.24))';
    default:
      return 'sepia(0.11) saturate(1.09) brightness(0.97) contrast(1.02) drop-shadow(0 -3px 12px rgba(255,186,102,0.55)) drop-shadow(0 16px 24px rgba(54,26,12,0.34))';
  }
}

function getCharacterMultiplyTint(theme: RoomTheme): string {
  switch (theme) {
    case 'rainy':
      return 'linear-gradient(105deg, rgba(255,214,140,0.06) 0%, rgba(44,64,98,0.28) 100%)';
    case 'starry':
      return 'linear-gradient(180deg, rgba(52,58,108,0.24) 0%, rgba(28,32,68,0.30) 100%)';
    case 'sakura':
      return 'linear-gradient(180deg, rgba(255,236,242,0.08) 0%, rgba(236,196,188,0.12) 100%)';
    default:
      return 'linear-gradient(180deg, rgba(255,218,176,0.14) 0%, rgba(218,142,92,0.22) 100%)';
  }
}

function getCharacterRimGlow(theme: RoomTheme): string {
  switch (theme) {
    case 'rainy':
      return 'radial-gradient(circle at 18% 52%, rgba(255,204,112,0.34) 0%, transparent 56%)';
    case 'starry':
      return 'radial-gradient(circle at 30% 22%, rgba(253,230,158,0.24) 0%, transparent 54%)';
    case 'sakura':
      return 'radial-gradient(circle at 65% 20%, rgba(255,240,245,0.32) 0%, transparent 56%)';
    default:
      return 'radial-gradient(circle at 68% 18%, rgba(255,198,116,0.38) 0%, transparent 58%)';
  }
}

export const RoomStage: React.FC<RoomStageProps> = ({
  snapshot,
  agentStatus,
  streamingText,
  chatOpen,
  chatVisualState,
  feedTrayOpen = false,
  onCloseFeedTray,
  onBackToInteractFromFeed,
  equippedHeadwear = 'none',
  equippedProp = 'none',
  onOpenChat,
  onOpenInteract,
  onOpenHub,
  onOpenSettings,
  onPatMochi,
  onFeed,
  onLongPressGreeting,
  ambientPlaying,
  onOpenVoice,
}) => {
  const { persona, affect, room, messages, openLoops, foods, isNativeAndroid } = snapshot;

  const [bouncing, setBouncing] = useState(false);
  const [chewing, setChewing] = useState(false);
  const [patGlow, setPatGlow] = useState(false);
  const [patTilt, setPatTilt] = useState(3.5);
  const [hearts, setHearts] = useState<HeartBurst[]>([]);
  const [parallax, setParallax] = useState<{ x: number; y: number }>({ x: 0, y: 0 });

  // Feeding animations (single-click fly-to-mouth & drag-to-mouth + mouth '+26 🍯' particle)
  const [flyingSnack, setFlyingSnack] = useState<FlyingSnack | null>(null);
  const [mouthRewards, setMouthRewards] = useState<MouthRewardParticle[]>([]);
  const [draggingFood, setDraggingFood] = useState<{
    food: FoodItemDto;
    x: number;
    y: number;
    nearMouth: boolean;
  } | null>(null);

  // Living Rig: Natural Resting & Expressive Decay + Blinking + Speaking + Pose Cushion
  const [expressiveActive, setExpressiveActive] = useState(false);
  const [transientMood, setTransientMood] = useState<Mood | null>(null);
  const [isBlinking, setIsBlinking] = useState(false);
  const [speakingHold, setSpeakingHold] = useState(false);
  const [poseSettling, setPoseSettling] = useState(false);

  // Compact Home Speech Bubble: fades into small '…' after 6 seconds
  const [bubbleCollapsed, setBubbleCollapsed] = useState(false);

  // Autonomous Room Life FSM
  const [activity, setActivity] = useState<AutonomousActivity>('center');
  const [isWalking, setIsWalking] = useState(false);
  const [thoughtReady, setThoughtReady] = useState(false);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const mochiBtnRef = useRef<HTMLButtonElement | null>(null);
  const heartIdRef = useRef(0);
  const snackIdRef = useRef(0);
  const dragPointerRef = useRef<{
    food: FoodItemDto;
    startX: number;
    startY: number;
    moved: boolean;
  } | null>(null);
  const lastPatRef = useRef(0);
  const expressiveTimerRef = useRef<number | null>(null);
  const bubbleFadeTimerRef = useRef<number | null>(null);
  const longPressTimerRef = useRef<number | null>(null);
  const lastInteractionAtRef = useRef<number>(Date.now());
  const cycleCountRef = useRef<number>(0);
  const lastSpotRef = useRef<AutonomousActivity>('center');
  const prevXRef = useRef<number>(0);
  const initialMsgCountRef = useRef<number>(messages.length);
  const mountedAffectRef = useRef<{ mood: Mood; updatedAt: number }>({
    mood: affect.mood,
    updatedAt: affect.updatedAt,
  });

  const isAmbientOn = Boolean(ambientPlaying);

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

  const scheduleBubbleCollapse = useCallback(() => {
    setBubbleCollapsed(false);
    if (bubbleFadeTimerRef.current !== null) {
      window.clearTimeout(bubbleFadeTimerRef.current);
    }
    bubbleFadeTimerRef.current = window.setTimeout(() => {
      setBubbleCollapsed(true);
      bubbleFadeTimerRef.current = null;
    }, 6000);
  }, []);

  const noteUserInteraction = useCallback(() => {
    lastInteractionAtRef.current = Date.now();
    setActivity((prev) => (prev === 'center' ? prev : 'center'));
  }, []);

  useEffect(() => {
    return () => {
      if (expressiveTimerRef.current !== null) window.clearTimeout(expressiveTimerRef.current);
      if (bubbleFadeTimerRef.current !== null) window.clearTimeout(bubbleFadeTimerRef.current);
      if (longPressTimerRef.current !== null) window.clearTimeout(longPressTimerRef.current);
    };
  }, []);

  useEffect(() => {
    cozyAudio.setTheme(room.theme);
  }, [room.theme]);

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

  // Natural Periodic Blinking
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

  const initialMsgIdRef = useRef<string | null>(latestAssistant?.id ?? null);
  useEffect(() => {
    if (!latestAssistant) return;
    scheduleBubbleCollapse();
    if (latestAssistant.id !== initialMsgIdRef.current) {
      initialMsgIdRef.current = latestAssistant.id;
      noteUserInteraction();
      triggerExpressiveWindow(latestAssistant.mood ?? null, 7500);
      setSpeakingHold(true);
      const holdTimer = window.setTimeout(() => setSpeakingHold(false), 520);
      return () => window.clearTimeout(holdTimer);
    }
  }, [latestAssistant?.id, latestAssistant?.mood, noteUserInteraction, scheduleBubbleCollapse, triggerExpressiveWindow]);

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
  const isSpeaking = streamingText.length > 0 || speakingHold || Boolean(chatOpen && chatVisualState?.speaking);

  useEffect(() => {
    if (isBusy || streamingText.length > 0) {
      setBubbleCollapsed(false);
      if (bubbleFadeTimerRef.current !== null) {
        window.clearTimeout(bubbleFadeTimerRef.current);
        bubbleFadeTimerRef.current = null;
      }
    }
  }, [isBusy, streamingText.length]);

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
      scheduleBubbleCollapse();
    }
  }, [isBusy, isSpeaking, noteUserInteraction, scheduleBubbleCollapse, triggerExpressiveWindow]);

  useEffect(() => {
    if (chatOpen || feedTrayOpen) {
      noteUserInteraction();
    }
  }, [chatOpen, feedTrayOpen, noteUserInteraction]);

  const hasRetroConsole = room.placedGifts.includes('retro_console');
  useEffect(() => {
    if (activity === 'console' && !hasRetroConsole) {
      setActivity('center');
    }
  }, [activity, hasRetroConsole]);

  // Autonomous Room Life State Machine
  const canRoam = !chatOpen && !feedTrayOpen && !isBusy && !isSpeaking;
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

        if (Math.random() < 0.45) {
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

  const rigMood: Mood = useMemo(() => {
    if (chatOpen && chatVisualState?.overrideMood) {
      return chatVisualState.overrideMood;
    }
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
    chatOpen,
    chatVisualState?.overrideMood,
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

  const spriteSrc = getMochiSprite(rigMood, room.outfit);
  const rigMoodMeta = getMoodMeta(rigMood);
  const outfitAura = getOutfitAura(room.outfit);
  const greeting = getTimeGreeting();

  // R6-3: Preload all 6 mood sprites for current outfit + hide contact shadow until character image is painted
  const [spriteLoaded, setSpriteLoaded] = useState(false);
  const mainSpriteImgRef = useRef<HTMLImageElement | null>(null);

  useEffect(() => {
    const allMoods: Mood[] = ['idle', 'happy', 'shy', 'thinking', 'sassy', 'sleepy'];
    allMoods.forEach((m) => {
      const img = new Image();
      img.src = getMochiSprite(m, room.outfit);
    });
  }, [room.outfit]);

  useEffect(() => {
    const el = mainSpriteImgRef.current;
    if (el && el.complete && el.naturalWidth > 0) {
      setSpriteLoaded(true);
    }
  }, [spriteSrc]);

  // 150ms smooth sprite cross-fade on expression/outfit switch (P2-5)
  const [fadingOutSprite, setFadingOutSprite] = useState<string | null>(null);
  const prevSpriteSrcRef = useRef<string>(spriteSrc);
  useEffect(() => {
    if (prevSpriteSrcRef.current !== spriteSrc) {
      setFadingOutSprite(prevSpriteSrcRef.current);
      prevSpriteSrcRef.current = spriteSrc;
      const t = window.setTimeout(() => setFadingOutSprite(null), 155);
      return () => window.clearTimeout(t);
    }
  }, [spriteSrc]);

  // Real-time clock hour awareness (P2-4)
  const [clockHour, setClockHour] = useState<number>(() => new Date().getHours());
  useEffect(() => {
    const t = window.setInterval(() => {
      setClockHour(new Date().getHours());
    }, 60_000);
    return () => window.clearInterval(t);
  }, []);
  const dayPeriod = useMemo(() => getDayPeriodByHour(clockHour), [clockHour]);

  const activityThought =
    !chatOpen && canRoam && thoughtReady && bubbleCollapsed
      ? getActivityThought(effectiveActivity, room.theme)
      : null;

  const getMouthCenterScreen = useCallback((): { x: number; y: number } => {
    const btn = mochiBtnRef.current;
    if (!btn) return { x: window.innerWidth / 2, y: window.innerHeight * 0.42 };
    const r = btn.getBoundingClientRect();
    return {
      x: r.left + r.width * 0.5,
      y: r.top + r.height * 0.43,
    };
  }, []);

  const completeChomp = useCallback(
    (food: FoodItemDto) => {
      noteUserInteraction();
      bridge.hapticTick('soft');
      cozyAudio.playChime('warm');
      const reactionMood: Mood = food.id === 'bitter_juice' ? 'sassy' : 'happy';
      triggerExpressiveWindow(reactionMood, 7500);
      scheduleBubbleCollapse();

      setChewing(false);
      window.requestAnimationFrame(() => setChewing(true));
      window.setTimeout(() => setChewing(false), 700);

      // Single mouth floating reward particle (+26 🍯), zero system toast, zero duplicate '啊呜～' tag
      const pid = ++snackIdRef.current;
      const label = food.id === 'bitter_juice' ? `+${food.hungerGain} 🥬` : `+${food.hungerGain} 🍯`;
      setMouthRewards((prev) => [...prev.slice(-3), { id: pid, label }]);
      window.setTimeout(() => {
        setMouthRewards((prev) => prev.filter((p) => p.id !== pid));
      }, 1300);

      onFeed?.(food.id);
    },
    [noteUserInteraction, onFeed, scheduleBubbleCollapse, triggerExpressiveWindow],
  );

  // Launch flying food emoji from clicked snack card straight to Mochi's mouth
  const launchClickFeed = useCallback(
    (food: FoodItemDto, sourceRect?: DOMRect) => {
      const mouth = getMouthCenterScreen();
      const startX = sourceRect ? sourceRect.left + sourceRect.width / 2 : mouth.x;
      const startY = sourceRect ? sourceRect.top + sourceRect.height / 2 : mouth.y + 210;
      const id = ++snackIdRef.current;

      setFlyingSnack({
        id,
        emoji: food.emoji,
        startDx: startX - mouth.x,
        startDy: startY - mouth.y,
      });

      window.setTimeout(() => {
        setFlyingSnack((cur) => (cur?.id === id ? null : cur));
        completeChomp(food);
      }, 410);
    },
    [completeChomp, getMouthCenterScreen],
  );

  const handleSnackPointerDown = (food: FoodItemDto, e: React.PointerEvent<HTMLButtonElement>) => {
    dragPointerRef.current = {
      food,
      startX: e.clientX,
      startY: e.clientY,
      moved: false,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handleSnackPointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    const st = dragPointerRef.current;
    if (!st) return;
    const dist = Math.hypot(e.clientX - st.startX, e.clientY - st.startY);
    if (!st.moved && dist < 8) return;
    st.moved = true;
    const mouth = getMouthCenterScreen();
    const nearMouth = Math.hypot(e.clientX - mouth.x, e.clientY - mouth.y) < 115;
    setDraggingFood({
      food: st.food,
      x: e.clientX,
      y: e.clientY,
      nearMouth,
    });
  };

  const handleSnackPointerUp = (e: React.PointerEvent<HTMLButtonElement>) => {
    const st = dragPointerRef.current;
    dragPointerRef.current = null;
    if (!st) return;

    if (!st.moved) {
      // Crisp single-click feeding!
      const rect = e.currentTarget.getBoundingClientRect();
      setDraggingFood(null);
      launchClickFeed(st.food, rect);
      return;
    }

    const mouth = getMouthCenterScreen();
    const hit = Math.hypot(e.clientX - mouth.x, e.clientY - mouth.y) < 125;
    setDraggingFood(null);
    if (hit) {
      completeChomp(st.food);
    }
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

  const handlePat = (e: React.MouseEvent<HTMLButtonElement>) => {
    noteUserInteraction();
    cozyAudio.playPat();
    bridge.hapticTick('soft');
    triggerExpressiveWindow(affect.mood === 'idle' ? 'happy' : null, 7500);
    scheduleBubbleCollapse();

    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = Math.min(rect.height * 0.55, Math.max(24, e.clientY - rect.top));
    const tilt = x < rect.width * 0.5 ? -4.2 : 4.2;
    setPatTilt(tilt);

    const palette = ['#FB7185', '#F6A94B', '#F472B6', '#FDBA74', '#FDE68A', '#FDA4AF'];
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

  // Long-press 2 seconds on top-left greeting toggles Developer Mode
  const handleGreetingPointerDown = () => {
    if (!onLongPressGreeting) return;
    if (longPressTimerRef.current !== null) window.clearTimeout(longPressTimerRef.current);
    longPressTimerRef.current = window.setTimeout(() => {
      longPressTimerRef.current = null;
      cozyAudio.playChime('warm');
      onLongPressGreeting();
    }, 2000);
  };

  const handleGreetingPointerEnd = () => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  };

  const typingHeadTilt = chatOpen && chatVisualState?.userTyping ? -5.2 : 0;
  const gazeTiltDeg =
    typingHeadTilt + parallax.x * 2.2 + (effectiveActivity === 'window' ? -1.8 : 0);
  const rigAnimClass = chewing
    ? 'animate-mochi-chew'
    : bouncing
      ? 'animate-pat-bounce'
      : isSpeaking
        ? 'animate-mochi-talk'
        : 'animate-breathe';

  const rawSpeech = streamingText.length > 0 ? streamingText : latestAssistant?.content ?? '';
  const shortBubbleText = toHomeBubbleSnippet(rawSpeech);
  const topPad = isNativeAndroid ? 'pt-[max(env(safe-area-inset-top),28px)]' : 'pt-4';
  const isNightTheme = room.theme === 'rainy' || room.theme === 'starry';
  const statusDescription = room.timer.active
    ? `${room.timer.label} ${formatDuration(room.timer.remainingSeconds)}`
    : `她正在${room.statusPill || '窗边晒暖光'}`;

  const maskStyle: React.CSSProperties = {
    WebkitMaskImage: `url(${spriteSrc})`,
    maskImage: `url(${spriteSrc})`,
    WebkitMaskSize: 'contain',
    maskSize: 'contain',
    WebkitMaskRepeat: 'no-repeat',
    maskRepeat: 'no-repeat',
    WebkitMaskPosition: 'center',
    maskPosition: 'center',
  };

  return (
    <div
      ref={containerRef}
      onPointerMove={handlePointerMove}
      onPointerLeave={handlePointerLeave}
      className="relative flex h-full w-full flex-col overflow-hidden bg-[#F5E6D6] select-none"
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

      {/* Layer 2: Atmospheric Sunbeam / Lamplight Glow + Real-Time Clock Lighting Layer (P2-4) */}
      <div
        className="parallax-layer pointer-events-none absolute -inset-8 opacity-90 mix-blend-screen transition-opacity duration-700"
        style={{
          background: getWindowBeamStyle(room.theme),
          transform: `translate3d(${(parallax.x * 9).toFixed(2)}px, ${(parallax.y * 5).toFixed(2)}px, 0)`,
        }}
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 transition-all duration-1000"
        style={{ background: dayPeriod.ambientOverlay }}
      />

      {/* Subtle Ambient Particles */}
      <AmbientParticles theme={room.theme} />

      {/* Soft Warm Top & Bottom Scrims */}
      <div
        className={`pointer-events-none absolute inset-x-0 top-0 h-32 bg-gradient-to-b transition-opacity duration-300 ${
          chatOpen ? 'opacity-30' : 'opacity-100'
        } ${
          isNightTheme
            ? 'from-[#16121C]/65 via-[#16121C]/25 to-transparent'
            : 'from-[#4A2C1A]/36 via-[#4A2C1A]/12 to-transparent'
        }`}
      />
      <div
        className={`pointer-events-none absolute inset-x-0 bottom-0 h-36 bg-gradient-to-t ${
          isNightTheme
            ? 'from-[#16121C]/60 via-[#16121C]/20 to-transparent'
            : 'from-[#4A2C1A]/28 via-transparent to-transparent'
        }`}
      />

      {/* Top Header: Hidden Cleanly During Co-Frame Chat so Mochi's Head & Ears Are 100% Unobstructed */}
      <header
        className={`relative z-20 flex items-start justify-between gap-3 px-4 transition-all duration-200 ${topPad} ${
          chatOpen ? 'pointer-events-none -translate-y-3 opacity-0' : 'translate-y-0 opacity-100'
        }`}
      >
        <div
          onPointerDown={handleGreetingPointerDown}
          onPointerUp={handleGreetingPointerEnd}
          onPointerLeave={handleGreetingPointerEnd}
          onPointerCancel={handleGreetingPointerEnd}
          className="min-w-0"
        >
          <h1 className="font-round truncate text-[21px] font-bold tracking-[-0.01em] text-[#FFFDF9] drop-shadow-[0_2px_10px_rgba(44,22,10,0.48)]">
            {greeting}，{persona.userNickname || '朋友'}
          </h1>
          <p className="mt-1 truncate text-[12.5px] font-medium text-[#FFF8F0]/95 drop-shadow-[0_1px_6px_rgba(44,22,10,0.45)]">
            在一起的第 {room.companionDays} 天 · {statusDescription}
          </p>
        </div>

        {/* Button #1 of 6: Hand-Drawn Cream Frosted-Glass Menu Button */}
        <button
          type="button"
          onClick={() => {
            cozyAudio.playTap();
            onOpenSettings();
          }}
          title="菜单与偏好"
          aria-label="打开菜单"
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-white/80 bg-[#FFF8F0]/86 text-[#4A2F23] shadow-[inset_0_1px_0_rgba(255,255,255,0.95),0_8px_20px_rgba(42,22,12,0.16)] backdrop-blur-xl transition hover:bg-[#FFF8F0]/96 active:scale-90"
        >
          <svg viewBox="0 0 24 24" className="h-[19px] w-[19px]" fill="none" aria-hidden="true">
            <path d="M5 7.5H19" stroke="#5D3C2E" strokeWidth="2.2" strokeLinecap="round" />
            <path d="M5 12H16" stroke="#ED8D2B" strokeWidth="2.2" strokeLinecap="round" />
            <path d="M5 16.5H19" stroke="#5D3C2E" strokeWidth="2.2" strokeLinecap="round" />
            <circle cx="18.5" cy="12" r="1.5" fill="#ED8D2B" />
          </svg>
        </button>
      </header>

      {/* Layer 3: Placed Permanent Gifts Anchored to Scene Furniture */}
      <div
        className={`parallax-layer pointer-events-none absolute inset-0 z-[12] transition-opacity duration-300 ${
          chatOpen || feedTrayOpen ? 'opacity-20' : 'opacity-100'
        }`}
        style={{
          transform: `translate3d(${(-parallax.x * 8).toFixed(2)}px, ${(-parallax.y * 4).toFixed(2)}px, 0)`,
        }}
      >
        {Object.entries(GIFT_SLOTS).map(([giftId, slot]) => {
          if (!room.placedGifts.includes(giftId)) return null;
          return (
            <div
              key={giftId}
              className={`absolute flex flex-col items-center ${slot.anchorClass}`}
            >
              {slot.glow && (
                <span
                  className="pointer-events-none absolute -inset-3 rounded-full opacity-80 blur-lg"
                  style={{ background: 'radial-gradient(circle, rgba(253,224,115,0.55) 0%, transparent 72%)' }}
                />
              )}
              <img
                src={mediaUrl(slot.file)}
                alt={slot.label}
                draggable={false}
                style={{ filter: getCharacterThemeFilter(room.theme) }}
                className={`relative z-10 h-auto w-full object-contain ${slot.imgTransformClass}`}
              />
              <span aria-hidden="true" className={`pointer-events-none rounded-full ${slot.shadowClass}`} />
            </div>
          );
        })}
      </div>

      {/* Layer 4: Foreground Stage — Living Mochi + Co-Frame Chat Framing + Stage Feeding Mouth Target */}
      <main className="pointer-events-none relative z-[14] flex flex-1 flex-col items-center justify-end pb-[86px]">
        <div
          className="parallax-layer flex flex-col items-center"
          style={{
            transform: `translate3d(${(-parallax.x * 10).toFixed(2)}px, ${(-parallax.y * 4).toFixed(2)}px, 0)`,
          }}
        >
          <div
            className={`pointer-events-auto relative flex flex-col items-center transition-all duration-300 ease-out ${
              chatOpen
                ? '-translate-y-[35vh] scale-[0.92]'
                : feedTrayOpen
                  ? '-translate-y-[8vh] scale-[0.95]'
                  : 'translate-y-0 scale-100'
            }`}
          >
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

              {/* Warm Rim-Glow on Head-Pat */}
              <div
                className={`pointer-events-none absolute -inset-3 rounded-full transition-opacity duration-500 ${
                  patGlow ? 'opacity-95' : 'opacity-0'
                }`}
                style={{
                  background:
                    'radial-gradient(circle, rgba(253,224,71,0.34) 0%, rgba(251,113,133,0.18) 46%, transparent 72%)',
                }}
              />

              {/* Compact Speech Bubble: Cream Base + Cocoa Text + >=16px Viewport Safe Margin & Auto-Flip Left Near Right Window */}
              {!chatOpen && spriteLoaded && (isBusy || shortBubbleText || activityThought) && (() => {
                const flipLeft = targetActivityX > 0;
                const posClass = flipLeft
                  ? 'right-[46%] -top-9 items-end'
                  : 'left-[46%] -top-9 items-start';
                const tailClass = flipLeft ? 'rounded-br-[6px]' : 'rounded-bl-[6px]';
                const creamSurfaceStyle: React.CSSProperties = {
                  backgroundColor: 'rgba(255, 248, 240, 0.96)',
                  color: '#3E261C',
                };
                return (
                  <div className={`pointer-events-none absolute z-30 flex flex-col ${posClass}`}>
                    {isBusy ? (
                      <div
                        style={creamSurfaceStyle}
                        className={`animate-bubble-in inline-flex items-center gap-1.5 rounded-2xl ${tailClass} border border-[#EAD8C3] bg-[#FFF8F0]/95 px-3 py-2 text-[12.5px] font-semibold text-[#3E261C] shadow-[0_10px_24px_rgba(42,22,12,0.16)] backdrop-blur-xl`}
                      >
                        <span className="font-round">{persona.name}正在打字</span>
                        <span className="inline-flex items-center gap-1 pl-0.5">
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
                    ) : activityThought ? (
                      <div
                        key={effectiveActivity}
                        style={creamSurfaceStyle}
                        className={`animate-bubble-in max-w-[168px] rounded-2xl ${tailClass} border border-[#EAD8C3] bg-[#FFF8F0]/95 px-3 py-1.5 font-round text-[12.5px] font-semibold text-[#3E261C] shadow-[0_8px_20px_rgba(42,22,12,0.15)] backdrop-blur-xl`}
                      >
                        {activityThought}
                      </div>
                    ) : bubbleCollapsed ? (
                      <div
                        aria-hidden="true"
                        style={creamSurfaceStyle}
                        className="animate-fade-in flex h-7 items-center justify-center rounded-full border border-[#EAD8C3] bg-[#FFF8F0]/95 px-2.5 text-[13px] font-bold tracking-widest text-[#5D3C2E] shadow-[0_6px_16px_rgba(42,22,12,0.12)] backdrop-blur-md"
                      >
                        …
                      </div>
                    ) : (
                      <div
                        key={latestAssistant?.id ?? 'bubble'}
                        style={creamSurfaceStyle}
                        className={`animate-bubble-in max-w-[172px] rounded-[20px] ${tailClass} border border-[#EAD8C3] bg-[#FFF8F0]/95 px-3.5 py-2 text-[#3E261C] shadow-[0_10px_26px_rgba(42,22,12,0.16)] backdrop-blur-xl`}
                      >
                        <p className="font-round line-clamp-2 text-[13.5px] font-semibold leading-[1.45] text-[#3E261C]">
                          {shortBubbleText}
                        </p>
                      </div>
                    )}
                  </div>
                );
              })()}

              {/* Soft Sleepy Moon Particle During Autonomous Doze */}
              {!chatOpen && effectiveActivity === 'doze' && (
                <div className="pointer-events-none absolute right-5 top-4 z-20" aria-hidden="true">
                  <span
                    className="animate-sleep-z absolute right-0 top-2 text-[13px] text-amber-100/90 drop-shadow-[0_2px_8px_rgba(251,191,36,0.45)]"
                    style={{ '--zx': '14px', '--zdur': '3.3s', '--zdelay': '0s' } as React.CSSProperties}
                  >
                    🌙
                  </span>
                </div>
              )}

              {/* Floating Musical Notes When Ambient Soundscape Plays */}
              {isAmbientOn && (
                <div className="pointer-events-none absolute inset-x-0 top-4 z-20 flex justify-between px-10" aria-hidden="true">
                  <span
                    className="animate-note-float text-[14px] text-amber-200/90 drop-shadow-[0_2px_8px_rgba(251,191,36,0.55)]"
                    style={{ '--nx': '-14px', '--ndur': '3.5s', '--ndelay': '0s' } as React.CSSProperties}
                  >
                    ♪
                  </span>
                  <span
                    className="animate-note-float text-[14px] text-rose-200/90 drop-shadow-[0_2px_8px_rgba(251,113,133,0.45)]"
                    style={{ '--nx': '16px', '--ndur': '3.9s', '--ndelay': '1.6s' } as React.CSSProperties}
                  >
                    ♫
                  </span>
                </div>
              )}

              {/* Walking Step-Bob + Gaze/Typing Tilt + 1.2x Enlarged Character */}
              <div className={isWalking ? 'animate-mochi-walk' : ''}>
                <div
                  className="transition-transform duration-200 ease-out"
                  style={{
                    transformOrigin: '50% 90%',
                    transform: `rotate(${gazeTiltDeg.toFixed(2)}deg)`,
                  }}
                >
                  {/* Button #2 of 6: Mochi Character */}
                  <button
                    ref={mochiBtnRef}
                    type="button"
                    onClick={handlePat}
                    aria-label={`摸摸${persona.name}的头`}
                    style={{ '--pat-tilt': `${patTilt}deg` } as React.CSSProperties}
                    className={`relative z-10 h-[318px] w-[282px] cursor-pointer touch-manipulation focus:outline-none ${rigAnimClass}`}
                  >
                    <div className={`relative h-full w-full ${poseSettling ? 'animate-pose-settle' : ''}`}>
                      <div
                        className="relative h-full w-full transition-transform duration-75 ease-out"
                        style={{
                          transformOrigin: '50% 60%',
                          transform:
                            isBlinking && !bouncing
                              ? 'translateY(1.5px) scaleX(1.008) scaleY(0.985)'
                              : 'translateY(0) scale(1)',
                        }}
                      >
                        {fadingOutSprite && (
                          <img
                            src={fadingOutSprite}
                            alt=""
                            aria-hidden="true"
                            draggable={false}
                            style={{ filter: getCharacterThemeFilter(room.theme) }}
                            className="pointer-events-none absolute inset-0 h-full w-full object-contain opacity-0 transition-opacity duration-150"
                          />
                        )}
                        <img
                          ref={mainSpriteImgRef}
                          src={spriteSrc}
                          alt={`${persona.name}（${rigMoodMeta.label}）`}
                          draggable={false}
                          onLoad={() => setSpriteLoaded(true)}
                          style={{ filter: getCharacterThemeFilter(room.theme) }}
                          className={`h-full w-full object-contain transition-all duration-150 ${
                            spriteLoaded ? 'opacity-100' : 'opacity-0'
                          } ${isBlinking && !bouncing ? 'brightness-[0.98]' : ''}`}
                        />

                        {/* Masked Directional Room Lighting Tint */}
                        <span
                          aria-hidden="true"
                          className="pointer-events-none absolute inset-0 mix-blend-multiply transition-all duration-700"
                          style={{
                            ...maskStyle,
                            background: getCharacterMultiplyTint(room.theme),
                          }}
                        />
                        <span
                          aria-hidden="true"
                          className="pointer-events-none absolute inset-0 mix-blend-screen transition-all duration-700"
                          style={{
                            ...maskStyle,
                            background: getCharacterRimGlow(room.theme),
                          }}
                        />

                        {/* Equipped Headwear & Prop Overlay */}
                        <MochiAccessoryLayer headwear={equippedHeadwear} prop={equippedProp} />
                      </div>
                    </div>

                    {/* Soft Mouth Target Ring When Dragging a Snack */}
                    {draggingFood && (
                      <span
                        aria-hidden="true"
                        className={`animate-mouth-ring pointer-events-none absolute left-1/2 top-[43%] z-30 h-14 w-14 rounded-full border-2 border-dashed transition-colors ${
                          draggingFood.nearMouth
                            ? 'border-[#ED8D2B] bg-[#FFF4E4]/45 shadow-[0_0_20px_rgba(246,169,75,0.65)]'
                            : 'border-white/80 bg-white/15'
                        }`}
                      />
                    )}

                    {/* Flying Snack Emoji (Single-Click Fly-to-Mouth) */}
                    {flyingSnack && (
                      <span
                        key={flyingSnack.id}
                        aria-hidden="true"
                        className="animate-food-fly pointer-events-none absolute left-1/2 top-[43%] z-40 -ml-5 -mt-5 text-[36px] drop-shadow-[0_6px_14px_rgba(44,24,12,0.28)]"
                        style={
                          {
                            '--fx-start': `${flyingSnack.startDx.toFixed(1)}px`,
                            '--fy-start': `${flyingSnack.startDy.toFixed(1)}px`,
                          } as React.CSSProperties
                        }
                      >
                        {flyingSnack.emoji}
                      </span>
                    )}

                    {/* Mouth Floating Reward Particle (+26 🍯) — Floats Outward Upper-Right Clear of Her Face! */}
                    {mouthRewards.map((mr) => (
                      <span
                        key={mr.id}
                        aria-hidden="true"
                        className="animate-mouth-reward pointer-events-none absolute -right-4 top-[24%] z-40 whitespace-nowrap rounded-full border border-white/95 bg-[#FFF8EB]/96 px-2.5 py-1 font-round text-[13px] font-bold text-[#B85E0F] shadow-[0_6px_18px_rgba(184,94,15,0.22)]"
                      >
                        {mr.label}
                      </span>
                    ))}

                    {/* Warm Rose/Honey Heart Burst Particles */}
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

              {/* Dual-Layer Grounded Elliptical Contact Shadow (Hidden Until Sprite Finishes Loading) */}
              <div
                className={`pointer-events-none relative -mt-3.5 flex flex-col items-center transition-all duration-300 ${
                  !spriteLoaded
                    ? 'opacity-0'
                    : chatOpen
                      ? 'scale-x-95 opacity-80'
                      : 'opacity-100'
                }`}
                aria-hidden="true"
              >
                <div
                  className={`h-5 w-44 rounded-full bg-[#3A1F10]/30 blur-[6px] transition-all duration-300 ${
                    bouncing || chewing ? 'scale-x-125 scale-y-90 opacity-45' : 'animate-shadow-breathe'
                  }`}
                />
                <div
                  className={`-mt-3.5 h-2.5 w-28 rounded-full bg-[#241107]/35 blur-[3px] transition-transform duration-300 ${
                    bouncing || chewing ? 'scale-x-125' : ''
                  }`}
                />
              </div>
            </div>
          </div>
        </div>
      </main>

      {/* Inline Stage Snack Feeding Tray (P1-4: Single-Click Flies to Mouth + Drag-to-Mouth Supported) */}
      {feedTrayOpen && !chatOpen && (
        <section className="animate-sheet-up absolute inset-x-0 bottom-0 z-30 rounded-t-[28px] border-t border-white/95 bg-[#FFF8F0]/96 px-4 pb-[max(env(safe-area-inset-bottom),16px)] pt-3 shadow-[0_-16px_44px_rgba(44,24,12,0.20)] backdrop-blur-2xl">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              {onBackToInteractFromFeed && (
                <button
                  type="button"
                  onClick={() => {
                    cozyAudio.playTap();
                    onBackToInteractFromFeed();
                  }}
                  aria-label="返回互动面板"
                  className="inline-flex h-7 items-center gap-1 rounded-full border border-[#EADACA] bg-white px-2.5 text-[11.5px] font-semibold text-[#5D3C2E] transition hover:bg-[#FFFDF9] active:scale-95"
                >
                  <ArrowLeft className="h-3 w-3" />
                  <span>互动</span>
                </button>
              )}
              <span className="font-round text-[15.5px] font-bold text-[#3E261C]">
                喂{persona.name}吃点心
              </span>
            </div>

            <div className="flex items-center gap-2">
              <div className="flex items-center gap-1.5 rounded-full border border-[#EADACA] bg-white px-2.5 py-1 text-[11.5px] font-medium text-[#5D3C2E]">
                <span>饱腹</span>
                <div className="h-1.5 w-12 overflow-hidden rounded-full bg-[#F5E3CC]">
                  <div
                    className="h-full rounded-full bg-[#F6A94B] transition-all duration-300"
                    style={{ width: `${Math.min(100, Math.round(affect.hunger))}%` }}
                  />
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  cozyAudio.playTap();
                  onCloseFeedTray?.();
                }}
                aria-label="收起投喂托盘"
                className="flex h-8 w-8 items-center justify-center rounded-full border border-[#EADACA] bg-white text-[#5D3C2E] transition hover:bg-[#FFFDF9] active:scale-90"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          <p className="mt-1 text-[12px] text-[#7B5443]">
            点一下就能喂她 · 也可以拖过去喂哦
          </p>

          <div className="mt-2.5 grid grid-cols-4 gap-2">
            {foods.map((food) => {
              const isDisliked = food.tag.includes('讨厌');
              const isFav = food.tag.includes('最爱') || food.tag.includes('超喜欢');
              return (
                <button
                  key={food.id}
                  type="button"
                  onPointerDown={(e) => handleSnackPointerDown(food, e)}
                  onPointerMove={handleSnackPointerMove}
                  onPointerUp={handleSnackPointerUp}
                  onPointerCancel={() => {
                    dragPointerRef.current = null;
                    setDraggingFood(null);
                  }}
                  className="group flex touch-none flex-col items-center rounded-2xl border border-[#EADACA] bg-white/95 p-2.5 text-center shadow-[0_3px_10px_rgba(62,38,28,0.04)] transition hover:border-[#F6A94B] active:scale-95"
                >
                  <span className="text-[28px] leading-none transition-transform group-hover:scale-110">
                    {food.emoji}
                  </span>
                  <span className="mt-1.5 line-clamp-1 text-[12px] font-semibold text-[#3E261C]">
                    {food.name}
                  </span>
                  <span
                    className={`mt-1 rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                      isDisliked
                        ? 'bg-rose-100 text-rose-700'
                        : isFav
                          ? 'bg-[#FFF0D6] text-[#9A5210]'
                          : 'bg-emerald-50 text-emerald-700'
                    }`}
                  >
                    {food.tag}
                  </span>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* Dragged Snack Floating Cursor */}
      {draggingFood && (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed z-50 -ml-6 -mt-6 text-[42px] drop-shadow-[0_10px_20px_rgba(44,24,12,0.30)]"
          style={{
            left: `${draggingFood.x}px`,
            top: `${draggingFood.y}px`,
          }}
        >
          {draggingFood.food.emoji}
        </div>
      )}

      {/* Warm Cream Floating Bottom Dock (Buttons #3, #4, #5, #6 of 6) */}
      <footer
        className={`relative z-20 transition-all duration-200 ${
          chatOpen || feedTrayOpen
            ? 'pointer-events-none translate-y-6 opacity-0'
            : 'translate-y-0 opacity-100'
        }`}
      >
        <div className="mx-3.5 mb-[max(env(safe-area-inset-bottom),14px)] flex items-center gap-1.5 rounded-[28px] border border-white/90 bg-[#FFF8F0]/86 p-1.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.96),0_16px_38px_rgba(52,28,14,0.18)] backdrop-blur-2xl">
          {/* Button #3 of 6: Hand-Drawn Voice Call Illustration Icon */}
          <button
            type="button"
            onClick={() => {
              cozyAudio.playTap();
              if (onOpenVoice) onOpenVoice();
              else onOpenChat();
            }}
            title="语音通话"
            aria-label="开启语音通话"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-[#F7B955] via-[#ED8D2B] to-[#E06D3B] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.48),0_6px_16px_rgba(224,109,59,0.30)] transition hover:brightness-105 active:scale-95"
          >
            <svg viewBox="0 0 24 24" className="h-[21px] w-[21px]" fill="none" aria-hidden="true">
              <path
                d="M7.2 5.5C8 5.5 8.7 6 9 6.7L9.8 8.7C10.1 9.3 9.9 10.1 9.4 10.5L8.3 11.4C9.1 13.1 10.5 14.5 12.2 15.3L13.1 14.2C13.5 13.7 14.3 13.5 14.9 13.8L16.9 14.6C17.6 14.9 18.1 15.6 18.1 16.4V17.4C18.1 18.5 17.1 19.4 16 19.2C10.2 18.3 5.7 13.8 4.8 8C4.6 6.9 5.5 5.5 6.6 5.5H7.2Z"
                fill="#FFFDF9"
                fillOpacity="0.92"
              />
              <path d="M14.8 6.4C16.3 6.9 17.5 8.1 18 9.6" stroke="#FFF4DC" strokeWidth="1.8" strokeLinecap="round" />
              <circle cx="14.6" cy="9.2" r="1.1" fill="#FFF4DC" />
            </svg>
          </button>

          {/* Button #4 of 6: Chat Input Trigger with Hand-Drawn Speech Bubble Icon */}
          <button
            type="button"
            onClick={() => {
              cozyAudio.playTap();
              onOpenChat();
            }}
            className="flex h-11 min-w-0 flex-1 items-center gap-2 rounded-full px-2.5 text-left transition hover:bg-[#3E261C]/[0.045] active:scale-[0.99]"
          >
            <svg viewBox="0 0 24 24" className="h-[19px] w-[19px] shrink-0" fill="none" aria-hidden="true">
              <path
                d="M5 11.5C5 7.9 8.1 5 12 5C15.9 5 19 7.9 19 11.5C19 15.1 15.9 18 12 18C10.8 18 9.7 17.7 8.7 17.2L5.5 18.2L6.4 15.4C5.5 14.3 5 13 5 11.5Z"
                fill="#FFE8CC"
                stroke="#8C5A3C"
                strokeWidth="1.7"
                strokeLinejoin="round"
              />
              <circle cx="9.6" cy="11.5" r="1" fill="#8C5A3C" />
              <circle cx="12" cy="11.5" r="1" fill="#8C5A3C" />
              <circle cx="14.4" cy="11.5" r="1" fill="#8C5A3C" />
            </svg>
            <span className="truncate text-[14px] font-semibold text-[#4A2F23]">
              和{persona.name}聊聊今天…
            </span>
          </button>

          <span className="h-5 w-px shrink-0 bg-[#4A2F23]/15" aria-hidden="true" />

          {/* Right Cluster: 互动 (#5) & 手账 (#6) with Custom Hand-Drawn Illustration Icons */}
          <div className="flex shrink-0 items-center gap-1 pr-1">
            {/* Button #5 of 6: 互动 */}
            <button
              type="button"
              onClick={() => {
                cozyAudio.playTap();
                onOpenInteract();
              }}
              title="小屋互动"
              className="flex h-11 w-[48px] flex-col items-center justify-center rounded-2xl text-[#4A2F23] transition hover:bg-[#3E261C]/[0.06] active:scale-95"
            >
              <svg viewBox="0 0 24 24" className="h-[19px] w-[19px]" fill="none" aria-hidden="true">
                <path
                  d="M12 3.8L14.2 8.6L19.4 9.2L15.5 12.7L16.6 17.8L12 15.2L7.4 17.8L8.5 12.7L4.6 9.2L9.8 8.6L12 3.8Z"
                  fill="#FFD584"
                  stroke="#B8621B"
                  strokeWidth="1.6"
                  strokeLinejoin="round"
                />
              </svg>
              <span className="mt-0.5 text-[11px] font-semibold leading-none text-[#4A2F23]">互动</span>
            </button>

            {/* Button #6 of 6: 手账 */}
            <button
              type="button"
              onClick={() => {
                cozyAudio.playTap();
                onOpenHub();
              }}
              title="陪伴手账"
              className="relative flex h-11 w-[48px] flex-col items-center justify-center rounded-2xl text-[#4A2F23] transition hover:bg-[#3E261C]/[0.06] active:scale-95"
            >
              <div className="relative">
                <svg viewBox="0 0 24 24" className="h-[19px] w-[19px]" fill="none" aria-hidden="true">
                  <rect
                    x="5.5"
                    y="4"
                    width="13"
                    height="16"
                    rx="3"
                    fill="#FFD9E2"
                    stroke="#9E4B5E"
                    strokeWidth="1.6"
                  />
                  <path d="M8.5 4V20" stroke="#9E4B5E" strokeWidth="1.4" />
                  <path
                    d="M13.5 10.2C12.7 9.1 11 9.8 11.6 11.1C12 12 13.5 13 13.5 13C13.5 13 15 12 15.4 11.1C16 9.8 14.3 9.1 13.5 10.2Z"
                    fill="#F46A8A"
                  />
                </svg>
                {activeLoopsCount > 0 && (
                  <span
                    aria-label={`${activeLoopsCount} 项惦记的事`}
                    className="-right-1 -top-0.5 absolute h-[7px] w-[7px] rounded-full bg-gradient-to-br from-amber-400 to-rose-500 ring-[1.5px] ring-[#FFF8F0]"
                  />
                )}
              </div>
              <span className="mt-0.5 text-[11px] font-semibold leading-none text-[#4A2F23]">手账</span>
            </button>
          </div>
        </div>
      </footer>
    </div>
  );
};
