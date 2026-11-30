// Multi-layered Web Audio API tactical SFX engine (zero external audio files,
// instant playback on mobile WebViews with automatic first-gesture unlock).

let ctx: AudioContext | null = null;
let noiseBuffer: AudioBuffer | null = null;
let distCurve: Float32Array<ArrayBuffer> | null = null;
let audioEnabled = true;
let unlockBound = false;

export function setAudioEnabled(val: boolean): void {
  audioEnabled = val;
}

function getCtx(): AudioContext | null {
  if (!audioEnabled) return null;
  if (!ctx) {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;
    ctx = new AudioCtx();
  }
  if (ctx.state === 'suspended') {
    ctx.resume().catch(() => {});
  }
  return ctx;
}

export function bindAudioUnlock(): void {
  if (unlockBound) return;
  unlockBound = true;
  const unlock = () => {
    const c = getCtx();
    if (c && c.state === 'suspended') {
      c.resume().catch(() => {});
    }
  };
  document.addEventListener('pointerdown', unlock, { passive: true });
  document.addEventListener('touchstart', unlock, { passive: true });
  document.addEventListener('keydown', unlock, { passive: true });
}

function getNoiseBuffer(c: AudioContext): AudioBuffer {
  if (noiseBuffer && noiseBuffer.sampleRate === c.sampleRate) return noiseBuffer;
  const len = Math.floor(c.sampleRate * 1.6);
  const buf = c.createBuffer(1, len, c.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) {
    data[i] = Math.random() * 2 - 1;
  }
  noiseBuffer = buf;
  return buf;
}

function getSoftClipCurve(): Float32Array<ArrayBuffer> {
  if (distCurve) return distCurve;
  const n = 256;
  const curve = new Float32Array(new ArrayBuffer(n * 4));
  for (let i = 0; i < n; i++) {
    const x = (i * 2) / n - 1;
    curve[i] = Math.tanh(x * 2.6);
  }
  distCurve = curve;
  return curve;
}

function oscTone(
  c: AudioContext,
  startAt: number,
  duration: number,
  startFreq: number,
  endFreq: number,
  type: OscillatorType,
  peakGain: number,
): void {
  const osc = c.createOscillator();
  const gain = c.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(Math.max(20, startFreq), startAt);
  if (endFreq !== startFreq) {
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), startAt + duration);
  }
  gain.gain.setValueAtTime(0.0001, startAt);
  gain.gain.linearRampToValueAtTime(peakGain, startAt + Math.min(0.012, duration * 0.2));
  gain.gain.exponentialRampToValueAtTime(0.0001, startAt + duration);
  osc.connect(gain);
  gain.connect(c.destination);
  osc.start(startAt);
  osc.stop(startAt + duration + 0.02);
}

function noiseBurst(
  c: AudioContext,
  startAt: number,
  duration: number,
  filterType: BiquadFilterType,
  startHz: number,
  endHz: number,
  peakGain: number,
  q = 1.0,
  distort = false,
): void {
  const src = c.createBufferSource();
  src.buffer = getNoiseBuffer(c);

  const filter = c.createBiquadFilter();
  filter.type = filterType;
  filter.Q.setValueAtTime(q, startAt);
  filter.frequency.setValueAtTime(Math.max(30, startHz), startAt);
  if (endHz !== startHz) {
    filter.frequency.exponentialRampToValueAtTime(Math.max(30, endHz), startAt + duration);
  }

  const gain = c.createGain();
  gain.gain.setValueAtTime(0.0001, startAt);
  gain.gain.linearRampToValueAtTime(peakGain, startAt + Math.min(0.015, duration * 0.15));
  gain.gain.exponentialRampToValueAtTime(0.0001, startAt + duration);

  src.connect(filter);
  if (distort) {
    const shaper = c.createWaveShaper();
    shaper.curve = getSoftClipCurve();
    filter.connect(shaper);
    shaper.connect(gain);
  } else {
    filter.connect(gain);
  }
  gain.connect(c.destination);
  src.start(startAt);
  src.stop(startAt + duration + 0.03);
}

const SURGE_SCALE = [523.25, 587.33, 659.25, 783.99, 880.0, 1046.5, 1174.66, 1318.51];

export const sfx = {
  // Subtle tactical micro-switch click
  click(): void {
    const c = getCtx();
    if (!c) return;
    const t = c.currentTime;
    noiseBurst(c, t, 0.022, 'bandpass', 3200, 1800, 0.055, 2.2);
    oscTone(c, t, 0.025, 900, 420, 'triangle', 0.03);
  },

  // Mechanical countdown relay tick + urgent double-pip in final seconds
  tick(urgent = false): void {
    const c = getCtx();
    if (!c) return;
    const t = c.currentTime;
    noiseBurst(c, t, 0.018, 'bandpass', 3400, 2400, urgent ? 0.07 : 0.04, 3.0);
    if (urgent) {
      oscTone(c, t, 0.055, 1280, 1280, 'square', 0.075);
      oscTone(c, t + 0.07, 0.055, 1620, 1620, 'square', 0.065);
    } else {
      oscTone(c, t, 0.04, 860, 740, 'triangle', 0.045);
    }
  },

  // Engaging a bomb / arming puzzle
  arm(): void {
    const c = getCtx();
    if (!c) return;
    const t = c.currentTime;
    noiseBurst(c, t, 0.05, 'lowpass', 900, 260, 0.12, 1.2);
    oscTone(c, t + 0.02, 0.22, 240, 860, 'sawtooth', 0.055);
    oscTone(c, t + 0.22, 0.08, 1040, 1040, 'sine', 0.065);
  },

  // Metallic wire cutter snip + electric spark crackle
  snip(): void {
    const c = getCtx();
    if (!c) return;
    const t = c.currentTime;
    // Steel blade snap
    oscTone(c, t, 0.035, 2850, 1100, 'triangle', 0.11);
    oscTone(c, t, 0.04, 4120, 1650, 'square', 0.05);
    // Electric spark crackle
    noiseBurst(c, t + 0.012, 0.085, 'bandpass', 5200, 1900, 0.13, 1.8, true);
  },

  // Grid Surge pentatonic capacitor blip
  blip(index = 0): void {
    const c = getCtx();
    if (!c) return;
    const t = c.currentTime;
    const freq = SURGE_SCALE[index % SURGE_SCALE.length];
    oscTone(c, t, 0.11, freq, freq * 1.02, 'triangle', 0.09);
    oscTone(c, t, 0.06, freq * 2, freq * 2, 'sine', 0.03);
  },

  // Frequency Lock vault latch + rising harmonic
  lock(stage = 0): void {
    const c = getCtx();
    if (!c) return;
    const t = c.currentTime;
    const base = 520 + stage * 155;
    noiseBurst(c, t, 0.03, 'bandpass', 2600, 1400, 0.08, 2.5);
    oscTone(c, t, 0.12, base, base * 1.45, 'triangle', 0.11);
    oscTone(c, t + 0.05, 0.15, base * 1.5, base * 1.5, 'sine', 0.075);
  },

  // Steady Hands milestone ping (25 / 50 / 75%)
  milestone(step = 1): void {
    const c = getCtx();
    if (!c) return;
    const t = c.currentTime;
    const freq = 640 + step * 160;
    oscTone(c, t, 0.09, freq, freq * 1.12, 'sine', 0.06);
  },

  // Fakeout decoy / magnetic surge electric zap
  warn(): void {
    const c = getCtx();
    if (!c) return;
    const t = c.currentTime;
    oscTone(c, t, 0.14, 340, 190, 'sawtooth', 0.09);
    oscTone(c, t, 0.14, 358, 205, 'sawtooth', 0.07);
    noiseBurst(c, t, 0.09, 'bandpass', 2400, 900, 0.07, 2.0);
  },

  // Harsh tripwire buzz right on wrong tap/miss
  miss(): void {
    const c = getCtx();
    if (!c) return;
    const t = c.currentTime;
    oscTone(c, t, 0.24, 195, 130, 'sawtooth', 0.13);
    oscTone(c, t, 0.24, 211, 142, 'square', 0.09);
  },

  // Cinematic multi-stage bomb explosion (crack + sub shockwave + debris roar)
  boom(): void {
    const c = getCtx();
    if (!c) return;
    const t = c.currentTime;
    // 1. Detonator sharp crack
    noiseBurst(c, t, 0.09, 'highpass', 1800, 420, 0.26, 0.8, true);
    // 2. Sub-bass shockwave thump
    oscTone(c, t, 0.85, 135, 24, 'sine', 0.34);
    oscTone(c, t, 0.55, 92, 20, 'triangle', 0.22);
    // 3. Sustained low-passed blast roar & crumbling tail
    noiseBurst(c, t + 0.015, 1.35, 'lowpass', 1450, 75, 0.32, 0.7, true);
    // 4. Secondary debris rumble
    noiseBurst(c, t + 0.24, 0.85, 'bandpass', 320, 95, 0.14, 1.1, false);
  },

  // Bomb defused power-down + triumphant chord
  success(): void {
    const c = getCtx();
    if (!c) return;
    const t = c.currentTime;
    // Quick power-down relief sweep
    oscTone(c, t, 0.16, 740, 260, 'sine', 0.055);
    // Heroic arpeggio (C5 E5 G5 B5 C6)
    const notes = [523.25, 659.25, 783.99, 987.77, 1046.5];
    notes.forEach((n, i) => {
      oscTone(c, t + 0.08 + i * 0.065, i === notes.length - 1 ? 0.36 : 0.16, n, n, 'triangle', 0.095);
    });
  },

  // Hot-potato pass whoosh + confirmation chime
  passWhoosh(): void {
    const c = getCtx();
    if (!c) return;
    const t = c.currentTime;
    noiseBurst(c, t, 0.26, 'bandpass', 380, 2400, 0.14, 1.6);
    oscTone(c, t + 0.12, 0.15, 660, 990, 'triangle', 0.085);
  },

  // Kevlar Vest metallic ricochet deflection
  deflect(): void {
    const c = getCtx();
    if (!c) return;
    const t = c.currentTime;
    oscTone(c, t, 0.28, 2200, 580, 'sawtooth', 0.11);
    oscTone(c, t, 0.24, 3150, 890, 'triangle', 0.085);
    noiseBurst(c, t, 0.12, 'highpass', 3000, 1200, 0.12, 1.4);
  },

  // Telegram Stars purchase chime
  starBuy(): void {
    const c = getCtx();
    if (!c) return;
    const t = c.currentTime;
    oscTone(c, t, 0.11, 1174.66, 1174.66, 'sine', 0.09);
    oscTone(c, t + 0.08, 0.13, 1567.98, 1567.98, 'sine', 0.1);
    oscTone(c, t + 0.16, 0.28, 2093.0, 2093.0, 'triangle', 0.11);
  },
};
