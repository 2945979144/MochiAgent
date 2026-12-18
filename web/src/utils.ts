import type { Mood, OutfitId, SurfaceSource } from './types';

export function mediaUrl(filename: string): string {
  const clean = filename.replace(/^\.?\/?media\//, '');
  return `./media/${clean}`;
}

const OUTFIT_MOOD_ASSETS_READY = false;

export function getMochiSprite(mood: Mood, outfit: OutfitId): string {
  const validMoods: Mood[] = ['happy', 'shy', 'thinking', 'sassy', 'sleepy'];
  if (outfit === 'berry_pink') {
    if (OUTFIT_MOOD_ASSETS_READY && validMoods.includes(mood)) {
      return mediaUrl(`mochi_berry_${mood}.png`);
    }
    return mediaUrl('mochi_outfit_berry.png');
  }
  if (outfit === 'lavender_night') {
    if (OUTFIT_MOOD_ASSETS_READY && validMoods.includes(mood)) {
      return mediaUrl(`mochi_lavender_${mood}.png`);
    }
    return mediaUrl('mochi_outfit_lavender.png');
  }
  if (validMoods.includes(mood)) {
    return mediaUrl(`mochi_${mood}.png`);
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

export function getDefaultThemeByHour(hour = new Date().getHours()): {
  theme: 'sunset' | 'sakura' | 'starry' | 'rainy';
  statusPill: string;
} {
  if (hour >= 6 && hour < 11) {
    return { theme: 'sakura', statusPill: '晒着晨光伸懒腰' };
  }
  if (hour >= 11 && hour < 16) {
    return { theme: 'sunset', statusPill: '窝在暖阳里发呆' };
  }
  if (hour >= 16 && hour < 20) {
    return { theme: 'sunset', statusPill: '窗边等晚霞' };
  }
  return { theme: 'starry', statusPill: '守着小台灯等你' };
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
