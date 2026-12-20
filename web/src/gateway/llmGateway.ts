import type { SettingsDto } from '../types';

const SETTINGS_STORAGE_KEY = 'mochi_web_settings_v1';

export function getEnvDefaultApiKey(): string {
  try {
    const v = (import.meta as unknown as { env?: Record<string, string> }).env?.VITE_DEFAULT_DEEPSEEK_KEY;
    return typeof v === 'string' ? v.trim() : '';
  } catch {
    return '';
  }
}

export function getEffectiveWebApiKey(settings: SettingsDto): string {
  return settings.apiKey.trim() || getEnvDefaultApiKey();
}

export function loadPersistedWebSettings(defaults: SettingsDto): SettingsDto {
  const preseeded = getEnvDefaultApiKey().length > 0;
  try {
    const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) {
      return { ...defaults, hasApiKey: defaults.apiKey.trim().length > 0 || preseeded };
    }
    const parsed = JSON.parse(raw) as Partial<SettingsDto>;
    const apiKey = typeof parsed.apiKey === 'string' ? parsed.apiKey.trim() : defaults.apiKey;
    return {
      ...defaults,
      ...parsed,
      apiKey,
      hasApiKey: apiKey.length > 0 || preseeded,
    };
  } catch {
    return { ...defaults, hasApiKey: preseeded };
  }
}

export function savePersistedWebSettings(settings: SettingsDto): void {
  try {
    localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // ignore
  }
}

export interface StreamedToolCall {
  id: string;
  name: string;
  argumentsJson: string;
}

export interface WebLlmResult {
  content: string | null;
  reasoningContent: string | null;
  toolCalls: StreamedToolCall[];
  promptTokens: number;
  completionTokens: number;
  modelName: string;
}

export const WEB_OPENAI_TOOLS = [
  {
    type: 'function',
    function: {
      name: 'upsert_core_memory',
      description: '更新常驻上下文的 MemGPT 核心用户画像块（知识三元组）。当用户透露长期身份、饮食过敏/禁忌（如花生过敏）、核心饮品口味变更或作息特征时调用，确保跨轮 100% 永不遗忘并主动预警。',
      parameters: {
        type: 'object',
        properties: {
          slot_key: { type: 'string', description: '英文槽位键，如 diet_allergy / drink_preference / sleep_habit' },
          label: { type: 'string', description: '中文维度名，如 饮食禁忌 / 饮品偏好' },
          value: { type: 'string', description: '最新核心事实描述' },
          user_summary: { type: 'string', description: '可选：更新一句话用户整体画像摘要' },
        },
        required: ['slot_key', 'label', 'value'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'recall_memories',
      description: '按需深度检索用户的长期记忆、历史偏好、约定与吐槽（自动隔离私密树洞）。',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: '检索关键词或问题' },
          limit: { type: 'integer', description: '返回条数 1-6' },
        },
        required: ['query'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'save_memory',
      description: '保存用户新的长期偏好事实(semantic)或值得纪念的事件(episodic)，同类偏好变更会自动覆盖旧记忆。',
      parameters: {
        type: 'object',
        properties: {
          type: { type: 'string', enum: ['semantic', 'episodic'] },
          content: { type: 'string', description: '精炼的一句话记忆内容' },
          importance: { type: 'number', description: '重要度 0.1-1.0' },
          tags: { type: 'array', items: { type: 'string' } },
        },
        required: ['type', 'content', 'importance'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'track_open_loop',
      description: '记录尚未闭环的约定(promise)、吐槽(vent)或困扰(issue)，供主动关心引擎跟进。',
      parameters: {
        type: 'object',
        properties: {
          category: { type: 'string', enum: ['promise', 'vent', 'issue'] },
          summary: { type: 'string' },
          urgency: { type: 'number', description: '0.1-1.0' },
        },
        required: ['category', 'summary', 'urgency'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'resolve_open_loop',
      description: '当用户反馈之前的约定已完成或困扰已解决时闭环事项。',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string' },
          outcome: { type: 'string' },
        },
        required: ['query', 'outcome'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'set_mood_and_expression',
      description: '调整伴侣的内部 PAD 情绪状态与实时3D面部表情（含 angry=鼓腮帮子生气、crying=耳朵下垂委屈掉眼泪）。',
      parameters: {
        type: 'object',
        properties: {
          mood: {
            type: 'string',
            enum: ['idle', 'happy', 'shy', 'thinking', 'sassy', 'sleepy', 'angry', 'crying'],
          },
          valence_delta: { type: 'number' },
          arousal_delta: { type: 'number' },
          affinity_delta: { type: 'number' },
          reason: { type: 'string' },
        },
        required: ['mood', 'valence_delta', 'arousal_delta', 'reason'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'perform_room_action',
      description:
        '控制麻薯在3D房间里走去指定位置做动作（如戴上猫耳耳机坐电脑桌打游戏、钻进被窝盖被子睡觉、坐书桌写手账、趴窗边看风景/看月亮、坐地毯软垫、走过来面对面聊天）并切换面部表情。当用户邀请打游戏、催去睡觉、让去做某事或表达情绪时必须调用！',
      parameters: {
        type: 'object',
        properties: {
          target: {
            type: 'string',
            enum: ['pc_desk', 'bed', 'desk', 'window', 'cushion', 'center', 'wardrobe'],
            description:
              'pc_desk=戴耳机坐电竞电脑桌打游戏/看剧, bed=上床盖被子睡觉, desk=坐书桌写手账日记, window=趴窗边看风景/月亮, cushion=坐地毯软垫放松, center=走过来面对面说话',
          },
          wear_headset: {
            type: 'boolean',
            description: '是否戴上3D猫耳电竞耳机（在pc_desk打游戏/听歌/看剧时设为true）',
          },
          mood: {
            type: 'string',
            enum: ['happy', 'shy', 'angry', 'crying', 'sleepy', 'thinking', 'sassy', 'idle'],
          },
          subtitle: {
            type: 'string',
            description: '简短状态描述，如“正戴着猫耳耳机陪你打游戏”',
          },
        },
        required: ['target'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'control_companion_timer',
      description: '开启、暂停、继续或结束陪伴计时器。',
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['start', 'pause', 'resume', 'stop'] },
          activity: { type: 'string', enum: ['focus', 'watch_drama', 'gaming', 'sleep'] },
          duration_minutes: { type: 'integer' },
        },
        required: ['action'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'change_room_scene',
      description: '切换小屋背景氛围。',
      parameters: {
        type: 'object',
        properties: {
          theme: { type: 'string', enum: ['sunset', 'rainy', 'sakura', 'starry'] },
        },
        required: ['theme'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'write_journal_entry',
      description: '以麻薯的口吻往今日手账里写一条小记录。',
      parameters: {
        type: 'object',
        properties: {
          activity: { type: 'string' },
          note: { type: 'string' },
          mood_label: { type: 'string' },
        },
        required: ['activity', 'note'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'suggest_quick_replies',
      description: '为用户提供 2-3 个自然口语化、不超过 8 字的快捷回复反应（如“抱抱”“你在干嘛呀”“才没有”）。',
      parameters: {
        type: 'object',
        properties: {
          options: { type: 'array', items: { type: 'string', description: '不超过8字的口语化简短回应' } },
        },
        required: ['options'],
      },
    },
  },
];

function resolveEndpoint(baseUrl: string): string {
  const clean = (baseUrl || 'https://api.deepseek.com/v1').trim().replace(/\/+$/, '');
  return clean.endsWith('/chat/completions') ? clean : `${clean}/chat/completions`;
}

export async function pingDeepSeekWeb(settings: SettingsDto): Promise<{ ok: boolean; latencyMs: number; message: string; model: string }> {
  const key = getEffectiveWebApiKey(settings);
  if (!key) {
    return { ok: false, latencyMs: 0, message: '请先输入 DeepSeek API Key', model: settings.model };
  }
  const t0 = performance.now();
  try {
    const resp = await fetch(resolveEndpoint(settings.baseUrl), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${key}`,
      },
      body: JSON.stringify({
        model: settings.model || 'deepseek-chat',
        messages: [{ role: 'user', content: 'reply with ok' }],
        max_tokens: 8,
      }),
    });
    const ms = Math.round(performance.now() - t0);
    if (!resp.ok) {
      const txt = await resp.text();
      return { ok: false, latencyMs: ms, message: `HTTP ${resp.status}: ${txt.slice(0, 140)}`, model: settings.model };
    }
    const data = (await resp.json()) as { model?: string; choices?: { message?: { content?: string } }[] };
    const m = data.model || settings.model;
    const echo = data.choices?.[0]?.message?.content?.trim().slice(0, 20) || 'ok';
    return { ok: true, latencyMs: ms, message: `云端直连成功 · ${m} (${ms}ms · "${echo}")`, model: m };
  } catch (err) {
    const ms = Math.round(performance.now() - t0);
    return { ok: false, latencyMs: ms, message: err instanceof Error ? err.message : '网络连接失败', model: settings.model };
  }
}

export async function streamDeepSeekWebCompletion(
  messages: Record<string, unknown>[],
  allowTools: boolean,
  settings: SettingsDto,
  onDelta: (delta: string, full: string) => void,
): Promise<WebLlmResult> {
  const model = (settings.model || 'deepseek-chat').trim();
  const isReasoner = model.toLowerCase().includes('reasoner');
  const body: Record<string, unknown> = {
    model,
    messages,
    max_tokens: 420,
    stream: true,
  };
  if (!isReasoner) {
    body.temperature = 0.78;
    if (allowTools) {
      body.tools = WEB_OPENAI_TOOLS;
      body.tool_choice = 'auto';
    }
  }

  const resp = await fetch(resolveEndpoint(settings.baseUrl), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${getEffectiveWebApiKey(settings)}`,
    },
    body: JSON.stringify(body),
  });

  if (!resp.ok || !resp.body) {
    const errTxt = await resp.text().catch(() => '');
    throw new Error(`HTTP ${resp.status}: ${errTxt.slice(0, 180)}`);
  }

  const reader = resp.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  let content = '';
  let reasoning = '';
  let resolvedModel = model;
  let promptTokens = 0;
  let completionTokens = 0;
  const toolSlots = new Map<number, { id: string; name: string; args: string }>();

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() ?? '';
    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line.startsWith('data:')) continue;
      const payload = line.slice(5).trim();
      if (!payload || payload === '[DONE]') continue;
      let chunk: Record<string, unknown>;
      try {
        chunk = JSON.parse(payload) as Record<string, unknown>;
      } catch {
        continue;
      }
      if (typeof chunk.model === 'string') resolvedModel = chunk.model;
      const usage = chunk.usage as { prompt_tokens?: number; completion_tokens?: number } | undefined;
      if (usage) {
        if (typeof usage.prompt_tokens === 'number') promptTokens = usage.prompt_tokens;
        if (typeof usage.completion_tokens === 'number') completionTokens = usage.completion_tokens;
      }
      const choices = chunk.choices as { delta?: Record<string, unknown> }[] | undefined;
      const delta = choices?.[0]?.delta;
      if (!delta) continue;
      if (typeof delta.reasoning_content === 'string' && delta.reasoning_content.length > 0) {
        reasoning += delta.reasoning_content;
      }
      if (typeof delta.content === 'string' && delta.content.length > 0) {
        content += delta.content;
        onDelta(delta.content, content);
      }
      const tcs = delta.tool_calls as { index?: number; id?: string; function?: { name?: string; arguments?: string } }[] | undefined;
      if (Array.isArray(tcs)) {
        tcs.forEach((tc, idx) => {
          const slotIdx = typeof tc.index === 'number' ? tc.index : idx;
          const prev = toolSlots.get(slotIdx) ?? { id: '', name: '', args: '' };
          if (tc.id) prev.id = tc.id;
          if (tc.function?.name) prev.name += tc.function.name;
          if (tc.function?.arguments) prev.args += tc.function.arguments;
          toolSlots.set(slotIdx, prev);
        });
      }
    }
  }

  const toolCalls: StreamedToolCall[] = Array.from(toolSlots.values())
    .filter((s) => s.name.trim().length > 0)
    .map((s, i) => ({
      id: s.id || `call_web_${Date.now()}_${i}`,
      name: s.name.trim(),
      argumentsJson: s.args.trim() || '{}',
    }));

  return {
    content: content.trim() ? content : null,
    reasoningContent: reasoning.trim() ? reasoning : null,
    toolCalls,
    promptTokens: promptTokens || Math.ceil(JSON.stringify(messages).length / 3.2),
    completionTokens: completionTokens || Math.ceil(content.length * 1.1),
    modelName: resolvedModel,
  };
}
