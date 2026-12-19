import { useCallback, useEffect, useMemo, useState } from 'react';
import type { RoomTheme, TimerDto } from '../types';
import { ROOM_ANCHORS, type RoomAnchorId } from './roomContract';

export type ManualSpatialCommand =
  | {
      kind: 'anchor';
      anchorId: RoomAnchorId;
      issuedAt: number;
      expiresAt: number;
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
  manualCommand: ManualSpatialCommand | null;
  previewDecimalHour?: number | null;
}

export interface DailyRoutineState {
  targetAnchorId: RoomAnchorId;
  customFloorTarget: [number, number, number] | null;
  statusSubtitle: string;
  ambientThought: string | null;
  source: 'chat' | 'feed' | 'manual' | 'timer' | 'schedule';
  isNightHours: boolean;
}

const MANUAL_HOLD_MS = 65_000;

export function getDecimalHour(nowMs: number): number {
  const d = new Date(nowMs);
  return d.getHours() + d.getMinutes() / 60 + d.getSeconds() / 3600;
}

function getManualSubtitle(anchorId: RoomAnchorId, isNight: boolean, isEvening: boolean, theme: RoomTheme): string {
  switch (anchorId) {
    case 'desk':
      return isNight ? '正借着暖黄小台灯写日记' : '正坐在书桌前认真写手账';
    case 'bed':
      return isNight ? '已经爬上小床盖好被子睡着啦 💤' : '正窝在小床上打盹休息';
    case 'window':
      if (theme === 'rainy') return '正趴在窗边听雨滴敲窗户';
      if (isNight) return '正趴在窗边安静看月亮';
      if (isEvening) return '正趴在窗边看橘色晚霞';
      return '正趴在窗边看清晨的风景';
    case 'cushion':
      return '正坐在地毯软垫上晃脚放空';
    case 'wardrobe':
      return ROOM_ANCHORS.wardrobe.activityLabel;
    default:
      return ROOM_ANCHORS.center.activityLabel;
  }
}

export function getAnchorAmbientThought(anchorId: RoomAnchorId, theme: RoomTheme, isNight: boolean): string | null {
  switch (anchorId) {
    case 'desk':
      return isNight ? '把今天开心的小事记下来…' : '手账这一页贴什么好呢～';
    case 'window':
      if (theme === 'rainy') return '听雨滴敲窗户的声音…';
      if (theme === 'sakura') return '有樱花花瓣飘过去啦～';
      if (isNight || theme === 'starry') return '今晚的月亮好温柔呀';
      return '外面的云朵软绵绵的…';
    case 'cushion':
      return '晃晃脚发呆真舒服～';
    case 'bed':
      return '呼…再眯一小会儿…';
    case 'wardrobe':
      return '今天穿哪件好看呢～';
    default:
      return null;
  }
}

/**
 * Pure deterministic evaluator mapping real-world clock hour (or preview override),
 * active companion timer, chat co-frame state, and manual user furniture/floor commands
 * into Mochi's 3D target anchor & warm Chinese status subtitle.
 */
export function evaluateDailyRoutine(input: DailyRoutineInput): DailyRoutineState {
  const { nowMs, theme, timer, chatOpen, feedTrayOpen = false, manualCommand, previewDecimalHour } = input;

  const decimalHour =
    typeof previewDecimalHour === 'number' && Number.isFinite(previewDecimalHour)
      ? ((previewDecimalHour % 24) + 24) % 24
      : getDecimalHour(nowMs);

  const isNightHours = decimalHour >= 20.5 || decimalHour < 6.5 || theme === 'starry';
  const isEveningHours = decimalHour >= 17.5 && decimalHour < 20.5;

  // 1. Co-frame chat or snack feeding: bring her warmly face-to-face near center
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
      customFloorTarget: keepNearbyFloor && manualCommand?.kind === 'floor' ? manualCommand.point : null,
      statusSubtitle: '正面对面认真听你说话',
      ambientThought: null,
      source: 'chat',
      isNightHours,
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
    };
  }

  // 2. Manual user tap on 3D furniture, quick-action chip, or walkable floor
  if (manualCommand && manualCommand.expiresAt > nowMs) {
    if (manualCommand.kind === 'floor') {
      return {
        targetAnchorId: 'center',
        customFloorTarget: manualCommand.point,
        statusSubtitle: '正在小屋里开心地陪着你',
        ambientThought: null,
        source: 'manual',
        isNightHours,
      };
    }

    return {
      targetAnchorId: manualCommand.anchorId,
      customFloorTarget: null,
      statusSubtitle: getManualSubtitle(manualCommand.anchorId, isNightHours, isEveningHours, theme),
      ambientThought: getAnchorAmbientThought(manualCommand.anchorId, theme, isNightHours),
      source: 'manual',
      isNightHours,
    };
  }

  // 3. Active companion timer overrides clock routine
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
        };
      case 'sleep':
        return {
          targetAnchorId: 'bed',
          customFloorTarget: null,
          statusSubtitle: '已经爬上小床盖好被子睡着啦 💤',
          ambientThought: '晚安，好梦…',
          source: 'timer',
          isNightHours,
        };
      case 'watch_drama':
        return {
          targetAnchorId: 'cushion',
          customFloorTarget: null,
          statusSubtitle: '正坐在地毯软垫上陪你追剧',
          ambientThought: '这一集好精彩呀～',
          source: 'timer',
          isNightHours,
        };
      case 'gaming':
        return {
          targetAnchorId: 'cushion',
          customFloorTarget: null,
          statusSubtitle: '正坐在地毯软垫上为你加油',
          ambientThought: '差一点就过关啦！',
          source: 'timer',
          isNightHours,
        };
    }
  }

  // 4. Autonomous Real-World Clock Daily Schedule
  const cycleSlot = Math.floor(nowMs / 45_000) % 2;

  // 23:30–07:00
  if (decimalHour >= 23.5 || decimalHour < 7.0) {
    return {
      targetAnchorId: 'bed',
      customFloorTarget: null,
      statusSubtitle: '已经爬上小床盖好被子睡着啦 💤',
      ambientThought: getAnchorAmbientThought('bed', theme, true),
      source: 'schedule',
      isNightHours: true,
    };
  }

  // 07:00–09:30
  if (decimalHour >= 7.0 && decimalHour < 9.5) {
    return {
      targetAnchorId: 'window',
      customFloorTarget: null,
      statusSubtitle: '正趴在窗边看清晨的风景',
      ambientThought: getAnchorAmbientThought('window', theme, false),
      source: 'schedule',
      isNightHours,
    };
  }

  // 09:30–12:30
  if (decimalHour >= 9.5 && decimalHour < 12.5) {
    return {
      targetAnchorId: 'desk',
      customFloorTarget: null,
      statusSubtitle: '正坐在书桌前认真写手账',
      ambientThought: getAnchorAmbientThought('desk', theme, isNightHours),
      source: 'schedule',
      isNightHours,
    };
  }

  // 12:30–14:30
  if (decimalHour >= 12.5 && decimalHour < 14.5) {
    return {
      targetAnchorId: 'cushion',
      customFloorTarget: null,
      statusSubtitle: '正坐在地毯软垫上晃脚午休',
      ambientThought: getAnchorAmbientThought('cushion', theme, isNightHours),
      source: 'schedule',
      isNightHours,
    };
  }

  // 14:30–17:30: alternates 'desk' and 'cushion' every ~45s if idle
  if (decimalHour >= 14.5 && decimalHour < 17.5) {
    const pick: RoomAnchorId = cycleSlot === 0 ? 'desk' : 'cushion';
    return {
      targetAnchorId: pick,
      customFloorTarget: null,
      statusSubtitle:
        pick === 'desk' ? '正坐在书桌前认真写手账' : '正坐在地毯软垫上晃脚午休',
      ambientThought: getAnchorAmbientThought(pick, theme, isNightHours),
      source: 'schedule',
      isNightHours,
    };
  }

  // 17:30–20:30
  if (decimalHour >= 17.5 && decimalHour < 20.5) {
    return {
      targetAnchorId: 'window',
      customFloorTarget: null,
      statusSubtitle: '正趴在窗边看橘色晚霞',
      ambientThought: getAnchorAmbientThought('window', theme, isNightHours),
      source: 'schedule',
      isNightHours,
    };
  }

  // 20:30–23:30: alternates 'window' and 'desk' every ~45s
  const nightPick: RoomAnchorId = cycleSlot === 0 ? 'window' : 'desk';
  return {
    targetAnchorId: nightPick,
    customFloorTarget: null,
    statusSubtitle:
      nightPick === 'window' ? '正趴在窗边安静看月亮' : '正借着暖黄小台灯写日记',
    ambientThought: getAnchorAmbientThought(nightPick, theme, true),
    source: 'schedule',
    isNightHours: true,
  };
}

export interface UseDailyRoutineOptions {
  theme: RoomTheme;
  timer: TimerDto;
  chatOpen: boolean;
  feedTrayOpen?: boolean;
  previewDecimalHour?: number | null;
}

export function useDailyRoutineBrain({
  theme,
  timer,
  chatOpen,
  feedTrayOpen = false,
  previewDecimalHour = null,
}: UseDailyRoutineOptions) {
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [manualCommand, setManualCommand] = useState<ManualSpatialCommand | null>(null);

  useEffect(() => {
    const id = window.setInterval(() => {
      setNowMs(Date.now());
    }, 3000);
    return () => window.clearInterval(id);
  }, []);

  const commandAnchor = useCallback((anchorId: RoomAnchorId, holdMs = MANUAL_HOLD_MS) => {
    const now = Date.now();
    setNowMs(now);
    setManualCommand({
      kind: 'anchor',
      anchorId,
      issuedAt: now,
      expiresAt: now + holdMs,
    });
  }, []);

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
        manualCommand,
        previewDecimalHour,
      }),
    [nowMs, theme, timer, chatOpen, feedTrayOpen, manualCommand, previewDecimalHour],
  );

  return {
    routine,
    manualCommand,
    commandAnchor,
    commandFloorPoint,
    clearManualCommand,
  };
}
