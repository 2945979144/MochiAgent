export type Mood = 'idle' | 'happy' | 'shy' | 'thinking' | 'sassy' | 'sleepy' | 'angry' | 'crying';
export type RoomTheme = 'sunset' | 'sakura' | 'starry' | 'rainy';
export type OutfitId = 'classic_cream' | 'berry_pink' | 'lavender_night';
export type HeadwearId = 'none' | 'sakura_clip' | 'honey_crown' | 'daisy_pin';
export type PropAccessoryId = 'none' | 'clover_badge' | 'star_balloon' | 'strawberry_pouch';
export type SurfaceSource = 'room' | 'overlay' | 'proactive' | 'system' | 'vault';
export type MemoryType = 'episodic' | 'semantic' | 'open_loop' | 'secret' | 'milestone';
export type MemoryStatus = 'active' | 'resolved' | 'superseded';
export type TimerActivity = 'focus' | 'watch_drama' | 'gaming' | 'sleep';

export interface PersonaDto {
  id: string;
  presetKey: string;
  name: string;
  userNickname: string;
  tagline: string;
  personality: string;
  backstory: string;
  speechStyle: string;
  compiledPolicy: string;
  favoriteFoodIds: string[];
  dislikedFoodIds: string[];
  updatedAt: number;
}

export interface AffectPointDto {
  timestamp: number;
  valence: number;
  arousal: number;
  mood: Mood;
  reason: string;
}

export interface AffectDto {
  mood: Mood;
  valence: number;
  arousal: number;
  affinity: number;
  energy: number;
  hunger: number;
  lastReason: string;
  updatedAt: number;
  trajectory: AffectPointDto[];
}

export interface AffectDeltaDto {
  valenceDelta: number;
  arousalDelta: number;
  affinityDelta: number;
  energyDelta: number;
  hungerDelta: number;
  fromMood: Mood;
  toMood: Mood;
  reason: string;
}

export interface TimerDto {
  active: boolean;
  paused: boolean;
  activity: TimerActivity;
  label: string;
  totalSeconds: number;
  remainingSeconds: number;
  startedAt: number;
}

export interface RoomDto {
  theme: RoomTheme;
  outfit: OutfitId;
  placedGifts: string[];
  timer: TimerDto;
  statusPill: string;
  companionDays: number;
  metDate: string;
}

export interface ToolBadgeDto {
  tool: string;
  label: string;
  summary: string;
  ok: boolean;
}

export interface CoreTripleDto {
  key: string;
  label: string;
  value: string;
  updatedAt: number;
}

export interface CoreMemoryDto {
  relationshipStage: string;
  userSummary: string;
  triples: CoreTripleDto[];
  updatedAt: number;
}

export interface MessageDto {
  id: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  source: SurfaceSource;
  mood?: Mood | null;
  traceId?: string | null;
  imageUrl?: string | null;
  visualSummary?: string | null;
  badges: ToolBadgeDto[];
  quickReplies: string[];
  createdAt: number;
}

export interface MemoryDto {
  id: string;
  type: MemoryType;
  category: string;
  content: string;
  topicKey: string;
  importance: number;
  valence: number;
  arousal: number;
  urgency: number;
  accessCount: number;
  status: MemoryStatus;
  supersededBy?: string | null;
  supersedesContent?: string | null;
  dueAt?: number | null;
  tags: string[];
  createdAt: number;
  lastAccessedAt: number;
}

export interface MemoryHitDto {
  memory: MemoryDto;
  totalScore: number;
  recency: number;
  importance: number;
  relevance: number;
  affectCongruence: number;
  ftsScore: number;
  cosineScore: number;
}

export interface SecretDto {
  id: string;
  content: string;
  reply: string;
  createdAt: number;
}

export interface JournalEntryDto {
  id: string;
  timeLabel: string;
  moodLabel: string;
  activity: string;
  note: string;
  createdAt: number;
}

export interface TraceSpanDto {
  name: string;
  kind: 'perception' | 'retrieval' | 'llm' | 'tool' | 'affect' | 'consolidation' | 'proactive' | string;
  startOffsetMs: number;
  durationMs: number;
  status: 'ok' | 'warn' | 'error' | 'skipped' | string;
  detail: string;
}

export interface ToolCallLogDto {
  id: string;
  name: string;
  argumentsJson: string;
  resultJson: string;
  ok: boolean;
  durationMs: number;
  healed: boolean;
}

export interface ProactiveFactorDto {
  name: string;
  weight: number;
  rawValue: number;
  contribution: number;
  note: string;
}

export interface ProactiveEvalDto {
  id: string;
  timestamp: number;
  triggered: boolean;
  deliveryMode: 'SUPPRESSED' | 'PEEK_SILENT' | 'BUBBLE_SOFT' | 'NOTIF_CARD' | string;
  score: number;
  threshold: number;
  reason: string;
  targetLoopId?: string | null;
  targetLoopSummary?: string | null;
  simulatedContext?: string | null;
  factors: ProactiveFactorDto[];
  generatedText?: string | null;
}

export interface PromptSectionDto {
  name: string;
  approxTokens: number;
  budgetTokens: number;
  preview: string;
}

export interface TraceDto {
  id: string;
  kind: 'turn' | 'interaction' | 'proactive' | 'consolidation' | 'soul_sync' | string;
  source: string;
  userInput: string;
  assistantOutput: string;
  provider: string;
  model: string;
  startedAt: number;
  durationMs: number;
  promptTokens: number;
  completionTokens: number;
  reasoningContent?: string | null;
  spans: TraceSpanDto[];
  retrievedMemories: MemoryHitDto[];
  toolCalls: ToolCallLogDto[];
  affectDelta?: AffectDeltaDto | null;
  proactiveEval?: ProactiveEvalDto | null;
  promptSections: PromptSectionDto[];
  promptSnapshot: string;
  error?: string | null;
}

export interface SettingsDto {
  apiKey: string;
  hasApiKey: boolean;
  baseUrl: string;
  model: string;
  mode: 'auto' | 'live' | 'demo';
  enableReasoning: boolean;
  enableConsolidation: boolean;
  enableUsageStats: boolean;
  quietStartHour: number;
  quietEndHour: number;
  proactiveThreshold: number;
  proactiveCooldownMin: number;
  gatewayUrl?: string;
  ttsProvider?: string;
  ttsVoice?: string;
  asrProvider?: string;
}

export interface ProactiveStatusDto {
  ignoredStreak: number;
  lastTriggeredAt: number;
  effectiveCooldownMin: number;
  lastForegroundApp: string;
  lastForegroundLabel: string;
  threshold: number;
  recentEvals: ProactiveEvalDto[];
}

export interface OverlayStateDto {
  running: boolean;
  mode: 'active' | 'peek_left' | 'peek_right' | 'hidden';
}

export interface PermissionsDto {
  overlay: boolean;
  notification: boolean;
  usageStats: boolean;
}

export interface FoodItemDto {
  id: string;
  name: string;
  emoji: string;
  tag: string;
  hungerGain: number;
  affinityHint: string;
}

export interface GiftItemDto {
  id: string;
  name: string;
  image: string;
  desc: string;
  slot: string;
}

export interface OutfitItemDto {
  id: string;
  name: string;
  image: string;
  desc: string;
}

export interface ThemeItemDto {
  id: string;
  name: string;
  image: string;
  desc: string;
  statusPill: string;
}

export interface PersonaPresetDto {
  key: string;
  name: string;
  label: string;
  tagline: string;
  color: string;
  persona: PersonaDto;
}

export type OnboardingMoodChoice = 'busy' | 'low' | 'chat';

export interface OnboardingPayload {
  userNickname: string;
  petName: string;
  recentState: OnboardingMoodChoice;
}

export interface AppSnapshotDto {
  isNativeAndroid: boolean;
  onboarded?: boolean;
  hasCustomPin?: boolean;
  persona: PersonaDto;
  affect: AffectDto;
  room: RoomDto;
  coreMemory?: CoreMemoryDto;
  messages: MessageDto[];
  memories: MemoryDto[];
  openLoops: MemoryDto[];
  journal: JournalEntryDto[];
  traces: TraceDto[];
  settings: SettingsDto;
  proactiveStatus: ProactiveStatusDto;
  overlayState: OverlayStateDto;
  permissions: PermissionsDto;
  secretCount: number;
  foods: FoodItemDto[];
  gifts: GiftItemDto[];
  outfits: OutfitItemDto[];
  themes: ThemeItemDto[];
  personaPresets: PersonaPresetDto[];
}

export interface AgentStatusEvent {
  traceId: string;
  phase: 'perceiving' | 'retrieving' | 'thinking' | 'tool_calling' | 'responding' | 'consolidating' | 'idle';
  detail: string;
  toolName?: string;
}

export type EmbodiedAnchorId =
  | 'center'
  | 'desk'
  | 'pc_desk'
  | 'bed'
  | 'window'
  | 'cushion'
  | 'wardrobe';

export type EmbodiedExpressionId =
  | 'neutral'
  | 'happy'
  | 'shy'
  | 'angry_puff'
  | 'crying'
  | 'thinking'
  | 'sleepy';

export type MochiEvent =
  | {
      type: 'embodied_action';
      anchorId: 'center' | 'desk' | 'pc_desk' | 'bed' | 'window' | 'cushion' | 'wardrobe';
      wearHeadset?: boolean;
      expression?: 'neutral' | 'happy' | 'shy' | 'angry_puff' | 'crying' | 'thinking' | 'sleepy';
      activitySubtitle?: string;
      thought?: string;
    }
  | {
      type:
        | 'snapshot'
        | 'agent_status'
        | 'agent_token'
        | 'message_added'
        | 'affect_updated'
        | 'room_updated'
        | 'timer_tick'
        | 'trace_updated'
        | 'memory_updated'
        | 'core_memory_updated'
        | 'journal_updated'
        | 'proactive_fired'
        | 'proactive_scheduled'
        | 'sync_progress'
        | 'overlay_updated'
        | 'connection_test'
        | 'native_speech'
        | 'native_tts'
        | 'toast';
      [key: string]: unknown;
    };
