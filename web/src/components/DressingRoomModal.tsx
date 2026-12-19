import React, { useEffect, useMemo, useState } from 'react';
import { Camera, Check, Lock, Sparkles, X } from 'lucide-react';
import { cozyAudio } from '../audio';
import { bridge } from '../bridge';
import {
  HEADWEAR_CATALOG,
  isItemUnlocked,
  ITEM_PRICES,
  OUTFIT_EVAL_LINES,
  PROP_CATALOG,
  type EconomyState,
} from '../economy';
import type {
  AppSnapshotDto,
  HeadwearId,
  Mood,
  OutfitId,
  PropAccessoryId,
  RoomTheme,
} from '../types';
import { getMochiSprite, mediaUrl } from '../utils';
import { AccessoryPreviewSvg, MochiAccessoryLayer } from './MochiAccessoryLayer';

type WardrobeTab = 'outfit' | 'headwear' | 'prop' | 'scene';

const PREVIEW_MOODS: Mood[] = ['happy', 'shy', 'idle', 'sassy', 'thinking', 'sleepy'];

const SCENE_EVAL_LINES: Record<RoomTheme, string> = {
  sunset: '暖融融的夕阳洒进来，最适合靠在一起发呆啦～',
  rainy: '外面下着小雨，屋里开着暖黄台灯好安心呀～',
  sakura: '窗户外面飘着粉粉的樱花瓣，空气都变甜啦！',
  starry: '满天小星星都在眨眼睛，今晚一定能做个好梦～',
};

export interface DressingRoomModalProps {
  open: boolean;
  snapshot: AppSnapshotDto;
  economy: EconomyState;
  unlockedGifts: string[];
  onClose: () => void;
  onChangeOutfit: (outfit: OutfitId) => void;
  onChangeTheme: (theme: RoomTheme) => void;
  onEquipAccessory: (slot: 'headwear' | 'prop', id: string) => void;
  onUnlockItem: (kind: 'outfit' | 'theme' | 'gift' | 'accessory', id: string) => boolean;
  onOpenPolaroid?: () => void;
}

export const DressingRoomModal: React.FC<DressingRoomModalProps> = ({
  open,
  snapshot,
  economy,
  unlockedGifts,
  onClose,
  onChangeOutfit,
  onChangeTheme,
  onEquipAccessory,
  onUnlockItem,
  onOpenPolaroid,
}) => {
  const { persona, room, outfits, themes, isNativeAndroid } = snapshot;

  const [tab, setTab] = useState<WardrobeTab>('outfit');
  const [previewOutfit, setPreviewOutfit] = useState<OutfitId>(room.outfit);
  const [previewHeadwear, setPreviewHeadwear] = useState<HeadwearId>(economy.equippedHeadwear);
  const [previewProp, setPreviewProp] = useState<PropAccessoryId>(economy.equippedProp);
  const [previewTheme, setPreviewTheme] = useState<RoomTheme>(room.theme);
  const [previewMood, setPreviewMood] = useState<Mood>('happy');

  const [twirlKey, setTwirlKey] = useState(0);
  const [sparkleBurst, setSparkleBurst] = useState(false);
  const [evalBubble, setEvalBubble] = useState<string>('');

  useEffect(() => {
    if (open) {
      setPreviewOutfit(room.outfit);
      setPreviewHeadwear(economy.equippedHeadwear);
      setPreviewProp(economy.equippedProp);
      setPreviewTheme(room.theme);
      setPreviewMood('happy');
      setEvalBubble(`想帮${persona.name}挑哪一件呀？点一下就能试穿哦～`);
    }
  }, [open, room.outfit, room.theme, economy.equippedHeadwear, economy.equippedProp, persona.name]);

  // Pending locked item currently being previewed (if any)
  const pendingLock = useMemo((): {
    kind: 'outfit' | 'theme' | 'accessory';
    slot?: 'headwear' | 'prop';
    id: string;
    name: string;
    price: number;
  } | null => {
    if (tab === 'outfit' && !isItemUnlocked(economy, previewOutfit, unlockedGifts)) {
      const meta = outfits.find((o) => o.id === previewOutfit);
      return {
        kind: 'outfit',
        id: previewOutfit,
        name: meta?.name ?? '新衣服',
        price: ITEM_PRICES[previewOutfit] ?? 80,
      };
    }
    if (tab === 'headwear' && !isItemUnlocked(economy, previewHeadwear, unlockedGifts)) {
      const meta = HEADWEAR_CATALOG.find((h) => h.id === previewHeadwear);
      return {
        kind: 'accessory',
        slot: 'headwear',
        id: previewHeadwear,
        name: meta?.name ?? '新发饰',
        price: ITEM_PRICES[previewHeadwear] ?? 40,
      };
    }
    if (tab === 'prop' && !isItemUnlocked(economy, previewProp, unlockedGifts)) {
      const meta = PROP_CATALOG.find((p) => p.id === previewProp);
      return {
        kind: 'accessory',
        slot: 'prop',
        id: previewProp,
        name: meta?.name ?? '新小物',
        price: ITEM_PRICES[previewProp] ?? 45,
      };
    }
    if (tab === 'scene' && !isItemUnlocked(economy, previewTheme, unlockedGifts)) {
      const meta = themes.find((t) => t.id === previewTheme);
      return {
        kind: 'theme',
        id: previewTheme,
        name: meta?.name ?? '新窗景',
        price: ITEM_PRICES[previewTheme] ?? 60,
      };
    }
    return null;
  }, [tab, economy, unlockedGifts, previewOutfit, previewHeadwear, previewProp, previewTheme, outfits, themes]);

  if (!open) return null;

  const triggerTryOnEffect = (line: string, mood: Mood = 'happy') => {
    cozyAudio.playChime('sparkle');
    bridge.hapticTick('soft');
    setPreviewMood(mood);
    setEvalBubble(line);
    setTwirlKey((k) => k + 1);
    setSparkleBurst(true);
    window.setTimeout(() => setSparkleBurst(false), 680);
  };

  const handleSelectOutfit = (id: OutfitId) => {
    setPreviewOutfit(id);
    const unlocked = isItemUnlocked(economy, id, unlockedGifts);
    if (unlocked) {
      onChangeOutfit(id);
    }
    triggerTryOnEffect(OUTFIT_EVAL_LINES[id] ?? '这件好合身呀～', id === 'berry_pink' ? 'shy' : 'happy');
  };

  const handleSelectHeadwear = (id: HeadwearId) => {
    setPreviewHeadwear(id);
    const meta = HEADWEAR_CATALOG.find((h) => h.id === id);
    if (isItemUnlocked(economy, id, unlockedGifts)) {
      onEquipAccessory('headwear', id);
    }
    triggerTryOnEffect(meta?.evalLine ?? '这个小发饰好看吗？', 'shy');
  };

  const handleSelectProp = (id: PropAccessoryId) => {
    setPreviewProp(id);
    const meta = PROP_CATALOG.find((p) => p.id === id);
    if (isItemUnlocked(economy, id, unlockedGifts)) {
      onEquipAccessory('prop', id);
    }
    triggerTryOnEffect(meta?.evalLine ?? '戴好啦！', 'happy');
  };

  const handleSelectTheme = (id: RoomTheme) => {
    setPreviewTheme(id);
    if (isItemUnlocked(economy, id, unlockedGifts)) {
      onChangeTheme(id);
    }
    triggerTryOnEffect(SCENE_EVAL_LINES[id] ?? '窗外的光线变温柔啦～', 'happy');
  };

  const handleUnlockCurrent = () => {
    if (!pendingLock) return;
    const ok = onUnlockItem(pendingLock.kind, pendingLock.id);
    if (!ok) return;
    bridge.hapticTick('unlock');
    cozyAudio.playChime('sparkle');
    if (pendingLock.kind === 'outfit') {
      onChangeOutfit(pendingLock.id as OutfitId);
    } else if (pendingLock.kind === 'theme') {
      onChangeTheme(pendingLock.id as RoomTheme);
    } else if (pendingLock.kind === 'accessory' && pendingLock.slot) {
      onEquipAccessory(pendingLock.slot, pendingLock.id);
    }
    setTwirlKey((k) => k + 1);
    setSparkleBurst(true);
    setEvalBubble(`耶！谢谢${persona.userNickname || '你'}送我的「${pendingLock.name}」，我超喜欢～`);
    window.setTimeout(() => setSparkleBurst(false), 750);
  };

  const topPad = isNativeAndroid ? 'pt-[max(env(safe-area-inset-top),26px)]' : 'pt-3.5';
  const spriteSrc = getMochiSprite(previewMood, previewOutfit);

  const tabs: { id: WardrobeTab; label: string }[] = [
    { id: 'outfit', label: '服装' },
    { id: 'headwear', label: '发饰' },
    { id: 'prop', label: '小物' },
    { id: 'scene', label: '窗景' },
  ];

  return (
    <div className="animate-fade-in absolute inset-0 z-40 flex select-none flex-col justify-between overflow-hidden bg-[#2E1C12]">
      {/* Lightly Soft-Focused Current Room Background (Rich Warm Colors Preserved, Never Muddy Gray!) */}
      <img
        src={mediaUrl(`bg_${previewTheme}.jpg`)}
        alt=""
        draggable={false}
        className="pointer-events-none absolute inset-0 h-full w-full scale-[1.03] object-cover blur-[5px] saturate-[1.08] brightness-[0.94] transition-all duration-500"
      />

      {/* Warm Edge Vignette + Luminous Overhead Stage Spotlight Beam */}
      <div
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            'radial-gradient(ellipse 72% 62% at 50% 44%, rgba(255,248,232,0.16) 0%, rgba(56,30,16,0.18) 64%, rgba(36,18,10,0.46) 100%)',
        }}
      />
      <div
        className="pointer-events-none absolute inset-x-0 top-0 h-[76%]"
        style={{
          background:
            'linear-gradient(180deg, rgba(255,248,224,0.46) 0%, rgba(255,238,196,0.24) 48%, rgba(255,236,192,0.06) 88%, transparent 100%)',
          clipPath: 'polygon(35% 0%, 65% 0%, 88% 100%, 12% 100%)',
          filter: 'blur(12px)',
        }}
      />

      {/* Top Bar */}
      <header className={`relative z-20 flex items-center justify-between px-4 ${topPad}`}>
        <div className="flex items-center gap-2">
          <div className="rounded-full border border-white/85 bg-[#FFF8F0]/90 px-3.5 py-1.5 shadow-[0_6px_18px_rgba(48,26,14,0.12)] backdrop-blur-xl">
            <span className="font-round text-[15px] font-bold text-[#3E261C]">
              {persona.name}的换装间
            </span>
          </div>
          <span className="inline-flex items-center gap-1 rounded-full border border-white/85 bg-[#FFF8F0]/90 px-2.5 py-1.5 text-[12px] font-semibold text-[#5D3C2E] shadow-sm backdrop-blur-xl">
            <span>🍯</span>
            <span>{economy.honeyDrops}</span>
          </span>
        </div>

        <div className="flex items-center gap-2">
          {onOpenPolaroid && (
            <button
              type="button"
              onClick={() => {
                cozyAudio.playTap();
                onClose();
                onOpenPolaroid();
              }}
              className="inline-flex h-9 items-center gap-1.5 rounded-full border border-white/85 bg-[#FFF8F0]/90 px-3 text-[12px] font-semibold text-[#4A2F23] shadow-sm backdrop-blur-xl transition hover:bg-white active:scale-95"
            >
              <Camera className="h-3.5 w-3.5 text-[#D67518]" />
              <span>拍立得</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              cozyAudio.playTap();
              onClose();
            }}
            aria-label="离开换装间"
            className="flex h-9 w-9 items-center justify-center rounded-full border border-white/85 bg-[#FFF8F0]/90 text-[#4A2F23] shadow-sm backdrop-blur-xl transition hover:bg-white active:scale-90"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </header>

      {/* Center Stage: ~55% Screen Height Character Showcase + Evaluation Speech Bubble + Floating Unlock CTA */}
      <main className="relative z-10 flex flex-1 flex-col items-center justify-center px-4">
        {/* Spoken Evaluation Bubble */}
        {evalBubble && (
          <div
            key={`${twirlKey}-${evalBubble}`}
            className="animate-bubble-in mb-2 max-w-[272px] rounded-[22px] border border-white/95 bg-[#FFFDF9]/95 px-4 py-2 text-center shadow-[0_10px_26px_rgba(48,26,14,0.14)] backdrop-blur-xl"
          >
            <p className="font-round text-[13.5px] font-medium leading-snug text-[#3E261C]">
              {evalBubble}
            </p>
          </div>
        )}

        {/* Large Character Figure (~52–55% of 844px viewport height = ~430px) */}
        <div className="relative flex flex-col items-center">
          {/* Sparkle Burst Ring on Try-On */}
          {sparkleBurst && (
            <div className="pointer-events-none absolute inset-0 z-30 flex items-center justify-center" aria-hidden="true">
              <Sparkles className="animate-ping h-10 w-10 text-[#F6A94B]/80" />
              <span className="absolute left-4 top-12 animate-bounce text-[18px] text-[#F6A94B]">✦</span>
              <span className="absolute right-5 top-16 animate-bounce text-[16px] text-rose-400">✦</span>
              <span className="absolute bottom-20 left-6 animate-pulse text-[15px] text-amber-400">✦</span>
              <span className="absolute bottom-24 right-6 animate-pulse text-[17px] text-[#F6A94B]">✦</span>
            </div>
          )}

          <button
            type="button"
            onClick={() => {
              cozyAudio.playPat();
              bridge.hapticTick('soft');
              const idx = PREVIEW_MOODS.indexOf(previewMood);
              const nextMood = PREVIEW_MOODS[(idx + 1) % PREVIEW_MOODS.length];
              setPreviewMood(nextMood);
            }}
            title="轻点切换表情预览"
            className="relative z-10 flex h-[396px] w-[300px] items-center justify-center focus:outline-none"
          >
            <div
              key={twirlKey}
              className={`relative h-full w-full ${twirlKey > 0 ? 'animate-dress-twirl' : 'animate-breathe'}`}
            >
              <img
                src={spriteSrc}
                alt={persona.name}
                draggable={false}
                className="sprite-shadow h-full w-full object-contain transition-all duration-150"
              />
              <MochiAccessoryLayer headwear={previewHeadwear} prop={previewProp} />
            </div>
          </button>

          {/* Luminous Warm Stage Spotlight Floor Ring + Grounded Contact Shadow */}
          <div className="pointer-events-none relative -mt-6 flex flex-col items-center" aria-hidden="true">
            <div
              className="h-11 w-60 rounded-full border border-[#FFF5DC]/80 shadow-[0_0_26px_rgba(255,226,162,0.65)]"
              style={{
                background:
                  'radial-gradient(ellipse at 50% 50%, rgba(255,250,234,0.78) 0%, rgba(255,224,158,0.36) 58%, rgba(255,214,136,0) 100%)',
              }}
            />
            <div className="-mt-8 h-4 w-32 rounded-full bg-[#3A1E0E]/36 blur-[4px]" />
          </div>
        </div>

        {/* Floating Bottom-Right Unlock CTA When Previewing a Locked Item */}
        {pendingLock && (
          <div className="animate-bubble-in absolute bottom-3 right-4 z-30">
            <button
              type="button"
              onClick={handleUnlockCurrent}
              className="inline-flex items-center gap-1.5 rounded-full border border-white/80 bg-gradient-to-r from-[#F6A94B] to-[#ED8D2B] px-4 py-2.5 text-[13.5px] font-bold text-white shadow-[0_10px_26px_rgba(214,117,24,0.38)] transition hover:brightness-105 active:scale-95"
            >
              <span>🍯 {pendingLock.price} 解锁</span>
            </button>
          </div>
        )}
      </main>

      {/* Bottom Compact Cream Wardrobe Tray */}
      <section className="relative z-20 rounded-t-[28px] border-t border-white/95 bg-[#FFF8F0]/95 px-4 pb-[max(env(safe-area-inset-bottom),16px)] pt-3 shadow-[0_-14px_40px_rgba(44,24,12,0.16)] backdrop-blur-2xl">
        {/* Category Tabs: 服装 / 发饰 / 小物 / 窗景 */}
        <div className="mb-3 flex items-center justify-between gap-2">
          <div className="grid flex-1 grid-cols-4 gap-1 rounded-2xl border border-[#EADACA] bg-[#F5E9DA]/80 p-1">
            {tabs.map((t) => {
              const active = tab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => {
                    cozyAudio.playTap();
                    setTab(t.id);
                  }}
                  className={`rounded-xl py-1.5 text-[12.5px] font-semibold transition ${
                    active
                      ? 'bg-white text-[#3E261C] shadow-[0_2px_8px_rgba(62,38,28,0.08)]'
                      : 'text-[#7B5443] hover:text-[#3E261C]'
                  }`}
                >
                  {t.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Horizontal Cards */}
        <div className="hide-scrollbar flex gap-2.5 overflow-x-auto pb-1">
          {tab === 'outfit' &&
            outfits.map((o) => {
              const oid = o.id as OutfitId;
              const isPreviewing = previewOutfit === oid;
              const isEquipped = room.outfit === oid;
              const unlocked = isItemUnlocked(economy, oid, unlockedGifts);
              const price = ITEM_PRICES[oid] ?? 0;
              return (
                <button
                  key={o.id}
                  type="button"
                  onClick={() => handleSelectOutfit(oid)}
                  className={`group relative flex w-[108px] shrink-0 flex-col items-center rounded-2xl border p-2 text-center transition active:scale-95 ${
                    isPreviewing
                      ? 'border-[#F6A94B] bg-[#FFF4E4] ring-2 ring-[#F6A94B]/45'
                      : 'border-[#EADACA] bg-white/92 hover:border-[#D8B188]'
                  }`}
                >
                  <div className="relative flex h-[78px] w-full items-center justify-center rounded-xl bg-gradient-to-b from-[#FFFDF9] to-[#F6E8D5]">
                    <img
                      src={mediaUrl(o.image)}
                      alt={o.name}
                      className="h-[68px] w-[68px] object-contain transition-transform group-hover:scale-105"
                    />
                    {/* Small Corner Status Badge (Never Blocks Hood!) */}
                    {isEquipped && unlocked ? (
                      <span className="absolute bottom-1.5 right-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-[#ED8D2B] text-white shadow-sm">
                        <Check className="h-3 w-3 stroke-[3]" />
                      </span>
                    ) : !unlocked ? (
                      <span className="absolute bottom-1.5 right-1.5 inline-flex items-center gap-0.5 rounded-full border border-[#F0D2A8] bg-[#FFF8EB]/95 px-1.5 py-0.5 text-[11px] font-semibold text-[#8A4F12] shadow-sm">
                        <Lock className="h-2.5 w-2.5" />
                        <span>{price}</span>
                      </span>
                    ) : null}
                  </div>
                  <span className="mt-1.5 line-clamp-1 text-[12px] font-semibold text-[#3E261C]">
                    {o.name}
                  </span>
                </button>
              );
            })}

          {tab === 'headwear' &&
            HEADWEAR_CATALOG.map((item) => {
              const isPreviewing = previewHeadwear === item.id;
              const isEquipped = economy.equippedHeadwear === item.id;
              const unlocked = isItemUnlocked(economy, item.id, unlockedGifts);
              const price = ITEM_PRICES[item.id] ?? 0;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleSelectHeadwear(item.id)}
                  className={`group relative flex w-[104px] shrink-0 flex-col items-center rounded-2xl border p-2 text-center transition active:scale-95 ${
                    isPreviewing
                      ? 'border-[#F6A94B] bg-[#FFF4E4] ring-2 ring-[#F6A94B]/45'
                      : 'border-[#EADACA] bg-white/92 hover:border-[#D8B188]'
                  }`}
                >
                  <div className="relative flex h-[78px] w-full items-center justify-center rounded-xl bg-gradient-to-b from-[#FFFDF9] to-[#F6E8D5]">
                    <AccessoryPreviewSvg
                      id={item.id}
                      className="h-12 w-12 transition-transform group-hover:scale-105"
                    />
                    {isEquipped && unlocked ? (
                      <span className="absolute bottom-1.5 right-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-[#ED8D2B] text-white shadow-sm">
                        <Check className="h-3 w-3 stroke-[3]" />
                      </span>
                    ) : !unlocked ? (
                      <span className="absolute bottom-1.5 right-1.5 inline-flex items-center gap-0.5 rounded-full border border-[#F0D2A8] bg-[#FFF8EB]/95 px-1.5 py-0.5 text-[11px] font-semibold text-[#8A4F12] shadow-sm">
                        <Lock className="h-2.5 w-2.5" />
                        <span>{price}</span>
                      </span>
                    ) : null}
                  </div>
                  <span className="mt-1.5 line-clamp-1 text-[12px] font-semibold text-[#3E261C]">
                    {item.name}
                  </span>
                </button>
              );
            })}

          {tab === 'prop' &&
            PROP_CATALOG.map((item) => {
              const isPreviewing = previewProp === item.id;
              const isEquipped = economy.equippedProp === item.id;
              const unlocked = isItemUnlocked(economy, item.id, unlockedGifts);
              const price = ITEM_PRICES[item.id] ?? 0;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleSelectProp(item.id)}
                  className={`group relative flex w-[104px] shrink-0 flex-col items-center rounded-2xl border p-2 text-center transition active:scale-95 ${
                    isPreviewing
                      ? 'border-[#F6A94B] bg-[#FFF4E4] ring-2 ring-[#F6A94B]/45'
                      : 'border-[#EADACA] bg-white/92 hover:border-[#D8B188]'
                  }`}
                >
                  <div className="relative flex h-[78px] w-full items-center justify-center rounded-xl bg-gradient-to-b from-[#FFFDF9] to-[#F6E8D5]">
                    <AccessoryPreviewSvg
                      id={item.id}
                      className="h-12 w-12 transition-transform group-hover:scale-105"
                    />
                    {isEquipped && unlocked ? (
                      <span className="absolute bottom-1.5 right-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-[#ED8D2B] text-white shadow-sm">
                        <Check className="h-3 w-3 stroke-[3]" />
                      </span>
                    ) : !unlocked ? (
                      <span className="absolute bottom-1.5 right-1.5 inline-flex items-center gap-0.5 rounded-full border border-[#F0D2A8] bg-[#FFF8EB]/95 px-1.5 py-0.5 text-[11px] font-semibold text-[#8A4F12] shadow-sm">
                        <Lock className="h-2.5 w-2.5" />
                        <span>{price}</span>
                      </span>
                    ) : null}
                  </div>
                  <span className="mt-1.5 line-clamp-1 text-[12px] font-semibold text-[#3E261C]">
                    {item.name}
                  </span>
                </button>
              );
            })}

          {tab === 'scene' &&
            themes.map((t) => {
              const tid = t.id as RoomTheme;
              const isPreviewing = previewTheme === tid;
              const isEquipped = room.theme === tid;
              const unlocked = isItemUnlocked(economy, tid, unlockedGifts);
              const price = ITEM_PRICES[tid] ?? 0;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => handleSelectTheme(tid)}
                  className={`group relative flex w-[124px] shrink-0 flex-col overflow-hidden rounded-2xl border p-1.5 text-left transition active:scale-95 ${
                    isPreviewing
                      ? 'border-[#F6A94B] bg-[#FFF4E4] ring-2 ring-[#F6A94B]/45'
                      : 'border-[#EADACA] bg-white/95 hover:border-[#D8B188]'
                  }`}
                >
                  <div className="relative h-[68px] w-full overflow-hidden rounded-xl">
                    <img
                      src={mediaUrl(t.image)}
                      alt={t.name}
                      className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                    />
                    {isEquipped && unlocked ? (
                      <span className="absolute bottom-1.5 right-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-[#ED8D2B] text-white shadow-sm">
                        <Check className="h-3 w-3 stroke-[3]" />
                      </span>
                    ) : !unlocked ? (
                      <span className="absolute bottom-1.5 right-1.5 inline-flex items-center gap-0.5 rounded-full border border-[#F0D2A8] bg-[#FFF8EB]/95 px-1.5 py-0.5 text-[11px] font-semibold text-[#8A4F12] shadow-sm">
                        <Lock className="h-2.5 w-2.5" />
                        <span>{price}</span>
                      </span>
                    ) : null}
                  </div>
                  {/* High-Contrast Dark Cocoa Label on Warm Cream Card Base (Fixes Sakura White-Text Low Contrast!) */}
                  <span className="mt-1.5 truncate px-1 text-[12px] font-semibold text-[#3E261C]">
                    {t.name}
                  </span>
                </button>
              );
            })}
        </div>
      </section>
    </div>
  );
};
