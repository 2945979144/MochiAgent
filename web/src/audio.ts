// Procedural WebAudio Cozy Foley & Ambient Soundscape Engine
// Zero external MP3 dependencies — pure warm analog-style synthesis inspired by Finch / Animal Crossing / Loóna.

import type { RoomTheme } from './types';

class CozyAudioEngine {
  private ctx: AudioContext | null = null;
  private enabled = false;
  private ambientEnabled = false;
  private currentTheme: RoomTheme = 'sunset';
  private ambientStoppers: (() => void)[] = [];

  private ensureCtx(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (!this.ctx) {
      const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return null;
      this.ctx = new Ctor();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  isAmbientPlaying(): boolean {
    return this.ambientEnabled;
  }

  toggleAmbient(theme: RoomTheme): boolean {
    this.currentTheme = theme;
    this.ambientEnabled = !this.ambientEnabled;
    this.enabled = true;
    if (this.ambientEnabled) {
      this.startAmbientLoop(theme);
      this.playChime('warm');
    } else {
      this.stopAmbientLoop();
    }
    return this.ambientEnabled;
  }

  setTheme(theme: RoomTheme) {
    if (this.currentTheme === theme) return;
    this.currentTheme = theme;
    if (this.ambientEnabled) {
      this.startAmbientLoop(theme);
    }
  }

  private stopAmbientLoop() {
    for (const stop of this.ambientStoppers) {
      try {
        stop();
      } catch {
        // ignore
      }
    }
    this.ambientStoppers = [];
  }

  private startAmbientLoop(theme: RoomTheme) {
    this.stopAmbientLoop();
    const ctx = this.ensureCtx();
    if (!ctx) return;

    const master = ctx.createGain();
    master.gain.setValueAtTime(0.0001, ctx.currentTime);
    master.gain.exponentialRampToValueAtTime(0.055, ctx.currentTime + 1.2);
    master.connect(ctx.destination);

    const disposers: (() => void)[] = [];

    // Soft pink/brown noise bed (gentle rain for rainy, airy breeze for others)
    const bufferSize = ctx.sampleRate * 3;
    const noiseBuffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const output = noiseBuffer.getChannelData(0);
    let b0 = 0, b1 = 0, b2 = 0;
    for (let i = 0; i < bufferSize; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.99765 * b0 + white * 0.099046;
      b1 = 0.963 * b1 + white * 0.2965164;
      b2 = 0.57 * b2 + white * 1.0526913;
      output[i] = (b0 + b1 + b2 + white * 0.1848) * 0.06;
    }
    const noise = ctx.createBufferSource();
    noise.buffer = noiseBuffer;
    noise.loop = true;

    const filter = ctx.createBiquadFilter();
    filter.type = theme === 'rainy' ? 'bandpass' : 'lowpass';
    filter.frequency.value = theme === 'rainy' ? 920 : 380;
    filter.Q.value = theme === 'rainy' ? 0.7 : 0.4;

    const noiseGain = ctx.createGain();
    noiseGain.gain.value = theme === 'rainy' ? 0.85 : 0.24;
    noise.connect(filter);
    filter.connect(noiseGain);
    noiseGain.connect(master);
    noise.start();
    disposers.push(() => noise.stop());

    // Warm Rhodes-like fifth drone pad
    const freqs =
      theme === 'rainy'
        ? [174.61, 261.63, 329.63] // Fmaj7 warm rain
        : theme === 'starry'
          ? [146.83, 220.0, 277.18] // Dmaj lullaby
          : theme === 'sakura'
            ? [196.0, 293.66, 369.99] // Gmaj airy spring
            : [164.81, 246.94, 311.13]; // Emaj7 golden sunset

    freqs.forEach((f, idx) => {
      const osc = ctx.createOscillator();
      const lfo = ctx.createOscillator();
      const lfoGain = ctx.createGain();
      const g = ctx.createGain();

      osc.type = 'sine';
      osc.frequency.value = f;
      lfo.type = 'sine';
      lfo.frequency.value = 0.11 + idx * 0.04;
      lfoGain.gain.value = 0.08;
      g.gain.value = 0.16 / (idx + 1);

      lfo.connect(lfoGain);
      lfoGain.connect(g.gain);
      osc.connect(g);
      g.connect(master);

      osc.start();
      lfo.start();
      disposers.push(() => {
        osc.stop();
        lfo.stop();
      });
    });

    this.ambientStoppers.push(() => {
      try {
        master.gain.setTargetAtTime(0.0001, ctx.currentTime, 0.18);
      } catch {
        // ignore
      }
      window.setTimeout(() => {
        disposers.forEach((d) => {
          try {
            d();
          } catch {
            // ignore
          }
        });
        master.disconnect();
      }, 260);
    });
  }

  // Subtle wooden marimba / felt tap
  playTap() {
    if (!this.enabled && !this.ambientEnabled) return;
    const ctx = this.ensureCtx();
    if (!ctx) return;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    const now = ctx.currentTime;
    osc.frequency.setValueAtTime(520, now);
    osc.frequency.exponentialRampToValueAtTime(320, now + 0.045);
    g.gain.setValueAtTime(0.035, now);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.05);
    osc.connect(g);
    g.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.055);
  }

  // Soft warm head-pat purr/bloop
  playPat() {
    this.enabled = true;
    const ctx = this.ensureCtx();
    if (!ctx) return;
    const now = ctx.currentTime;
    [392.0, 523.25].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'triangle';
      const t = now + i * 0.055;
      osc.frequency.setValueAtTime(freq * 0.94, t);
      osc.frequency.exponentialRampToValueAtTime(freq * 1.06, t + 0.09);
      g.gain.setValueAtTime(0.045, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.14);
      osc.connect(g);
      g.connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.15);
    });
    if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
      try {
        navigator.vibrate(12);
      } catch {
        // ignore
      }
    }
  }

  // Reward / memory / gift chime
  playChime(kind: 'warm' | 'sparkle' = 'warm') {
    if (!this.enabled && !this.ambientEnabled) return;
    const ctx = this.ensureCtx();
    if (!ctx) return;
    const now = ctx.currentTime;
    const notes = kind === 'sparkle' ? [523.25, 659.25, 783.99, 1046.5] : [440, 554.37, 659.25];
    notes.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sine';
      const t = now + i * 0.065;
      osc.frequency.setValueAtTime(freq, t);
      g.gain.setValueAtTime(0.04, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.36);
      osc.connect(g);
      g.connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.38);
    });
  }

  // Tactile Polaroid mechanical shutter click-clack
  playShutter() {
    this.enabled = true;
    const ctx = this.ensureCtx();
    if (!ctx) return;
    const now = ctx.currentTime;

    const makeClick = (offset: number, peakFreq: number, amp: number) => {
      const len = Math.floor(ctx.sampleRate * 0.045);
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i++) {
        const env = Math.exp(-i / (ctx.sampleRate * 0.008));
        data[i] = (Math.random() * 2 - 1) * env;
      }
      const src = ctx.createBufferSource();
      src.buffer = buf;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = peakFreq;
      bp.Q.value = 1.6;
      const g = ctx.createGain();
      g.gain.value = amp;
      src.connect(bp);
      bp.connect(g);
      g.connect(ctx.destination);
      src.start(now + offset);
    };

    makeClick(0, 1850, 0.28);
    makeClick(0.055, 1280, 0.22);
  }
}

export const cozyAudio = new CozyAudioEngine();
