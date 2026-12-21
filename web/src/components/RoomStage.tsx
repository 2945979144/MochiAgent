import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, X } from 'lucide-react';
import { cozyAudio } from '../audio';
import { bridge, subscribeEvents } from '../bridge';
import { subscribeTtsSpeakingState } from '../gateway';
import { useDailyRoutineBrain } from '../scene3d/DailyRoutineBrain';
import { resolveSkyVisualMode } from '../scene3d/DayNightSky3D';
import type { MochiScreenProjection } from '../scene3d/MochiAvatar3D';
import {
  ROOM_ANCHORS,
  type Mochi3DFaceExpression,
  type RoomAnchorId,
} from '../scene3d/roomContract';
import { RoomStage3D, type RoomStage3DProps } from '../scene3d/RoomStage3D';
import type {
  AgentStatusEvent,
  AppSnapshotDto,
  FoodItemDto,
  HeadwearId,
  MessageDto,
  MochiEvent,
  Mood,
  PropAccessoryId,
} from '../types';
import {
  formatDuration,
  getTimeGreeting,
  toHomeBubbleSnippet,
} from '../utils';
import { AmbientParticles } from './AmbientParticles';
import type { ChatVisualState } from './ChatDrawer';
import { InSceneVoiceDock } from './InSceneVoiceDock';

interface RoomStage3DV2Props {
  mood?: Mood;
  faceExpressionOverride?: Mochi3DFaceExpression | null;
  speechAudioLevel?: number;
  voiceCallActive?: boolean;
  forceWearHeadset?: boolean;
}

const RoomStage3DV2 = RoomStage3D as React.ComponentType<
  RoomStage3DProps & RoomStage3DV2Props
>;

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
  targetX: number;
  targetY: number;
  startDx: number;
  startDy: number;
}

interface MouthRewardParticle {
  id: number;
  label: string;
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
  voiceOpen?: boolean;
  onOpenVoice?: () => void;
  onCloseVoice?: () => void;
  onSendVoiceText?: (text: string) => void;
  ttsEnabled?: boolean;
  onToggleTts?: () => void;
  onOpenPolaroid?: () => void;
  onOpenPlus?: () => void;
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
  onTapGift,
  onFeed,
  onLongPressGreeting,
  ambientPlaying,
  voiceOpen = false,
  onOpenVoice,
  onCloseVoice,
  onSendVoiceText,
  ttsEnabled = true,
  onToggleTts,
}) => {
  const { persona, affect, room, messages, openLoops, foods, isNativeAndroid } = snapshot;

  // 3D Autonomous Daily Routine & Conversational Embodied Command Brain
  const routineBrain = useDailyRoutineBrain({
    theme: room.theme,
    timer: room.timer,
    chatOpen,
    feedTrayOpen,
    voiceCallActive: voiceOpen,
  });
  const { routine, commandAnchor, commandFloorPoint } = routineBrain;

  const [pokeSeq, setPokeSeq] = useState(0);
  const [eatSeq, setEatSeq] = useState(0);
  const [hearts, setHearts] = useState<HeartBurst[]>([]);
  const [speakingHold, setSpeakingHold] = useState(false);
  const [ttsSpeaking, setTtsSpeaking] = useState(false);
  const [liveSpeechLevel, setLiveSpeechLevel] = useState(0);
  const [faceExpressionOverride, setFaceExpressionOverride] =
    useState<Mochi3DFaceExpression | null>(null);
  const [pokeReactionBubble, setPokeReactionBubble] = useState<string | null>(null);
  const [bubbleCollapsed, setBubbleCollapsed] = useState(false);
  const [isAvatarMoving, setIsAvatarMoving] = useState(false);
  const [arrivedAnchorId, setArrivedAnchorId] = useState<RoomAnchorId>(() => routine.targetAnchorId);
  const [isSleepingPose, setIsSleepingPose] = useState(false);
  const [thoughtVisible, setThoughtVisible] = useState(false);

  // Feeding animations (single-click fly-to-3D-mouth & drag-to-3D-mouth + '+26 🍯' reward)
  const [flyingSnack, setFlyingSnack] = useState<FlyingSnack | null>(null);
  const [mouthRewards, setMouthRewards] = useState<MouthRewardParticle[]>([]);
  const [draggingFood, setDraggingFood] = useState<{
    food: FoodItemDto;
    x: number;
    y: number;
    nearMouth: boolean;
  } | null>(null);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const headTrackerRef = useRef<HTMLDivElement | null>(null);
  const mouthTrackerRef = useRef<HTMLDivElement | null>(null);
  const mouthLocalRef = useRef<{ x: number; y: number }>({ x: 190, y: 320 });

  const heartIdRef = useRef(0);
  const snackIdRef = useRef(0);
  const lastPatRef = useRef(0);
  const pokeStreakRef = useRef<{ count: number; lastAt: number }>({ count: 0, lastAt: 0 });
  const bubbleFadeTimerRef = useRef<number | null>(null);
  const exprOverrideTimerRef = useRef<number | null>(null);
  const pokeBubbleTimerRef = useRef<number | null>(null);
  const longPressTimerRef = useRef<number | null>(null);
  const wardrobeOpenTimerRef = useRef<number | null>(null);
  const lastMovingRef = useRef(false);
  const lastArrivedRef = useRef<RoomAnchorId>(routine.targetAnchorId);
  const lastSleepRef = useRef(false);

  const dragPointerRef = useRef<{
    food: FoodItemDto;
    startX: number;
    startY: number;
    moved: boolean;
  } | null>(null);

  const isAmbientOn = Boolean(ambientPlaying);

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

  useEffect(() => {
    return () => {
      if (bubbleFadeTimerRef.current !== null) window.clearTimeout(bubbleFadeTimerRef.current);
      if (exprOverrideTimerRef.current !== null) window.clearTimeout(exprOverrideTimerRef.current);
      if (pokeBubbleTimerRef.current !== null) window.clearTimeout(pokeBubbleTimerRef.current);
      if (longPressTimerRef.current !== null) window.clearTimeout(longPressTimerRef.current);
      if (wardrobeOpenTimerRef.current !== null) window.clearTimeout(wardrobeOpenTimerRef.current);
    };
  }, []);

  // Subscribe to real-time WebAudio TTS lip-sync level & speaking state
  useEffect(() => {
    return subscribeTtsSpeakingState((st) => {
      setTtsSpeaking(st.speaking);
      setLiveSpeechLevel(st.level);
    });
  }, []);

  // Subscribe to conversational embodied 3D actions (`perform_room_action` & fast local intents)
  useEffect(() => {
    return subscribeEvents((ev: MochiEvent) => {
      if (ev.type !== 'embodied_action') return;
      const agentCmd = (
        routineBrain as {
          commandFromAgent?: (
            aid: RoomAnchorId,
            opts?: {
              holdMs?: number;
              wearHeadset?: boolean;
              activitySubtitle?: string;
              thought?: string;
            },
          ) => void;
        }
      ).commandFromAgent;

      if (typeof agentCmd === 'function') {
        agentCmd(ev.anchorId, {
          wearHeadset: ev.wearHeadset,
          activitySubtitle: ev.activitySubtitle,
          thought: ev.thought,
        });
      } else {
        commandAnchor(ev.anchorId, 110_000);
      }

      if (ev.expression) {
        setFaceExpressionOverride(ev.expression);
        if (exprOverrideTimerRef.current !== null) {
          window.clearTimeout(exprOverrideTimerRef.current);
        }
        exprOverrideTimerRef.current = window.setTimeout(() => {
          setFaceExpressionOverride(null);
          exprOverrideTimerRef.current = null;
        }, 18_000);
      } else {
        setFaceExpressionOverride(null);
      }
    });
  }, [commandAnchor, routineBrain]);

  useEffect(() => {
    cozyAudio.setTheme(room.theme);
  }, [room.theme]);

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
      setPokeReactionBubble(null);
      setSpeakingHold(true);
      const holdTimer = window.setTimeout(() => setSpeakingHold(false), 560);
      return () => window.clearTimeout(holdTimer);
    }
  }, [latestAssistant?.id, scheduleBubbleCollapse]);

  const activeLoopsCount = useMemo(
    () => openLoops.filter((l) => l.status === 'active').length,
    [openLoops],
  );

  const isBusy = Boolean(agentStatus && agentStatus.phase !== 'idle');
  const isSpeaking =
    streamingText.length > 0 || speakingHold || Boolean(chatOpen && chatVisualState?.speaking);
  const effectiveIsSpeaking = isSpeaking || ttsSpeaking;

  useEffect(() => {
    if (isBusy || streamingText.length > 0 || ttsSpeaking || voiceOpen) {
      setBubbleCollapsed(false);
      if (bubbleFadeTimerRef.current !== null) {
        window.clearTimeout(bubbleFadeTimerRef.current);
        bubbleFadeTimerRef.current = null;
      }
    }
  }, [isBusy, streamingText.length, ttsSpeaking, voiceOpen]);

  const wasActiveCommRef = useRef(false);
  useEffect(() => {
    const activeComm = isBusy || effectiveIsSpeaking || voiceOpen;
    if (activeComm) {
      wasActiveCommRef.current = true;
    } else if (wasActiveCommRef.current) {
      wasActiveCommRef.current = false;
      scheduleBubbleCollapse();
    }
  }, [isBusy, effectiveIsSpeaking, voiceOpen, scheduleBubbleCollapse]);

  // Show gentle contextual 3D thought bubble shortly after Mochi settles at a furniture spot
  useEffect(() => {
    if (isAvatarMoving || chatOpen || feedTrayOpen || !routine.ambientThought) {
      setThoughtVisible(false);
      return;
    }
    const t = window.setTimeout(() => {
      setThoughtVisible(true);
    }, 1100);
    return () => window.clearTimeout(t);
  }, [isAvatarMoving, chatOpen, feedTrayOpen, routine.targetAnchorId, routine.ambientThought]);

  // 60fps Imperative DOM Projection Callback from 3D Mochi Avatar (Zero Per-Frame React Re-renders)
  const handleScreenProjection = useCallback((proj: MochiScreenProjection) => {
    const el = containerRef.current;
    const w = el?.clientWidth || window.innerWidth;
    const h = el?.clientHeight || window.innerHeight;

    mouthLocalRef.current = {
      x: Math.max(40, Math.min(w - 40, proj.mouthX)),
      y: Math.max(80, Math.min(h - 90, proj.mouthY)),
    };

    if (headTrackerRef.current) {
      const clampedX = Math.max(96, Math.min(w - 96, proj.headX));
      const clampedY = Math.max(96, Math.min(h - 140, proj.headY));
      headTrackerRef.current.style.transform = `translate3d(${clampedX.toFixed(1)}px, ${clampedY.toFixed(1)}px, 0)`;
      headTrackerRef.current.style.opacity = proj.inFrontOfCamera ? '1' : '0';
    }

    if (mouthTrackerRef.current) {
      mouthTrackerRef.current.style.transform = `translate3d(${mouthLocalRef.current.x.toFixed(1)}px, ${mouthLocalRef.current.y.toFixed(1)}px, 0)`;
    }

    if (proj.isMoving !== lastMovingRef.current) {
      lastMovingRef.current = proj.isMoving;
      setIsAvatarMoving(proj.isMoving);
    }

    if (proj.arrivedAnchorId !== lastArrivedRef.current) {
      lastArrivedRef.current = proj.arrivedAnchorId;
      setArrivedAnchorId(proj.arrivedAnchorId);
    }

    const sleeping = proj.activeClip === 'Sleep_Bed';
    if (sleeping !== lastSleepRef.current) {
      lastSleepRef.current = sleeping;
      setIsSleepingPose(sleeping);
    }
  }, []);

  const getMouthClientCoords = useCallback((): { x: number; y: number } => {
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect) {
      return { x: window.innerWidth * 0.5, y: window.innerHeight * 0.44 };
    }
    return {
      x: rect.left + mouthLocalRef.current.x,
      y: rect.top + mouthLocalRef.current.y,
    };
  }, []);

  const spawnHeartBurst = useCallback((localX: number, localY: number) => {
    const palette = ['#FB7185', '#F6A94B', '#F472B6', '#FDBA74', '#FDE68A', '#FDA4AF'];
    const glyphs = ['♥', '♥', '✦', '♥', '♥', '✦'];
    const burst: HeartBurst[] = Array.from({ length: 6 }, (_, i) => ({
      id: ++heartIdRef.current,
      x: localX + (Math.random() - 0.5) * 42,
      y: localY + (Math.random() - 0.5) * 20,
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
  }, []);

  const applyTemporaryFaceExpression = useCallback(
    (expr: Mochi3DFaceExpression, durationMs: number) => {
      setFaceExpressionOverride(expr);
      if (exprOverrideTimerRef.current !== null) {
        window.clearTimeout(exprOverrideTimerRef.current);
      }
      exprOverrideTimerRef.current = window.setTimeout(() => {
        setFaceExpressionOverride(null);
        exprOverrideTimerRef.current = null;
      }, durationMs);
    },
    [],
  );

  const handlePoke3DMochi = useCallback(
    (clientX: number, clientY: number) => {
      cozyAudio.playPat();
      bridge.hapticTick('soft');
      setPokeSeq((s) => s + 1);
      scheduleBubbleCollapse();

      const now = Date.now();
      if (now - pokeStreakRef.current.lastAt <= 3400) {
        pokeStreakRef.current.count += 1;
      } else {
        pokeStreakRef.current.count = 1;
      }
      pokeStreakRef.current.lastAt = now;

      const streak = pokeStreakRef.current.count;
      const rect = containerRef.current?.getBoundingClientRect();
      const localX = rect ? clientX - rect.left : mouthLocalRef.current.x;
      const localY = rect ? clientY - rect.top : mouthLocalRef.current.y - 24;

      if (streak >= 5) {
        applyTemporaryFaceExpression('crying', 4800);
        setPokeReactionBubble('呜……不要一直戳麻薯嘛，眼泪都要掉下来啦……');
        if (pokeBubbleTimerRef.current !== null) window.clearTimeout(pokeBubbleTimerRef.current);
        pokeBubbleTimerRef.current = window.setTimeout(() => setPokeReactionBubble(null), 4800);
      } else if (streak >= 3) {
        applyTemporaryFaceExpression('angry_puff', 4200);
        setPokeReactionBubble('哼！再一直戳麻薯，脸都要鼓成小包子啦！');
        if (pokeBubbleTimerRef.current !== null) window.clearTimeout(pokeBubbleTimerRef.current);
        pokeBubbleTimerRef.current = window.setTimeout(() => setPokeReactionBubble(null), 4200);
      } else {
        setPokeReactionBubble(null);
        applyTemporaryFaceExpression('shy', 3000);
        spawnHeartBurst(localX, localY);
      }

      if (streak <= 2 && now - lastPatRef.current > 1200) {
        lastPatRef.current = now;
        onPatMochi();
      }
    },
    [applyTemporaryFaceExpression, onPatMochi, scheduleBubbleCollapse, spawnHeartBurst],
  );

  const handleTapWardrobe = useCallback(() => {
    if (wardrobeOpenTimerRef.current !== null) {
      window.clearTimeout(wardrobeOpenTimerRef.current);
    }
    wardrobeOpenTimerRef.current = window.setTimeout(() => {
      wardrobeOpenTimerRef.current = null;
      onOpenInteract();
    }, 460);
  }, [onOpenInteract]);

  const handleTap3DGift = useCallback(
    (giftId: string) => {
      cozyAudio.playChime('warm');
      bridge.hapticTick('soft');
      onTapGift(giftId);
    },
    [onTapGift],
  );

  const completeChomp = useCallback(
    (food: FoodItemDto) => {
      bridge.hapticTick('soft');
      cozyAudio.playChime('warm');
      setEatSeq((s) => s + 1);
      scheduleBubbleCollapse();
      pokeStreakRef.current = { count: 0, lastAt: 0 };

      if (food.id === 'bitter_juice') {
        applyTemporaryFaceExpression('crying', 4500);
      } else {
        applyTemporaryFaceExpression('happy', 3800);
      }

      const pid = ++snackIdRef.current;
      const label = food.id === 'bitter_juice' ? `+${food.hungerGain} 🥬` : `+${food.hungerGain} 🍯`;
      setMouthRewards((prev) => [...prev.slice(-3), { id: pid, label }]);
      window.setTimeout(() => {
        setMouthRewards((prev) => prev.filter((p) => p.id !== pid));
      }, 1300);

      onFeed?.(food.id);
    },
    [applyTemporaryFaceExpression, onFeed, scheduleBubbleCollapse],
  );

  const launchClickFeed = useCallback(
    (food: FoodItemDto, sourceRect?: DOMRect) => {
      const mouthClient = getMouthClientCoords();
      const startX = sourceRect ? sourceRect.left + sourceRect.width / 2 : mouthClient.x;
      const startY = sourceRect ? sourceRect.top + sourceRect.height / 2 : mouthClient.y + 210;
      const id = ++snackIdRef.current;

      setFlyingSnack({
        id,
        emoji: food.emoji,
        targetX: mouthLocalRef.current.x,
        targetY: mouthLocalRef.current.y,
        startDx: startX - mouthClient.x,
        startDy: startY - mouthClient.y,
      });

      window.setTimeout(() => {
        setFlyingSnack((cur) => (cur?.id === id ? null : cur));
        completeChomp(food);
      }, 410);
    },
    [completeChomp, getMouthClientCoords],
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
    const mouth = getMouthClientCoords();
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
      const rect = e.currentTarget.getBoundingClientRect();
      setDraggingFood(null);
      launchClickFeed(st.food, rect);
      return;
    }

    const mouth = getMouthClientCoords();
    const hit = Math.hypot(e.clientX - mouth.x, e.clientY - mouth.y) < 125;
    setDraggingFood(null);
    if (hit) {
      completeChomp(st.food);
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

  const greeting = getTimeGreeting();
  const rawSpeech =
    streamingText.length > 0
      ? streamingText
      : pokeReactionBubble ?? latestAssistant?.content ?? '';
  const shortBubbleText = voiceOpen
    ? rawSpeech.replace(/[*_`~#]/g, '').replace(/\s+/g, ' ').trim()
    : toHomeBubbleSnippet(rawSpeech);
  const effectiveMood: Mood =
    chatOpen && chatVisualState?.overrideMood ? chatVisualState.overrideMood : affect.mood;
  const topPad = isNativeAndroid ? 'pt-[max(env(safe-area-inset-top),28px)]' : 'pt-4';
  const skyMode = resolveSkyVisualMode(room.theme, routine.isNightHours);
  const isNightTheme = skyMode === 'night' || skyMode === 'rainy';

  const isWalkingToDestination =
    isAvatarMoving || (!routine.customFloorTarget && arrivedAnchorId !== routine.targetAnchorId);

  const targetSpotLabel = ROOM_ANCHORS[routine.targetAnchorId]?.label ?? '那边';
  const liveActivitySubtitle = isWalkingToDestination
    ? routine.customFloorTarget
      ? '正迈着小短腿走过来…'
      : `正迈着小短腿走去${targetSpotLabel}…`
    : routine.statusSubtitle;

  const statusDescription = room.timer.active
    ? `${room.timer.label} ${formatDuration(room.timer.remainingSeconds)} · 她${liveActivitySubtitle}`
    : `她${liveActivitySubtitle}`;

  const activeAmbientThought =
    !chatOpen &&
    !feedTrayOpen &&
    !voiceOpen &&
    !isWalkingToDestination &&
    bubbleCollapsed &&
    thoughtVisible
      ? routine.ambientThought
      : null;

  const isBubbleCurrentlyCollapsed =
    bubbleCollapsed && !voiceOpen && !effectiveIsSpeaking;

  const creamSurfaceStyle: React.CSSProperties = {
    backgroundColor: 'rgba(255, 248, 240, 0.96)',
    color: '#3E261C',
  };

  return (
    <div
      ref={containerRef}
      className="relative flex h-full w-full flex-col justify-between overflow-hidden bg-[#F5E6D6] select-none"
    >
      {/* Layer 1: Interactive 3D Living Bedroom Stage, Touch Orbit Camera, & Day/Night Vista */}
      <div className="absolute inset-0 z-[1]">
        <RoomStage3DV2
          theme={room.theme}
          outfit={room.outfit}
          placedGifts={room.placedGifts}
          targetAnchorId={routine.targetAnchorId}
          customFloorTarget={routine.customFloorTarget}
          isNightRoutine={routine.isNightHours}
          chatOpen={chatOpen}
          feedTrayOpen={feedTrayOpen}
          mood={effectiveMood}
          faceExpressionOverride={faceExpressionOverride}
          speechAudioLevel={liveSpeechLevel}
          isSpeaking={effectiveIsSpeaking}
          voiceCallActive={voiceOpen}
          forceWearHeadset={Boolean((routine as { wearHeadset?: boolean }).wearHeadset)}
          pokeSeq={pokeSeq}
          eatSeq={eatSeq}
          equippedHeadwear={equippedHeadwear}
          equippedProp={equippedProp}
          onSelectAnchor={(aid) => {
            setFaceExpressionOverride(null);
            commandAnchor(aid);
          }}
          onSelectFloorPoint={(pt) => {
            setFaceExpressionOverride(null);
            commandFloorPoint(pt);
          }}
          onTapWardrobe={handleTapWardrobe}
          onTapGift={handleTap3DGift}
          onPokeMochi={handlePoke3DMochi}
          onScreenProjection={handleScreenProjection}
        />
      </div>

      {/* Subtle Ambient Dust / Light Particles Overlay */}
      <AmbientParticles theme={room.theme} />

      {/* Soft Warm Top & Bottom Scrims (Pointer-Events-None so 3D Orbit Works Everywhere) */}
      <div
        className={`pointer-events-none absolute inset-x-0 top-0 z-[8] h-32 bg-gradient-to-b transition-opacity duration-300 ${
          chatOpen ? 'opacity-25' : 'opacity-100'
        } ${
          isNightTheme
            ? 'from-[#16121C]/68 via-[#16121C]/26 to-transparent'
            : 'from-[#4A2C1A]/38 via-[#4A2C1A]/14 to-transparent'
        }`}
      />
      <div
        className={`pointer-events-none absolute inset-x-0 bottom-0 z-[8] h-36 bg-gradient-to-t ${
          isNightTheme
            ? 'from-[#16121C]/62 via-[#16121C]/20 to-transparent'
            : 'from-[#4A2C1A]/28 via-transparent to-transparent'
        }`}
      />

      {/* Layer 2: 3D-Projected Head Speech Bubble, Ambient Notes, & Mouth Feeding Targets */}
      <div className="pointer-events-none absolute inset-0 z-[15] overflow-hidden">
        {/* Projected 3D Head Anchor */}
        <div
          ref={headTrackerRef}
          className="pointer-events-none absolute left-0 top-0 will-change-transform"
          style={{ transform: 'translate3d(190px, 240px, 0)' }}
        >
          {/* Speech Bubble Centered Above Mochi's Actual 3D Head */}
          {!chatOpen && (isBusy || shortBubbleText || activeAmbientThought) && (
            <div className="pointer-events-none absolute bottom-3 left-1/2 flex -translate-x-1/2 flex-col items-center">
              {isBusy ? (
                <div
                  style={creamSurfaceStyle}
                  className="animate-bubble-in inline-flex items-center gap-1.5 whitespace-nowrap rounded-2xl border border-[#EAD8C3] bg-[#FFF8F0]/95 px-3 py-2 text-[12.5px] font-semibold text-[#3E261C] shadow-[0_10px_24px_rgba(42,22,12,0.16)] backdrop-blur-xl"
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
              ) : activeAmbientThought ? (
                <div
                  key={`${routine.targetAnchorId}-${activeAmbientThought}`}
                  style={creamSurfaceStyle}
                  className="animate-bubble-in w-max max-w-[178px] rounded-2xl border border-[#EAD8C3] bg-[#FFF8F0]/95 px-3 py-1.5 text-center font-round text-[12.5px] font-semibold text-[#3E261C] shadow-[0_8px_20px_rgba(42,22,12,0.15)] backdrop-blur-xl"
                >
                  {activeAmbientThought}
                </div>
              ) : isBubbleCurrentlyCollapsed ? (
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
                  className={`animate-bubble-in w-max rounded-[20px] border border-[#EAD8C3] bg-[#FFF8F0]/95 px-3.5 py-2 text-[#3E261C] shadow-[0_10px_26px_rgba(42,22,12,0.16)] backdrop-blur-xl ${
                    voiceOpen ? 'max-w-[244px]' : 'max-w-[184px]'
                  }`}
                >
                  <p
                    className={`font-round text-[13.5px] font-semibold leading-[1.45] text-[#3E261C] ${
                      voiceOpen ? 'line-clamp-3' : 'line-clamp-2'
                    }`}
                  >
                    {shortBubbleText}
                  </p>
                </div>
              )}
            </div>
          )}

          {/* Soft Sleepy Moon Particle When Sleeping on 3D Bed */}
          {!chatOpen && isSleepingPose && (
            <span
              aria-hidden="true"
              className="animate-sleep-z absolute -top-2 left-6 text-[13px] text-amber-100/90 drop-shadow-[0_2px_8px_rgba(251,191,36,0.45)]"
              style={{ '--zx': '14px', '--zdur': '3.3s', '--zdelay': '0s' } as React.CSSProperties}
            >
              🌙
            </span>
          )}

          {/* Floating Musical Notes When Ambient Soundscape Plays */}
          {isAmbientOn && (
            <div className="pointer-events-none absolute -top-1 left-1/2 flex w-28 -translate-x-1/2 justify-between" aria-hidden="true">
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
        </div>

        {/* Projected 3D Mouth Anchor for Drag-to-Feed Target Ring & Floating '+26 🍯' Rewards */}
        <div
          ref={mouthTrackerRef}
          className="pointer-events-none absolute left-0 top-0 will-change-transform"
          style={{ transform: 'translate3d(190px, 310px, 0)' }}
        >
          {draggingFood && (
            <span
              aria-hidden="true"
              className={`animate-mouth-ring pointer-events-none absolute left-0 top-0 -ml-7 -mt-7 h-14 w-14 rounded-full border-2 border-dashed transition-colors ${
                draggingFood.nearMouth
                  ? 'border-[#ED8D2B] bg-[#FFF4E4]/45 shadow-[0_0_20px_rgba(246,169,75,0.65)]'
                  : 'border-white/80 bg-white/15'
              }`}
            />
          )}

          {mouthRewards.map((mr) => (
            <span
              key={mr.id}
              aria-hidden="true"
              className="animate-mouth-reward pointer-events-none absolute -top-10 left-6 whitespace-nowrap rounded-full border border-white/95 bg-[#FFF8EB]/96 px-2.5 py-1 font-round text-[13px] font-bold text-[#B85E0F] shadow-[0_6px_18px_rgba(184,94,15,0.22)]"
            >
              {mr.label}
            </span>
          ))}
        </div>

        {/* Flying Snack Emoji Flying Directly to Mochi's Projected 3D Mouth */}
        {flyingSnack && (
          <span
            key={flyingSnack.id}
            aria-hidden="true"
            className="animate-food-fly pointer-events-none absolute z-40 -ml-5 -mt-5 text-[36px] drop-shadow-[0_6px_14px_rgba(44,24,12,0.28)]"
            style={
              {
                left: `${flyingSnack.targetX}px`,
                top: `${flyingSnack.targetY}px`,
                '--fx-start': `${flyingSnack.startDx.toFixed(1)}px`,
                '--fy-start': `${flyingSnack.startDy.toFixed(1)}px`,
              } as React.CSSProperties
            }
          >
            {flyingSnack.emoji}
          </span>
        )}

        {/* Warm Rose/Honey Heart Burst Particles on 3D Character Poke */}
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
      </div>

      {/* Top Header: Greeting + Dynamic 3D Routine Activity Subtitle (Hidden During Co-Frame Chat) */}
      <header
        className={`pointer-events-none relative z-20 flex items-start justify-between gap-3 px-4 transition-all duration-200 ${topPad} ${
          chatOpen ? '-translate-y-3 opacity-0' : 'translate-y-0 opacity-100'
        }`}
      >
        <div
          onPointerDown={handleGreetingPointerDown}
          onPointerUp={handleGreetingPointerEnd}
          onPointerLeave={handleGreetingPointerEnd}
          onPointerCancel={handleGreetingPointerEnd}
          className={`${chatOpen ? 'pointer-events-none' : 'pointer-events-auto'} min-w-0`}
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
          className={`${
            chatOpen ? 'pointer-events-none' : 'pointer-events-auto'
          } flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-white/80 bg-[#FFF8F0]/86 text-[#4A2F23] shadow-[inset_0_1px_0_rgba(255,255,255,0.95),0_8px_20px_rgba(42,22,12,0.16)] backdrop-blur-xl transition hover:bg-[#FFF8F0]/96 active:scale-90`}
        >
          <svg viewBox="0 0 24 24" className="h-[19px] w-[19px]" fill="none" aria-hidden="true">
            <path d="M5 7.5H19" stroke="#5D3C2E" strokeWidth="2.2" strokeLinecap="round" />
            <path d="M5 12H16" stroke="#ED8D2B" strokeWidth="2.2" strokeLinecap="round" />
            <path d="M5 16.5H19" stroke="#5D3C2E" strokeWidth="2.2" strokeLinecap="round" />
            <circle cx="18.5" cy="12" r="1.5" fill="#ED8D2B" />
          </svg>
        </button>
      </header>

      {/* Inline Stage Snack Feeding Tray (Single-Click Flies to 3D Mouth + Drag-to-3D-Mouth) */}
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

      {/* In-Scene 3D Spatial Voice Call Bar OR Warm Cream Floating Bottom Dock */}
      {voiceOpen ? (
        <InSceneVoiceDock
          open={voiceOpen}
          snapshot={snapshot}
          agentStatus={agentStatus}
          streamingText={streamingText}
          ttsEnabled={ttsEnabled}
          onToggleTts={() => onToggleTts?.()}
          onClose={() => onCloseVoice?.()}
          onSendVoiceText={(txt) => onSendVoiceText?.(txt)}
        />
      ) : (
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
      )}
    </div>
  );
};
