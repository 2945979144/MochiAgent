// Commercial Retention & Monetization State (Honey Drops Economy + Mochi Plus Subscription)

export interface EconomyState {
  honeyDrops: number;
  isPlus: boolean;
  plan: 'free' | 'monthly' | 'annual';
  lastCheckInDate: string; // YYYY-MM-DD
  unlockedOutfits: string[];
  unlockedThemes: string[];
  totalFocusMinutes: number;
}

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
  unlockedThemes: ['sunset', 'rainy'],
  totalFocusMinutes: 0,
};

const DEMO_ECONOMY: EconomyState = {
  honeyDrops: 180,
  isPlus: false,
  plan: 'free',
  lastCheckInDate: '',
  unlockedOutfits: ['classic_cream', 'berry_pink'],
  unlockedThemes: ['sunset', 'rainy'],
  totalFocusMinutes: 75,
};

export const ITEM_PRICES: Record<string, number> = {
  lavender_night: 80,
  sakura: 60,
  starry: 60,
  lop_bunny: 50,
  star_lamp: 50,
};

export function isItemUnlocked(state: EconomyState, id: string, unlockedGifts: string[] = []): boolean {
  if (state.isPlus) return true;
  if (!(id in ITEM_PRICES)) return true;
  return (
    state.unlockedOutfits.includes(id) ||
    state.unlockedThemes.includes(id) ||
    unlockedGifts.includes(id)
  );
}

export function unlockWithHoneyDrops(
  state: EconomyState,
  kind: 'outfit' | 'theme' | 'gift',
  id: string,
): { ok: boolean; next: EconomyState; cost: number } {
  const cost = state.isPlus ? 0 : (ITEM_PRICES[id] ?? 0);
  if (state.honeyDrops < cost) {
    return { ok: false, next: state, cost };
  }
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
  });
  return { ok: true, next, cost };
}

export function loadEconomy(): EconomyState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_ECONOMY };
    const parsed = JSON.parse(raw) as Partial<EconomyState>;
    return {
      ...DEFAULT_ECONOMY,
      ...parsed,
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
