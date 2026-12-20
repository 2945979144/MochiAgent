import type { Mood, OutfitId, SurfaceSource } from './types';

export function mediaUrl(filename: string): string {
  const clean = filename.replace(/^\.?\/?media\//, '');
  return `./media/${clean}`;
}

const OUTFIT_MOOD_ASSETS_READY = true;

export function getMochiSprite(mood: Mood, outfit: OutfitId): string {
  const spriteMood: Mood =
    mood === 'angry' ? 'sassy' : mood === 'crying' ? 'shy' : mood;
  const validMoods: Mood[] = ['happy', 'shy', 'thinking', 'sassy', 'sleepy'];
  if (outfit === 'berry_pink') {
    if (OUTFIT_MOOD_ASSETS_READY && validMoods.includes(spriteMood)) {
      return mediaUrl(`mochi_berry_${spriteMood}.png`);
    }
    return mediaUrl('mochi_outfit_berry.png');
  }
  if (outfit === 'lavender_night') {
    if (OUTFIT_MOOD_ASSETS_READY && validMoods.includes(spriteMood)) {
      return mediaUrl(`mochi_lavender_${spriteMood}.png`);
    }
    return mediaUrl('mochi_outfit_lavender.png');
  }
  if (validMoods.includes(spriteMood)) {
    return mediaUrl(`mochi_${spriteMood}.png`);
  }
  return mediaUrl('mochi_idle.png');
}

export function getOutfitAura(outfit: OutfitId): {
  label: string;
  dot: string;
  pill: string;
  glow: string;
} {
  switch (outfit) {
    case 'berry_pink':
      return {
        label: '草莓兔耳',
        dot: 'bg-pink-400',
        pill: 'bg-pink-500/20 text-pink-100 border-pink-300/40',
        glow: 'radial-gradient(circle, rgba(244,114,182,0.28) 0%, rgba(244,114,182,0) 70%)',
      };
    case 'lavender_night':
      return {
        label: '星夜睡衣',
        dot: 'bg-violet-300',
        pill: 'bg-violet-500/20 text-violet-100 border-violet-300/40',
        glow: 'radial-gradient(circle, rgba(167,139,250,0.28) 0%, rgba(167,139,250,0) 70%)',
      };
    default:
      return {
        label: '奶油熊耳',
        dot: 'bg-amber-300',
        pill: 'bg-amber-400/20 text-amber-100 border-amber-200/35',
        glow: 'radial-gradient(circle, rgba(251,191,36,0.22) 0%, rgba(251,191,36,0) 70%)',
      };
  }
}

export function getMoodMeta(mood: Mood): {
  label: string;
  emoji: string;
  badgeClass: string;
  color: string;
} {
  switch (mood) {
    case 'happy':
      return {
        label: '超开心',
        emoji: '✨',
        badgeClass: 'bg-amber-100 text-amber-800 border-amber-200/80',
        color: '#F59E0B',
      };
    case 'shy':
      return {
        label: '有点害羞',
        emoji: '🌸',
        badgeClass: 'bg-rose-100 text-rose-700 border-rose-200/80',
        color: '#FB7185',
      };
    case 'thinking':
      return {
        label: '认真思考',
        emoji: '💭',
        badgeClass: 'bg-sky-100 text-sky-800 border-sky-200/80',
        color: '#38BDF8',
      };
    case 'sassy':
      return {
        label: '鼓脸傲娇',
        emoji: '😤',
        badgeClass: 'bg-fuchsia-100 text-fuchsia-800 border-fuchsia-200/80',
        color: '#E879F9',
      };
    case 'sleepy':
      return {
        label: '软绵犯困',
        emoji: '🌙',
        badgeClass: 'bg-indigo-100 text-indigo-800 border-indigo-200/80',
        color: '#818CF8',
      };
    case 'angry':
      return {
        label: '鼓腮生气',
        emoji: '💢',
        badgeClass: 'bg-rose-100 text-rose-800 border-rose-200/80',
        color: '#F43F5E',
      };
    case 'crying':
      return {
        label: '委屈掉泪',
        emoji: '💧',
        badgeClass: 'bg-sky-100 text-sky-800 border-sky-200/80',
        color: '#38BDF8',
      };
    default:
      return {
        label: '安心放松',
        emoji: '☁️',
        badgeClass: 'bg-orange-100/80 text-cocoa-700 border-orange-200/80',
        color: '#FDBA74',
      };
  }
}

export function getAffinityTier(affinity: number): {
  level: string;
  title: string;
  full: string;
  stage: number;
} {
  if (affinity >= 85) return { level: '第五阶段', title: '朝夕相伴', full: '朝夕相伴', stage: 5 };
  if (affinity >= 65) return { level: '第四阶段', title: '默契挚友', full: '默契挚友', stage: 4 };
  if (affinity >= 45) return { level: '第三阶段', title: '贴心知己', full: '贴心知己', stage: 3 };
  if (affinity >= 25) return { level: '第二阶段', title: '渐渐熟络', full: '渐渐熟络', stage: 2 };
  return { level: '第一阶段', title: '初次相遇', full: '初次相遇', stage: 1 };
}

export function toHomeBubbleSnippet(raw: string): string {
  const cleaned = raw
    .replace(/[*_`~#]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return '';
  const chars = Array.from(cleaned);
  if (chars.length <= 20) return cleaned;

  // Prefer ending naturally at the first short clause/sentence boundary if <= 20 chars
  const clauseMatch = cleaned.match(/^[^。！？!?～~\n]+[。！？!?～~]?/);
  if (clauseMatch) {
    const firstSentence = clauseMatch[0].trim();
    if (Array.from(firstSentence).length <= 20) {
      return firstSentence;
    }
    const commaParts = firstSentence.split(/[，,、；;]/);
    if (commaParts[0]) {
      const sub = commaParts[0].trim();
      const subLen = Array.from(sub).length;
      if (subLen >= 5 && subLen <= 19) {
        return `${sub}～`;
      }
    }
  }
  return `${chars.slice(0, 19).join('')}…`;
}

export type DayPeriod = 'morning' | 'afternoon' | 'evening' | 'night';

export function getDayPeriodByHour(hour = new Date().getHours()): {
  period: DayPeriod;
  label: string;
  defaultTheme: 'sunset' | 'sakura' | 'starry' | 'rainy';
  statusPill: string;
  ambientOverlay: string;
} {
  if (hour >= 6 && hour < 11) {
    return {
      period: 'morning',
      label: '清透晨光',
      defaultTheme: 'sakura',
      statusPill: '晒着晨光伸懒腰',
      ambientOverlay:
        'linear-gradient(135deg, rgba(255, 248, 236, 0.24) 0%, rgba(196, 232, 255, 0.12) 48%, rgba(255, 255, 255, 0) 80%)',
    };
  }
  if (hour >= 11 && hour < 16) {
    return {
      period: 'afternoon',
      label: '午后暖阳',
      defaultTheme: 'sunset',
      statusPill: '窝在暖阳里发呆',
      ambientOverlay:
        'linear-gradient(135deg, rgba(255, 238, 186, 0.26) 0%, rgba(255, 210, 142, 0.12) 52%, rgba(255, 255, 255, 0) 82%)',
    };
  }
  if (hour >= 16 && hour < 20) {
    return {
      period: 'evening',
      label: '橘粉晚霞',
      defaultTheme: 'sunset',
      statusPill: '窗边看橘色晚霞',
      ambientOverlay:
        'linear-gradient(135deg, rgba(255, 194, 132, 0.24) 0%, rgba(251, 136, 102, 0.12) 50%, rgba(255, 255, 255, 0) 82%)',
    };
  }
  return {
    period: 'night',
    label: '台灯星空',
    defaultTheme: 'starry',
    statusPill: '守着小台灯等你',
    ambientOverlay:
      'radial-gradient(circle at 24% 62%, rgba(255, 206, 122, 0.22) 0%, rgba(26, 28, 58, 0.26) 62%, rgba(16, 18, 40, 0.36) 100%)',
  };
}

export function getDefaultThemeByHour(hour = new Date().getHours()): {
  theme: 'sunset' | 'sakura' | 'starry' | 'rainy';
  statusPill: string;
} {
  const info = getDayPeriodByHour(hour);
  return { theme: info.defaultTheme, statusPill: info.statusPill };
}

/**
 * Splits an assistant message into 1–3 natural short chat bubbles (each <= 30 chars).
 */
export function splitIntoChatBubbles(raw: string): string[] {
  const cleaned = raw.replace(/\r\n/g, '\n').trim();
  if (!cleaned) return [];

  // Split along sentence-ending punctuation while keeping punctuation attached
  const sentenceTokens =
    cleaned
      .match(/[^。！？!?～~\n]+[。！？!?～~]*/g)
      ?.map((s) => s.trim())
      .filter(Boolean) ?? [cleaned];

  // Break any >30-char sentence along commas/pauses into <=30-char pieces
  const atomicPieces: string[] = [];
  for (const sent of sentenceTokens) {
    if (Array.from(sent).length <= 30) {
      atomicPieces.push(sent);
      continue;
    }
    const subClauses = sent
      .match(/[^，,、；;——]+[，,、；;——]*/g)
      ?.map((c) => c.trim())
      .filter(Boolean) ?? [sent];

    let buf = '';
    for (const clause of subClauses) {
      const candidate = buf ? `${buf}${clause}` : clause;
      if (Array.from(candidate).length <= 28) {
        buf = candidate;
      } else {
        if (buf) atomicPieces.push(buf.replace(/[，,、；;]$/, ''));
        const chars = Array.from(clause);
        if (chars.length <= 30) {
          buf = clause;
        } else {
          for (let i = 0; i < chars.length; i += 28) {
            atomicPieces.push(chars.slice(i, i + 28).join(''));
          }
          buf = '';
        }
      }
    }
    if (buf) atomicPieces.push(buf.replace(/[，,、；;]$/, ''));
  }

  if (atomicPieces.length <= 1) {
    return atomicPieces;
  }

  // Pack into at most 3 bubbles, each <= 30 chars
  const bubbles: string[] = [];
  for (const piece of atomicPieces) {
    if (bubbles.length === 0) {
      bubbles.push(piece);
      continue;
    }
    const last = bubbles[bubbles.length - 1];
    const combinedLen = Array.from(last).length + Array.from(piece).length;
    // Merge very tiny fragments (<10 chars) if total <= 26 and we already have >=2 bubbles ahead
    if (Array.from(last).length < 9 && combinedLen <= 24 && atomicPieces.length > 2) {
      bubbles[bubbles.length - 1] = `${last}${piece}`;
    } else if (bubbles.length < 3) {
      bubbles.push(piece);
    } else {
      // Already at 3 bubbles: append to 3rd bubble capped cleanly at 30 chars
      const merged = `${bubbles[2]}${piece}`;
      const mChars = Array.from(merged);
      bubbles[2] = mChars.length <= 30 ? merged : `${mChars.slice(0, 29).join('')}…`;
    }
  }

  return bubbles.map((b) => {
    const chars = Array.from(b);
    return chars.length <= 30 ? b : `${chars.slice(0, 29).join('')}…`;
  });
}

/**
 * Ensures 2-3 colloquial quick replies, each strictly <= 8 chars and never truncated.
 */
export function deriveShortQuickReplies(lastAssistantText: string, provided: string[] = []): string[] {
  const validProvided = provided
    .map((s) => s.trim())
    .filter((s) => s.length >= 2 && Array.from(s).length <= 8 && !/[A-Za-z_]/.test(s));

  if (validProvided.length >= 2) {
    return validProvided.slice(0, 3);
  }

  const t = lastAssistantText || '';
  if (/累|辛苦|歇|抱|睡|困/.test(t)) {
    return ['抱抱我', '陪我待会儿', '有你真好'];
  }
  if (/傻|笨|哼|计较|嘴硬/.test(t)) {
    return ['才没有呢', '请你吃松饼', '摸摸头'];
  }
  if (/吃|松饼|奶昔|曲奇|拿铁|咖啡|奶茶|舒芙蕾/.test(t)) {
    return ['分你一口', '你也太懂我', '下次一起吃'];
  }
  if (/雨|灯|看剧|专注|计时/.test(t)) {
    return ['好治愈呀', '你在旁边陪我', '摸摸头'];
  }
  return ['抱抱', '你在干嘛呀', '摸摸头'];
}

function stripScrapbookEmojis(s: string): string {
  return s
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Rewrites core memory triples into Mochi's warm first-person sentences (zero '标签：值' database style, zero system emojis).
 */
export function toFirstPersonCoreTriple(label: string, value: string): string {
  const cleanVal = stripScrapbookEmojis(value).replace(/。$/, '');
  const cleanLabel = stripScrapbookEmojis(label);

  if (cleanLabel.includes('禁忌') || cleanLabel.includes('过敏') || cleanVal.includes('过敏')) {
    return `我替你牢牢盯着忌口呢：${cleanVal}`;
  }
  if (/冰美式/.test(cleanVal)) {
    return '你早上总是离不开一杯冰美式提神';
  }
  if (/燕麦拿铁/.test(cleanVal)) {
    return '你现在改喝更温柔的无糖燕麦拿铁啦';
  }
  if (/雨夜/.test(cleanVal) && /台灯|白噪音/.test(cleanVal)) {
    return '你偏爱雨夜的暖黄台灯和轻柔白噪音';
  }
  if (cleanLabel.includes('最近状态')) {
    return `记得你${cleanVal.replace(/^最近/, '最近')}`;
  }
  if (/^(平时|每天|总是|习惯|喜欢|偏爱)/.test(cleanVal)) {
    return `你${cleanVal}`;
  }
  return `我一直记着你${cleanVal}`;
}

/**
 * Rewrites raw memory facts into Mochi's warm first-person journal voice (zero discordant system emojis).
 */
export function toFirstPersonMemoryText(
  content: string,
  supersedesContent?: string | null,
  userNickname?: string,
): string {
  const clean = stripScrapbookEmojis(content).replace(/。$/, '');
  const oldClean = stripScrapbookEmojis(supersedesContent ?? '').replace(/。$/, '');

  if (oldClean) {
    const oldPhrase = oldClean
      .replace(/^阿眠|^用户/, '')
      .replace(/^平时|^以前|^点奶茶通常要/, (m) => (m.includes('奶茶') ? '喝奶茶总要' : ''));
    const newPhrase = clean
      .replace(/^阿眠|^用户/, '')
      .replace(/^已|^现在/, '');
    return `你以前${oldPhrase}，现在${newPhrase}啦，我帮你盯着呢`;
  }

  // Already in warm first-person / second-person narrative
  if (/^我们相遇的那天|^你说过|^你喜欢|^我记得|^你送了|^那天/.test(clean)) {
    return clean;
  }

  let body = clean;
  if (userNickname && body.startsWith(userNickname)) {
    body = body.slice(userNickname.length).trim();
  }
  body = body.replace(/^阿眠|^用户提到：|^用户/, '').trim();

  if (/冰美式/.test(body)) {
    return '你说过早上不来一杯冰美式就醒不过来';
  }
  if (/无糖燕麦拿铁/.test(body)) {
    return '你现在改喝无糖燕麦拿铁啦，少喝苦美式对胃更温柔';
  }
  if (/写代码/.test(body) && /雨/.test(body)) {
    return '你喜欢在下雨天开着暖黄台灯，听着轻音乐忙手头的事';
  }
  if (/复古掌机/.test(body)) {
    return '那天你送了我一台粉桃色复古掌机，我每天都擦得干干净净摆在小屋里';
  }
  if (/日剧|老歌/.test(body)) {
    return '那天晚上我们边听雨边看日剧，一直聊到深夜都舍不得道晚安';
  }
  if (/^(喜欢|偏爱|习惯|最爱|讨厌|害怕)/.test(body)) {
    return `我记得你${body}`;
  }
  return `你说过，${body}`;
}

export function toFirstPersonLoopText(content: string, category: string): string {
  const clean = stripScrapbookEmojis(content).replace(/。$/, '');
  if (/^我记着|^一直惦记/.test(clean)) return clean;
  if (category === 'promise') {
    return `我一直记着我们的约定：${clean}`;
  }
  if (category === 'vent') {
    const ventBody = clean.replace(/^吐槽/, '');
    return `那天听你说「${ventBody}」，希望今天能顺心一点`;
  }
  return `我还在惦记着你说的：${clean}`;
}

export function getTimeGreeting(): string {
  const hour = new Date().getHours();
  if (hour >= 5 && hour < 9) return '早安';
  if (hour >= 9 && hour < 12) return '上午好';
  if (hour >= 12 && hour < 14) return '午安';
  if (hour >= 14 && hour < 18) return '下午好';
  if (hour >= 18 && hour < 20) return '傍晚好';
  if (hour >= 20 && hour < 23) return '晚上好';
  return '夜深了';
}

export function formatDuration(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return h > 0 ? `${pad(h)}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

export function formatTime(ts: number): string {
  if (!ts) return '';
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export function formatRelativeTime(ts: number): string {
  if (!ts) return '';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 45) return '刚刚';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}分钟前`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}小时前`;
  const days = Math.floor(diffSec / 86400);
  if (days < 7) return `${days}天前`;
  const d = new Date(ts);
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

export function getSourceMeta(source: SurfaceSource | string): {
  label: string;
  chipClass: string;
  shortLabel: string;
} | null {
  switch (source) {
    case 'overlay':
      return {
        label: '来自悬浮桌宠',
        shortLabel: '桌宠',
        chipClass: 'bg-emerald-100/90 text-emerald-800 border-emerald-200',
      };
    case 'proactive':
      return {
        label: '主动关心',
        shortLabel: '主动关心',
        chipClass: 'bg-amber-100/90 text-amber-800 border-amber-200',
      };
    case 'vault':
      return {
        label: '悄悄话',
        shortLabel: '树洞',
        chipClass: 'bg-violet-100/90 text-violet-800 border-violet-200',
      };
    case 'system':
      return {
        label: '系统',
        shortLabel: '系统',
        chipClass: 'bg-stone-100 text-stone-600 border-stone-200',
      };
    default:
      return null;
  }
}

export function getToolEmoji(tool: string): string {
  switch (tool) {
    case 'save_memory':
      return '💾';
    case 'recall_memories':
      return '🔍';
    case 'track_open_loop':
      return '⏰';
    case 'resolve_open_loop':
      return '✅';
    case 'set_mood_and_expression':
      return '🎭';
    case 'perform_room_action':
      return '🐾';
    case 'control_companion_timer':
      return '⏱️';
    case 'change_room_scene':
      return '🌧️';
    case 'write_journal_entry':
      return '📓';
    case 'suggest_quick_replies':
      return '💬';
    default:
      return '⚡';
  }
}

export function getSpanStyle(kind: string): {
  bar: string;
  text: string;
  bg: string;
  label: string;
} {
  switch (kind) {
    case 'perception':
      return { bar: 'bg-sky-400', text: 'text-sky-300', bg: 'bg-sky-500/15', label: 'PERCEPT' };
    case 'retrieval':
      return { bar: 'bg-cyan-400', text: 'text-cyan-300', bg: 'bg-cyan-500/15', label: 'RAG' };
    case 'llm':
      return { bar: 'bg-violet-400', text: 'text-violet-300', bg: 'bg-violet-500/15', label: 'LLM' };
    case 'tool':
      return { bar: 'bg-amber-400', text: 'text-amber-300', bg: 'bg-amber-500/15', label: 'TOOL' };
    case 'affect':
      return { bar: 'bg-rose-400', text: 'text-rose-300', bg: 'bg-rose-500/15', label: 'PAD' };
    case 'consolidation':
      return { bar: 'bg-emerald-400', text: 'text-emerald-300', bg: 'bg-emerald-500/15', label: 'SYS-2' };
    case 'proactive':
      return { bar: 'bg-orange-400', text: 'text-orange-300', bg: 'bg-orange-500/15', label: 'HEARTBEAT' };
    default:
      return { bar: 'bg-slate-400', text: 'text-slate-300', bg: 'bg-slate-500/15', label: 'SPAN' };
  }
}

export function prettyJson(raw: string): string {
  if (!raw) return '{}';
  try {
    return JSON.stringify(JSON.parse(raw), null, 2);
  } catch {
    return raw;
  }
}

export function formatSigned(n: number, digits = 2): string {
  const fixed = n.toFixed(digits);
  return n > 0 ? `+${fixed}` : fixed;
}
