// Category 3 Gateway Client: Unified Neural Speech & Emotion Recognition (ASR)
// Captures clean 16kHz PCM WAV via WebAudio (no WebM/codec incompatibilities, no Android system beep)
// and transcribes via Mochi Model Gateway (`sense-voice` or `paraformer-zh`).

import { loadVoiceGatewayPrefs } from './config';
import type { AsrTranscribeResult } from './types';

export interface AsrSessionCallbacks {
  provider?: string;
  onListening?: () => void;
  onTranscribing?: () => void;
  onResult: (res: AsrTranscribeResult) => void;
  onError: (code: string, hint: string) => void;
}

export interface ActiveAsrRecorder {
  stopAndTranscribe: () => void;
  cancel: () => void;
}

function encodeWav16kMono(chunks: Float32Array[], inputSampleRate: number): Blob {
  let totalLen = 0;
  for (const c of chunks) totalLen += c.length;
  const merged = new Float32Array(totalLen);
  let offset = 0;
  for (const c of chunks) {
    merged.set(c, offset);
    offset += c.length;
  }

  // Downsample linearly to 16000 Hz
  const targetRate = 16000;
  const outLen =
    inputSampleRate === targetRate
      ? merged.length
      : Math.max(1, Math.round((merged.length * targetRate) / inputSampleRate));
  const pcm16 = new Int16Array(outLen);
  const ratio = merged.length / outLen;
  for (let i = 0; i < outLen; i++) {
    const srcIdx = Math.min(merged.length - 1, Math.floor(i * ratio));
    const s = Math.max(-1, Math.min(1, merged[srcIdx]));
    pcm16[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }

  const byteLen = pcm16.length * 2;
  const buffer = new ArrayBuffer(44 + byteLen);
  const view = new DataView(buffer);
  const writeStr = (pos: number, str: string) => {
    for (let i = 0; i < str.length; i++) view.setUint8(pos + i, str.charCodeAt(i));
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + byteLen, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, targetRate, true);
  view.setUint32(28, targetRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, byteLen, true);

  new Int16Array(buffer, 44).set(pcm16);
  return new Blob([buffer], { type: 'audio/wav' });
}

export async function startGatewayAsrSession(cb: AsrSessionCallbacks): Promise<ActiveAsrRecorder | null> {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
    cb.onError('mic_unsupported', '当前环境不支持麦克风采集');
    return null;
  }

  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    });
  } catch {
    cb.onError('mic_denied', '麦克风权限未开启');
    return null;
  }

  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new AudioCtx();
  const source = ctx.createMediaStreamSource(stream);
  const processor = ctx.createScriptProcessor(4096, 1, 1);
  const chunks: Float32Array[] = [];

  let finished = false;
  let heardVoice = false;
  let silentFramesAfterVoice = 0;
  const startedAt = performance.now();

  const cleanupAudio = () => {
    try {
      processor.disconnect();
      source.disconnect();
    } catch {
      // ignore
    }
    stream.getTracks().forEach((t) => t.stop());
    ctx.close().catch(() => {});
  };

  const finishAndUpload = async () => {
    if (finished) return;
    finished = true;
    const sampleRate = ctx.sampleRate || 48000;
    cleanupAudio();

    if (!heardVoice || chunks.length === 0) {
      cb.onError('no-speech', '没听清呢，可以靠近一点再说一句～');
      return;
    }

    cb.onTranscribing?.();
    const wavBlob = encodeWav16kMono(chunks, sampleRate);
    const prefs = loadVoiceGatewayPrefs();
    const provider = cb.provider || prefs.asrProvider || 'sense-voice';

    const form = new FormData();
    form.append('provider', provider);
    form.append('file', wavBlob, 'speech.wav');

    try {
      const resp = await fetch(`${prefs.gatewayUrl}/v1/asr/transcribe`, {
        method: 'POST',
        body: form,
      });
      if (!resp.ok) {
        cb.onError('gateway_error', `语音网关响应异常 (${resp.status})`);
        return;
      }
      const res = (await resp.json()) as AsrTranscribeResult;
      if (!res.ok || !res.text.trim()) {
        cb.onError('no-speech', res.error || '没听清呢，可以再试一次～');
        return;
      }
      cb.onResult(res);
    } catch {
      cb.onError('gateway_offline', '本地语音网关未连接');
    }
  };

  processor.onaudioprocess = (ev) => {
    if (finished) return;
    const input = ev.inputBuffer.getChannelData(0);
    chunks.push(new Float32Array(input));

    let sumSq = 0;
    for (let i = 0; i < input.length; i++) sumSq += input[i] * input[i];
    const rms = Math.sqrt(sumSq / input.length);

    if (rms > 0.014) {
      heardVoice = true;
      silentFramesAfterVoice = 0;
    } else if (heardVoice) {
      silentFramesAfterVoice++;
      // ~1.1s of silence after speaking -> auto end turn
      const frameMs = (input.length / (ctx.sampleRate || 48000)) * 1000;
      if (silentFramesAfterVoice * frameMs >= 1150) {
        void finishAndUpload();
      }
    }

    if (performance.now() - startedAt > 15000) {
      void finishAndUpload();
    }
  };

  source.connect(processor);
  processor.connect(ctx.destination);
  cb.onListening?.();

  return {
    stopAndTranscribe: () => {
      void finishAndUpload();
    },
    cancel: () => {
      if (finished) return;
      finished = true;
      cleanupAudio();
    },
  };
}
