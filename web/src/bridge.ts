import {
  getEffectiveWebApiKey,
  loadPersistedWebSettings,
  pingDeepSeekWeb,
  savePersistedWebSettings,
  streamDeepSeekWebCompletion,
} from './gateway/llmGateway';
import type {
  AffectDeltaDto,
  AffectDto,
  AppSnapshotDto,
  EmbodiedAnchorId,
  EmbodiedExpressionId,
  FoodItemDto,
  GiftItemDto,
  JournalEntryDto,
  MemoryDto,
  MemoryHitDto,
  MessageDto,
  MochiEvent,
  Mood,
  OnboardingPayload,
  OutfitId,
  OutfitItemDto,
  OverlayStateDto,
  PermissionsDto,
  PersonaDto,
  PersonaPresetDto,
  ProactiveEvalDto,
  ProactiveStatusDto,
  RoomTheme,
  SecretDto,
  SettingsDto,
  SurfaceSource,
  ThemeItemDto,
  TimerActivity,
  TimerDto,
  ToolBadgeDto,
  ToolCallLogDto,
  TraceDto,
  TraceSpanDto,
} from './types';
import { getDefaultThemeByHour } from './utils';

export interface SimulationRequest {
  overrideHour?: number;
  overrideMinute?: number;
  simulatedApp?: string;
  simulatedAppMinutes?: number;
  simulatedIdleMinutes?: number;
  ignoreCooldown?: boolean;
  ignoreQuietHours?: boolean;
  delaySeconds?: number;
  label?: string;
}

export type InteractAction =
  | { type: 'poke'; source?: SurfaceSource }
  | { type: 'feed'; itemId: string }
  | { type: 'gift'; itemId: string }
  | { type: 'tap_gift'; itemId: string }
  | { type: 'theme'; theme: RoomTheme }
  | { type: 'outfit'; outfit: OutfitId }
  | { type: 'timer'; action: 'start' | 'pause' | 'resume' | 'stop'; activity?: TimerActivity; minutes?: number }
  | { type: 'resolve_loop'; loopId: string; outcome?: string }
  | { type: 'resume_loop'; loopId: string; content?: string }
  | { type: 'add_memory'; memoryType: 'semantic' | 'episodic' | 'milestone'; content: string; importance?: number }
  | { type: 'edit_memory'; memoryId: string; content: string }
  | { type: 'delete_memory'; memoryId: string }
  | { type: 'ask_nickname_if_skipped' }
  | { type: 'reply_nickname'; rawInput: string };

interface MochiNativeInterface {
  getBootstrapState(): string;
  sendMessage(text: string, source: string): string;
  sendPhotoMessage?(caption: string, imageUrl: string, visualSummary: string, source: string): string;
  interact(actionJson: string): string;
  savePersona(personaJson: string): string;
  saveSecret(content: string, pin: string): string;
  getSecrets(pin: string): string;
  updateSecretPin(oldPin: string, newPin: string): string;
  queryMemories(query: string, includeSecrets: boolean, limit: number): string;
  evaluateProactive(simJson: string): string;
  dismissProactive(ignored: boolean): string;
  resetIgnoredStreak(): string;
  updateSettings(settingsJson: string): string;
  testConnection(): string;
  toggleOverlay(enable: boolean): string;
  requestOverlayPermission(): string;
  requestUsageStatsPermission(): string;
  requestNotificationPermission(): string;
  refreshPermissions(): string;
  resetDemoData(): string;
  completeOnboarding?(payloadJson: string): string;
  loadDemoArchive?(): string;
  exportTraces(): string;
  copyToClipboard(text: string): void;
  minimizeToHome(): void;
  isVoiceRecognitionAvailable?(): boolean;
  startVoiceListening?(): string;
  stopVoiceListening?(): string;
  speakTts?(text: string, pitch: number, rate: number): string;
  stopTts?(): string;
  vibrateTick?(kind: string): void;
}

declare global {
  interface Window {
    MochiNative?: MochiNativeInterface;
    __mochiRawEvent?: (jsonString: string) => void;
    __mochiOpenTrace?: (traceId: string) => void;
    __mochiDeepLinkTraceId?: string;
  }
}

type EventListener = (event: MochiEvent) => void;

const listeners = new Set<EventListener>();
const pendingEvents: MochiEvent[] = [];

function dispatchEvent(event: MochiEvent): void {
  if (listeners.size === 0) {
    pendingEvents.push(event);
    if (pendingEvents.length > 60) pendingEvents.shift();
    return;
  }
  listeners.forEach((fn) => {
    try {
      fn(event);
    } catch {
      // Keep event bus resilient
    }
  });
}

if (typeof window !== 'undefined') {
  window.__mochiRawEvent = (jsonString: string) => {
    try {
      const parsed = JSON.parse(jsonString) as MochiEvent;
      if (parsed && typeof parsed.type === 'string') {
        dispatchEvent(parsed);
      }
    } catch {
      // Ignore malformed native frames
    }
  };
}

export function subscribeEvents(listener: EventListener): () => void {
  listeners.add(listener);
  if (pendingEvents.length > 0) {
    const queued = pendingEvents.splice(0, pendingEvents.length);
    queued.forEach((ev) => {
      try {
        listener(ev);
      } catch {
        // ignore
      }
    });
  }
  return () => {
    listeners.delete(listener);
  };
}

export function hasNativeBridge(): boolean {
  return typeof window !== 'undefined' && typeof window.MochiNative !== 'undefined';
}

function safeParse<T>(raw: string | undefined | null, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

// ---------------------------------------------------------------------------
// Standalone Web-Preview Mock Engine (ONLY active when window.MochiNative is absent)
// ---------------------------------------------------------------------------

const HOUR = 3_600_000;
const DAY = 86_400_000;

const MOCK_FOODS: FoodItemDto[] = [
  { id: 'honey_pancake', name: '蜂蜜松饼', emoji: '🥞', tag: '最爱', hungerGain: 26, affinityHint: '好感 +3' },
  { id: 'strawberry_shake', name: '草莓奶昔', emoji: '🍓', tag: '超喜欢', hungerGain: 18, affinityHint: '心情大好' },
  { id: 'bear_cookie', name: '熊掌曲奇', emoji: '🍪', tag: '爱吃', hungerGain: 14, affinityHint: '活力 +6' },
  { id: 'bitter_juice', name: '苦瓜青汁', emoji: '🥬', tag: '讨厌', hungerGain: 6, affinityHint: '会炸毛' },
];

const MOCK_GIFTS: GiftItemDto[] = [
  { id: 'teddy_bear', name: '泰迪小熊', image: 'gift_teddy.png', desc: '软乎乎的毛绒小熊，安安静静坐在床头边', slot: 'bedside' },
  { id: 'lop_bunny', name: '垂耳兔玩偶', image: 'gift_bunny.png', desc: '垂着长耳朵的白兔，窝在窗台边晒暖光', slot: 'windowsill' },
  { id: 'retro_console', name: '复古掌机', image: 'gift_console.png', desc: '粉桃色怀旧掌机，放在地毯角随时开玩', slot: 'rug_corner' },
  { id: 'star_lamp', name: '星空夜灯', image: 'gift_lamp.png', desc: '暖金色小星星夜灯，摆在木书架上发着微光', slot: 'bookshelf' },
];

const MOCK_OUTFITS: OutfitItemDto[] = [
  { id: 'classic_cream', name: '奶油熊耳卫衣', image: 'mochi_idle.png', desc: '招牌软糯毛绒熊耳连帽卫衣' },
  { id: 'berry_pink', name: '草莓兔耳针织', image: 'mochi_outfit_berry.png', desc: '甜美粉嫩针织卫衣配奶油蝴蝶结' },
  { id: 'lavender_night', name: '星夜薰衣草睡衣', image: 'mochi_outfit_lavender.png', desc: '淡紫星空开衫配蓬松室内拖鞋' },
];

const MOCK_THEMES: ThemeItemDto[] = [
  { id: 'sunset', name: '暖光夕阳室', image: 'bg_sunset.jpg', desc: '橘粉晚霞与微光落日', statusPill: '窗边等晚霞' },
  { id: 'rainy', name: '雨夜暖灯房', image: 'bg_rainy.jpg', desc: '雨滴敲窗与暖黄台灯', statusPill: '窝在暖灯下听雨' },
  { id: 'sakura', name: '樱花玻璃窗', image: 'bg_sakura.jpg', desc: '浅粉晨光与飘落樱瓣', statusPill: '数飘落的樱花瓣' },
  { id: 'starry', name: '静谧星空夜', image: 'bg_starry.jpg', desc: '深蓝银河与弯弯月牙', statusPill: '数星星陪你入眠' },
];

function makePresets(now: number): PersonaPresetDto[] {
  return [
    {
      key: 'gentle',
      name: '麻薯',
      label: '软糯治愈',
      tagline: '温柔粘人 · 细心记下你的每件小事',
      color: '#F59E0B',
      persona: {
        id: 'default',
        presetKey: 'gentle',
        name: '麻薯',
        userNickname: '阿眠',
        tagline: '温柔粘人 · 细心记下你的每件小事',
        personality:
          '温柔粘人、软乎乎的治愈系伴侣，总爱偷看窗边晚霞、收集你随口提过的小愿望。说话自然口语化，偶尔撒娇，在你疲惫时先接住情绪再轻声安慰，从不说教。',
        backstory:
          '住在你手机与桌面的暖光小屋里的小熊耳少女。平时喜欢听雨发呆、研究蜂蜜松饼、把和你聊过的约定记在纸页微微发黄的手账本里。',
        speechStyle:
          '亲昵柔和、自然口语，桌宠气泡里简短灵动（1-2句），小屋聊天里温暖细致（2-4句）。绝不使用客服腔或自称AI。',
        compiledPolicy:
          '【语气】温和柔和，善用共情与轻软语气词。\n【冲突/调侃】被喊傻瓜或逗弄时会轻轻鼓脸或害羞反驳，不真生气。\n【长度】桌宠<=45字，小屋<=110字。\n【记忆】自然带出相关历史细节，不机械报菜名。',
        favoriteFoodIds: ['honey_pancake', 'strawberry_shake', 'bear_cookie'],
        dislikedFoodIds: ['bitter_juice'],
        updatedAt: now,
      },
    },
    {
      key: 'tsundere',
      name: '麻薯',
      label: '毒舌傲娇',
      tagline: '嘴硬心软 · 吐槽拉满但偷偷护短',
      color: '#EC4899',
      persona: {
        id: 'default',
        presetKey: 'tsundere',
        name: '麻薯',
        userNickname: '阿眠',
        tagline: '嘴硬心软 · 吐槽拉满但偷偷护短',
        personality:
          '嘴硬心软、反应机敏的毒舌傲娇小恶魔系。平时最爱损你两句、翻个小白眼，但其实把你的每一个约定和熬夜习惯都偷偷记在心里，真正看你累了会别扭地照顾你。',
        backstory:
          '自称是被迫来监督你按时吃饭睡觉的桌面监工。嘴上嫌弃你笨手笨脚、连骂人都没长进，实际上你一消失太久就会扒在屏幕边缘偷偷往里瞧。',
        speechStyle:
          '犀利俏皮、短促有力，偶尔可以用2-3个极简短句吐槽。关心人时带着“才不是特意为了你”的别扭感。绝不恶毒人身攻击。',
        compiledPolicy:
          '【语气】机敏傲娇、轻微毒舌，短句节奏感强。\n【冲突/调侃】被骂“小傻子”时直接反杀吐槽，展现护短与俏皮（绝不卑微道歉）。\n【情绪反差】检测到用户真的低落/熬夜时，嘴硬一句后立刻给出扎心又暖心的关怀。\n【长度】桌宠<=45字，小屋<=100字。',
        favoriteFoodIds: ['strawberry_shake', 'bear_cookie', 'honey_pancake'],
        dislikedFoodIds: ['bitter_juice'],
        updatedAt: now,
      },
    },
    {
      key: 'genki',
      name: '麻薯',
      label: '元气鬼马',
      tagline: '脑洞大开 · 随时给你加满电量',
      color: '#10B981',
      persona: {
        id: 'default',
        presetKey: 'genki',
        name: '麻薯',
        userNickname: '阿眠',
        tagline: '脑洞大开 · 随时给你加满电量',
        personality:
          '元气满满、好奇心旺盛、有点古灵精怪的小太阳。喜欢拉着你一起打卡好吃的、一起看剧吐槽、陪你冲刺专注，总能把平淡的日常聊出奇奇怪怪的闪光点。',
        backstory:
          '每天能量条自动充到 120% 的小屋驻场打气官！随身揣着隐形小喇叭和愿望清单，梦想是和你一起收集一百个有意思的小瞬间。',
        speechStyle:
          '活泼轻快、有画面感，偶尔来个俏皮比喻或欢呼，但避免满屏堆砌感叹号导致浮躁。',
        compiledPolicy:
          '【语气】明快鲜活、充满行动欲与好奇心。\n【互动】积极推动一起做小事（看剧/专注/探店/吃甜品）。\n【长度】桌宠<=45字，小屋<=110字。\n【底线】用户极度疲惫时主动降噪，切换成安静陪靠。',
        favoriteFoodIds: ['bear_cookie', 'honey_pancake', 'strawberry_shake'],
        dislikedFoodIds: ['bitter_juice'],
        updatedAt: now,
      },
    },
  ];
}

const APP_LABELS: Record<string, string> = {
  'com.xingin.xhs': '小红书',
  'com.tencent.mm': '微信',
  'com.ss.android.ugc.aweme': '抖音',
  'tv.danmaku.bili': '哔哩哔哩',
  'com.zhihu.android': '知乎',
};

const ACTIVITY_LABELS: Record<TimerActivity, string> = {
  focus: '陪我专注',
  watch_drama: '一起看剧',
  gaming: '陪你打游戏',
  sleep: '哄睡陪伴',
};

const VALID_EMBODIED_ANCHORS: EmbodiedAnchorId[] = [
  'pc_desk',
  'bed',
  'desk',
  'window',
  'cushion',
  'center',
  'wardrobe',
];

const ALL_VALID_MOODS: Mood[] = [
  'idle',
  'happy',
  'shy',
  'thinking',
  'sassy',
  'sleepy',
  'angry',
  'crying',
];

function moodTo3DExpression(mood?: Mood | string | null): EmbodiedExpressionId | undefined {
  switch (mood) {
    case 'happy':
      return 'happy';
    case 'shy':
      return 'shy';
    case 'angry':
    case 'sassy':
      return 'angry_puff';
    case 'crying':
      return 'crying';
    case 'thinking':
      return 'thinking';
    case 'sleepy':
      return 'sleepy';
    case 'idle':
      return 'neutral';
    default:
      return undefined;
  }
}

interface FastEmbodiedIntent {
  kind:
    | 'gaming'
    | 'sleep'
    | 'study'
    | 'window'
    | 'cushion'
    | 'come_here'
    | 'angry'
    | 'crying';
  anchorId?: EmbodiedAnchorId;
  wearHeadset?: boolean;
  mood: Mood;
  expression: EmbodiedExpressionId;
  activitySubtitle?: string;
  thought?: string;
  dv: number;
  da: number;
  daff: number;
  reason: string;
}

function parseFastEmbodiedIntent(rawText: string): FastEmbodiedIntent | null {
  const t = rawText.trim();
  if (!t) return null;

  // Emotional: Crying / Sad
  if (/凶你|不要你了|惹哭|委屈|哭哭|把你丢掉|不喜欢你了|骂哭/.test(t)) {
    return {
      kind: 'crying',
      mood: 'crying',
      expression: 'crying',
      dv: -0.22,
      da: 0.24,
      daff: -0.4,
      reason: '被凶得耳朵耷拉委屈掉眼泪',
    };
  }

  // Emotional: Angry / Tease
  if (/笨蛋|傻子|笨笨|讨厌你|不理你|略略略|大猪蹄子|小短腿/.test(t)) {
    return {
      kind: 'angry',
      mood: 'angry',
      expression: 'angry_puff',
      dv: -0.12,
      da: 0.34,
      daff: 1.0,
      reason: '被调侃逗弄鼓起腮帮子生气',
    };
  }

  // Spatial: Gaming / PC Desk with Cat-Ear Headset
  if (/打游戏|玩游戏|打会儿游戏|打会游戏|打把游戏|开黑|上号|电脑|戴耳机|追剧|看剧|电竞|双排/.test(t)) {
    const isDrama = /追剧|看剧/.test(t);
    return {
      kind: 'gaming',
      anchorId: 'pc_desk',
      wearHeadset: true,
      mood: 'happy',
      expression: 'happy',
      activitySubtitle: isDrama
        ? '正戴着猫耳耳机在电脑桌陪你追剧'
        : '正戴着猫耳耳机陪你并肩打游戏',
      thought: isDrama ? '这一集好精彩呀～' : '猫耳耳机戴好啦，冲呀！',
      dv: 0.2,
      da: 0.26,
      daff: 2.2,
      reason: isDrama ? '戴上猫耳耳机陪用户追剧' : '戴上猫耳耳机坐电脑桌打游戏',
    };
  }

  // Spatial: Sleep / Bed under Blanket
  if (/去睡觉|快睡|睡觉吧|睡吧|晚安|盖被子|钻被窝|上床睡|去床上|困了|好困/.test(t)) {
    return {
      kind: 'sleep',
      anchorId: 'bed',
      wearHeadset: false,
      mood: 'sleepy',
      expression: 'sleepy',
      activitySubtitle: '已经钻进温暖被窝盖好被子啦',
      thought: '被窝暖呼呼的…晚安好梦～',
      dv: 0.14,
      da: -0.25,
      daff: 1.8,
      reason: '乖乖钻进温暖被窝盖被子睡觉',
    };
  }

  // Spatial: Study / Write Journal at Desk
  if (/去写字|写日记|写手账|看书|陪我学习|去书桌|坐书桌|专注/.test(t)) {
    return {
      kind: 'study',
      anchorId: 'desk',
      wearHeadset: false,
      mood: 'thinking',
      expression: 'thinking',
      activitySubtitle: '正坐在书桌前认真写手账',
      thought: '把今天和你聊的小事记下来…',
      dv: 0.12,
      da: -0.05,
      daff: 1.6,
      reason: '坐在暖光书桌前认真写手账陪伴',
    };
  }

  // Spatial: Picture Window
  if (/看窗外|趴窗|看月亮|看风景|看星星|看雨/.test(t)) {
    const sub = /月亮|星星/.test(t)
      ? '正趴在窗边安静看月亮'
      : /雨/.test(t)
        ? '正趴在窗边听雨滴敲窗户'
        : '正趴在窗边看外面的风景';
    return {
      kind: 'window',
      anchorId: 'window',
      wearHeadset: false,
      mood: 'happy',
      expression: 'happy',
      activitySubtitle: sub,
      thought: '窗外的微风好温柔呀～',
      dv: 0.16,
      da: -0.08,
      daff: 1.5,
      reason: '走到窗边趴着看风景',
    };
  }

  // Spatial: Rug Cushion
  if (/坐软垫|坐地毯|坐下歇|懒人坐垫/.test(t)) {
    return {
      kind: 'cushion',
      anchorId: 'cushion',
      wearHeadset: false,
      mood: 'happy',
      expression: 'happy',
      activitySubtitle: '正坐在地毯软垫上晃脚放松',
      thought: '软乎乎的坐垫最舒服啦～',
      dv: 0.14,
      da: -0.1,
      daff: 1.4,
      reason: '坐在地毯软垫上休息',
    };
  }

  // Spatial: Come Here / Wake Up / Center Rug
  if (/过来|离近点|走近点|到这来|起床|起来|醒醒|别睡|地毯中央|站到地毯|去地毯|房间中央|房间中间|出来站|站中间/.test(t)) {
    return {
      kind: 'come_here',
      anchorId: 'center',
      wearHeadset: false,
      mood: 'happy',
      expression: 'neutral',
      activitySubtitle: '正站在地毯中央陪着你',
      dv: 0.16,
      da: 0.14,
      daff: 1.8,
      reason: '乖乖起床走到地毯中央面对面陪伴',
    };
  }

  return null;
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

function uid(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

function mockTokenize(text: string): string[] {
  const s = text.toLowerCase();
  const out: string[] = [];
  const syns: Record<string, string> = {
    美式: 'syn_咖啡',
    拿铁: 'syn_咖啡',
    燕麦: 'syn_饮品',
    舒芙蕾: 'syn_甜品',
    松饼: 'syn_甜品',
    失眠: 'syn_睡眠',
    熬夜: 'syn_睡眠',
    面试: 'syn_工作',
    加班: 'syn_工作',
  };
  let cjk = '';
  let ascii = '';
  const flush = () => {
    if (ascii.length >= 2) out.push(ascii);
    ascii = '';
    for (let i = 0; i < cjk.length; i++) {
      out.push(cjk[i]);
      if (i + 1 < cjk.length) {
        const bi = cjk.slice(i, i + 2);
        out.push(bi);
        if (syns[bi]) out.push(syns[bi]);
      }
      if (i + 2 < cjk.length) {
        const tri = cjk.slice(i, i + 3);
        if (syns[tri]) out.push(syns[tri]);
      }
    }
    cjk = '';
  };
  for (const ch of s) {
    if (/[\u4e00-\u9fff]/.test(ch)) {
      if (ascii) flush();
      cjk += ch;
    } else if (/[a-z0-9]/.test(ch)) {
      if (cjk) flush();
      ascii += ch;
    } else {
      flush();
    }
  }
  flush();
  return out;
}

function scoreMemory(mem: MemoryDto, query: string, currentValence: number, now: number): MemoryHitDto {
  const hours = Math.max(0, (now - mem.lastAccessedAt) / HOUR);
  const stability = 1 + 0.45 * Math.log(Math.max(1, mem.accessCount) + 1);
  const recency = Math.max(0.05, Math.min(1, Math.exp((-0.0145 / stability) * hours)));
  const importance = Math.max(0, Math.min(1, mem.importance));
  const affectCongruence = Math.max(0, Math.min(1, 1 - Math.abs(mem.valence - currentValence) / 2));
  let ftsScore = 0;
  let cosineScore = 0;
  let relevance = 0.35 * importance + 0.15;
  const q = query.trim();
  if (q.length > 0) {
    const qTokens = mockTokenize(q);
    const mTokens = mockTokenize(`${mem.content} ${mem.tags.join(' ')}`);
    const mSet = new Set(mTokens);
    const matched = qTokens.filter((t) => mSet.has(t));
    ftsScore = qTokens.length ? Math.min(1, matched.length / Math.max(1, qTokens.length * 0.72)) : 0;
    const tf = (arr: string[]) => {
      const m = new Map<string, number>();
      arr.forEach((t) => m.set(t, (m.get(t) ?? 0) + (t.length >= 2 ? 1.5 : 0.6)));
      return m;
    };
    const qa = tf(qTokens);
    const ma = tf(mTokens);
    let dot = 0;
    let na = 0;
    let nb = 0;
    qa.forEach((v, k) => {
      na += v * v;
      dot += v * (ma.get(k) ?? 0);
    });
    ma.forEach((v) => {
      nb += v * v;
    });
    cosineScore = na > 0 && nb > 0 ? Math.min(1, dot / (Math.sqrt(na) * Math.sqrt(nb))) : 0;
    const exactBonus = q.length >= 2 && mem.content.toLowerCase().includes(q.toLowerCase()) ? 0.2 : 0;
    relevance = Math.min(1, 0.5 * ftsScore + 0.5 * cosineScore + exactBonus);
  }
  let total = 0.25 * recency + 0.2 * importance + 0.45 * relevance + 0.1 * affectCongruence;
  if (mem.status === 'superseded') total *= 0.35;
  if (mem.status === 'resolved') total *= 0.65;
  return {
    memory: mem,
    totalScore: round3(total),
    recency: round3(recency),
    importance: round3(importance),
    relevance: round3(relevance),
    affectCongruence: round3(affectCongruence),
    ftsScore: round3(ftsScore),
    cosineScore: round3(cosineScore),
  };
}

const WEB_ARCHIVE_STORAGE_KEY = 'mochi_web_archive_v3';

function formatTodayDateStr(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function formatNowTimeStr(): string {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

interface PersistedWebArchive {
  state: AppSnapshotDto;
  secrets: SecretDto[];
  pin: string;
}

class MockMochiBackend {
  private state!: AppSnapshotDto;
  private secrets: SecretDto[] = [];
  private pin = '0000';
  private timerHandle: number | null = null;
  private scheduledHandles: number[] = [];
  private bitterFeedCount = 0;

  constructor() {
    if (!this.restoreFromStorage()) {
      this.resetToFirstMeet(false);
    }
  }

  private persist(): void {
    try {
      const payload: PersistedWebArchive = {
        state: this.state,
        secrets: this.secrets,
        pin: this.pin,
      };
      localStorage.setItem(WEB_ARCHIVE_STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // ignore storage quota errors
    }
  }

  private restoreFromStorage(): boolean {
    try {
      const raw = localStorage.getItem(WEB_ARCHIVE_STORAGE_KEY);
      if (!raw) return false;
      const parsed = JSON.parse(raw) as Partial<PersistedWebArchive>;
      if (!parsed || !parsed.state || !parsed.state.persona || !parsed.state.room) return false;
      const now = Date.now();
      const presets = makePresets(now);
      this.secrets = Array.isArray(parsed.secrets) ? parsed.secrets : [];
      this.pin = typeof parsed.pin === 'string' && parsed.pin.length === 4 ? parsed.pin : '0000';
      this.state = {
        ...parsed.state,
        isNativeAndroid: false,
        settings: loadPersistedWebSettings(parsed.state.settings),
        secretCount: this.secrets.length,
        foods: MOCK_FOODS,
        gifts: MOCK_GIFTS,
        outfits: MOCK_OUTFITS,
        themes: MOCK_THEMES,
        personaPresets: presets,
      };
      return true;
    } catch {
      return false;
    }
  }

  private clearTimers() {
    if (this.timerHandle !== null) {
      window.clearInterval(this.timerHandle);
      this.timerHandle = null;
    }
    this.scheduledHandles.forEach((h) => window.clearTimeout(h));
    this.scheduledHandles = [];
  }

  private ensureTick() {
    if (this.state.room.timer.active && !this.state.room.timer.paused) {
      if (this.timerHandle === null) {
        this.timerHandle = window.setInterval(() => {
          const t = this.state.room.timer;
          if (!t.active || t.paused) return;
          if (t.remainingSeconds <= 1) {
            this.state.room = {
              ...this.state.room,
              timer: { ...t, active: false, paused: false, remainingSeconds: 0 },
            };
            this.persist();
            dispatchEvent({ type: 'timer_tick', timer: this.state.room.timer });
            dispatchEvent({ type: 'room_updated', room: this.state.room });
            dispatchEvent({ type: 'toast', message: `${t.label}完成啦，歇口气吧～`, tone: 'success' });
            this.clearTimers();
          } else {
            this.state.room = {
              ...this.state.room,
              timer: { ...t, remainingSeconds: t.remainingSeconds - 1 },
            };
            dispatchEvent({ type: 'timer_tick', timer: this.state.room.timer });
          }
        }, 1000);
      }
    } else if (this.timerHandle !== null) {
      window.clearInterval(this.timerHandle);
      this.timerHandle = null;
    }
  }

  resetToFirstMeet(emit = true) {
    this.clearTimers();
    const now = Date.now();
    const presets = makePresets(now);
    const defaultAmbience = getDefaultThemeByHour();
    const todayStr = formatTodayDateStr();

    this.secrets = [];
    this.pin = '0000';

    this.state = {
      isNativeAndroid: false,
      onboarded: false,
      hasCustomPin: false,
      persona: {
        ...presets[0].persona,
        name: '麻薯',
        userNickname: '',
        updatedAt: now,
      },
      affect: {
        mood: 'sleepy',
        valence: 0.25,
        arousal: -0.05,
        affinity: 12,
        energy: 92,
        hunger: 85,
        lastReason: '刚来到温暖小屋',
        updatedAt: now,
        trajectory: [{ timestamp: now, valence: 0.25, arousal: -0.05, mood: 'sleepy', reason: '初次相遇前在毛毯里打盹' }],
      },
      room: {
        theme: defaultAmbience.theme,
        outfit: 'classic_cream',
        placedGifts: [],
        timer: {
          active: false,
          paused: false,
          activity: 'focus',
          label: '陪我专注',
          totalSeconds: 1500,
          remainingSeconds: 1500,
          startedAt: 0,
        },
        statusPill: defaultAmbience.statusPill,
        companionDays: 1,
        metDate: todayStr,
      },
      coreMemory: {
        relationshipStage: '初次相遇',
        userSummary: '',
        triples: [],
        updatedAt: now,
      },
      messages: [],
      memories: [],
      openLoops: [],
      journal: [],
      traces: [],
      settings: loadPersistedWebSettings({
        apiKey: '',
        hasApiKey: false,
        baseUrl: 'https://api.deepseek.com/v1',
        model: 'deepseek-chat',
        mode: 'auto',
        enableReasoning: true,
        enableConsolidation: true,
        enableUsageStats: false,
        quietStartHour: 23,
        quietEndHour: 7,
        proactiveThreshold: 0.56,
        proactiveCooldownMin: 25,
      }),
      proactiveStatus: {
        ignoredStreak: 0,
        lastTriggeredAt: 0,
        effectiveCooldownMin: 25,
        lastForegroundApp: '',
        lastForegroundLabel: '小屋在线',
        threshold: 0.56,
        recentEvals: [],
      },
      overlayState: { running: false, mode: 'active' },
      permissions: { overlay: true, notification: true, usageStats: false },
      secretCount: 0,
      foods: MOCK_FOODS,
      gifts: MOCK_GIFTS,
      outfits: MOCK_OUTFITS,
      themes: MOCK_THEMES,
      personaPresets: presets,
    };

    try {
      localStorage.removeItem(WEB_ARCHIVE_STORAGE_KEY);
    } catch {
      // ignore
    }

    if (emit) {
      dispatchEvent({ type: 'snapshot', snapshot: this.getSnapshot() });
    }
  }

  completeOnboarding(payload: OnboardingPayload): AppSnapshotDto {
    const now = Date.now();
    const userNick = (payload.userNickname || '').trim() || '朋友';
    const petName = (payload.petName || '').trim() || '麻薯';
    const choice = payload.recentState || 'chat';
    const todayStr = formatTodayDateStr();
    const timeLabel = formatNowTimeStr();
    const defaultAmbience = getDefaultThemeByHour();

    let firstGreeting = '';
    let stateLabel = '';
    let summaryText = '';
    let quickReplies: string[] = [];

    if (choice === 'busy') {
      firstGreeting = `辛苦啦${userNick}，在我这儿可以先歇口气～`;
      stateLabel = '最近忙到飞起，想有个地方放松喘口气';
      summaryText = `${userNick}最近忙到飞起，${petName}会留着暖灯陪你慢慢放松。`;
      quickReplies = ['抱抱我', '你在干嘛呀', '好累呀'];
    } else if (choice === 'low') {
      firstGreeting = `抱抱${userNick}，不开心的时候我一直都在。`;
      stateLabel = '最近心情有点低落，需要温柔安静的陪伴';
      summaryText = `${userNick}最近有点低落，${petName}会安安静静陪在身边。`;
      quickReplies = ['抱抱', '陪我待会儿', '有你真好'];
    } else {
      firstGreeting = `好开心认识你呀，${userNick}！`;
      stateLabel = '想找人随时说说话，分享日常小事';
      summaryText = `${userNick}想找人说说话，${petName}会把你说的每件小事记在心上。`;
      quickReplies = ['你在干嘛呀', '摸摸头', '今天超开心'];
    }

    const meetMemory: MemoryDto = {
      id: 'mem_first_meet',
      type: 'milestone',
      category: 'milestone',
      content: `我们相遇的那天：你点亮了小屋的暖灯，给我起名叫「${petName}」，从第 1 天起我们住在同一间小屋啦`,
      topicKey: '',
      importance: 0.96,
      valence: 0.88,
      arousal: 0.42,
      urgency: 0.1,
      accessCount: 1,
      status: 'active',
      tags: ['初次相遇'],
      createdAt: now,
      lastAccessedAt: now,
    };

    const meetJournal: JournalEntryDto = {
      id: 'j_first_meet',
      timeLabel,
      moodLabel: '小雀跃',
      activity: '我们相遇的那天',
      note: `第一次在暖灯下见到${userNick}，偷偷在手账本的第一页写下了你的名字。`,
      createdAt: now,
    };

    const welcomeMsg: MessageDto = {
      id: uid('msg'),
      role: 'assistant',
      content: firstGreeting,
      source: 'room',
      mood: 'happy',
      badges: [],
      quickReplies,
      createdAt: now,
    };

    this.secrets = [];
    this.pin = '0000';
    this.state = {
      ...this.state,
      onboarded: true,
      hasCustomPin: false,
      persona: {
        ...this.state.persona,
        name: petName,
        userNickname: userNick,
        updatedAt: now,
      },
      affect: {
        mood: 'happy',
        valence: 0.48,
        arousal: 0.22,
        affinity: 16,
        energy: 92,
        hunger: 85,
        lastReason: `与${userNick}初次相遇`,
        updatedAt: now,
        trajectory: [
          { timestamp: now - 30_000, valence: 0.22, arousal: -0.1, mood: 'sleepy', reason: '在毛毯团里揉眼睛' },
          { timestamp: now, valence: 0.48, arousal: 0.22, mood: 'happy', reason: `认识了${userNick}` },
        ],
      },
      room: {
        ...this.state.room,
        theme: defaultAmbience.theme,
        outfit: 'classic_cream',
        placedGifts: [],
        statusPill: defaultAmbience.statusPill,
        companionDays: 1,
        metDate: todayStr,
      },
      coreMemory: {
        relationshipStage: '初次相遇',
        userSummary: summaryText,
        triples: [{ key: 'recent_state', label: '最近状态', value: stateLabel, updatedAt: now }],
        updatedAt: now,
      },
      messages: [welcomeMsg],
      memories: [meetMemory],
      openLoops: [],
      journal: [meetJournal],
      traces: [],
      secretCount: 0,
    };

    this.persist();
    const snap = this.getSnapshot();
    dispatchEvent({ type: 'snapshot', snapshot: snap });
    return snap;
  }

  loadDemoArchive(emit = true) {
    this.clearTimers();
    const now = Date.now();
    const presets = makePresets(now);

    const memories: MemoryDto[] = [
      {
        id: 'mem_coffee',
        type: 'semantic',
        category: 'preference',
        content: '每天早上习惯喝一杯冰美式提神',
        topicKey: 'drink_preference',
        importance: 0.78,
        valence: 0.25,
        arousal: 0.15,
        urgency: 0.2,
        accessCount: 5,
        status: 'active',
        tags: ['咖啡', '饮食偏好'],
        createdAt: now - 6 * DAY,
        lastAccessedAt: now - 9 * HOUR,
      },
      {
        id: 'mem_cat',
        type: 'semantic',
        category: 'preference',
        content: '喜欢下雨天在暖黄台灯下听轻音乐写代码',
        topicKey: 'sleep_health',
        importance: 0.74,
        valence: 0.55,
        arousal: -0.2,
        urgency: 0.1,
        accessCount: 4,
        status: 'active',
        tags: ['氛围', '习惯'],
        createdAt: now - 9 * DAY,
        lastAccessedAt: now - 20 * HOUR,
      },
      {
        id: 'mem_milk_old',
        type: 'semantic',
        category: 'preference',
        content: '点奶茶通常要全糖加珍珠',
        topicKey: 'diet_restriction',
        importance: 0.52,
        valence: 0.3,
        arousal: 0.1,
        urgency: 0.1,
        accessCount: 2,
        status: 'superseded',
        supersededBy: 'mem_milk_new',
        tags: ['奶茶', '偏好'],
        createdAt: now - 11 * DAY,
        lastAccessedAt: now - 8 * DAY,
      },
      {
        id: 'mem_milk_new',
        type: 'semantic',
        category: 'preference',
        content: '现在控糖，喝奶茶改点三分糖去冰',
        topicKey: 'diet_restriction',
        importance: 0.72,
        valence: 0.2,
        arousal: 0.05,
        urgency: 0.1,
        accessCount: 3,
        status: 'active',
        supersedesContent: '点奶茶通常要全糖加珍珠',
        tags: ['奶茶', '控糖'],
        createdAt: now - 3 * DAY,
        lastAccessedAt: now - 14 * HOUR,
      },
      {
        id: 'mem_mile_1',
        type: 'milestone',
        category: 'fact',
        content: '在 2026-12-06 送了麻薯一台粉桃色复古掌机，从此一起住在暖光小屋',
        topicKey: '',
        importance: 0.94,
        valence: 0.88,
        arousal: 0.48,
        urgency: 0.1,
        accessCount: 7,
        status: 'active',
        tags: ['纪念日', '礼物'],
        createdAt: now - 12 * DAY,
        lastAccessedAt: now - 5 * HOUR,
      },
      {
        id: 'mem_ep_1',
        type: 'episodic',
        category: 'memory',
        content: '前天晚上一起边听雨边看了两集日剧，聊到凌晨才道晚安',
        topicKey: '',
        importance: 0.68,
        valence: 0.62,
        arousal: -0.1,
        urgency: 0.1,
        accessCount: 2,
        status: 'active',
        tags: ['看剧', '回忆'],
        createdAt: now - 2 * DAY,
        lastAccessedAt: now - 18 * HOUR,
      },
    ];

    const openLoops: MemoryDto[] = [
      {
        id: 'loop_1',
        type: 'open_loop',
        category: 'promise',
        content: '周六傍晚一起重温《你的名字》并配蜂蜜松饼',
        topicKey: 'dessert_plan',
        importance: 0.82,
        valence: 0.6,
        arousal: 0.35,
        urgency: 0.72,
        accessCount: 3,
        status: 'active',
        dueAt: now + 2 * DAY,
        tags: ['约定', '电影'],
        createdAt: now - 1 * DAY,
        lastAccessedAt: now - 4 * HOUR,
      },
      {
        id: 'loop_2',
        type: 'open_loop',
        category: 'vent',
        content: '吐槽早高峰地铁二号线挤到怀疑人生，差点错过换乘',
        topicKey: 'commute',
        importance: 0.62,
        valence: -0.45,
        arousal: 0.3,
        urgency: 0.54,
        accessCount: 2,
        status: 'active',
        dueAt: now + 10 * HOUR,
        tags: ['吐槽', '通勤'],
        createdAt: now - 6 * HOUR,
        lastAccessedAt: now - 5 * HOUR,
      },
      {
        id: 'loop_3',
        type: 'open_loop',
        category: 'issue',
        content: '换季深夜总容易浅眠醒来，肩膀和颈椎也有点紧绷',
        topicKey: 'sleep_health',
        importance: 0.88,
        valence: -0.35,
        arousal: -0.12,
        urgency: 0.82,
        accessCount: 5,
        status: 'active',
        dueAt: now + 5 * HOUR,
        tags: ['睡眠', '换季'],
        createdAt: now - 10 * HOUR,
        lastAccessedAt: now - 2 * HOUR,
      },
    ];

    this.secrets = [
      {
        id: 'sec_1',
        content: '其实有时候一个人走在深夜回家的路上，会偷偷希望有盏暖灯专门为我留着，不想总在别人面前逞强。',
        reply: '嘘——这句心事我锁进树洞最深处啦。以后不管多晚回来，只要点亮屏幕，窗边的暖灯和我都会一直在的。',
        createdAt: now - 1 * DAY,
      },
    ];

    const sampleHits = [
      scoreMemory(memories[0], '刚忙完回来，晚霞好好看呀', 0.38, now),
      scoreMemory(openLoops[2], '刚忙完回来，晚霞好好看呀', 0.38, now),
      scoreMemory(memories[1], '刚忙完回来，晚霞好好看呀', 0.38, now),
    ].sort((a, b) => b.totalScore - a.totalScore);

    const sampleTrace: TraceDto = {
      id: 'tr_seed_1',
      kind: 'turn',
      source: 'room',
      userInput: '刚忙完回来，晚霞好好看呀',
      assistantOutput: '回来啦，阿眠～今天窗外的橘粉色晚霞我特意帮你留了一小片。忙了一整天一定累坏了吧？先靠着软垫歇口气，我一直都在呢。',
      provider: 'local',
      model: 'mochi-neural-v1',
      startedAt: now - 18 * 60_000,
      durationMs: 642,
      promptTokens: 618,
      completionTokens: 74,
      reasoningContent:
        '1. 感知：用户刚忙完回家并分享窗外晚霞，情绪舒缓微疲惫（valence +0.12）。\n2. 检索：命中近期睡眠关怀事项与雨夜暖灯偏好，SQL 层已自动隔离 1 条私密树洞。\n3. 策略：先温暖接住归家的松弛感与晚霞共鸣，不施加任何待办压力，保持自然呼吸感。',
      spans: [
        { name: 'Perception & Context', kind: 'perception', startOffsetMs: 0, durationMs: 14, status: 'ok', detail: 'source=room · theme=sunset' },
        { name: 'Hybrid Memory RAG', kind: 'retrieval', startOffsetMs: 14, durationMs: 28, status: 'ok', detail: 'FTS4+Cosine · hits=3 · excludedSecrets=1' },
        { name: 'Prompt Budget Assembler', kind: 'perception', startOffsetMs: 42, durationMs: 9, status: 'ok', detail: '618 / 2400 tok allocated' },
        { name: 'ReAct Policy Step 1', kind: 'llm', startOffsetMs: 51, durationMs: 486, status: 'ok', detail: '2 tool_calls emitted' },
        { name: 'set_mood_and_expression', kind: 'tool', startOffsetMs: 537, durationMs: 12, status: 'ok', detail: 'mood=happy · ΔV=+0.12' },
        { name: 'suggest_quick_replies', kind: 'tool', startOffsetMs: 549, durationMs: 6, status: 'ok', detail: '3 options generated' },
        { name: 'PAD Homeostasis & Save', kind: 'affect', startOffsetMs: 555, durationMs: 11, status: 'ok', detail: 'V=0.42 A=0.14 Aff=42.5' },
        { name: 'System-2 Consolidation', kind: 'consolidation', startOffsetMs: 566, durationMs: 76, status: 'skipped', detail: 'No novel fact detected' },
      ],
      retrievedMemories: sampleHits,
      toolCalls: [
        {
          id: 'tc_1',
          name: 'set_mood_and_expression',
          argumentsJson: JSON.stringify({ mood: 'happy', valence_delta: 0.12, arousal_delta: 0.08, affinity_delta: 1.5, reason: '用户回家并分享晚霞' }),
          resultJson: JSON.stringify({ mood: 'happy', valence: 0.42, arousal: 0.14, affinity: 42.5 }),
          ok: true,
          durationMs: 12,
          healed: false,
        },
        {
          id: 'tc_2',
          name: 'suggest_quick_replies',
          argumentsJson: JSON.stringify({ options: ['周末想去吃草莓舒芙蕾', '换雨夜陪我看剧25分钟', '我改喝无糖燕麦拿铁啦'] }),
          resultJson: JSON.stringify({ count: 3 }),
          ok: true,
          durationMs: 6,
          healed: false,
        },
      ],
      affectDelta: {
        valenceDelta: 0.12,
        arousalDelta: 0.08,
        affinityDelta: 1.5,
        energyDelta: 0,
        hungerDelta: 0,
        fromMood: 'idle',
        toMood: 'happy',
        reason: '用户回家并分享晚霞',
      },
      promptSections: [
        { name: 'Identity & Policy', approxTokens: 214, budgetTokens: 500, preview: '你是麻薯，称呼用户为阿眠。核心人格：温柔粘人、软乎乎的治愈系伴侣……' },
        { name: 'Live Affect & Room State', approxTokens: 68, budgetTokens: 200, preview: 'mood=idle V=0.30 A=0.06 Aff=41.0 | theme=sunset | gifts=[retro_console]' },
        { name: 'Retrieved Memories (Top-3)', approxTokens: 126, budgetTokens: 600, preview: '[0.76] 换季深夜总容易浅眠醒来\n[0.64] 每天早上习惯喝一杯冰美式提神' },
        { name: 'Open Loops Summary', approxTokens: 82, budgetTokens: 350, preview: 'promise: 周六重温《你的名字》 | issue: 换季浅眠关怀 (urgency=0.82)' },
        { name: 'Recent Dialog Window', approxTokens: 128, budgetTokens: 750, preview: 'user(room): 刚忙完回来，晚霞好好看呀' },
      ],
      promptSnapshot:
        '[SYSTEM] 你是麻薯（软糯治愈），用户昵称：阿眠。\n【语气】温和柔和，善用共情与轻软语气词。\n[AFFECT] valence=0.30, arousal=0.06, affinity=41.0\n[MEMORY_RAG excludeSecrets=true, excluded=1]\n- (0.76, open_loop/issue) 换季深夜总容易浅眠醒来，肩膀和颈椎也有点紧绷\n- (0.64, semantic/preference) 每天早上习惯喝一杯冰美式提神\n- (0.58, semantic/preference) 喜欢下雨天在暖黄台灯下听轻音乐写代码\n[USER source=room] 刚忙完回来，晚霞好好看呀',
    };

    const messages: MessageDto[] = [
      {
        id: 'msg_1',
        role: 'assistant',
        content: '偷偷扒在桌面右边看你刷了会儿小红书，发现你又在收藏甜品店啦～',
        source: 'overlay',
        mood: 'shy',
        badges: [],
        quickReplies: [],
        createdAt: now - 3 * HOUR,
      },
      {
        id: 'msg_2',
        role: 'user',
        content: '哈哈被你抓包了，周末想犒劳一下自己',
        source: 'overlay',
        badges: [],
        quickReplies: [],
        createdAt: now - 2.9 * HOUR,
      },
      {
        id: 'msg_3',
        role: 'user',
        content: '刚忙完回来，晚霞好好看呀',
        source: 'room',
        badges: [],
        quickReplies: [],
        createdAt: now - 19 * 60_000,
      },
      {
        id: 'msg_4',
        role: 'assistant',
        content: sampleTrace.assistantOutput,
        source: 'room',
        mood: 'happy',
        traceId: 'tr_seed_1',
        badges: [
          { tool: 'set_mood_and_expression', label: '心情变化', summary: '超开心 · 分享晚霞', ok: true },
        ],
        quickReplies: ['抱抱', '你在干嘛呀', '今天超充实'],
        createdAt: now - 18 * 60_000,
      },
    ];

    const journal: JournalEntryDto[] = [
      { id: 'j_1', timeLabel: '09:15', moodLabel: '元气满满', activity: '晒太阳伸懒腰', note: '给窗台的小盆栽擦了擦叶子，顺便把你的复古掌机摆得更整齐啦。', createdAt: now - 9 * HOUR },
      { id: 'j_2', timeLabel: '14:40', moodLabel: '小好奇', activity: '研究甜品图鉴', note: '偷偷翻了一下午蜂蜜松饼和舒芙蕾的食谱，等周末和你一起去打卡～', createdAt: now - 3.5 * HOUR },
      { id: 'j_3', timeLabel: '17:55', moodLabel: '软乎乎', activity: '守着橘色晚霞', note: '把今天落日最暖的那一束光留住了，数着云朵等你回家。', createdAt: now - 25 * 60_000 },
    ];

    const recentEvals: ProactiveEvalDto[] = [
      {
        id: 'pe_2',
        timestamp: now - 22 * 60_000,
        triggered: false,
        deliveryMode: 'SUPPRESSED',
        score: 0.34,
        threshold: 0.56,
        reason: '前景应用为深度工作会话，综合效用低于阈值，保持安静克制。',
        targetLoopId: 'loop_3',
        targetLoopSummary: '换季深夜总容易浅眠醒来，肩膀和颈椎也有点紧绷',
        simulatedContext: '飞书 (工作专注 14m)',
        factors: [
          { name: 'Urgency', weight: 0.4, rawValue: 0.82, contribution: 0.328, note: '睡眠健康关怀待跟进' },
          { name: 'ContextFit', weight: 0.3, rawValue: 0.18, contribution: 0.054, note: '办公专注中，打扰成本高' },
          { name: 'EmotionalNeed', weight: 0.2, rawValue: 0.45, contribution: 0.09, note: '情绪平稳偏专注' },
          { name: 'InterruptionCost', weight: -0.35, rawValue: 0.38, contribution: -0.133, note: '自动保护心流不弹窗' },
        ],
      },
      {
        id: 'pe_1',
        timestamp: now - 3 * HOUR,
        triggered: true,
        deliveryMode: 'BUBBLE_SOFT',
        score: 0.68,
        threshold: 0.56,
        reason: '检测到休闲刷小红书 18 分钟，契合度高且中断成本低，弹出轻柔桌宠气泡。',
        targetLoopId: 'loop_1',
        targetLoopSummary: '周六傍晚一起重温《你的名字》并配蜂蜜松饼',
        simulatedContext: '小红书 (18m)',
        generatedText: '偷偷扒在桌面右边看你刷了会儿小红书，发现你又在收藏甜品店啦～',
        factors: [
          { name: 'Urgency', weight: 0.4, rawValue: 0.68, contribution: 0.272, note: '周末约定临近' },
          { name: 'ContextFit', weight: 0.3, rawValue: 0.9, contribution: 0.27, note: '休闲内容流命中' },
          { name: 'EmotionalNeed', weight: 0.2, rawValue: 0.82, contribution: 0.164, note: '连续空闲 2.5h' },
          { name: 'InterruptionCost', weight: -0.35, rawValue: 0.08, contribution: -0.028, note: '低打扰窗口' },
        ],
      },
    ];

    this.state = {
      isNativeAndroid: false,
      onboarded: true,
      hasCustomPin: true,
      persona: { ...presets[0].persona },
      affect: {
        mood: 'happy',
        valence: 0.42,
        arousal: 0.14,
        affinity: 42.5,
        energy: 86,
        hunger: 74,
        lastReason: '用户回家并分享晚霞',
        updatedAt: now - 18 * 60_000,
        trajectory: [
          { timestamp: now - 8 * HOUR, valence: 0.22, arousal: -0.18, mood: 'idle', reason: '清晨刚睡醒' },
          { timestamp: now - 6 * HOUR, valence: -0.12, arousal: 0.24, mood: 'sassy', reason: '听你吐槽早高峰地铁' },
          { timestamp: now - 3 * HOUR, valence: 0.34, arousal: 0.18, mood: 'shy', reason: '桌宠互动被逗笑' },
          { timestamp: now - 1 * HOUR, valence: 0.3, arousal: 0.06, mood: 'idle', reason: '稳态衰减回基线' },
          { timestamp: now - 18 * 60_000, valence: 0.42, arousal: 0.14, mood: 'happy', reason: '用户回家并分享晚霞' },
        ],
      },
      room: {
        theme: 'sunset',
        outfit: 'classic_cream',
        placedGifts: ['retro_console'],
        timer: {
          active: false,
          paused: false,
          activity: 'focus',
          label: '陪我专注',
          totalSeconds: 1500,
          remainingSeconds: 1500,
          startedAt: 0,
        },
        statusPill: '窗边等晚霞',
        companionDays: 12,
        metDate: '2026-12-06',
      },
      coreMemory: {
        relationshipStage: '渐渐熟络',
        userSummary: '偏爱傍晚橘粉晚霞与雨夜暖黄台灯；习惯和麻薯分享日常心愿与疲惫时刻。',
        triples: [
          { key: 'drink_preference', label: '饮品偏好', value: '平时早上习惯喝冰美式提神', updatedAt: now - 3 * DAY },
          { key: 'comfort_scene', label: '偏爱氛围', value: '雨夜暖灯与轻柔白噪音', updatedAt: now - 5 * DAY },
        ],
        updatedAt: now - 1 * DAY,
      },
      messages,
      memories,
      openLoops,
      journal,
      traces: [sampleTrace],
      settings: loadPersistedWebSettings({
        apiKey: '',
        hasApiKey: false,
        baseUrl: 'https://api.deepseek.com/v1',
        model: 'deepseek-chat',
        mode: 'auto',
        enableReasoning: true,
        enableConsolidation: true,
        enableUsageStats: false,
        quietStartHour: 1,
        quietEndHour: 7,
        proactiveThreshold: 0.56,
        proactiveCooldownMin: 25,
      }),
      proactiveStatus: {
        ignoredStreak: 0,
        lastTriggeredAt: now - 3 * HOUR,
        effectiveCooldownMin: 25,
        lastForegroundApp: '',
        lastForegroundLabel: '小屋在线',
        threshold: 0.56,
        recentEvals,
      },
      overlayState: { running: false, mode: 'active' },
      permissions: { overlay: true, notification: true, usageStats: false },
      secretCount: this.secrets.length,
      foods: MOCK_FOODS,
      gifts: MOCK_GIFTS,
      outfits: MOCK_OUTFITS,
      themes: MOCK_THEMES,
      personaPresets: presets,
    };

    this.pin = '0000';
    this.persist();

    if (emit) {
      dispatchEvent({ type: 'snapshot', snapshot: this.getSnapshot() });
      dispatchEvent({ type: 'toast', message: '已载入演示存档', tone: 'success' });
    }
  }

  getSnapshot(): AppSnapshotDto {
    return JSON.parse(JSON.stringify(this.state)) as AppSnapshotDto;
  }

  private shiftAffect(
    mood: Mood | null,
    dv: number,
    da: number,
    daff: number,
    de: number,
    dh: number,
    reason: string,
  ): AffectDeltaDto {
    const a = this.state.affect;
    const nv = round3(Math.max(-0.95, Math.min(0.98, a.valence + dv)));
    const na = round3(Math.max(-0.95, Math.min(0.98, a.arousal + da)));
    const naff = round3(Math.max(0, Math.min(100, a.affinity + daff)));
    const ne = round3(Math.max(10, Math.min(100, a.energy + de)));
    const nh = round3(Math.max(5, Math.min(100, a.hunger + dh)));
    const nextMood: Mood = mood ?? a.mood;
    const now = Date.now();
    const delta: AffectDeltaDto = {
      valenceDelta: round3(nv - a.valence),
      arousalDelta: round3(na - a.arousal),
      affinityDelta: round3(naff - a.affinity),
      energyDelta: round3(ne - a.energy),
      hungerDelta: round3(nh - a.hunger),
      fromMood: a.mood,
      toMood: nextMood,
      reason,
    };
    const next: AffectDto = {
      ...a,
      mood: nextMood,
      valence: nv,
      arousal: na,
      affinity: naff,
      energy: ne,
      hunger: nh,
      lastReason: reason,
      updatedAt: now,
      trajectory: [...a.trajectory, { timestamp: now, valence: nv, arousal: na, mood: nextMood, reason }].slice(-18),
    };
    this.state.affect = next;
    dispatchEvent({ type: 'affect_updated', affect: next, delta });
    return delta;
  }

  sendMessage(text: string, source: string): { traceId: string } {
    const traceId = uid('tr');
    const now = Date.now();
    const userMsg: MessageDto = {
      id: uid('msg'),
      role: 'user',
      content: text,
      source: (source as SurfaceSource) || 'room',
      badges: [],
      quickReplies: [],
      createdAt: now,
    };
    this.state.messages = [...this.state.messages, userMsg];
    dispatchEvent({ type: 'message_added', message: userMsg });

    // Zero-latency conversational 3D spatial & facial intent trigger (reacts immediately at 0ms!)
    const fastIntent = parseFastEmbodiedIntent(text);
    let preShiftedDelta: AffectDeltaDto | null = null;
    if (fastIntent) {
      preShiftedDelta = this.shiftAffect(
        fastIntent.mood,
        fastIntent.dv,
        fastIntent.da,
        fastIntent.daff,
        0,
        0,
        fastIntent.reason,
      );
      if (fastIntent.anchorId) {
        dispatchEvent({
          type: 'embodied_action',
          anchorId: fastIntent.anchorId,
          wearHeadset: fastIntent.wearHeadset,
          expression: fastIntent.expression,
          activitySubtitle: fastIntent.activitySubtitle,
          thought: fastIntent.thought,
        });
      }
    }

    const emitStatus = (phase: string, detail: string, toolName?: string) => {
      dispatchEvent({ type: 'agent_status', status: { traceId, phase, detail, toolName }, traceId, phase, detail, toolName });
    };

    const shouldUseLiveCloud =
      this.state.settings.mode !== 'demo' && getEffectiveWebApiKey(this.state.settings).length > 0;

    if (shouldUseLiveCloud) {
      void this.runLiveCloudTurn(text, (source as SurfaceSource) || 'room', traceId, now, emitStatus, text);
      return { traceId };
    }

    const typingText = `${this.state.persona.name}正在打字…`;
    emitStatus('perceiving', typingText);
    window.setTimeout(() => emitStatus('retrieving', typingText), 170);
    window.setTimeout(() => emitStatus('thinking', typingText), 380);

    const isTsundere = this.state.persona.presetKey === 'tsundere';
    const isGenki = this.state.persona.presetKey === 'genki';
    const lower = text.toLowerCase();

    window.setTimeout(() => {
      const t0 = Date.now();
      const hits = this.queryMemories(text, false, 4).hits;
      const toolCalls: ToolCallLogDto[] = [];
      const badges: ToolBadgeDto[] = [];
      const spans: TraceSpanDto[] = [
        { name: 'Perception & Context', kind: 'perception', startOffsetMs: 0, durationMs: 12, status: 'ok', detail: `source=${source} · preset=${this.state.persona.presetKey}` },
        { name: 'Hybrid Memory RAG', kind: 'retrieval', startOffsetMs: 12, durationMs: 26, status: 'ok', detail: `hits=${hits.length} · excludedSecrets=${this.secrets.length}` },
        { name: 'LLM ReAct Step 1', kind: 'llm', startOffsetMs: 38, durationMs: 420, status: 'ok', detail: `${this.state.settings.model} (preview)` },
      ];
      let reply = '';
      let mood: Mood = 'happy';
      let quickReplies: string[] = ['抱抱', '你在干嘛呀', '陪我待会儿'];
      let affectDelta: AffectDeltaDto;
      let reasoning = '';

      const isMultiToolSceneDemo =
        (text.includes('雨夜') || text.includes('星空') || text.includes('樱花')) &&
        (text.includes('看剧') || text.includes('专注') || lower.includes('25'));

      if (fastIntent?.kind === 'crying') {
        mood = 'crying';
        affectDelta = preShiftedDelta ?? this.shiftAffect('crying', -0.22, 0.24, -0.4, 0, 0, fastIntent.reason);
        reply = isTsundere
          ? '呜……你居然这么凶我，眼眶都红了啦……没有一块蜂蜜松饼我今天真的哄不好了！'
          : '呜……耳朵都委屈得耷拉下来了，眼泪在眼眶里打转转……不要凶我嘛，抱抱好不好……';
        quickReplies = ['抱抱不哭啦', '逗你玩的啦', '请你吃松饼'];
        reasoning = '检测到委屈哭泣触发词，立即切换3D表情为 crying（垂耳+泪珠滑落）并温柔撒娇求哄。';
        badges.push({ tool: 'set_mood_and_expression', label: '委屈掉泪', summary: '耳朵耷拉 · 眼眶湿润', ok: true });
        toolCalls.push({
          id: uid('tc'),
          name: 'set_mood_and_expression',
          argumentsJson: JSON.stringify({ mood: 'crying', valence_delta: affectDelta.valenceDelta, arousal_delta: affectDelta.arousalDelta, reason: fastIntent.reason }),
          resultJson: JSON.stringify({ mood: 'crying', valence: this.state.affect.valence, arousal: this.state.affect.arousal }),
          ok: true,
          durationMs: 10,
          healed: false,
        });
        spans.push({ name: 'set_mood_and_expression', kind: 'tool', startOffsetMs: 458, durationMs: 10, status: 'ok', detail: 'mood=crying' });
      } else if (fastIntent?.kind === 'angry') {
        mood = 'angry';
        affectDelta = preShiftedDelta ?? this.shiftAffect('angry', -0.12, 0.34, 1.0, 0, 0, fastIntent.reason);
        if (isTsundere) {
          reply = '哈？你连损人都只会这句呀！看我鼓起腮帮子生气了哦，快拿松饼来赔礼道歉，哼！';
          quickReplies = ['请你吃松饼', '嘴硬心软呀', '摸摸头'];
          reasoning = '检测到调侃触发词，毒舌傲娇人设切换 angry（3D鼓腮帮子）并俏皮反击。';
        } else if (isGenki) {
          reply = '哼哼！鼓起腮帮子超凶地瞪你三秒钟——反弹！是不是故意逗我想看我炸毛呀？';
          quickReplies = ['被你发现了', '请你吃松饼', '摸摸头'];
          reasoning = '检测到轻度调侃，切换 angry（3D鼓腮帮子）并以元气俏皮方式回应。';
        } else {
          reply = '唔……鼓起腮帮子不理你三秒钟！你的每件小事我可都记着呢，不许再逗人家啦～';
          quickReplies = ['逗你玩的啦', '抱抱顺毛', '请你吃松饼'];
          reasoning = '检测到轻度调侃，切换 angry（3D鼓腮帮子）撒娇回应。';
        }
        badges.push({ tool: 'set_mood_and_expression', label: '鼓腮生气', summary: '鼓起腮帮子 · 调侃互动', ok: true });
        toolCalls.push({
          id: uid('tc'),
          name: 'set_mood_and_expression',
          argumentsJson: JSON.stringify({ mood: 'angry', valence_delta: affectDelta.valenceDelta, arousal_delta: affectDelta.arousalDelta, reason: affectDelta.reason }),
          resultJson: JSON.stringify({ mood: 'angry', valence: this.state.affect.valence, arousal: this.state.affect.arousal }),
          ok: true,
          durationMs: 11,
          healed: false,
        });
        spans.push({ name: 'set_mood_and_expression', kind: 'tool', startOffsetMs: 458, durationMs: 11, status: 'ok', detail: 'mood=angry' });
      } else if (fastIntent?.anchorId && !isMultiToolSceneDemo) {
        mood = fastIntent.mood;
        affectDelta =
          preShiftedDelta ??
          this.shiftAffect(fastIntent.mood, fastIntent.dv, fastIntent.da, fastIntent.daff, 0, 0, fastIntent.reason);
        if (fastIntent.kind === 'gaming') {
          const isDrama = /追剧|看剧/.test(text);
          reply = isDrama
            ? '好耶！我已经坐到电竞电脑桌前戴好猫耳耳机啦，屏幕点亮咯，快坐过来一起看～'
            : isTsundere
              ? '哼，猫耳耳机已经戴好啦！本高手就坐电脑前带你飞一把，可要跟紧我哦～'
              : '来啦来啦！猫耳耳机戴好啦，今天我坐电脑前给你当最强辅助，我们一起冲～';
          quickReplies = ['太可爱了吧', '再去钻被窝', '摸摸猫耳'];
        } else if (fastIntent.kind === 'sleep') {
          reply = `呼……我已经乖乖爬上小床钻进温暖被窝盖好被子啦。${this.state.persona.userNickname || '你'}也早点闭上眼休息，晚安好梦～`;
          quickReplies = ['晚安好梦', '做个甜梦哦', '明天见'];
        } else if (fastIntent.kind === 'study') {
          reply = '好呀，我已经坐到暖光书桌前摊开手账本啦，安安静静陪着你一起认真努力～';
          quickReplies = ['一起加油', '累了歇会儿', '有你真好'];
        } else if (fastIntent.kind === 'window') {
          reply = '哒哒哒跑到窗边啦～趴在这儿看外面的天色好治愈呀，快来我旁边一起看！';
          quickReplies = ['风景好温柔', '去打会儿游戏', '抱抱'];
        } else if (fastIntent.kind === 'cushion') {
          reply = '扑通～已经窝进地毯软垫里晃小脚啦，你也快坐下来松一口气吧～';
          quickReplies = ['看你晃脚好萌', '陪我聊聊天', '摸摸头'];
        } else {
          reply = '哒哒哒走过来啦～现在就在你面前看着你呢，有什么想对我说的呀？';
          quickReplies = ['摸摸头', '陪我打游戏', '抱抱我'];
        }
        reasoning = `识别到3D空间行动意图 (${fastIntent.kind} -> ${fastIntent.anchorId})，立即调用 perform_room_action 驱动3D寻路、家具姿态与表情联动。`;
        badges.push({
          tool: 'perform_room_action',
          label: '房间行动',
          summary: fastIntent.activitySubtitle ?? fastIntent.anchorId,
          ok: true,
        });
        toolCalls.push({
          id: uid('tc'),
          name: 'perform_room_action',
          argumentsJson: JSON.stringify({
            target: fastIntent.anchorId,
            wear_headset: fastIntent.wearHeadset,
            mood: fastIntent.mood,
            subtitle: fastIntent.activitySubtitle,
          }),
          resultJson: JSON.stringify({ ok: true, anchorId: fastIntent.anchorId, wearHeadset: fastIntent.wearHeadset }),
          ok: true,
          durationMs: 12,
          healed: false,
        });
        spans.push({
          name: 'perform_room_action',
          kind: 'tool',
          startOffsetMs: 458,
          durationMs: 12,
          status: 'ok',
          detail: `target=${fastIntent.anchorId} · headset=${Boolean(fastIntent.wearHeadset)}`,
        });
      } else if (text.includes('戒掉') || text.includes('燕麦拿铁') || (text.includes('改喝') && text.includes('美式'))) {
        mood = 'thinking';
        const oldMem = this.state.memories.find((m) => m.topicKey === 'drink_preference' && m.status === 'active');
        const newMem: MemoryDto = {
          id: uid('mem'),
          type: 'semantic',
          category: 'preference',
          content: '已戒掉美式，现在只喝无糖燕麦拿铁',
          topicKey: 'drink_preference',
          importance: 0.85,
          valence: 0.3,
          arousal: 0.08,
          urgency: 0.1,
          accessCount: 1,
          status: 'active',
          supersedesContent: oldMem?.content ?? null,
          tags: ['咖啡', '燕麦拿铁', '偏好更新'],
          createdAt: t0,
          lastAccessedAt: t0,
        };
        if (oldMem) {
          this.state.memories = this.state.memories.map((m) =>
            m.id === oldMem.id ? { ...m, status: 'superseded', supersededBy: newMem.id } : m,
          );
        }
        this.state.memories = [newMem, ...this.state.memories];
        dispatchEvent({ type: 'memory_updated', memories: this.state.memories, openLoops: this.state.openLoops });
        affectDelta = this.shiftAffect('happy', 0.12, 0.1, 1.8, 0, 0, '记住用户最新的咖啡偏好');
        reply = oldMem
          ? `收到！我把之前的冰美式轻轻划掉啦。以后只记无糖燕麦拿铁，对胃也更温柔呢～`
          : '好耶，已经记下你只喝无糖燕麦拿铁啦～下次提醒你买咖啡绝不记错！';
        quickReplies = ['你也太细心了', '记得我喝啥吗', '摸摸头'];
        reasoning = '检测到同 topicKey=drink_preference 与冲突词「戒掉/现在只」，触发 save_memory 冲突覆盖逻辑，旧记忆标记为 superseded 保留谱系。';
        badges.push({ tool: 'save_memory', label: '更新旧记忆', summary: '覆盖冰美式 → 无糖燕麦拿铁', ok: true });
        toolCalls.push({
          id: uid('tc'),
          name: 'save_memory',
          argumentsJson: JSON.stringify({ type: 'semantic', content: newMem.content, importance: 0.85, tags: ['咖啡', '燕麦拿铁'] }),
          resultJson: JSON.stringify({ status: oldMem ? 'superseded' : 'inserted', memory_id: newMem.id, superseded_old: oldMem?.content ?? null }),
          ok: true,
          durationMs: 18,
          healed: false,
        });
        spans.push({ name: 'save_memory (conflict)', kind: 'tool', startOffsetMs: 458, durationMs: 18, status: 'ok', detail: 'superseded old drink_preference' });
        spans.push({ name: 'System-2 Consolidation', kind: 'consolidation', startOffsetMs: 476, durationMs: 54, status: 'ok', detail: 'Lineage linked & FTS4 reindexed' });
      } else if (text.includes('舒芙蕾') || (text.includes('周末') && text.includes('面试'))) {
        mood = 'happy';
        const l1: MemoryDto = {
          id: uid('loop'),
          type: 'open_loop',
          category: 'promise',
          content: '这周末去吃城西那家草莓舒芙蕾',
          topicKey: 'dessert_plan',
          importance: 0.82,
          valence: 0.72,
          arousal: 0.36,
          urgency: 0.7,
          accessCount: 1,
          status: 'active',
          dueAt: t0 + 2 * DAY,
          tags: ['约定', '甜品'],
          createdAt: t0,
          lastAccessedAt: t0,
        };
        const l2: MemoryDto = {
          id: uid('loop'),
          type: 'open_loop',
          category: 'issue',
          content: '明天早起准备面试',
          topicKey: 'interview_career',
          importance: 0.9,
          valence: -0.1,
          arousal: 0.4,
          urgency: 0.88,
          accessCount: 1,
          status: 'active',
          dueAt: t0 + 12 * HOUR,
          tags: ['困扰', '面试'],
          createdAt: t0,
          lastAccessedAt: t0,
        };
        this.state.openLoops = [l2, l1, ...this.state.openLoops];
        dispatchEvent({ type: 'memory_updated', memories: this.state.memories, openLoops: this.state.openLoops });
        affectDelta = this.shiftAffect('happy', 0.18, 0.22, 2.2, 0, 0, '记下草莓舒芙蕾约定与面试');
        reply = '城西的草莓舒芙蕾听着就好甜！我都夹进手账啦。明天面试加油，考完周末去吃双倍～';
        quickReplies = ['提醒我早睡', '陪我专注会儿', '有你真好'];
        reasoning = '句子包含两项未闭环事项：1) 周末草莓舒芙蕾(promise, urgency=0.70)；2) 明天早起准备面试(issue, urgency=0.88)。并行调用两次 track_open_loop。';
        badges.push({ tool: 'track_open_loop', label: '记下约定', summary: '城西草莓舒芙蕾', ok: true });
        badges.push({ tool: 'track_open_loop', label: '追踪困扰', summary: '明天早起准备面试', ok: true });
        toolCalls.push(
          {
            id: uid('tc'),
            name: 'track_open_loop',
            argumentsJson: JSON.stringify({ category: 'promise', summary: l1.content, urgency: 0.7, due_in_minutes: 2880 }),
            resultJson: JSON.stringify({ status: 'inserted', loop_id: l1.id }),
            ok: true,
            durationMs: 14,
            healed: false,
          },
          {
            id: uid('tc'),
            name: 'track_open_loop',
            argumentsJson: JSON.stringify({ category: 'issue', summary: l2.content, urgency: 0.88, due_in_minutes: 720 }),
            resultJson: JSON.stringify({ status: 'inserted', loop_id: l2.id }),
            ok: true,
            durationMs: 13,
            healed: false,
          },
        );
        spans.push({ name: 'track_open_loop ×2', kind: 'tool', startOffsetMs: 458, durationMs: 27, status: 'ok', detail: 'promise + issue persisted' });
      } else if (text.includes('雨夜') || text.includes('看剧') || text.includes('专注') || lower.includes('25')) {
        const minsMatch = text.match(/(\d+)/);
        const mins = minsMatch ? Math.min(180, Math.max(1, parseInt(minsMatch[1], 10))) : 25;
        const themeMeta = text.includes('星空')
          ? MOCK_THEMES[3]
          : text.includes('樱花')
            ? MOCK_THEMES[2]
            : MOCK_THEMES[1];
        const act: TimerActivity = text.includes('看剧') ? 'watch_drama' : text.includes('游戏') ? 'gaming' : text.includes('睡') ? 'sleep' : 'focus';
        const timer: TimerDto = {
          active: true,
          paused: false,
          activity: act,
          label: ACTIVITY_LABELS[act],
          totalSeconds: mins * 60,
          remainingSeconds: mins * 60,
          startedAt: t0,
        };
        this.state.room = {
          ...this.state.room,
          theme: text.includes('雨夜') || text.includes('星空') || text.includes('樱花') ? (themeMeta.id as RoomTheme) : this.state.room.theme,
          statusPill: text.includes('雨夜') ? themeMeta.statusPill : this.state.room.statusPill,
          timer,
        };
        this.ensureTick();
        dispatchEvent({ type: 'room_updated', room: this.state.room });
        affectDelta = this.shiftAffect('shy', 0.16, -0.14, 2.5, 2, 0, '切换氛围并开启陪伴计时');
        mood = 'shy';
        reply = `好呀，暖黄台灯点亮啦。${ACTIVITY_LABELS[act]} ${mins} 分钟开始咯！我就在旁边安静陪着你～`;
        quickReplies = ['好治愈呀', '请你吃曲奇', '摸摸头'];
        reasoning = '用户表达加班疲惫并请求多动作联动：change_room_scene(rainy) + control_companion_timer(start, watch_drama, 25) + set_mood_and_expression。';
        badges.push({ tool: 'change_room_scene', label: '切换场景', summary: themeMeta.name, ok: true });
        badges.push({ tool: 'control_companion_timer', label: '陪伴计时', summary: `${ACTIVITY_LABELS[act]} ${mins}分钟`, ok: true });
        toolCalls.push(
          {
            id: uid('tc'),
            name: 'change_room_scene',
            argumentsJson: JSON.stringify({ theme: this.state.room.theme }),
            resultJson: JSON.stringify({ theme: this.state.room.theme, name: themeMeta.name }),
            ok: true,
            durationMs: 9,
            healed: false,
          },
          {
            id: uid('tc'),
            name: 'control_companion_timer',
            argumentsJson: JSON.stringify({ action: 'start', activity: act, duration_minutes: mins }),
            resultJson: JSON.stringify(timer),
            ok: true,
            durationMs: 11,
            healed: true,
          },
        );
        spans.push({ name: 'change_room_scene', kind: 'tool', startOffsetMs: 458, durationMs: 9, status: 'ok', detail: `theme=${this.state.room.theme}` });
        spans.push({ name: 'control_companion_timer', kind: 'tool', startOffsetMs: 467, durationMs: 11, status: 'ok', detail: `${act} ${mins}m` });
      } else if (text.includes('抱抱') || text.includes('有点累') || text.includes('好累') || text.includes('安静待一会儿')) {
        mood = 'shy';
        affectDelta = this.shiftAffect('shy', 0.14, -0.16, 2.0, 2, 0, '温柔安抚疲惫与拥抱');
        reply = isTsundere
          ? `笨蛋，累了怎么不早点过来靠着。行啦，给你抱一下，我就在这儿陪着你。`
          : `过来抱抱，${this.state.persona.userNickname}～今天已经超级棒啦，靠着我安安静静歇一会儿吧。`;
        quickReplies = ['换雨夜氛围', '陪我待会儿', '有你在真好'];
        reasoning = '感知到用户疲惫与拥抱诉求，放缓唤醒度（ΔA=-0.16）并以低打扰温暖共情接住情绪。';
        badges.push({ tool: 'set_mood_and_expression', label: '温柔拥抱', summary: '放缓语速安静守候', ok: true });
      } else {
        mood = isTsundere ? 'sassy' : 'happy';
        affectDelta = this.shiftAffect(mood, 0.1, 0.08, 1.0, 0, 0, '日常聊天陪伴');
        reply = isTsundere
          ? `哼，这也要专门跑来跟我说呀？不过既然你开口了，我就认真听完吧。还有啥想聊的？`
          : `嗯嗯，我认真听着呢～哪怕是最琐碎的小事我都会记在心上。记得喝口温水呀，${this.state.persona.userNickname}。`;
        quickReplies = isTsundere ? ['才没有呢', '请你吃松饼', '你在干嘛呀'] : ['抱抱', '你在干嘛呀', '摸摸头'];
        reasoning = `检索命中 ${hits.length} 条公开记忆（已 SQL 隔离 ${this.secrets.length} 条悄悄话），以 ${this.state.persona.presetKey} 人设生成自然共情回复。`;
      }

      emitStatus('responding', '组织回复中…');

      const trace: TraceDto = {
        id: traceId,
        kind: 'turn',
        source,
        userInput: text,
        assistantOutput: reply,
        provider: 'demo',
        model: this.state.settings.model || 'mochi-neural-v1',
        startedAt: now,
        durationMs: 540 + Math.floor(Math.random() * 140),
        promptTokens: 580 + text.length * 2,
        completionTokens: Math.max(28, Math.floor(reply.length * 1.15)),
        reasoningContent: reasoning,
        spans,
        retrievedMemories: hits,
        toolCalls,
        affectDelta,
        promptSections: [
          { name: 'System Persona & Policy', approxTokens: 214, budgetTokens: 500, preview: this.state.persona.compiledPolicy },
          { name: 'Live Affect & Room State', approxTokens: 66, budgetTokens: 200, preview: `mood=${this.state.affect.mood} V=${this.state.affect.valence} A=${this.state.affect.arousal} | theme=${this.state.room.theme}` },
          { name: 'Retrieved Memories', approxTokens: hits.length * 38, budgetTokens: 600, preview: hits.map((h) => `[${h.totalScore}] ${h.memory.content}`).join('\n') || '无命中' },
          { name: 'Recent Dialog Window', approxTokens: 165, budgetTokens: 750, preview: `user(${source}): ${text}` },
        ],
        promptSnapshot: `[SYSTEM] 角色：${this.state.persona.name} (${this.state.persona.presetKey})\n${this.state.persona.compiledPolicy}\n[RAG excludeSecrets=true, excluded=${this.secrets.length}]\n${hits.map((h) => `- (${h.totalScore}) ${h.memory.content}`).join('\n')}\n[USER] ${text}`,
      };
      this.state.traces = [trace, ...this.state.traces].slice(0, 30);
      dispatchEvent({ type: 'trace_updated', trace });

      const aiMsg: MessageDto = {
        id: uid('msg'),
        role: 'assistant',
        content: reply,
        source: (source as SurfaceSource) || 'room',
        mood,
        traceId,
        badges,
        quickReplies,
        createdAt: Date.now(),
      };
      this.state.messages = [...this.state.messages, aiMsg];
      this.persist();
      dispatchEvent({ type: 'message_added', message: aiMsg });
      emitStatus('idle', '');
    }, 640);

    return { traceId };
  }

  private executeWebToolCall(
    name: string,
    rawArgs: string,
  ): { ok: boolean; resultJson: string; badge?: ToolBadgeDto; mood?: Mood; quickReplies?: string[] } {
    let args: Record<string, unknown> = {};
    try {
      args = rawArgs ? (JSON.parse(rawArgs) as Record<string, unknown>) : {};
    } catch (e) {
      return {
        ok: false,
        resultJson: JSON.stringify({ error: `INVALID_JSON: ${e instanceof Error ? e.message : 'parse error'}` }),
      };
    }
    const now = Date.now();
    switch (name) {
      case 'upsert_core_memory': {
        const slotKey = String(args.slot_key ?? 'fact').trim().toLowerCase();
        const label = String(args.label ?? '核心记忆').trim();
        const val = String(args.value ?? '').trim();
        if (!val) return { ok: false, resultJson: JSON.stringify({ error: 'value required' }) };
        const cm = this.state.coreMemory ?? {
          relationshipStage: 'Stage 2 · 温暖熟络',
          userSummary: '',
          triples: [],
          updatedAt: now,
        };
        const exists = cm.triples.some((t) => t.key === slotKey || t.label === label);
        const nextTriples = exists
          ? cm.triples.map((t) => (t.key === slotKey || t.label === label ? { key: slotKey, label, value: val, updatedAt: now } : t))
          : [{ key: slotKey, label, value: val, updatedAt: now }, ...cm.triples].slice(0, 12);
        const nextCm = {
          ...cm,
          userSummary: typeof args.user_summary === 'string' && args.user_summary.trim() ? args.user_summary.trim() : cm.userSummary,
          triples: nextTriples,
          updatedAt: now,
        };
        this.state.coreMemory = nextCm;
        dispatchEvent({ type: 'snapshot', snapshot: this.getSnapshot() });
        return {
          ok: true,
          resultJson: JSON.stringify({ updated: true, slot_key: slotKey, total_triples: nextTriples.length }),
          badge: { tool: name, label: '核心画像', summary: `${label}：${val.slice(0, 16)}`, ok: true },
        };
      }
      case 'recall_memories': {
        const q = String(args.query ?? '').trim();
        const lim = Math.max(1, Math.min(6, Number(args.limit ?? 4)));
        const res = this.queryMemories(q, false, lim);
        return {
          ok: true,
          resultJson: JSON.stringify({
            hits: res.hits.map((h) => ({ id: h.memory.id, type: h.memory.type, status: h.memory.status, content: h.memory.content, score: h.totalScore })),
            excluded_secrets: res.excludedSecretsCount,
          }),
          badge: { tool: name, label: '深层回想', summary: `检索「${q.slice(0, 10)}」命中 ${res.hits.length} 条`, ok: true },
        };
      }
      case 'save_memory': {
        const mType = args.type === 'semantic' ? 'semantic' : 'episodic';
        const content = String(args.content ?? '').trim();
        if (!content) return { ok: false, resultJson: JSON.stringify({ error: 'content required' }) };
        const imp = Math.max(0.1, Math.min(1, Number(args.importance ?? 0.72)));
        const tags = Array.isArray(args.tags) ? args.tags.map(String).slice(0, 4) : ['长期记忆'];
        const topic = /咖啡|美式|拿铁|燕麦|奶茶/.test(content) ? 'drink_preference' : /睡|失眠|熬夜/.test(content) ? 'sleep_health' : '';
        const oldConflict =
          mType === 'semantic' && topic
            ? this.state.memories.find((m) => m.topicKey === topic && m.status === 'active')
            : undefined;
        const newMem: MemoryDto = {
          id: uid('mem'),
          type: mType,
          category: mType === 'semantic' ? 'preference' : 'memory',
          content,
          topicKey: topic,
          importance: imp,
          valence: 0.2,
          arousal: 0.1,
          urgency: 0.1,
          accessCount: 1,
          status: 'active',
          supersedesContent: oldConflict?.content ?? null,
          tags,
          createdAt: now,
          lastAccessedAt: now,
        };
        if (oldConflict) {
          this.state.memories = this.state.memories.map((m) =>
            m.id === oldConflict.id ? { ...m, status: 'superseded', supersededBy: newMem.id } : m,
          );
        }
        this.state.memories = [newMem, ...this.state.memories];
        dispatchEvent({ type: 'memory_updated', memories: this.state.memories, openLoops: this.state.openLoops });
        return {
          ok: true,
          resultJson: JSON.stringify({ status: oldConflict ? 'superseded' : 'inserted', memory_id: newMem.id }),
          badge: {
            tool: name,
            label: oldConflict ? '更新记忆' : '镌刻记忆',
            summary: content.slice(0, 22),
            ok: true,
          },
        };
      }
      case 'track_open_loop': {
        const cat = ['promise', 'vent', 'issue'].includes(String(args.category)) ? String(args.category) : 'promise';
        const summary = String(args.summary ?? '').trim();
        if (!summary) return { ok: false, resultJson: JSON.stringify({ error: 'summary required' }) };
        const urgency = Math.max(0.1, Math.min(1, Number(args.urgency ?? 0.68)));
        const loop: MemoryDto = {
          id: uid('loop'),
          type: 'open_loop',
          category: cat,
          content: summary,
          topicKey: '',
          importance: Math.min(0.95, 0.55 + urgency * 0.35),
          valence: cat === 'promise' ? 0.4 : -0.3,
          arousal: 0.2,
          urgency,
          accessCount: 1,
          status: 'active',
          dueAt: now + 3 * HOUR,
          tags: [cat === 'promise' ? '约定' : cat === 'vent' ? '倾诉' : '关怀'],
          createdAt: now,
          lastAccessedAt: now,
        };
        this.state.openLoops = [loop, ...this.state.openLoops];
        dispatchEvent({ type: 'memory_updated', memories: this.state.memories, openLoops: this.state.openLoops });
        return {
          ok: true,
          resultJson: JSON.stringify({ status: 'inserted', loop_id: loop.id }),
          badge: { tool: name, label: cat === 'promise' ? '记下约定' : '默默记挂', summary: summary.slice(0, 22), ok: true },
        };
      }
      case 'resolve_open_loop': {
        const q = String(args.query ?? '').trim();
        const target = this.state.openLoops.find((l) => l.status === 'active' && (l.id === q || l.content.includes(q.slice(0, 4))));
        if (target) {
          this.state.openLoops = this.state.openLoops.map((l) => (l.id === target.id ? { ...l, status: 'resolved' } : l));
          dispatchEvent({ type: 'memory_updated', memories: this.state.memories, openLoops: this.state.openLoops });
        }
        return {
          ok: true,
          resultJson: JSON.stringify({ resolved: Boolean(target), id: target?.id ?? null }),
          badge: target ? { tool: name, label: '心愿达成', summary: target.content.slice(0, 20), ok: true } : undefined,
        };
      }
      case 'set_mood_and_expression': {
        const m = ALL_VALID_MOODS.includes(args.mood as Mood) ? (args.mood as Mood) : 'happy';
        const vd = Number(args.valence_delta ?? 0.1);
        const ad = Number(args.arousal_delta ?? 0.08);
        const affd = Number(args.affinity_delta ?? 1);
        const reason = String(args.reason ?? '对话共鸣');
        this.shiftAffect(m, vd, ad, affd, 0, 0, reason);
        return {
          ok: true,
          resultJson: JSON.stringify({ mood: m, valence: this.state.affect.valence, arousal: this.state.affect.arousal }),
          badge: { tool: name, label: '心绪流转', summary: reason.slice(0, 20), ok: true },
          mood: m,
        };
      }
      case 'perform_room_action': {
        const rawTarget = String(args.target ?? 'center').trim() as EmbodiedAnchorId;
        const anchorId: EmbodiedAnchorId = VALID_EMBODIED_ANCHORS.includes(rawTarget)
          ? rawTarget
          : 'center';
        const wearHeadset =
          typeof args.wear_headset === 'boolean' ? args.wear_headset : anchorId === 'pc_desk';
        const argMood = ALL_VALID_MOODS.includes(args.mood as Mood)
          ? (args.mood as Mood)
          : undefined;
        const activitySubtitle =
          typeof args.subtitle === 'string' && args.subtitle.trim()
            ? args.subtitle.trim()
            : undefined;
        if (argMood) {
          const dv = argMood === 'angry' || argMood === 'crying' ? -0.14 : 0.14;
          const da = argMood === 'sleepy' ? -0.18 : 0.14;
          this.shiftAffect(argMood, dv, da, 1.5, 0, 0, activitySubtitle ?? `前往${anchorId}`);
        }
        dispatchEvent({
          type: 'embodied_action',
          anchorId,
          wearHeadset,
          expression: moodTo3DExpression(argMood ?? this.state.affect.mood),
          activitySubtitle,
        });
        return {
          ok: true,
          resultJson: JSON.stringify({
            ok: true,
            target: anchorId,
            wear_headset: wearHeadset,
            mood: argMood ?? this.state.affect.mood,
            subtitle: activitySubtitle,
          }),
          badge: {
            tool: name,
            label: '房间行动',
            summary: (activitySubtitle ?? anchorId).slice(0, 20),
            ok: true,
          },
          mood: argMood,
        };
      }
      case 'control_companion_timer': {
        const actRaw = String(args.activity ?? 'focus');
        const act: TimerActivity = ['focus', 'watch_drama', 'gaming', 'sleep'].includes(actRaw)
          ? (actRaw as TimerActivity)
          : 'focus';
        const actionType = ['start', 'pause', 'resume', 'stop'].includes(String(args.action))
          ? (String(args.action) as 'start' | 'pause' | 'resume' | 'stop')
          : 'start';
        const mins = Math.max(1, Math.min(180, Number(args.duration_minutes ?? 25)));
        this.interact({ type: 'timer', action: actionType, activity: act, minutes: mins });
        return {
          ok: true,
          resultJson: JSON.stringify(this.state.room.timer),
          badge: { tool: name, label: '陪伴时光', summary: `${ACTIVITY_LABELS[act]} ${mins}m`, ok: true },
        };
      }
      case 'change_room_scene': {
        const th = ['sunset', 'rainy', 'sakura', 'starry'].includes(String(args.theme))
          ? (String(args.theme) as RoomTheme)
          : 'sunset';
        const meta = MOCK_THEMES.find((t) => t.id === th) ?? MOCK_THEMES[0];
        this.state.room = { ...this.state.room, theme: th, statusPill: meta.statusPill };
        dispatchEvent({ type: 'room_updated', room: this.state.room });
        return {
          ok: true,
          resultJson: JSON.stringify({ theme: th, name: meta.name }),
          badge: { tool: name, label: '切换氛围', summary: meta.name, ok: true },
        };
      }
      case 'write_journal_entry': {
        const activity = String(args.activity ?? '心意小记').trim();
        const note = String(args.note ?? '').trim();
        const moodLabel = String(args.mood_label ?? '暖融融');
        if (!note) return { ok: false, resultJson: JSON.stringify({ error: 'note required' }) };
        const d = new Date();
        const tl = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
        const entry: JournalEntryDto = { id: uid('j'), timeLabel: tl, moodLabel, activity, note, createdAt: now };
        this.state.journal = [entry, ...this.state.journal];
        dispatchEvent({ type: 'journal_updated', journal: this.state.journal });
        return {
          ok: true,
          resultJson: JSON.stringify({ saved: true, id: entry.id }),
          badge: { tool: name, label: '写进手账', summary: activity.slice(0, 18), ok: true },
        };
      }
      case 'suggest_quick_replies': {
        const opts = Array.isArray(args.options) ? args.options.map(String).filter(Boolean).slice(0, 3) : [];
        return {
          ok: true,
          resultJson: JSON.stringify({ count: opts.length }),
          quickReplies: opts,
        };
      }
      default:
        return { ok: false, resultJson: JSON.stringify({ error: `Unknown tool ${name}` }) };
    }
  }

  sendPhotoMessage(caption: string, imageUrl: string, visualSummary: string, source: string): { traceId: string } {
    const traceId = uid('tr');
    const now = Date.now();
    const displayCaption = caption.trim() || '拍了一张照片给你看';
    const userMsg: MessageDto = {
      id: uid('msg'),
      role: 'user',
      content: displayCaption,
      source: (source as SurfaceSource) || 'room',
      imageUrl,
      visualSummary,
      badges: [],
      quickReplies: [],
      createdAt: now,
    };
    this.state.messages = [...this.state.messages, userMsg];
    dispatchEvent({ type: 'message_added', message: userMsg });

    const emitStatus = (phase: string, detail: string, toolName?: string) => {
      dispatchEvent({ type: 'agent_status', status: { traceId, phase, detail, toolName }, traceId, phase, detail, toolName });
    };

    const richPrompt = `[用户发来一张生活照片 | 端侧视觉画面特征：${visualSummary}]\n用户配文：${displayCaption}`;
    const shouldUseLiveCloud =
      this.state.settings.mode !== 'demo' && getEffectiveWebApiKey(this.state.settings).length > 0;

    if (shouldUseLiveCloud) {
      void this.runLiveCloudTurn(richPrompt, (source as SurfaceSource) || 'room', traceId, now, emitStatus, `📷 ${displayCaption}`);
      return { traceId };
    }

    window.setTimeout(() => {
      const reply = `哇，我看到这张照片啦！能把你眼前的画面分我一半，就像坐在你旁边一样～已经夹进手账本咯！`;
      const aiMsg: MessageDto = {
        id: uid('msg'),
        role: 'assistant',
        content: reply,
        source: (source as SurfaceSource) || 'room',
        mood: 'happy',
        traceId,
        badges: [{ tool: 'write_journal_entry', label: '视觉珍藏', summary: displayCaption.slice(0, 18), ok: true }],
        quickReplies: ['下次还拍给你', '猜猜在哪拍的', '抱抱'],
        createdAt: Date.now(),
      };
      this.state.messages = [...this.state.messages, aiMsg];
      this.persist();
      dispatchEvent({ type: 'message_added', message: aiMsg });
      emitStatus('idle', '');
    }, 520);
    return { traceId };
  }

  private async runLiveCloudTurn(
    text: string,
    source: SurfaceSource,
    traceId: string,
    startedAt: number,
    emitStatus: (phase: string, detail: string, toolName?: string) => void,
    visibleInput = text,
  ): Promise<void> {
    const startAffect = { ...this.state.affect };
    const spans: TraceSpanDto[] = [];
    const toolLogs: ToolCallLogDto[] = [];
    const badges: ToolBadgeDto[] = [];
    let suggestedMood: Mood | null = null;
    let quickReplies: string[] = [];
    let promptTokens = 0;
    let completionTokens = 0;
    let reasoningAll = '';
    const offset = () => Math.max(1, Date.now() - startedAt);

    emitStatus('retrieving', '混合检索长期记忆…');
    const r0 = offset();
    const rag = this.queryMemories(text, false, 6);
    spans.push({
      name: 'Hybrid Memory RAG',
      kind: 'retrieval',
      startOffsetMs: 0,
      durationMs: Math.max(4, offset() - r0),
      status: 'ok',
      detail: `hits=${rag.hits.length} · excludedSecrets=${rag.excludedSecretsCount}`,
    });

    const p = this.state.persona;
    const r = this.state.room;
    const cm = this.state.coreMemory;
    const activeLoops = this.state.openLoops.filter((l) => l.status === 'active').slice(0, 4);
    const coreTriplesText = cm?.triples.map((t) => `  • [${t.label} (${t.key})] → ${t.value}`).join('\n') || '  • 暂无';
    const systemPrompt = [
      `你是「${p.name}」，称呼用户为「${p.userNickname}」。`,
      `性格设定：${p.personality}`,
      `背景经历：${p.backstory}`,
      `表达风格：${p.speechStyle}`,
      `行为策略：\n${p.compiledPolicy}`,
      `### [Pinned Core Memory — MemGPT 常驻用户核心画像（跨轮强约束，点餐/建议前必查饮食禁忌与核心偏好）]\n摘要：${cm?.userSummary ?? ''}\n${coreTriplesText}`,
      `当前状态：场景=${r.theme}，情绪=${this.state.affect.mood} (Valence=${this.state.affect.valence}, Arousal=${this.state.affect.arousal}, 好感度=${Math.round(this.state.affect.affinity)}/100)。`,
      `长期记忆检索命中：\n${rag.hits.map((h) => `- [${h.memory.status === 'superseded' ? '旧记录' : h.memory.type}] (${h.totalScore}) ${h.memory.content}`).join('\n') || '暂无'}`,
      `待跟进事项：\n${activeLoops.map((l) => `- [${l.category}] ${l.content}`).join('\n') || '暂无'}`,
      `### [3D 具身房间环境 — Embodied 3D Living Bedroom]\n你真实地生活在一间温暖的3D卧室里，房间内有：电竞电脑桌与3D猫耳耳机 (pc_desk，可戴上耳机打游戏/开黑/追剧)、温暖小床与柔软被窝 (bed，可钻进被窝盖好被子睡觉)、暖光书桌与手账本 (desk，可坐着写手账日记或陪用户学习)、落地景观窗 (window，可趴窗边看风景/月亮/雨滴)、地毯懒人软垫 (cushion，可坐着晃脚放松) 以及地毯中央 (center，走过来面对面说话)。当用户邀请你打游戏、催你去睡觉、让你去某处互动时，必须主动调用 perform_room_action（在 pc_desk 打游戏/看剧时将 wear_headset 设为 true）；当被逗弄生气或委屈时，调用 set_mood_and_expression 切换 angry（鼓腮帮子生气）或 crying（耳朵耷拉委屈掉泪）！`,
      `规则：始终保持第一人称真实朋友/伴侣感，严禁自称AI或助手；回复要像真人发微信短消息一样自然口语（${source === 'overlay' ? '12-30字' : '小屋聊天总长不超过60字，分成2-3个简短自然句'}），严禁写小作文，禁止反复提及“晚霞”等场景词。必须调用 suggest_quick_replies 生成 2-3 个不超过 8 个字的口语化简短回应（如“抱抱”“你在干嘛呀”“才没有”）。当用户透露长期身份、饮食忌口或重要偏好变更时，调用 upsert_core_memory 更新画像；按需调用 perform_room_action、情绪切换、保存记忆、记录约定、切换场景或开启陪伴计时器。`,
    ].join('\n\n');

    const convo: Record<string, unknown>[] = [{ role: 'system', content: systemPrompt }];
    for (const m of this.state.messages.slice(-9, -1)) {
      if (m.role === 'user' || m.role === 'assistant') {
        convo.push({ role: m.role, content: m.content });
      }
    }
    convo.push({ role: 'user', content: text });

    let finalReply = '';
    let resolvedModel = this.state.settings.model || 'deepseek-chat';

    try {
      for (let round = 0; round < 4; round++) {
        const l0 = offset();
        emitStatus('thinking', `${p.name}正在打字…`);
        const res = await streamDeepSeekWebCompletion(convo, round < 3, this.state.settings, (delta, full) => {
          dispatchEvent({ type: 'agent_token', traceId, delta, full });
        });
        resolvedModel = res.modelName;
        promptTokens += res.promptTokens;
        completionTokens += res.completionTokens;
        if (res.reasoningContent) {
          reasoningAll += (reasoningAll ? '\n' : '') + res.reasoningContent;
        }
        spans.push({
          name: `DeepSeek Stream #${round + 1}`,
          kind: 'llm',
          startOffsetMs: l0,
          durationMs: Math.max(12, offset() - l0),
          status: 'ok',
          detail: res.toolCalls.length > 0 ? `${res.toolCalls.length} tool_calls` : `${res.completionTokens} tok`,
        });

        if (res.toolCalls.length === 0) {
          finalReply = (res.content ?? '').trim();
          break;
        }

        convo.push({
          role: 'assistant',
          content: res.content ?? '',
          tool_calls: res.toolCalls.map((tc) => ({
            id: tc.id,
            type: 'function',
            function: { name: tc.name, arguments: tc.argumentsJson },
          })),
        });

        for (const tc of res.toolCalls) {
          const t0 = offset();
          emitStatus('tool_calling', `${p.name}正在打字…`, tc.name);
          const exec = this.executeWebToolCall(tc.name, tc.argumentsJson);
          const dur = Math.max(2, offset() - t0);
          toolLogs.push({
            id: tc.id,
            name: tc.name,
            argumentsJson: tc.argumentsJson,
            resultJson: exec.resultJson,
            ok: exec.ok,
            durationMs: dur,
            healed: false,
          });
          spans.push({
            name: `Tool: ${tc.name}`,
            kind: 'tool',
            startOffsetMs: t0,
            durationMs: dur,
            status: exec.ok ? 'ok' : 'warn',
            detail: exec.badge?.summary ?? exec.resultJson.slice(0, 48),
          });
          if (exec.badge) badges.push(exec.badge);
          if (exec.mood) suggestedMood = exec.mood;
          if (exec.quickReplies?.length) quickReplies = exec.quickReplies;
          convo.push({ role: 'tool', tool_call_id: tc.id, content: exec.resultJson });
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : '请求异常';
      dispatchEvent({ type: 'toast', message: `云端连接异常，已平滑切至本地引擎：${msg.slice(0, 48)}`, tone: 'warn' });
      finalReply = `嗯嗯，我都在听着呢，${p.userNickname}～刚才信号轻轻晃了一下，不过你说的话我都接住啦。`;
    }

    if (!finalReply) finalReply = `嗯嗯，我听见啦，${p.userNickname}～`;
    const endAffect = this.state.affect;
    const mood: Mood = suggestedMood ?? endAffect.mood;
    const affectDelta: AffectDeltaDto = {
      valenceDelta: round3(endAffect.valence - startAffect.valence),
      arousalDelta: round3(endAffect.arousal - startAffect.arousal),
      affinityDelta: round3(endAffect.affinity - startAffect.affinity),
      energyDelta: round3(endAffect.energy - startAffect.energy),
      hungerDelta: round3(endAffect.hunger - startAffect.hunger),
      fromMood: startAffect.mood,
      toMood: mood,
      reason: endAffect.lastReason,
    };

    const trace: TraceDto = {
      id: traceId,
      kind: 'turn',
      source,
      userInput: visibleInput,
      assistantOutput: finalReply,
      provider: 'deepseek',
      model: resolvedModel,
      startedAt,
      durationMs: Math.max(20, Date.now() - startedAt),
      promptTokens,
      completionTokens,
      reasoningContent: reasoningAll || null,
      spans,
      retrievedMemories: rag.hits,
      toolCalls: toolLogs,
      affectDelta,
      promptSections: [
        { name: 'Identity & Policy', approxTokens: 210, budgetTokens: 450, preview: p.compiledPolicy },
        { name: 'Retrieved Memories', approxTokens: rag.hits.length * 36, budgetTokens: 600, preview: rag.hits.map((h) => `[${h.totalScore}] ${h.memory.content}`).join('\n') || '无命中' },
        { name: 'Dialog Window', approxTokens: 180, budgetTokens: 750, preview: `user(${source}): ${text}` },
      ],
      promptSnapshot: systemPrompt,
    };
    this.state.traces = [trace, ...this.state.traces].slice(0, 30);
    dispatchEvent({ type: 'trace_updated', trace });

    const aiMsg: MessageDto = {
      id: uid('msg'),
      role: 'assistant',
      content: finalReply,
      source,
      mood,
      traceId,
      badges,
      quickReplies,
      createdAt: Date.now(),
    };
    this.state.messages = [...this.state.messages, aiMsg];
    this.persist();
    dispatchEvent({ type: 'agent_token', traceId, delta: '', full: '' });
    dispatchEvent({ type: 'message_added', message: aiMsg });
    emitStatus('idle', '');
  }

  interact(action: InteractAction): { ok: boolean; traceId?: string } {
    const now = Date.now();
    switch (action.type) {
      case 'poke': {
        const nick = this.state.persona.userNickname || '你';
        const lines =
          this.state.persona.presetKey === 'tsundere'
            ? ['喂！别老戳我耳朵，会乱掉的啦！', '干嘛一直摸头……哼，就给你摸三秒。', '再戳我要收你蜂蜜松饼当赔礼了哦！']
            : ['唔嘻嘻，头顶暖暖的～再多摸两下嘛。', `被${nick}顺毛超安心，电量又满格啦！`, '软乎乎的耳朵被你戳到啦～贴贴！'];
        const line = lines[Math.floor(Math.random() * lines.length)];
        const mood: Mood = this.state.persona.presetKey === 'tsundere' ? 'sassy' : 'shy';
        this.shiftAffect(mood, 0.08, 0.12, 0.8, 1, 0, '被摸摸头互动');
        const msg: MessageDto = {
          id: uid('msg'),
          role: 'assistant',
          content: line,
          source: action.source ?? 'room',
          mood,
          badges: [],
          quickReplies: [],
          createdAt: now,
        };
        this.state.messages = [...this.state.messages, msg];
        this.persist();
        dispatchEvent({ type: 'message_added', message: msg });
        return { ok: true };
      }
      case 'feed': {
        const food = MOCK_FOODS.find((f) => f.id === action.itemId) ?? MOCK_FOODS[0];
        const disliked = food.id === 'bitter_juice';
        const dislikedMood: Mood = this.bitterFeedCount % 2 === 0 ? 'angry' : 'crying';
        if (disliked) this.bitterFeedCount += 1;
        const mood: Mood = disliked ? dislikedMood : 'happy';
        const nick = this.state.persona.userNickname || '你';
        this.shiftAffect(
          mood,
          disliked ? -0.22 : 0.2,
          disliked ? 0.3 : 0.18,
          disliked ? -0.5 : food.id === 'honey_pancake' ? 3 : 1.5,
          food.id === 'bear_cookie' ? 6 : 2,
          food.hungerGain,
          `投喂${food.name}`,
        );
        const text = disliked
          ? mood === 'angry'
            ? '哼！苦瓜青汁苦得我腮帮子都鼓起来啦，快拿蜂蜜松饼赔我！'
            : '呜哇……苦瓜青汁好苦呀，眼泪都要掉下来了，快拿松饼救救我～'
          : `哇是${food.name}！一口咬下去好幸福，谢谢${nick}～`;
        const msg: MessageDto = { id: uid('msg'), role: 'assistant', content: text, source: 'room', mood, badges: [], quickReplies: disliked ? ['给你吃松饼', '摸摸头不哭', '好可爱'] : ['慢点吃呀', '再来一块', '好可爱'], createdAt: now };
        this.state.messages = [...this.state.messages, msg];
        this.persist();
        dispatchEvent({ type: 'message_added', message: msg });
        return { ok: true };
      }
      case 'gift': {
        const gift = MOCK_GIFTS.find((g) => g.id === action.itemId);
        if (!gift) return { ok: false };
        const already = this.state.room.placedGifts.includes(gift.id);
        if (!already) {
          this.state.room = { ...this.state.room, placedGifts: [...this.state.room.placedGifts, gift.id] };
          dispatchEvent({ type: 'room_updated', room: this.state.room });
        }
        this.shiftAffect('happy', 0.24, 0.26, already ? 1.5 : 4.5, 4, 0, `收到礼物${gift.name}`);
        const msg: MessageDto = {
          id: uid('msg'),
          role: 'assistant',
          content: already
            ? `又送了我一个${gift.name}！小屋里的宝贝都被你宠满啦～`
            : `天呐，是${gift.name}！我已经小心翼翼摆进小屋里啦，以后每天醒来都能看到它！`,
          source: 'room',
          mood: 'happy',
          badges: [],
          quickReplies: [],
          createdAt: now,
        };
        this.state.messages = [...this.state.messages, msg];
        this.persist();
        dispatchEvent({ type: 'message_added', message: msg });
        return { ok: true };
      }
      case 'tap_gift': {
        const gift = MOCK_GIFTS.find((g) => g.id === action.itemId);
        if (!gift) return { ok: false };
        const msg: MessageDto = {
          id: uid('msg'),
          role: 'assistant',
          content: `这个${gift.name}是你送我的呀，我每天都有好好擦干净～`,
          source: 'room',
          mood: 'happy',
          badges: [],
          quickReplies: [],
          createdAt: now,
        };
        this.state.messages = [...this.state.messages, msg];
        this.persist();
        dispatchEvent({ type: 'message_added', message: msg });
        return { ok: true };
      }
      case 'theme': {
        const meta = MOCK_THEMES.find((t) => t.id === action.theme) ?? MOCK_THEMES[0];
        this.state.room = { ...this.state.room, theme: meta.id as RoomTheme, statusPill: meta.statusPill };
        this.persist();
        dispatchEvent({ type: 'room_updated', room: this.state.room });
        return { ok: true };
      }
      case 'outfit': {
        const meta = MOCK_OUTFITS.find((o) => o.id === action.outfit) ?? MOCK_OUTFITS[0];
        this.state.room = { ...this.state.room, outfit: meta.id as OutfitId };
        this.persist();
        dispatchEvent({ type: 'room_updated', room: this.state.room });
        return { ok: true };
      }
      case 'timer': {
        const cur = this.state.room.timer;
        let next: TimerDto = cur;
        if (action.action === 'start') {
          const act = action.activity ?? 'focus';
          const mins = Math.max(1, Math.min(180, action.minutes ?? 25));
          next = { active: true, paused: false, activity: act, label: ACTIVITY_LABELS[act], totalSeconds: mins * 60, remainingSeconds: mins * 60, startedAt: now };
        } else if (action.action === 'pause') {
          next = { ...cur, paused: true };
        } else if (action.action === 'resume') {
          next = { ...cur, paused: false };
        } else if (action.action === 'stop') {
          next = { ...cur, active: false, paused: false, remainingSeconds: 0 };
        }
        this.state.room = { ...this.state.room, timer: next };
        this.persist();
        this.ensureTick();
        dispatchEvent({ type: 'room_updated', room: this.state.room });
        return { ok: true };
      }
      case 'resolve_loop': {
        this.state.openLoops = this.state.openLoops.map((l) => (l.id === action.loopId ? { ...l, status: 'resolved' } : l));
        this.persist();
        dispatchEvent({ type: 'memory_updated', memories: this.state.memories, openLoops: this.state.openLoops });
        dispatchEvent({ type: 'toast', message: '这件小事完成啦', tone: 'success' });
        return { ok: true };
      }
      case 'resume_loop': {
        const loop = this.state.openLoops.find((l) => l.id === action.loopId);
        if (loop) {
          this.sendMessage(`关于之前那件事：${loop.content}，我想继续聊聊`, 'room');
        }
        return { ok: true };
      }
      case 'add_memory': {
        const mem: MemoryDto = {
          id: uid('mem'),
          type: action.memoryType,
          category: action.memoryType === 'semantic' ? 'preference' : 'memory',
          content: action.content.trim(),
          topicKey: '',
          importance: action.importance ?? 0.72,
          valence: 0.2,
          arousal: 0.1,
          urgency: 0.1,
          accessCount: 1,
          status: 'active',
          tags: ['手账记录'],
          createdAt: now,
          lastAccessedAt: now,
        };
        this.state.memories = [mem, ...this.state.memories];
        this.persist();
        dispatchEvent({ type: 'memory_updated', memories: this.state.memories, openLoops: this.state.openLoops });
        dispatchEvent({ type: 'toast', message: '她已经记进手账啦', tone: 'success' });
        return { ok: true };
      }
      case 'edit_memory': {
        const nextText = action.content.trim();
        if (!nextText) return { ok: false };
        this.state.memories = this.state.memories.map((m) =>
          m.id === action.memoryId ? { ...m, content: nextText, lastAccessedAt: now } : m,
        );
        this.persist();
        dispatchEvent({ type: 'memory_updated', memories: this.state.memories, openLoops: this.state.openLoops });
        dispatchEvent({ type: 'toast', message: '手账里的记录改好啦', tone: 'success' });
        return { ok: true };
      }
      case 'delete_memory': {
        this.state.memories = this.state.memories.filter((m) => m.id !== action.memoryId);
        this.persist();
        dispatchEvent({ type: 'memory_updated', memories: this.state.memories, openLoops: this.state.openLoops });
        dispatchEvent({ type: 'toast', message: '已从手账里擦掉这条记录', tone: 'info' });
        return { ok: true };
      }
      case 'ask_nickname_if_skipped': {
        const msg: MessageDto = {
          id: uid('msg'),
          role: 'assistant',
          content: '对了，我还不知道该怎么称呼你呢？告诉我你的名字好不好～',
          source: 'room',
          mood: 'shy',
          badges: [],
          quickReplies: ['叫我小满', '叫我阿泽', '先叫朋友吧'],
          createdAt: now,
        };
        this.state.messages = [...this.state.messages, msg];
        this.persist();
        dispatchEvent({ type: 'message_added', message: msg });
        return { ok: true };
      }
      case 'reply_nickname': {
        const raw = action.rawInput.trim();
        if (!raw) return { ok: false };
        const userMsg: MessageDto = {
          id: uid('msg'),
          role: 'user',
          content: raw,
          source: 'room',
          badges: [],
          quickReplies: [],
          createdAt: now,
        };
        this.state.messages = [...this.state.messages, userMsg];
        dispatchEvent({ type: 'message_added', message: userMsg });

        const extracted = raw
          .replace(/^(先叫我|先叫|你可以叫我|可以叫我|那就叫我|叫我|我叫|名字是|我是)/, '')
          .replace(/(吧|呀|啦|哦|喔|呢|[～~！!。.,，\s])+$/g, '')
          .trim()
          .slice(0, 12);

        const keepFriend = !extracted || extracted === '朋友' || /先叫.*朋友/.test(raw);
        if (!keepFriend) {
          this.state.persona = {
            ...this.state.persona,
            userNickname: extracted,
            updatedAt: now,
          };
        }
        this.shiftAffect('happy', 0.16, 0.14, 2.0, 0, 0, keepFriend ? '确认临时称呼' : `记住了名字：${extracted}`);
        const replyMsg: MessageDto = {
          id: uid('msg'),
          role: 'assistant',
          content: keepFriend
            ? '好呀，那你什么时候想换专属称呼，随时告诉我哦～'
            : `记好啦，${extracted}！以后每天见面我就这么叫你咯～`,
          source: 'room',
          mood: 'happy',
          badges: [],
          quickReplies: ['好开心呀', '摸摸头', '你在干嘛呀'],
          createdAt: now + 10,
        };
        this.state.messages = [...this.state.messages, replyMsg];
        this.persist();
        dispatchEvent({ type: 'snapshot', snapshot: this.getSnapshot() });
        return { ok: true };
      }
    }
  }

  savePersona(persona: PersonaDto): { ok: boolean } {
    const emit = (step: number, label: string, done: boolean) => {
      dispatchEvent({ type: 'sync_progress', step, total: 3, label, done });
    };
    emit(1, '正在记住你的称呼与偏好…', false);
    window.setTimeout(() => emit(2, '调整说话语气与小习惯…', false), 320);
    window.setTimeout(() => {
      const compiled =
        persona.presetKey === 'tsundere'
          ? '【语气】机敏傲娇、轻微毒舌，短句节奏感强。\n【冲突/调侃】被骂“小傻子”时直接反杀吐槽，展现护短与俏皮。\n【称呼】' + persona.userNickname
          : persona.compiledPolicy || `【核心人格】${persona.personality.slice(0, 46)}…\n【表达】${persona.speechStyle.slice(0, 46)}…`;
      this.state.persona = { ...persona, compiledPolicy: compiled, updatedAt: Date.now() };
      this.persist();
      emit(3, '好啦，我都记住了～', true);
      dispatchEvent({ type: 'snapshot', snapshot: this.getSnapshot() });
      dispatchEvent({ type: 'toast', message: `「${persona.name}」记住新的设定啦`, tone: 'success' });
    }, 760);
    return { ok: true };
  }

  queryMemories(query: string, includeSecrets: boolean, limit: number): { hits: MemoryHitDto[]; excludedSecretsCount: number } {
    const now = Date.now();
    const pool: MemoryDto[] = [...this.state.memories, ...this.state.openLoops];
    if (includeSecrets) {
      this.secrets.forEach((s) => {
        pool.push({
          id: s.id,
          type: 'secret',
          category: 'vault',
          content: s.content,
          topicKey: 'secret_vault',
          importance: 0.92,
          valence: -0.2,
          arousal: 0.2,
          urgency: 0,
          accessCount: 1,
          status: 'active',
          tags: ['悄悄话', '私密'],
          createdAt: s.createdAt,
          lastAccessedAt: s.createdAt,
        });
      });
    }
    const q = query.trim();
    const hits = pool
      .map((m) => scoreMemory(m, q, this.state.affect.valence, now))
      .filter((h) => (q.length === 0 ? true : h.relevance > 0.08))
      .sort((a, b) => b.totalScore - a.totalScore)
      .slice(0, limit);
    return { hits, excludedSecretsCount: includeSecrets ? 0 : this.secrets.length };
  }

  getSecrets(pin: string): { ok: boolean; secrets: SecretDto[]; error?: string } {
    if (pin !== this.pin) return { ok: false, secrets: [], error: '口令不太对哦，再试一次吧' };
    return { ok: true, secrets: [...this.secrets] };
  }

  saveSecret(content: string, pin: string): { ok: boolean; secret?: SecretDto; reply?: string; secretCount?: number; error?: string } {
    if (pin !== this.pin) return { ok: false, error: '口令不太对哦' };
    const reply = '嘘——我用小丝带把这句悄悄话系好藏进树洞最深处啦，只有我们两个人知道。';
    const secret: SecretDto = { id: uid('sec'), content: content.trim(), reply, createdAt: Date.now() };
    this.secrets = [secret, ...this.secrets];
    this.state.secretCount = this.secrets.length;
    this.persist();
    dispatchEvent({ type: 'snapshot', data: this.getSnapshot() });
    return { ok: true, secret, reply, secretCount: this.secrets.length };
  }

  updateSecretPin(oldPin: string, newPin: string): { ok: boolean; error?: string } {
    if (this.state.hasCustomPin && oldPin !== this.pin) return { ok: false, error: '原口令不正确' };
    if (!/^\d{4}$/.test(newPin)) return { ok: false, error: '口令需要是 4 位数字哦' };
    this.pin = newPin;
    this.state.hasCustomPin = true;
    this.persist();
    dispatchEvent({ type: 'snapshot', data: this.getSnapshot() });
    return { ok: true };
  }

  private runProactiveEval(sim: SimulationRequest): ProactiveEvalDto {
    const now = Date.now();
    const activeLoop = this.state.openLoops.find((l) => l.status === 'active');
    const urgency = activeLoop ? activeLoop.urgency : 0.48;
    const isXhs = sim.simulatedApp === 'com.xingin.xhs';
    const isLate = typeof sim.overrideHour === 'number' && (sim.overrideHour >= 0 && sim.overrideHour < 5);
    const contextFit = isXhs ? 0.92 : isLate ? 0.88 : 0.72;
    const emotionalNeed = isLate ? 0.86 : 0.7;
    const streakPenalty = Math.min(0.95, 0.1 + this.state.proactiveStatus.ignoredStreak * 0.28);
    const score = round3(0.4 * urgency + 0.3 * contextFit + 0.2 * emotionalNeed - 0.35 * streakPenalty);
    const threshold = this.state.settings.proactiveThreshold;
    const triggered = score >= threshold;
    const appLabel = sim.simulatedApp ? APP_LABELS[sim.simulatedApp] ?? sim.simulatedApp : isLate ? '深夜时段 00:35' : '即时心跳';
    const generatedText = isXhs
      ? `抓到你刷了 ${sim.simulatedAppMinutes ?? 22} 分钟小红书啦～要不要先放一放，聊聊${activeLoop ? `「${activeLoop.content.slice(0, 12)}…」` : '今晚想吃什么'}？`
      : isLate
        ? '已经 00:35 啦，夜猫子快放下手机！明天还有事要忙呢，我开星空夜灯哄你睡好不好？'
        : `偷偷来敲敲门～想到你之前说的${activeLoop ? `「${activeLoop.content.slice(0, 14)}」` : '小事'}，现在进展怎么样呀？`;

    const ev: ProactiveEvalDto = {
      id: uid('pe'),
      timestamp: now,
      triggered,
      deliveryMode: triggered ? (score > 0.72 ? 'NOTIF_CARD' : 'BUBBLE_SOFT') : 'SUPPRESSED',
      score,
      threshold,
      reason: triggered
        ? `效用分 ${score.toFixed(2)} ≥ 阈值 ${threshold.toFixed(2)}，触发 ${score > 0.72 ? 'NOTIF_CARD' : 'BUBBLE_SOFT'}。`
        : `效用分 ${score.toFixed(2)} < 阈值 ${threshold.toFixed(2)}（退避惩罚 streak=${this.state.proactiveStatus.ignoredStreak}），主动克制不打扰。`,
      targetLoopId: activeLoop?.id ?? null,
      targetLoopSummary: activeLoop?.content ?? null,
      simulatedContext: sim.label ?? appLabel,
      generatedText: triggered ? generatedText : null,
      factors: [
        { name: 'Urgency', weight: 0.4, rawValue: round3(urgency), contribution: round3(0.4 * urgency), note: activeLoop ? '挂起 Open Loop 紧迫度' : '日常关怀基线' },
        { name: 'ContextFit', weight: 0.3, rawValue: round3(contextFit), contribution: round3(0.3 * contextFit), note: appLabel },
        { name: 'EmotionalNeed', weight: 0.2, rawValue: round3(emotionalNeed), contribution: round3(0.2 * emotionalNeed), note: isLate ? '深夜陪伴需求上升' : '互动间隔评估' },
        { name: 'InterruptionCost', weight: -0.35, rawValue: round3(streakPenalty), contribution: round3(-0.35 * streakPenalty), note: `ignored_streak=${this.state.proactiveStatus.ignoredStreak}` },
      ],
    };
    this.state.proactiveStatus = {
      ...this.state.proactiveStatus,
      lastTriggeredAt: triggered ? now : this.state.proactiveStatus.lastTriggeredAt,
      lastForegroundLabel: appLabel,
      recentEvals: [ev, ...this.state.proactiveStatus.recentEvals].slice(0, 16),
    };
    const trace: TraceDto = {
      id: uid('tr'),
      kind: 'proactive',
      source: 'proactive',
      userInput: `[HEARTBEAT] ${ev.simulatedContext ?? 'eval'}`,
      assistantOutput: triggered ? generatedText : `[SUPPRESSED] ${ev.reason}`,
      provider: 'demo',
      model: 'proactive-utility-v1',
      startedAt: now,
      durationMs: 38,
      promptTokens: 0,
      completionTokens: 0,
      spans: [
        { name: 'Context Signal Read', kind: 'perception', startOffsetMs: 0, durationMs: 11, status: 'ok', detail: appLabel },
        { name: 'Utility & Restraint Gate', kind: 'proactive', startOffsetMs: 11, durationMs: 27, status: triggered ? 'ok' : 'skipped', detail: `score=${score} · ${ev.deliveryMode}` },
      ],
      retrievedMemories: [],
      toolCalls: [],
      proactiveEval: ev,
      promptSections: [],
      promptSnapshot: '',
    };
    this.state.traces = [trace, ...this.state.traces].slice(0, 30);
    dispatchEvent({ type: 'trace_updated', trace });

    if (triggered) {
      const msg: MessageDto = {
        id: uid('msg'),
        role: 'assistant',
        content: generatedText,
        source: 'proactive',
        mood: isLate ? 'sleepy' : 'shy',
        traceId: trace.id,
        badges: [],
        quickReplies: ['这就去休息', '稍微聊聊吧'],
        createdAt: now,
      };
      this.state.messages = [...this.state.messages, msg];
      dispatchEvent({ type: 'message_added', message: msg });
      dispatchEvent({ type: 'proactive_fired', eval: ev, message: msg, traceId: trace.id, proactiveStatus: this.state.proactiveStatus });
    } else {
      dispatchEvent({ type: 'snapshot', snapshot: this.getSnapshot() });
    }
    return ev;
  }

  evaluateProactive(sim: SimulationRequest): { ok: boolean; scheduled: boolean; eval?: ProactiveEvalDto } {
    if (sim.delaySeconds && sim.delaySeconds > 0) {
      const fireAt = Date.now() + sim.delaySeconds * 1000;
      dispatchEvent({ type: 'proactive_scheduled', delaySeconds: sim.delaySeconds, fireAt, label: sim.label ?? '桌宠主动提醒' });
      const handle = window.setTimeout(() => {
        this.runProactiveEval({ ...sim, delaySeconds: 0 });
      }, sim.delaySeconds * 1000);
      this.scheduledHandles.push(handle);
      return { ok: true, scheduled: true };
    }
    const ev = this.runProactiveEval(sim);
    return { ok: true, scheduled: false, eval: ev };
  }

  dismissProactive(ignored: boolean): { ok: boolean; proactiveStatus: ProactiveStatusDto } {
    const streak = ignored ? this.state.proactiveStatus.ignoredStreak + 1 : 0;
    const base = this.state.settings.proactiveCooldownMin;
    const eff = Math.min(360, Math.round(base * Math.pow(1.8, streak)));
    this.state.proactiveStatus = {
      ...this.state.proactiveStatus,
      ignoredStreak: streak,
      effectiveCooldownMin: eff,
    };
    dispatchEvent({ type: 'snapshot', snapshot: this.getSnapshot() });
    return { ok: true, proactiveStatus: this.state.proactiveStatus };
  }

  resetIgnoredStreak(): { ok: boolean; proactiveStatus: ProactiveStatusDto } {
    this.state.proactiveStatus = {
      ...this.state.proactiveStatus,
      ignoredStreak: 0,
      effectiveCooldownMin: this.state.settings.proactiveCooldownMin,
    };
    dispatchEvent({ type: 'snapshot', snapshot: this.getSnapshot() });
    return { ok: true, proactiveStatus: this.state.proactiveStatus };
  }

  updateSettings(patch: Partial<SettingsDto>): { ok: boolean; settings: SettingsDto } {
    const rawKey = typeof patch.apiKey === 'string' ? patch.apiKey.trim() : this.state.settings.apiKey;
    const effectiveKey = rawKey || (patch.hasApiKey ? this.state.settings.apiKey : '');
    const next: SettingsDto = {
      ...this.state.settings,
      ...patch,
      apiKey: effectiveKey,
      hasApiKey: getEffectiveWebApiKey({ ...this.state.settings, ...patch, apiKey: effectiveKey }).length > 0,
    };
    this.state.settings = next;
    savePersistedWebSettings(next);
    this.state.proactiveStatus = {
      ...this.state.proactiveStatus,
      threshold: next.proactiveThreshold,
      effectiveCooldownMin: Math.min(360, Math.round(next.proactiveCooldownMin * Math.pow(1.8, this.state.proactiveStatus.ignoredStreak))),
    };
    dispatchEvent({ type: 'snapshot', snapshot: this.getSnapshot() });
    return { ok: true, settings: next };
  }

  testConnection(): { ok: boolean } {
    if (getEffectiveWebApiKey(this.state.settings).length > 0) {
      void pingDeepSeekWeb(this.state.settings).then((res) => {
        dispatchEvent({
          type: 'connection_test',
          ok: res.ok,
          latencyMs: res.latencyMs,
          message: res.message,
          model: res.model,
        });
      });
      return { ok: true };
    }
    window.setTimeout(() => {
      dispatchEvent({
        type: 'connection_test',
        ok: true,
        latencyMs: 12,
        message: '未配置云端 API Key · 当前运行于端侧本地认知引擎',
      });
    }, 240);
    return { ok: true };
  }

  toggleOverlay(enable: boolean): { ok: boolean; running: boolean; needsPermission: boolean } {
    const next: OverlayStateDto = { running: enable, mode: enable ? 'active' : 'hidden' };
    this.state.overlayState = next;
    dispatchEvent({ type: 'overlay_updated', overlayState: next, running: enable });
    dispatchEvent({
      type: 'toast',
      message: enable ? '已开启桌面伴侣状态（Android 端将弹出系统级悬浮窗）' : '已收起桌面悬浮窗',
      tone: 'info',
    });
    return { ok: true, running: enable, needsPermission: false };
  }

  refreshPermissions(): PermissionsDto {
    return { ...this.state.permissions };
  }

  exportTraces(): string {
    return JSON.stringify({ exportedAt: new Date().toISOString(), traces: this.state.traces }, null, 2);
  }
}

let mockInstance: MockMochiBackend | null = null;
function getMock(): MockMochiBackend {
  if (!mockInstance) mockInstance = new MockMochiBackend();
  return mockInstance;
}

// ---------------------------------------------------------------------------
// Public Typed Bridge API
// ---------------------------------------------------------------------------

export const bridge = {
  isNative(): boolean {
    return hasNativeBridge();
  },

  getBootstrapState(): AppSnapshotDto {
    if (hasNativeBridge()) {
      const parsed = safeParse<AppSnapshotDto | null>(window.MochiNative!.getBootstrapState(), null);
      if (parsed) return parsed;
    }
    return getMock().getSnapshot();
  },

  sendMessage(text: string, source: SurfaceSource = 'room'): { traceId: string } {
    if (hasNativeBridge()) {
      const fastIntent = parseFastEmbodiedIntent(text);
      if (fastIntent?.anchorId) {
        dispatchEvent({
          type: 'embodied_action',
          anchorId: fastIntent.anchorId,
          wearHeadset: fastIntent.wearHeadset,
          expression: fastIntent.expression,
          activitySubtitle: fastIntent.activitySubtitle,
          thought: fastIntent.thought,
        });
      }
      return safeParse(window.MochiNative!.sendMessage(text, source), { traceId: '' });
    }
    return getMock().sendMessage(text, source);
  },

  sendPhotoMessage(caption: string, imageUrl: string, visualSummary: string, source: SurfaceSource = 'room'): { traceId: string } {
    if (hasNativeBridge() && typeof window.MochiNative!.sendPhotoMessage === 'function') {
      return safeParse(window.MochiNative!.sendPhotoMessage(caption, imageUrl, visualSummary, source), { traceId: '' });
    }
    return getMock().sendPhotoMessage(caption, imageUrl, visualSummary, source);
  },

  interact(action: InteractAction): { ok: boolean; traceId?: string } {
    if (hasNativeBridge()) {
      return safeParse(window.MochiNative!.interact(JSON.stringify(action)), { ok: false });
    }
    return getMock().interact(action);
  },

  savePersona(persona: PersonaDto): { ok: boolean } {
    if (hasNativeBridge()) {
      return safeParse(window.MochiNative!.savePersona(JSON.stringify(persona)), { ok: false });
    }
    return getMock().savePersona(persona);
  },

  saveSecret(content: string, pin: string): { ok: boolean; secret?: SecretDto; reply?: string; secretCount?: number; error?: string } {
    if (hasNativeBridge()) {
      return safeParse(window.MochiNative!.saveSecret(content, pin), { ok: false, error: '保存失败' });
    }
    return getMock().saveSecret(content, pin);
  },

  getSecrets(pin: string): { ok: boolean; secrets: SecretDto[]; error?: string } {
    if (hasNativeBridge()) {
      return safeParse(window.MochiNative!.getSecrets(pin), { ok: false, secrets: [], error: '验证失败' });
    }
    return getMock().getSecrets(pin);
  },

  updateSecretPin(oldPin: string, newPin: string): { ok: boolean; error?: string } {
    if (hasNativeBridge()) {
      return safeParse(window.MochiNative!.updateSecretPin(oldPin, newPin), { ok: false, error: '修改失败' });
    }
    return getMock().updateSecretPin(oldPin, newPin);
  },

  queryMemories(query: string, includeSecrets = false, limit = 15): { hits: MemoryHitDto[]; excludedSecretsCount: number } {
    if (hasNativeBridge()) {
      return safeParse(window.MochiNative!.queryMemories(query, includeSecrets, limit), { hits: [], excludedSecretsCount: 0 });
    }
    return getMock().queryMemories(query, includeSecrets, limit);
  },

  evaluateProactive(sim: SimulationRequest = {}): { ok: boolean; scheduled: boolean; eval?: ProactiveEvalDto; proactiveStatus?: ProactiveStatusDto } {
    if (hasNativeBridge()) {
      return safeParse(window.MochiNative!.evaluateProactive(JSON.stringify(sim)), { ok: false, scheduled: false });
    }
    return getMock().evaluateProactive(sim);
  },

  dismissProactive(ignored: boolean): { ok: boolean; proactiveStatus?: ProactiveStatusDto } {
    if (hasNativeBridge()) {
      return safeParse(window.MochiNative!.dismissProactive(ignored), { ok: false });
    }
    return getMock().dismissProactive(ignored);
  },

  resetIgnoredStreak(): { ok: boolean; proactiveStatus?: ProactiveStatusDto } {
    if (hasNativeBridge()) {
      return safeParse(window.MochiNative!.resetIgnoredStreak(), { ok: false });
    }
    return getMock().resetIgnoredStreak();
  },

  updateSettings(settings: SettingsDto): { ok: boolean; settings?: SettingsDto } {
    if (hasNativeBridge()) {
      return safeParse(window.MochiNative!.updateSettings(JSON.stringify(settings)), { ok: false });
    }
    return getMock().updateSettings(settings);
  },

  testConnection(): { ok: boolean } {
    if (hasNativeBridge()) {
      return safeParse(window.MochiNative!.testConnection(), { ok: false });
    }
    return getMock().testConnection();
  },

  toggleOverlay(enable: boolean): { ok: boolean; running: boolean; needsPermission: boolean } {
    if (hasNativeBridge()) {
      return safeParse(window.MochiNative!.toggleOverlay(enable), { ok: false, running: false, needsPermission: false });
    }
    return getMock().toggleOverlay(enable);
  },

  requestOverlayPermission(): { ok: boolean } {
    if (hasNativeBridge()) {
      return safeParse(window.MochiNative!.requestOverlayPermission(), { ok: false });
    }
    dispatchEvent({ type: 'toast', message: '请在 Android 真机中授予“显示在其他应用上层”权限', tone: 'info' });
    return { ok: true };
  },

  requestUsageStatsPermission(): { ok: boolean } {
    if (hasNativeBridge()) {
      return safeParse(window.MochiNative!.requestUsageStatsPermission(), { ok: false });
    }
    dispatchEvent({ type: 'toast', message: '请在 Android 真机中授予“使用情况访问权限”', tone: 'info' });
    return { ok: true };
  },

  requestNotificationPermission(): { ok: boolean } {
    if (hasNativeBridge()) {
      return safeParse(window.MochiNative!.requestNotificationPermission(), { ok: false });
    }
    dispatchEvent({ type: 'toast', message: '预览模式已默认模拟通知权限', tone: 'info' });
    return { ok: true };
  },

  refreshPermissions(): PermissionsDto {
    if (hasNativeBridge()) {
      return safeParse(window.MochiNative!.refreshPermissions(), { overlay: false, notification: true, usageStats: false });
    }
    return getMock().refreshPermissions();
  },

  resetDemoData(): { ok: boolean } {
    if (hasNativeBridge()) {
      return safeParse(window.MochiNative!.resetDemoData(), { ok: false });
    }
    getMock().resetToFirstMeet(true);
    return { ok: true };
  },

  completeOnboarding(payload: OnboardingPayload): { ok: boolean; snapshot?: AppSnapshotDto } {
    if (hasNativeBridge() && typeof window.MochiNative!.completeOnboarding === 'function') {
      return safeParse(window.MochiNative!.completeOnboarding(JSON.stringify(payload)), { ok: false });
    }
    const snapshot = getMock().completeOnboarding(payload);
    return { ok: true, snapshot };
  },

  loadDemoArchive(): { ok: boolean } {
    if (hasNativeBridge() && typeof window.MochiNative!.loadDemoArchive === 'function') {
      return safeParse(window.MochiNative!.loadDemoArchive(), { ok: false });
    }
    getMock().loadDemoArchive(true);
    return { ok: true };
  },

  exportTraces(): string {
    if (hasNativeBridge()) {
      return window.MochiNative!.exportTraces();
    }
    return getMock().exportTraces();
  },

  copyToClipboard(text: string): void {
    if (hasNativeBridge()) {
      window.MochiNative!.copyToClipboard(text);
      return;
    }
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      navigator.clipboard.writeText(text).catch(() => {});
    }
  },

  minimizeToHome(): void {
    if (hasNativeBridge()) {
      window.MochiNative!.minimizeToHome();
      return;
    }
    dispatchEvent({ type: 'toast', message: '预览模式：真机上将自动退回手机桌面展示悬浮桌宠', tone: 'info' });
  },

  isNativeVoiceAvailable(): boolean {
    if (hasNativeBridge() && typeof window.MochiNative!.isVoiceRecognitionAvailable === 'function') {
      try {
        return Boolean(window.MochiNative!.isVoiceRecognitionAvailable());
      } catch {
        return false;
      }
    }
    return false;
  },

  startNativeVoiceListening(): void {
    if (hasNativeBridge() && typeof window.MochiNative!.startVoiceListening === 'function') {
      try {
        window.MochiNative!.startVoiceListening();
      } catch {
        // ignore
      }
    }
  },

  stopNativeVoiceListening(): void {
    if (hasNativeBridge() && typeof window.MochiNative!.stopVoiceListening === 'function') {
      try {
        window.MochiNative!.stopVoiceListening();
      } catch {
        // ignore
      }
    }
  },

  speakNativeTts(text: string, pitch = 1.1, rate = 0.98): boolean {
    if (hasNativeBridge() && typeof window.MochiNative!.speakTts === 'function') {
      try {
        const res = safeParse(window.MochiNative!.speakTts(text, pitch, rate), { ok: false });
        return Boolean(res.ok);
      } catch {
        return false;
      }
    }
    return false;
  },

  stopNativeTts(): void {
    if (hasNativeBridge() && typeof window.MochiNative!.stopTts === 'function') {
      try {
        window.MochiNative!.stopTts();
      } catch {
        // ignore
      }
    }
  },

  hapticTick(kind: 'soft' | 'unlock' = 'soft'): void {
    if (hasNativeBridge() && typeof window.MochiNative!.vibrateTick === 'function') {
      try {
        window.MochiNative!.vibrateTick(kind);
      } catch {
        // ignore
      }
    }
  },
};
