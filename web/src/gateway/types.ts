// Unified Model Gateway Types (Categorized across LLM, TTS, ASR, Vision, Embedding)

export type ModelCategory = 'llm' | 'tts' | 'asr' | 'vision' | 'embedding';

export interface VoicePresetInfo {
  id: string;
  name: string;
  personaFit: string;
  gender?: string;
  language?: string;
  description: string;
}

export interface ModelProviderInfo {
  id: string;
  category: ModelCategory;
  name: string;
  engine: string;
  isOpenSource: boolean;
  license: string;
  commercialReady: boolean;
  runsLocally: boolean;
  ready: boolean;
  sizeLabel: string;
  summary: string;
  voices: VoicePresetInfo[];
}

export interface GatewayCatalogResponse {
  version: string;
  defaults: Record<string, string>;
  providers: ModelProviderInfo[];
}

export interface TtsBenchmarkItem {
  provider: string;
  voice: string;
  label: string;
  isOpenSource: boolean;
  license: string;
  runsLocally: boolean;
  ok: boolean;
  latencyMs: number;
  audioMime: string;
  audioBase64: string;
  sampleRate: number;
  durationSec: number;
  error?: string | null;
}

export interface AsrTranscribeResult {
  ok: boolean;
  provider: string;
  text: string;
  emotion: string;
  audioEvent?: string | null;
  language: string;
  latencyMs: number;
  error?: string | null;
}

export interface VoiceGatewayPrefs {
  gatewayUrl: string;
  ttsProvider: string;
  ttsVoice: string;
  ttsSpeed: number;
  asrProvider: string;
}
