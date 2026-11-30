// Lightweight Web Audio API tactical synth (zero external audio files).

let ctx: AudioContext | null = null;
let audioEnabled = true;

export function setAudioEnabled(val: boolean): void {
  audioEnabled = val;
}

function getCtx(): AudioContext | null {
  if (!audioEnabled) return null;
  if (!ctx) {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;
    ctx = new AudioCtx();
  }
  if (ctx.state === 'suspended') {
    ctx.resume().catch(() => {});
  }
  return ctx;
}

function tone(
  freq: number,
  duration: number,
  type: OscillatorType = 'sine',
  gainVal = 0.08,
  endFreq?: number,
): void {
  const c = getCtx();
  if (!c) return;
  const now = c.currentTime;
  const osc = c.createOscillator();
  const gain = c.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, now);
  if (endFreq !== undefined) {
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), now + duration);
  }
  gain.gain.setValueAtTime(gainVal, now);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
  osc.connect(gain);
  gain.connect(c.destination);
  osc.start(now);
  osc.stop(now + duration);
}

export const sfx = {
  tick(urgent = false): void {
    tone(urgent ? 1040 : 720, 0.045, 'square', urgent ? 0.06 : 0.03);
  },
  snip(): void {
    tone(1400, 0.06, 'sawtooth', 0.08, 280);
  },
  blip(index = 0): void {
    tone(420 + (index % 8) * 65, 0.09, 'triangle', 0.07);
  },
  lock(stage = 0): void {
    tone(660 + stage * 180, 0.11, 'sine', 0.09, 880 + stage * 200);
  },
  success(): void {
    tone(523.25, 0.12, 'triangle', 0.09);
    setTimeout(() => tone(659.25, 0.12, 'triangle', 0.09), 90);
    setTimeout(() => tone(1046.5, 0.25, 'triangle', 0.1), 180);
  },
  boom(): void {
    tone(160, 0.45, 'sawtooth', 0.16, 28);
    setTimeout(() => tone(95, 0.55, 'square', 0.12, 22), 60);
  },
  warn(): void {
    tone(320, 0.12, 'sawtooth', 0.08, 220);
  },
};
