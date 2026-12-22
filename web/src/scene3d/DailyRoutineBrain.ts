import { useCallback, useEffect, useMemo, useState } from 'react';
import type { RoomTheme, TimerDto } from '../types';
import { ROOM_ANCHORS, type RoomAnchorId } from './roomContract';

export type ManualSpatialCommand =
  | {
      kind: 'anchor';
      anchorId: RoomAnchorId;
      issuedAt: number;
      expiresAt: number;
      wearHeadset?: boolean;
      activitySubtitle?: string;
      thought?: string;
      sourceTag?: 'manual' | 'agent';
    }
  | {
      kind: 'floor';
      point: [number, number, number];
      issuedAt: number;
      expiresAt: number;
    };

export interface DailyRoutineInput {
  nowMs: number;
  theme: RoomTheme;
  timer: TimerDto;
  chatOpen: boolean;
  feedTrayOpen?: boolean;
  voiceCallActive?: boolean;
  voiceActivatedAtMs?: number;
  lastAwakeAnchorId?: RoomAnchorId;
  awakeHoldUntilMs?: number;
  manualCommand: ManualSpatialCommand | null;
  previewDecimalHour?: number | null;
}

export interface DailyRoutineState {
  targetAnchorId: RoomAnchorId;
  customFloorTarget: [number, number, number] | null;
  statusSubtitle: string;
  ambientThought: string | null;
  source: 'chat' | 'feed' | 'voice' | 'agent' | 'manual' | 'timer' | 'schedule';
  isNightHours: boolean;
  wearHeadset: boolean;
}

export interface AgentSpatialCommandOptions {
  holdMs?: number;
  wearHeadset?: boolean;
  activitySubtitle?: string;
  thought?: string;
}

const MANUAL_HOLD_MS = 75_000;
const AGENT_HOLD_MS = 210_000;
const NIGHT_AWAKE_GRACE_MS = 180_000;

export function getDecimalHour(nowMs: number): number {
  const d = new Date(nowMs);
  return d.getHours() + d.getMinutes() / 60 + d.getSeconds() / 3600;
}

function getManualSubtitle(
  anchorId: RoomAnchorId,
  isNight: boolean,
  isEvening: boolean,
  theme: RoomTheme,
): string {
  switch (anchorId) {
    case 'desk':
      return isNight ? '正借着暖黄小台灯写日记' : '正坐在书桌前认真写手账';
    case 'pc_desk':
      return isNight
        ? '正戴着猫耳耳机在屏幕光下打游戏'
        : '正戴着猫耳耳机认真打游戏';
    case 'bed':
      return isNight ? '已经钻进温暖被窝呼呼大睡啦 💤' : '正钻进软绵被窝里小憩打盹';
    case 'window':
      if (theme === 'rainy') return '正趴在窗边听雨滴敲窗户';
      if (isNight) return '正趴在窗边安静看弯弯月亮';
      if (isEvening) return '正趴在窗边看橘色晚霞';
      return '正趴在窗边看清晨的风景';
    case 'cushion':
      return '正坐在地毯软垫上晃脚哼歌';
    case 'wardrobe':
      return ROOM_ANCHORS.wardrobe.activityLabel;
    default:
      return ROOM_ANCHORS.center.activityLabel;
  }
}

export function getAnchorAmbientThought(
  anchorId: RoomAnchorId,
  theme: RoomTheme,
  isNight: boolean,
): string | null {
  switch (anchorId) {
    case 'desk':
      return isNight ? '把今天开心的小事记下来…' : '手账这一页贴什么好呢～';
    case 'pc_desk':
      return isNight ? '嘿嘿，睡前再赢最后一把～' : '戴好猫耳耳机，冲呀～！';
    case 'window':
      if (theme === 'rainy') return '听雨滴敲窗户的声音…';
      if (theme === 'sakura') return '有樱花花瓣飘过窗台啦～';
      if (isNight || theme === 'starry') return '今晚的月亮好温柔呀';
      return '窗外的微风吹得好舒服…';
    case 'cushion':
      return '晃晃脚哼首歌真舒服～';
    case 'bed':
      return '呼…被窝里暖洋洋的…';
    case 'wardrobe':
      return '今天换哪套衣服好看呢～';
    default:
      return null;
  }
}

/**
 * Autonomous Life Utility AI mapping real-world clock windows, active companion timers,
 * voice/chat co-frame interaction, and conversational agent commands into Mochi's live 3D routine.
 */
export function evaluateDailyRoutine(input: DailyRoutineInput): DailyRoutineState {
  const {
    nowMs,
    theme,
    timer,
    chatOpen,
    feedTrayOpen = false,
    voiceCallActive = false,
    voiceActivatedAtMs = 0,
    lastAwakeAnchorId = 'center',
    awakeHoldUntilMs = 0,
    manualCommand,
    previewDecimalHour,
  } = input;

  const decimalHour =
    typeof previewDecimalHour === 'number' && Number.isFinite(previewDecimalHour)
      ? ((previewDecimalHour % 24) + 24) % 24
      : getDecimalHour(nowMs);

  const isNightHours = decimalHour >= 20.5 || decimalHour < 6.5 || theme === 'starry';
  const isEveningHours = decimalHour >= 17.5 && decimalHour < 20.5;

  const hasActiveAgentCommand =
    manualCommand !== null &&
    manualCommand.kind === 'anchor' &&
    manualCommand.sourceTag === 'agent' &&
    manualCommand.expiresAt > nowMs;

  // 1. Fresh conversational Agent command (e.g. "去打游戏吧" / "去睡觉吧") takes immediate effect.
  //    During an active voice call, ignore stale pre-call `'bed'` commands so she only goes to bed
  //    if the user explicitly asked her to sleep during the call!
  if (hasActiveAgentCommand && manualCommand.kind === 'anchor') {
    const isStalePreVoiceBedCmd =
      voiceCallActive &&
      manualCommand.anchorId === 'bed' &&
      manualCommand.issuedAt < voiceActivatedAtMs;

    if (!isStalePreVoiceBedCmd) {
      const spec = ROOM_ANCHORS[manualCommand.anchorId] ?? ROOM_ANCHORS.center;
      const wearHeadset = manualCommand.wearHeadset ?? Boolean(spec.wearHeadset);
      return {
        targetAnchorId: manualCommand.anchorId,
        customFloorTarget: null,
        statusSubtitle:
          manualCommand.activitySubtitle ||
          getManualSubtitle(manualCommand.anchorId, isNightHours, isEveningHours, theme),
        ambientThought:
          manualCommand.thought ??
          getAnchorAmbientThought(manualCommand.anchorId, theme, isNightHours),
        source: 'agent',
        isNightHours,
        wearHeadset,
      };
    }
  }

  // 2. Live In-Scene Voice Call: NEVER let late-night utility AI hijack Mochi back to `'bed'`.
  //    Keep her awake at an active non-bed manual spot or face-to-face at `'center'`!
  if (voiceCallActive) {
    if (
      manualCommand &&
      manualCommand.expiresAt > nowMs &&
      manualCommand.kind === 'anchor' &&
      manualCommand.anchorId !== 'bed'
    ) {
      const spec = ROOM_ANCHORS[manualCommand.anchorId] ?? ROOM_ANCHORS.center;
      return {
        targetAnchorId: manualCommand.anchorId,
        customFloorTarget: null,
        statusSubtitle:
          manualCommand.activitySubtitle ||
          getManualSubtitle(manualCommand.anchorId, isNightHours, isEveningHours, theme),
        ambientThought: null,
        source: 'voice',
        isNightHours,
        wearHeadset: manualCommand.wearHeadset ?? Boolean(spec.wearHeadset),
      };
    }

    const awakeVoiceSpot: RoomAnchorId =
      lastAwakeAnchorId !== 'bed' && lastAwakeAnchorId !== 'wardrobe'
        ? 'center'
        : 'center';

    return {
      targetAnchorId: awakeVoiceSpot,
      customFloorTarget: null,
      statusSubtitle: '正面对面和你实时语音通话中',
      ambientThought: null,
      source: 'voice',
      isNightHours,
      wearHeadset: false,
    };
  }

  // 3. Co-Frame Chat or Snack Feeding: bring her warmly face-to-face near center
  if (chatOpen) {
    const keepNearbyFloor =
      manualCommand &&
      manualCommand.kind === 'floor' &&
      manualCommand.expiresAt > nowMs &&
      Math.hypot(
        manualCommand.point[0] - ROOM_ANCHORS.center.interactPos[0],
        manualCommand.point[2] - ROOM_ANCHORS.center.interactPos[2],
      ) <= 0.58;

    return {
      targetAnchorId: 'center',
      customFloorTarget:
        keepNearbyFloor && manualCommand?.kind === 'floor' ? manualCommand.point : null,
      statusSubtitle: '正面对面认真听你说话',
      ambientThought: null,
      source: 'chat',
      isNightHours,
      wearHeadset: false,
    };
  }

  if (feedTrayOpen) {
    return {
      targetAnchorId: 'center',
      customFloorTarget: null,
      statusSubtitle: '正眼巴巴等着吃小点心',
      ambientThought: null,
      source: 'feed',
      isNightHours,
      wearHeadset: false,
    };
  }

  // 4. Manual user tap on 3D furniture or walkable floor
  if (manualCommand && manualCommand.expiresAt > nowMs) {
    if (manualCommand.kind === 'floor') {
      return {
        targetAnchorId: 'center',
        customFloorTarget: manualCommand.point,
        statusSubtitle: '正在小屋里开心地陪着你',
        ambientThought: null,
        source: 'manual',
        isNightHours,
        wearHeadset: false,
      };
    }

    const spec = ROOM_ANCHORS[manualCommand.anchorId] ?? ROOM_ANCHORS.center;
    return {
      targetAnchorId: manualCommand.anchorId,
      customFloorTarget: null,
      statusSubtitle:
        manualCommand.activitySubtitle ||
        getManualSubtitle(manualCommand.anchorId, isNightHours, isEveningHours, theme),
      ambientThought:
        manualCommand.thought ??
        getAnchorAmbientThought(manualCommand.anchorId, theme, isNightHours),
      source: 'manual',
      isNightHours,
      wearHeadset: manualCommand.wearHeadset ?? Boolean(spec.wearHeadset),
    };
  }

  // 5. Active companion timer overrides clock routine
  if (timer.active) {
    switch (timer.activity) {
      case 'focus':
        return {
          targetAnchorId: 'desk',
          customFloorTarget: null,
          statusSubtitle: '正坐在书桌前陪你专注努力',
          ambientThought: '一起专心加油哦～',
          source: 'timer',
          isNightHours,
          wearHeadset: false,
        };
      case 'sleep':
        return {
          targetAnchorId: 'bed',
          customFloorTarget: null,
          statusSubtitle: '已经钻进温暖被窝陪你入睡啦 💤',
          ambientThought: '晚安，好梦…',
          source: 'timer',
          isNightHours,
          wearHeadset: false,
        };
      case 'watch_drama':
        return {
          targetAnchorId: 'pc_desk',
          customFloorTarget: null,
          statusSubtitle: '正戴着耳机在屏幕前陪你同步追剧',
          ambientThought: '这一集好精彩呀～',
          source: 'timer',
          isNightHours,
          wearHeadset: true,
        };
      case 'gaming':
        return {
          targetAnchorId: 'pc_desk',
          customFloorTarget: null,
          statusSubtitle: '正戴着猫耳耳机陪你并肩打游戏',
          ambientThought: '这把稳啦，冲冲冲！',
          source: 'timer',
          isNightHours,
          wearHeadset: true,
        };
    }
  }

  // 6. Autonomous Micro-Routine Utility AI (~38s lively rotation across bedroom life spots)
  const microSlot = Math.floor(nowMs / 38_000);

  // Late Night (23:30–07:00): tucked under cozy bed quilt sleeping — UNLESS she was recently
  // chatting / on a voice call with the user (`awakeHoldUntilMs > nowMs`), in which case keep her
  // warmly at her last awake spot (`center`, etc.) instead of wandering off to `desk`/`pc_desk`!
  if (decimalHour >= 23.5 || decimalHour < 7.0) {
    if (nowMs < awakeHoldUntilMs) {
      const awakeSpot: RoomAnchorId =
        lastAwakeAnchorId !== 'bed' ? lastAwakeAnchorId : 'center';
      return {
        targetAnchorId: awakeSpot,
        customFloorTarget: null,
        statusSubtitle: getManualSubtitle(awakeSpot, true, false, theme),
        ambientThought: getAnchorAmbientThought(awakeSpot, theme, true),
        source: 'schedule',
        isNightHours: true,
        wearHeadset: Boolean(ROOM_ANCHORS[awakeSpot]?.wearHeadset),
      };
    }
    return {
      targetAnchorId: 'bed',
      customFloorTarget: null,
      statusSubtitle: '已经钻进温暖被窝呼呼大睡啦 💤',
      ambientThought: getAnchorAmbientThought('bed', theme, true),
      source: 'schedule',
      isNightHours: true,
      wearHeadset: false,
    };
  }

  // Morning (07:00–09:30): alternates window & desk
  if (decimalHour >= 7.0 && decimalHour < 9.5) {
    const pick: RoomAnchorId = microSlot % 2 === 0 ? 'window' : 'desk';
    return {
      targetAnchorId: pick,
      customFloorTarget: null,
      statusSubtitle:
        pick === 'window' ? '正趴在窗边看清晨的风景' : '正坐在书桌前列今日小计划',
      ambientThought: getAnchorAmbientThought(pick, theme, false),
      source: 'schedule',
      isNightHours,
      wearHeadset: false,
    };
  }

  // Daytime (09:30–17:30): rotates across desk -> pc_desk (headset) -> cushion -> window
  if (decimalHour >= 9.5 && decimalHour < 17.5) {
    const dayCycle: {
      id: RoomAnchorId;
      subtitle: string;
      thought: string;
      headset: boolean;
    }[] = [
      {
        id: 'desk',
        subtitle: '正坐在书桌前认真写手账',
        thought: '手账这一页贴张小贴纸吧～',
        headset: false,
      },
      {
        id: 'pc_desk',
        subtitle: '正戴上猫耳耳机打两把游戏',
        thought: '戴好猫耳耳机，准备开局啦～！',
        headset: true,
      },
      {
        id: 'cushion',
        subtitle: '正坐在地毯软垫上晃脚哼歌',
        thought: '啦啦～晃晃小脚真舒服～',
        headset: false,
      },
      {
        id: 'window',
        subtitle: '正去窗边伸懒腰吹吹微风',
        thought:
          theme === 'rainy'
            ? '听窗外淅沥沥的小雨声…'
            : '伸个懒腰，外面的风好舒服～',
        headset: false,
      },
    ];
    const item = dayCycle[microSlot % dayCycle.length];
    return {
      targetAnchorId: item.id,
      customFloorTarget: null,
      statusSubtitle: item.subtitle,
      ambientThought: item.thought,
      source: 'schedule',
      isNightHours,
      wearHeadset: item.headset,
    };
  }

  // Evening (17:30–20:30): alternates window (sunset) & pc_desk (headset video/gaming)
  if (decimalHour >= 17.5 && decimalHour < 20.5) {
    const isWin = microSlot % 2 === 0;
    if (isWin) {
      return {
        targetAnchorId: 'window',
        customFloorTarget: null,
        statusSubtitle: theme === 'rainy' ? '正趴在窗边看傍晚雨景' : '正趴在窗边看橘色晚霞',
        ambientThought: getAnchorAmbientThought('window', theme, isNightHours),
        source: 'schedule',
        isNightHours,
        wearHeadset: false,
      };
    }
    return {
      targetAnchorId: 'pc_desk',
      customFloorTarget: null,
      statusSubtitle: '正戴着猫耳耳机看视频打游戏',
      ambientThought: '这段BGM好好听呀～',
      source: 'schedule',
      isNightHours,
      wearHeadset: true,
    };
  }

  // Night (20:30–23:30): rotates across desk (lamp diary), pc_desk (night gaming), and window (moonlight)
  const nightCycle: {
    id: RoomAnchorId;
    subtitle: string;
    thought: string;
    headset: boolean;
  }[] = [
    {
      id: 'desk',
      subtitle: '正借着暖黄小台灯写日记',
      thought: '把今天和你聊的话记在日记里…',
      headset: false,
    },
    {
      id: 'pc_desk',
      subtitle: '正戴着猫耳耳机打晚间游戏',
      thought: '嘿嘿，睡前再打最后一把～',
      headset: true,
    },
    {
      id: 'window',
      subtitle: '正趴在窗边安静看弯弯月亮',
      thought: '今晚的月亮好温柔呀…',
      headset: false,
    },
  ];
  const nightItem = nightCycle[microSlot % nightCycle.length];
  return {
    targetAnchorId: nightItem.id,
    customFloorTarget: null,
    statusSubtitle: nightItem.subtitle,
    ambientThought: nightItem.thought,
    source: 'schedule',
    isNightHours: true,
    wearHeadset: nightItem.headset,
  };
}

export interface UseDailyRoutineOptions {
  theme: RoomTheme;
  timer: TimerDto;
  chatOpen: boolean;
  feedTrayOpen?: boolean;
  voiceCallActive?: boolean;
  previewDecimalHour?: number | null;
}

export function useDailyRoutineBrain({
  theme,
  timer,
  chatOpen,
  feedTrayOpen = false,
  voiceCallActive = false,
  previewDecimalHour = null,
}: UseDailyRoutineOptions) {
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [manualCommand, setManualCommand] = useState<ManualSpatialCommand | null>(null);
  const [voiceActivatedAtMs, setVoiceActivatedAtMs] = useState<number>(0);
  const [lastAwakeAnchorId, setLastAwakeAnchorId] = useState<RoomAnchorId>('center');
  const [awakeHoldUntilMs, setAwakeHoldUntilMs] = useState<number>(0);

  useEffect(() => {
    const id = window.setInterval(() => {
      setNowMs(Date.now());
    }, 3000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    if (voiceCallActive) {
      const now = Date.now();
      setVoiceActivatedAtMs(now);
      setAwakeHoldUntilMs(now + NIGHT_AWAKE_GRACE_MS);
    }
  }, [voiceCallActive]);

  useEffect(() => {
    if (chatOpen || feedTrayOpen || voiceCallActive) {
      setAwakeHoldUntilMs(Date.now() + NIGHT_AWAKE_GRACE_MS);
    }
  }, [chatOpen, feedTrayOpen, voiceCallActive]);

  const commandAnchor = useCallback((anchorId: RoomAnchorId, holdMs = MANUAL_HOLD_MS) => {
    const now = Date.now();
    setNowMs(now);
    if (anchorId !== 'bed') {
      setLastAwakeAnchorId(anchorId);
      setAwakeHoldUntilMs(Math.max(now + holdMs, now + NIGHT_AWAKE_GRACE_MS));
    }
    setManualCommand({
      kind: 'anchor',
      anchorId,
      issuedAt: now,
      expiresAt: now + holdMs,
      sourceTag: 'manual',
    });
  }, []);

  const commandFromAgent = useCallback(
    (anchorId: RoomAnchorId, opts?: AgentSpatialCommandOptions) => {
      const now = Date.now();
      const minHold = anchorId !== 'bed' ? NIGHT_AWAKE_GRACE_MS : 120_000;
      const holdMs = Math.max(opts?.holdMs ?? AGENT_HOLD_MS, minHold);
      setNowMs(now);
      if (anchorId !== 'bed') {
        setLastAwakeAnchorId(anchorId);
        setAwakeHoldUntilMs(now + holdMs);
      }
      setManualCommand({
        kind: 'anchor',
        anchorId,
        issuedAt: now,
        expiresAt: now + holdMs,
        wearHeadset: opts?.wearHeadset,
        activitySubtitle: opts?.activitySubtitle,
        thought: opts?.thought,
        sourceTag: 'agent',
      });
    },
    [],
  );

  const commandFloorPoint = useCallback((point: [number, number, number], holdMs = 35_000) => {
    const now = Date.now();
    setNowMs(now);
    setManualCommand({
      kind: 'floor',
      point,
      issuedAt: now,
      expiresAt: now + holdMs,
    });
  }, []);

  const clearManualCommand = useCallback(() => {
    setManualCommand(null);
    setNowMs(Date.now());
  }, []);

  const routine = useMemo(
    () =>
      evaluateDailyRoutine({
        nowMs,
        theme,
        timer,
        chatOpen,
        feedTrayOpen,
        voiceCallActive,
        voiceActivatedAtMs,
        lastAwakeAnchorId,
        awakeHoldUntilMs,
        manualCommand,
        previewDecimalHour,
      }),
    [
      nowMs,
      theme,
      timer,
      chatOpen,
      feedTrayOpen,
      voiceCallActive,
      voiceActivatedAtMs,
      lastAwakeAnchorId,
      awakeHoldUntilMs,
      manualCommand,
      previewDecimalHour,
    ],
  );

  return {
    routine,
    manualCommand,
    commandAnchor,
    commandFromAgent,
    commandFloorPoint,
    clearManualCommand,
  };
}
