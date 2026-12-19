import React, { useEffect, useRef, useState } from 'react';
import { Check, Loader2, Mic, Play, Sparkles, Square, Volume2 } from 'lucide-react';
import { cozyAudio } from '../audio';
import {
  fetchGatewayCatalog,
  loadVoiceGatewayPrefs,
  playBase64Clip,
  runGatewayTtsBenchmark,
  saveVoiceGatewayPrefs,
  speakViaGateway,
  startGatewayAsrSession,
  stopGatewayTts,
  type ActiveAsrRecorder,
  type AsrTranscribeResult,
  type GatewayCatalogResponse,
  type TtsBenchmarkItem,
  type VoiceGatewayPrefs,
} from '../gateway';

interface PresetVoiceRow {
  provider: string;
  voice: string;
  title: string;
  subtitle: string;
  badge: string;
  commercial: boolean;
}

export const CURATED_FREE_VOICES: PresetVoiceRow[] = [
  {
    provider: 'vits-anime',
    voice: 'theresa',
    title: '软糯团子 · 二次元萌音',
    subtitle: 'VITS 本地离线 (~350ms) · 奶呼呼的小熊宠物感',
    badge: '本地离线 · 萌系',
    commercial: false,
  },
  {
    provider: 'vits-anime',
    voice: 'keqing',
    title: '清亮少女 · 傲娇元气',
    subtitle: 'VITS 本地离线 (~300ms) · 嘴硬心软人设绝配',
    badge: '本地离线 · 傲娇',
    commercial: false,
  },
  {
    provider: 'kokoro-v1.1',
    voice: 'zf_001',
    title: 'Kokoro v1.1 · 甜糯小熊',
    subtitle: 'Kokoro-82M 本地离线 · 咬字干净温暖',
    badge: 'Apache-2.0 真开源可商用',
    commercial: true,
  },
  {
    provider: 'kokoro-v1.1',
    voice: 'zf_039',
    title: 'Kokoro v1.1 · 俏皮晚风',
    subtitle: 'Kokoro-82M 本地离线 · 语调灵动自然',
    badge: 'Apache-2.0 真开源可商用',
    commercial: true,
  },
  {
    provider: 'melo-tts',
    voice: 'melo_zh_en',
    title: 'MeloTTS · 清爽双语女声',
    subtitle: 'MyShell 本地离线 (~430ms) · 中英混说流畅',
    badge: 'MIT 真开源可商用',
    commercial: true,
  },
  {
    provider: 'edge-neural',
    voice: 'zh-CN-XiaoyiNeural',
    title: '晓伊 · 清甜元气少女',
    subtitle: 'Edge Neural 在线参照 · 抑扬顿挫极自然',
    badge: '免费在线参照',
    commercial: false,
  },
  {
    provider: 'edge-neural',
    voice: 'zh-CN-XiaoxiaoNeural',
    title: '晓晓 · 温柔深夜陪伴',
    subtitle: 'Edge Neural 在线参照 · 柔和细腻呼吸感',
    badge: '免费在线参照',
    commercial: false,
  },
];

const ASR_CHOICES = [
  {
    id: 'sense-voice',
    title: 'SenseVoiceSmall 语音+情绪识别',
    desc: '阿里通义 Apache-2.0 真开源 · 约 60ms · 能听出开心/叹气',
  },
  {
    id: 'paraformer-zh',
    title: 'Paraformer-zh 轻量中文识别',
    desc: '达摩院 FunASR Apache-2.0 真开源 · 仅 74MB · 约 26ms',
  },
] as const;

export const VoiceModelLabCard: React.FC<{ petName?: string }> = ({ petName = '麻薯' }) => {
  const [prefs, setPrefs] = useState<VoiceGatewayPrefs>(() => loadVoiceGatewayPrefs());
  const [catalog, setCatalog] = useState<GatewayCatalogResponse | null>(null);
  const [gatewayOnline, setGatewayOnline] = useState<boolean | null>(null);

  const [sampleText, setSampleText] = useState(
    `今天也辛苦啦，不管多晚回来，${petName}都在这儿留着暖灯等你哦～`,
  );
  const [playingKey, setPlayingKey] = useState<string | null>(null);
  const [benchmarking, setBenchmarking] = useState(false);
  const [benchMap, setBenchMap] = useState<Record<string, TtsBenchmarkItem>>({});

  // ASR live mic test state
  const [asrRecording, setAsrRecording] = useState(false);
  const [asrTranscribing, setAsrTranscribing] = useState(false);
  const [asrResult, setAsrResult] = useState<AsrTranscribeResult | null>(null);
  const [asrHint, setAsrHint] = useState<string | null>(null);
  const asrRecorderRef = useRef<ActiveAsrRecorder | null>(null);

  useEffect(() => {
    let mounted = true;
    fetchGatewayCatalog().then((cat) => {
      if (!mounted) return;
      setCatalog(cat);
      setGatewayOnline(Boolean(cat));
    });
    return () => {
      mounted = false;
      stopGatewayTts();
      asrRecorderRef.current?.cancel();
    };
  }, []);

  const handleSelectVoice = (provider: string, voice: string) => {
    cozyAudio.playTap();
    const next = saveVoiceGatewayPrefs({ ttsProvider: provider, ttsVoice: voice });
    setPrefs(next);
  };

  const handlePlaySingle = async (provider: string, voice: string) => {
    const key = `${provider}::${voice}`;
    if (playingKey === key) {
      stopGatewayTts();
      setPlayingKey(null);
      return;
    }

    const cachedBench = benchMap[key];
    if (cachedBench?.ok && cachedBench.audioBase64) {
      setPlayingKey(key);
      playBase64Clip(cachedBench.audioBase64, cachedBench.audioMime, () => {
        setPlayingKey((cur) => (cur === key ? null : cur));
      });
      return;
    }

    setPlayingKey(key);
    await speakViaGateway(sampleText, {
      provider,
      voice,
      onStart: ({ latencyMs }) => {
        setGatewayOnline(true);
        if (latencyMs > 0) {
          setBenchMap((prev) =>
            prev[key]
              ? prev
              : {
                  ...prev,
                  [key]: {
                    provider,
                    voice,
                    label: key,
                    isOpenSource: provider !== 'edge-neural',
                    license: '',
                    runsLocally: provider !== 'edge-neural',
                    ok: true,
                    latencyMs,
                    audioMime: 'audio/wav',
                    audioBase64: '',
                    sampleRate: 24000,
                    durationSec: 0,
                  },
                },
          );
        }
      },
      onEnd: () => setPlayingKey((cur) => (cur === key ? null : cur)),
      onError: () => {
        setPlayingKey(null);
        setGatewayOnline(false);
      },
    });
  };

  const handleRunFullBenchmark = async () => {
    if (benchmarking) return;
    cozyAudio.playTap();
    stopGatewayTts();
    setPlayingKey(null);
    setBenchmarking(true);
    try {
      const items = await runGatewayTtsBenchmark(sampleText);
      setGatewayOnline(true);
      const next: Record<string, TtsBenchmarkItem> = {};
      for (const it of items) {
        next[`${it.provider}::${it.voice}`] = it;
      }
      setBenchMap(next);
    } catch {
      setGatewayOnline(false);
    } finally {
      setBenchmarking(false);
    }
  };

  const handleToggleAsrTest = async () => {
    cozyAudio.playTap();
    setAsrHint(null);
    if (asrRecording && asrRecorderRef.current) {
      asrRecorderRef.current.stopAndTranscribe();
      return;
    }
    setAsrResult(null);
    const session = await startGatewayAsrSession({
      provider: prefs.asrProvider,
      onListening: () => setAsrRecording(true),
      onTranscribing: () => {
        setAsrRecording(false);
        setAsrTranscribing(true);
      },
      onResult: (res) => {
        setAsrRecording(false);
        setAsrTranscribing(false);
        setAsrResult(res);
        setGatewayOnline(true);
      },
      onError: (_code, hint) => {
        setAsrRecording(false);
        setAsrTranscribing(false);
        setAsrHint(hint);
      },
    });
    asrRecorderRef.current = session;
  };

  return (
    <section className="space-y-3.5 rounded-[24px] border border-[#EFE0CE] bg-white/95 p-4 shadow-[0_6px_20px_rgba(62,38,28,0.04)]">
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-2xl bg-[#FFF3E2] text-[#D67518]">
            <Volume2 className="h-4 w-4" />
          </span>
          <div>
            <div className="text-[14.5px] font-semibold text-[#3E261C]">
              {petName}的声线与听觉试听台
            </div>
            <div className="mt-0.5 text-[12px] text-[#7B5443]">
              多款免费开源神经网络模型本地横向对比，选中即全局生效
            </div>
          </div>
        </div>
        <span
          className={`shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
            gatewayOnline
              ? 'bg-[#E9F7EF] text-[#237A4B]'
              : gatewayOnline === false
                ? 'bg-[#FDECEC] text-[#B8433E]'
                : 'bg-[#F7EFE6] text-[#7B5443]'
          }`}
        >
          {gatewayOnline
            ? `模型网关在线 (${catalog?.providers.filter((p) => p.ready).length ?? 8})`
            : gatewayOnline === false
              ? '网关未启动'
              : '检测网关…'}
        </span>
      </div>

      {/* Custom Test Sentence + 1-Click All-Model Benchmark */}
      <div className="space-y-2 rounded-2xl border border-[#EFE2D2] bg-[#FFFBF6] p-3">
        <label className="block text-[11.5px] font-medium text-[#6F4B3B]">
          试听台词（同一句话对比不同模型音质与耗时）
        </label>
        <input
          type="text"
          value={sampleText}
          onChange={(e) => setSampleText(e.target.value)}
          className="w-full rounded-xl border border-[#EAD8C5] bg-white px-3 py-2 text-[13px] text-[#3E261C] focus:border-[#ED8D2B] focus:outline-none"
        />
        <button
          type="button"
          disabled={benchmarking}
          onClick={handleRunFullBenchmark}
          className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-[#F5A342] to-[#E68422] py-2 text-[12.5px] font-semibold text-white shadow-sm transition hover:brightness-105 active:scale-[0.99] disabled:opacity-60"
        >
          {benchmarking ? (
            <>
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              <span>正在本地并行合成 7 款免费声线…</span>
            </>
          ) : (
            <>
              <Sparkles className="h-3.5 w-3.5" />
              <span>一键合成全部 7 款免费声线 · 零等待对比</span>
            </>
          )}
        </button>
      </div>

      {/* 7 Free Neural Voices List */}
      <div className="space-y-2">
        {CURATED_FREE_VOICES.map((v) => {
          const key = `${v.provider}::${v.voice}`;
          const isSelected = prefs.ttsProvider === v.provider && prefs.ttsVoice === v.voice;
          const isPlaying = playingKey === key;
          const bench = benchMap[key];

          return (
            <div
              key={key}
              className={`flex items-center justify-between gap-2.5 rounded-2xl border px-3 py-2.5 transition ${
                isSelected
                  ? 'border-[#ED8D2B] bg-[#FFF6EA] shadow-[0_4px_12px_rgba(237,141,43,0.12)]'
                  : 'border-[#EFE2D2] bg-white/95 hover:border-[#E2C8AC]'
              }`}
            >
              <button
                type="button"
                onClick={() => handleSelectVoice(v.provider, v.voice)}
                className="min-w-0 flex-1 text-left"
              >
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[13.5px] font-semibold text-[#3E261C]">{v.title}</span>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
                      v.commercial
                        ? 'bg-[#E9F7EF] text-[#237A4B]'
                        : 'bg-[#F5ECE2] text-[#7B5443]'
                    }`}
                  >
                    {v.badge}
                  </span>
                </div>
                <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[11.5px] text-[#7B5443]">
                  <span>{v.subtitle}</span>
                  {bench?.ok && bench.latencyMs > 0 && (
                    <span className="font-medium text-[#C96B14]">实测 {bench.latencyMs}ms</span>
                  )}
                </div>
              </button>

              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => void handlePlaySingle(v.provider, v.voice)}
                  className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1.5 text-[11.5px] font-semibold transition active:scale-95 ${
                    isPlaying
                      ? 'border-[#ED8D2B] bg-[#ED8D2B] text-white'
                      : 'border-[#E7D3BD] bg-[#FFFDF9] text-[#5D3C2E] hover:bg-[#FFF3E2]'
                  }`}
                >
                  {isPlaying ? <Square className="h-3 w-3" /> : <Play className="h-3 w-3" />}
                  <span>{isPlaying ? '停止' : '试听'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleSelectVoice(v.provider, v.voice)}
                  aria-label={`选用 ${v.title}`}
                  className={`flex h-7 w-7 items-center justify-center rounded-full border transition ${
                    isSelected
                      ? 'border-[#ED8D2B] bg-[#ED8D2B] text-white'
                      : 'border-[#E5D4C0] bg-white text-transparent hover:border-[#ED8D2B]'
                  }`}
                >
                  <Check className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {/* ASR Switcher + Live Mic Test */}
      <div className="space-y-2.5 rounded-2xl border border-[#EFE2D2] bg-[#FFFBF6] p-3">
        <div className="flex items-center justify-between">
          <span className="text-[12.5px] font-semibold text-[#3E261C]">
            语音识别模型 (ASR · 听你说话)
          </span>
          <button
            type="button"
            disabled={asrTranscribing}
            onClick={() => void handleToggleAsrTest()}
            className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11.5px] font-semibold transition ${
              asrRecording
                ? 'bg-[#E35D52] text-white shadow-sm'
                : 'border border-[#E7D3BD] bg-white text-[#5D3C2E] hover:bg-[#FFF3E2]'
            }`}
          >
            {asrTranscribing ? (
              <>
                <Loader2 className="h-3 w-3 animate-spin" />
                <span>识别中…</span>
              </>
            ) : (
              <>
                <Mic className="h-3 w-3" />
                <span>{asrRecording ? '说完点此结束' : '试录一句测试'}</span>
              </>
            )}
          </button>
        </div>

        <div className="grid grid-cols-1 gap-1.5">
          {ASR_CHOICES.map((a) => {
            const active = prefs.asrProvider === a.id;
            return (
              <button
                key={a.id}
                type="button"
                onClick={() => {
                  cozyAudio.playTap();
                  setPrefs(saveVoiceGatewayPrefs({ asrProvider: a.id }));
                }}
                className={`flex items-center justify-between rounded-xl border px-3 py-2 text-left transition ${
                  active
                    ? 'border-[#ED8D2B] bg-[#FFF5E6]'
                    : 'border-[#EDE0D0] bg-white/90 hover:border-[#DFC6AC]'
                }`}
              >
                <div>
                  <div className="text-[12.5px] font-semibold text-[#3E261C]">{a.title}</div>
                  <div className="text-[11px] text-[#7B5443]">{a.desc}</div>
                </div>
                {active && <Check className="h-4 w-4 shrink-0 text-[#D67518]" />}
              </button>
            );
          })}
        </div>

        {asrResult && (
          <div className="rounded-xl border border-[#E5D4C0] bg-white px-3 py-2 text-[12px] text-[#3E261C]">
            <div className="font-medium">识别结果：「{asrResult.text}」</div>
            <div className="mt-0.5 text-[11px] text-[#7B5443]">
              模型：{asrResult.provider} · 情绪：{asrResult.emotion} · 耗时：{asrResult.latencyMs}ms
            </div>
          </div>
        )}
        {asrHint && <div className="text-[11.5px] text-[#B85C38]">{asrHint}</div>}
      </div>
    </section>
  );
};
