import type { VoiceGatewayPrefs } from './types';

const VOICE_PREFS_KEY = 'mochi_voice_gateway_prefs_v1';

function defaultGatewayBaseUrl(): string {
  if (typeof window === 'undefined') return 'http://127.0.0.1:8787';
  const proto = window.location.protocol;
  const host = window.location.hostname;
  // On Android WebViewAssetLoader (`appassets.androidplatform.net`), connect to emulator host or LAN gateway
  if (host.includes('androidplatform.net')) {
    return 'http://10.0.2.2:8787';
  }
  // On Vite dev server (`127.0.0.1:5188`), use same-origin `/api/gateway` proxy
  if ((proto === 'http:' || proto === 'https:') && (host === '127.0.0.1' || host === 'localhost')) {
    return '/api/gateway';
  }
  return 'http://127.0.0.1:8787';
}

const DEFAULT_PREFS: VoiceGatewayPrefs = {
  gatewayUrl: defaultGatewayBaseUrl(),
  ttsProvider: 'vits-anime',
  ttsVoice: 'theresa',
  ttsSpeed: 1.0,
  asrProvider: 'sense-voice',
};

export function loadVoiceGatewayPrefs(): VoiceGatewayPrefs {
  try {
    const raw = localStorage.getItem(VOICE_PREFS_KEY);
    if (!raw) return { ...DEFAULT_PREFS };
    const parsed = JSON.parse(raw) as Partial<VoiceGatewayPrefs>;
    return {
      ...DEFAULT_PREFS,
      ...parsed,
      gatewayUrl: (parsed.gatewayUrl || DEFAULT_PREFS.gatewayUrl).trim().replace(/\/+$/, ''),
    };
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

export function saveVoiceGatewayPrefs(patch: Partial<VoiceGatewayPrefs>): VoiceGatewayPrefs {
  const next: VoiceGatewayPrefs = {
    ...loadVoiceGatewayPrefs(),
    ...patch,
  };
  next.gatewayUrl = (next.gatewayUrl || defaultGatewayBaseUrl()).trim().replace(/\/+$/, '');
  try {
    localStorage.setItem(VOICE_PREFS_KEY, JSON.stringify(next));
  } catch {
    // ignore storage quota errors
  }
  window.dispatchEvent(new CustomEvent('mochi-voice-prefs-changed', { detail: next }));
  return next;
}
