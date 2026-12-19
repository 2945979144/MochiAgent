// Commercial Retention & Monetization State (Honey Drops Economy + Mochi Plus + Wardrobe Accessories)
import type { HeadwearId, OutfitId, PropAccessoryId } from './types';

export interface EconomyState {
  honeyDrops: number;
  isPlus: boolean;
  plan: 'free' | 'monthly' | 'annual';
  lastCheckInDate: string; // YYYY-MM-DD
  unlockedOutfits: string[];
  unlockedThemes: string[];
  unlockedAccessories: string[];
  equippedHeadwear: HeadwearId;
  equippedProp: PropAccessoryId;
  totalFocusMinutes: number;
}

export interface AccessoryItemMeta<T extends string = string> {
  id: T;
  name: string;
  desc: string;
  evalLine: string;
}

export const OUTFIT_EVAL_LINES: Record<OutfitId, string> = {
  classic_cream: '还是这件奶油卫衣最软乎啦～',
  berry_pink: '这件好软！兔耳朵还会轻轻晃呢～',
  lavender_night: '薰衣草睡衣滑滑软软的，好舒服呀～',
};

export const HEADWEAR_CATALOG: AccessoryItemMeta<HeadwearId>[] = [
  { id: 'none', name: '不戴发饰', desc: '蓬松双丸子原貌', evalLine: '清爽露出软乎乎的小耳朵～' },
  { id: 'sakura_clip', name: '樱花发夹', desc: '粉白五瓣樱花边夹', evalLine: '樱花小发夹别在鬓角好甜呀～' },
  { id: 'daisy_pin', name: '雏菊绒球夹', desc: '奶白小雏菊配鹅黄花蕊', evalLine: '小雏菊闻起来像晒过太阳的味道！' },
  { id: 'honey_crown', name: '蜜糖小皇冠', desc: '暖金迷你布艺小皇冠', evalLine: '嘿嘿，歪戴着小皇冠是不是超神气～' },
];

export const PROP_CATALOG: AccessoryItemMeta<PropAccessoryId>[] = [
  { id: 'none', name: '轻装上阵', desc: '不佩带随身小物', evalLine: '两手空空，随时准备给你抱抱～' },
  { id: 'clover_badge', name: '四叶草胸针', desc: '把今日份小幸运别在胸口', evalLine: '把四叶草别好啦，今天分你一半好运～' },
  { id: 'strawberry_pouch', name: '草莓斜挎包', desc: '装着糖果的毛绒小草莓包', evalLine: '小草莓包里偷偷塞了两颗奶糖给你哦！' },
  { id: 'star_balloon', name: '暖星漂浮球', desc: '轻轻飘在肩旁的小星星', evalLine: '哇，这颗小星星会跟着我一起晃呢～' },
];

const STORAGE_KEY = 'mochi_economy_v3';

function todayKey(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

const DEFAULT_ECONOMY: EconomyState = {
  honeyDrops: 120,
  isPlus: false,
  plan: 'free',
  lastCheckInDate: '',
  unlockedOutfits: ['classic_cream', 'berry_pink'],
  unlockedThemes: ['sunset', 'rainy', 'starry'],
  unlockedAccessories: ['none', 'sakura_clip', 'clover_badge'],
  equippedHeadwear: 'none',
  equippedProp: 'none',
  totalFocusMinutes: 0,
};

const DEMO_ECONOMY: EconomyState = {
  honeyDrops: 180,
  isPlus: false,
  plan: 'free',
  lastCheckInDate: '',
  unlockedOutfits: ['classic_cream', 'berry_pink'],
  unlockedThemes: ['sunset', 'rainy', 'starry'],
  unlockedAccessories: ['none', 'sakura_clip', 'clover_badge'],
  equippedHeadwear: 'sakura_clip',
  equippedProp: 'none',
  totalFocusMinutes: 75,
};

export const ITEM_PRICES: Record<string, number> = {
  lavender_night: 80,
  sakura: 60,
  starry: 60,
  lop_bunny: 50,
  star_lamp: 50,
  daisy_pin: 35,
  honey_crown: 45,
  strawberry_pouch: 40,
  star_balloon: 50,
};

export function isItemUnlocked(state: EconomyState, id: string, unlockedGifts: string[] = []): boolean {
  if (id === 'none' || id === 'starry') return true;
  if (state.isPlus) return true;
  if (!(id in ITEM_PRICES)) return true;
  return (
    state.unlockedOutfits.includes(id) ||
    state.unlockedThemes.includes(id) ||
    (state.unlockedAccessories ?? []).includes(id) ||
    unlockedGifts.includes(id)
  );
}

export function unlockWithHoneyDrops(
  state: EconomyState,
  kind: 'outfit' | 'theme' | 'gift' | 'accessory',
  id: string,
): { ok: boolean; next: EconomyState; cost: number } {
  const cost = state.isPlus ? 0 : (ITEM_PRICES[id] ?? 0);
  if (state.honeyDrops < cost) {
    return { ok: false, next: state, cost };
  }
  const curAcc = state.unlockedAccessories ?? DEFAULT_ECONOMY.unlockedAccessories;
  const next = saveEconomy({
    ...state,
    honeyDrops: state.honeyDrops - cost,
    unlockedOutfits:
      kind === 'outfit' && !state.unlockedOutfits.includes(id)
        ? [...state.unlockedOutfits, id]
        : state.unlockedOutfits,
    unlockedThemes:
      kind === 'theme' && !state.unlockedThemes.includes(id)
        ? [...state.unlockedThemes, id]
        : state.unlockedThemes,
    unlockedAccessories:
      kind === 'accessory' && !curAcc.includes(id) ? [...curAcc, id] : curAcc,
  });
  return { ok: true, next, cost };
}

export function equipAccessory(
  state: EconomyState,
  slot: 'headwear' | 'prop',
  id: string,
): EconomyState {
  if (slot === 'headwear') {
    return saveEconomy({ ...state, equippedHeadwear: id as HeadwearId });
  }
  return saveEconomy({ ...state, equippedProp: id as PropAccessoryId });
}

export function loadEconomy(): EconomyState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_ECONOMY };
    const parsed = JSON.parse(raw) as Partial<EconomyState>;
    const mergedThemes = Array.isArray(parsed.unlockedThemes)
      ? Array.from(new Set([...parsed.unlockedThemes, 'sunset', 'rainy', 'starry']))
      : DEFAULT_ECONOMY.unlockedThemes;
    return {
      ...DEFAULT_ECONOMY,
      ...parsed,
      unlockedThemes: mergedThemes,
      unlockedAccessories: Array.isArray(parsed.unlockedAccessories)
        ? parsed.unlockedAccessories
        : DEFAULT_ECONOMY.unlockedAccessories,
      equippedHeadwear: (parsed.equippedHeadwear as HeadwearId) || 'none',
      equippedProp: (parsed.equippedProp as PropAccessoryId) || 'none',
    };
  } catch {
    return { ...DEFAULT_ECONOMY };
  }
}

export function saveEconomy(state: EconomyState): EconomyState {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // ignore storage quota errors
  }
  return state;
}

export function resetEconomy(): EconomyState {
  return saveEconomy({ ...DEFAULT_ECONOMY });
}

export function loadDemoEconomy(): EconomyState {
  return saveEconomy({ ...DEMO_ECONOMY });
}

export function isCheckedInToday(state: EconomyState): boolean {
  return state.lastCheckInDate === todayKey();
}

export function performDailyCheckIn(state: EconomyState): { next: EconomyState; gained: number } {
  const today = todayKey();
  if (state.lastCheckInDate === today) {
    return { next: state, gained: 0 };
  }
  const gained = state.isPlus ? 50 : 25;
  const next = saveEconomy({
    ...state,
    honeyDrops: state.honeyDrops + gained,
    lastCheckInDate: today,
  });
  return { next, gained };
}

export function grantHoneyDrops(state: EconomyState, amount: number): EconomyState {
  if (amount <= 0) return state;
  return saveEconomy({
    ...state,
    honeyDrops: state.honeyDrops + amount,
  });
}

export function activateMochiPlus(state: EconomyState, plan: 'monthly' | 'annual'): EconomyState {
  const bonus = plan === 'annual' ? 300 : 120;
  return saveEconomy({
    ...state,
    isPlus: true,
    plan,
    honeyDrops: state.honeyDrops + bonus,
  });
}
