// Interactive HTML5 Canvas + DOM engines for all 4 deterministic 15s micro-puzzles.

import { evalFrequencyWave } from '../../tgcloud/lib/game.js';
import { sfx } from './audio';
import { haptic, startTiltSensor, type MotionHandle } from './telegram';
import type {
  FrequencyLockSpec,
  GridSurgeSpec,
  PuzzleSpec,
  SteadyHandsSpec,
  WireCutSpec,
} from './types';

export interface PuzzleCallbacks {
  onComplete: (submission: Record<string, unknown>) => void;
  onFail: (submission: Record<string, unknown>) => void;
}

export interface MountedPuzzle {
  destroy: () => void;
}

const WIRE_PALETTE: Record<string, { main: string; glow: string; label: string }> = {
  red: { main: '#ff3355', glow: 'rgba(255, 51, 85, 0.5)', label: 'RED' },
  blue: { main: '#2997ff', glow: 'rgba(41, 151, 255, 0.5)', label: 'BLUE' },
  yellow: { main: '#ffd166', glow: 'rgba(255, 209, 102, 0.5)', label: 'YELLOW' },
  green: { main: '#00f5a0', glow: 'rgba(0, 245, 160, 0.5)', label: 'GREEN' },
  white: { main: '#eef4ff', glow: 'rgba(238, 244, 255, 0.4)', label: 'WHITE' },
  purple: { main: '#b967ff', glow: 'rgba(185, 103, 255, 0.5)', label: 'PURPLE' },
};

// 1. WIRE CUT
function mountWireCut(
  host: HTMLElement,
  spec: WireCutSpec,
  startedAt: number,
  cb: PuzzleCallbacks,
): MountedPuzzle {
  let done = false;
  const cutIndices: number[] = [];

  host.innerHTML = `
    <div class="puzzle-card">
      <div class="serial-bar">
        <span class="badge-mono">SERIAL: <strong>${spec.serial}</strong></span>
        <span class="badge-mono">CUTS: <strong id="wire-progress">0/${spec.requiredCuts}</strong></span>
      </div>
      <div class="manual-box">
        ${spec.rules.map((r, i) => `<p class="manual-rule"><span class="rule-num">${i + 1}.</span> ${r}</p>`).join('')}
      </div>
      <div class="wire-rack" id="wire-rack"></div>
    </div>
  `;

  const rack = host.querySelector('#wire-rack') as HTMLElement;
  const progressEl = host.querySelector('#wire-progress') as HTMLElement;

  spec.wires.forEach((color, idx) => {
    const pal = WIRE_PALETTE[color] || WIRE_PALETTE.white;
    const isDecoy = spec.decoyIndex === idx;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `wire-row${isDecoy ? ' wire-decoy' : ''}`;
    btn.setAttribute('aria-label', `Wire ${idx + 1} ${pal.label}`);
    btn.innerHTML = `
      <span class="wire-terminal">#${idx + 1}</span>
      <span class="wire-cable" style="--wire-color:${pal.main};--wire-glow:${pal.glow}">
        <span class="wire-tag">${pal.label}${isDecoy ? ' ⚠ CUT!' : ''}</span>
      </span>
      <span class="wire-terminal">✂</span>
    `;

    btn.addEventListener('click', () => {
      if (done || btn.classList.contains('is-cut')) return;
      btn.classList.add('is-cut');
      sfx.snip();
      haptic.impact('medium');
      cutIndices.push(idx);
      progressEl.textContent = `${cutIndices.length}/${spec.requiredCuts}`;

      if (cutIndices.length >= spec.requiredCuts) {
        done = true;
        const elapsedMs = Math.max(650, Date.now() - startedAt);
        cb.onComplete({ cutIndices, elapsedMs });
      }
    });
    rack.appendChild(btn);
  });

  return {
    destroy() {
      done = true;
    },
  };
}

// 2. GRID SURGE
function mountGridSurge(
  host: HTMLElement,
  spec: GridSurgeSpec,
  startedAt: number,
  cb: PuzzleCallbacks,
): MountedPuzzle {
  let done = false;
  let playing = true;
  const tapped: number[] = [];
  const timers: number[] = [];

  host.innerHTML = `
    <div class="puzzle-card">
      <div class="serial-bar">
        <span class="badge-mono" id="grid-status">WATCH CYAN SURGE</span>
        <span class="badge-mono" id="grid-count">0/${spec.sequence.length}</span>
      </div>
      ${
        spec.decoyCell !== null
          ? `<div class="fakeout-strip">🎭 FAKEOUT: Skip the AMBER ⚠ glitch node!</div>`
          : ''
      }
      <div class="stage-pips" id="grid-pips">
        ${spec.sequence.map((_, i) => `<span class="pip" data-gpip="${i}"></span>`).join('')}
      </div>
      <div class="surge-grid" id="surge-grid" style="--grid-n:${spec.gridSize}"></div>
    </div>
  `;

  const gridEl = host.querySelector('#surge-grid') as HTMLElement;
  const statusEl = host.querySelector('#grid-status') as HTMLElement;
  const countEl = host.querySelector('#grid-count') as HTMLElement;
  const cells: HTMLButtonElement[] = [];

  for (let i = 0; i < spec.gridSize * spec.gridSize; i++) {
    const cell = document.createElement('button');
    cell.type = 'button';
    cell.className = 'surge-cell';
    cell.dataset.idx = String(i);
    cell.innerHTML = `<span>${i + 1}</span>`;
    cell.disabled = true;

    cell.addEventListener('click', () => {
      if (done || playing) return;
      tapped.push(i);
      cell.classList.add('is-tapped');
      setTimeout(() => cell.classList.remove('is-tapped'), 180);
      sfx.blip(i);
      haptic.impact('light');
      countEl.textContent = `${tapped.length}/${spec.sequence.length}`;

      const stepIdx = tapped.length - 1;
      if (tapped[stepIdx] !== spec.sequence[stepIdx]) {
        done = true;
        cell.classList.add('is-error');
        sfx.boom();
        haptic.notify('error');
        cb.onFail({ tappedSequence: tapped, elapsedMs: Date.now() - startedAt, failed: true });
        return;
      }

      host.querySelector(`[data-gpip="${stepIdx}"]`)?.classList.add('is-locked');

      if (tapped.length >= spec.sequence.length) {
        done = true;
        cb.onComplete({
          tappedSequence: tapped,
          elapsedMs: Math.max(650, Date.now() - startedAt),
        });
      }
    });

    cells.push(cell);
    gridEl.appendChild(cell);
  }

  // Build playback timeline (inject decoy amber flash if fakeout active)
  const timeline: Array<{ cell: number; decoy: boolean }> = [];
  spec.sequence.forEach((cellIdx, step) => {
    if (spec.decoyStep === step && spec.decoyCell !== null) {
      timeline.push({ cell: spec.decoyCell, decoy: true });
    }
    timeline.push({ cell: cellIdx, decoy: false });
  });

  const gapMs = Math.max(90, Math.round(spec.flashMs * 0.35));
  let cursor = 260;

  timeline.forEach((ev) => {
    const tOn = window.setTimeout(() => {
      if (done) return;
      const el = cells[ev.cell];
      el.classList.add(ev.decoy ? 'is-decoy-flash' : 'is-flash');
      if (ev.decoy) {
        el.innerHTML = '<span>⚠</span>';
        sfx.warn();
      } else {
        sfx.blip(ev.cell);
      }
    }, cursor);
    const tOff = window.setTimeout(() => {
      const el = cells[ev.cell];
      if (!el) return;
      el.classList.remove('is-flash', 'is-decoy-flash');
      if (ev.decoy) el.innerHTML = `<span>${ev.cell + 1}</span>`;
    }, cursor + spec.flashMs);
    timers.push(tOn, tOff);
    cursor += spec.flashMs + gapMs;
  });

  const tReady = window.setTimeout(() => {
    if (done) return;
    playing = false;
    statusEl.textContent = 'TAP CYAN SEQUENCE NOW!';
    statusEl.classList.add('status-live');
    cells.forEach((c) => (c.disabled = false));
    haptic.impact('medium');
  }, cursor + 80);
  timers.push(tReady);

  return {
    destroy() {
      done = true;
      timers.forEach((id) => clearTimeout(id));
    },
  };
}

// 3. FREQUENCY LOCK
function mountFrequencyLock(
  host: HTMLElement,
  spec: FrequencyLockSpec,
  startedAt: number,
  cb: PuzzleCallbacks,
): MountedPuzzle {
  let done = false;
  let rafId = 0;
  let stageIdx = 0;
  const locks: Array<{ stageIndex: number; tMs: number }> = [];

  host.innerHTML = `
    <div class="puzzle-card">
      <div class="serial-bar">
        <span class="badge-mono">OSCILLOSCOPE LOCK</span>
        <span class="badge-mono" id="freq-stage">LOCK 1/${spec.locksRequired}</span>
      </div>
      <div class="stage-pips" id="freq-pips">
        ${spec.stages.map((_, i) => `<span class="pip" data-pip="${i}"></span>`).join('')}
      </div>
      <canvas class="tactical-canvas" id="freq-canvas" width="320" height="190"></canvas>
      <button type="button" class="btn-slam" id="freq-lock-btn">⚡ LOCK SIGNAL</button>
    </div>
  `;

  const canvas = host.querySelector('#freq-canvas') as HTMLCanvasElement;
  const stageEl = host.querySelector('#freq-stage') as HTMLElement;
  const lockBtn = host.querySelector('#freq-lock-btn') as HTMLButtonElement;
  const ctx = canvas.getContext('2d')!;

  let lockFlashUntil = 0;
  let missFreeze: { needle: number; targetCenter: number } | null = null;
  let missTimer: number | null = null;

  const draw = () => {
    if (done && !missFreeze) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const rect = canvas.getBoundingClientRect();
    const w = Math.max(260, Math.round(rect.width));
    const h = Math.max(170, Math.round(rect.height));
    if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
      canvas.width = w * dpr;
      canvas.height = h * dpr;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const tMs = Math.max(0, Date.now() - startedAt);
    const stage = spec.stages[Math.min(stageIdx, spec.stages.length - 1)];
    const needle = missFreeze ? missFreeze.needle : evalFrequencyWave(stage, tMs);

    // Background grid
    ctx.fillStyle = '#070a0f';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = 'rgba(0, 212, 255, 0.12)';
    ctx.lineWidth = 1;
    for (let x = 20; x < w; x += 24) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
      ctx.stroke();
    }
    for (let y = 20; y < h; y += 24) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }

    // Target green lock zone
    const zoneLeft = (stage.targetCenter - stage.halfWidth) * w;
    const zoneW = stage.halfWidth * 2 * w;
    ctx.fillStyle = 'rgba(0, 245, 160, 0.22)';
    ctx.fillRect(zoneLeft, 12, zoneW, h - 24);
    ctx.strokeStyle = '#00f5a0';
    ctx.lineWidth = 2;
    ctx.strokeRect(zoneLeft, 12, zoneW, h - 24);

    // Fakeout decoy zone
    if (stage.decoyCenter !== null) {
      const decLeft = (stage.decoyCenter - stage.halfWidth) * w;
      ctx.fillStyle = 'rgba(255, 183, 3, 0.18)';
      ctx.fillRect(decLeft, 12, zoneW, h - 24);
      ctx.strokeStyle = '#ffb703';
      ctx.setLineDash([5, 4]);
      ctx.strokeRect(decLeft, 12, zoneW, h - 24);
      ctx.setLineDash([]);
    }

    // Decorative waveform
    ctx.beginPath();
    ctx.strokeStyle = '#00d4ff';
    ctx.lineWidth = 2;
    for (let x = 0; x <= w; x += 4) {
      const y = h / 2 + Math.sin((x / w) * 14 + (tMs / 1000) * stage.freq * 2) * (h * 0.24);
      if (x === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();

    // Vertical oscillating needle
    const nx = needle * w;
    const inZone = Math.abs(needle - stage.targetCenter) <= stage.halfWidth;
    ctx.strokeStyle = inZone ? '#00f5a0' : '#ff2e55';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(nx, 6);
    ctx.lineTo(nx, h - 6);
    ctx.stroke();

    ctx.fillStyle = inZone ? '#00f5a0' : '#ff2e55';
    ctx.beginPath();
    ctx.arc(nx, h / 2, 7, 0, Math.PI * 2);
    ctx.fill();

    if (Date.now() < lockFlashUntil) {
      ctx.fillStyle = 'rgba(0, 245, 160, 0.16)';
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = '#00f5a0';
      ctx.font = 'bold 14px monospace';
      ctx.textAlign = 'center';
      ctx.fillText('✓ SIGNAL LOCKED!', w / 2, 24);
    }

    if (missFreeze) {
      ctx.fillStyle = 'rgba(255, 46, 85, 0.18)';
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = '#ff2e55';
      ctx.font = 'bold 14px monospace';
      ctx.textAlign = 'center';
      ctx.fillText('✕ SIGNAL MISSED — DETONATING!', w / 2, 24);
      return;
    }

    rafId = requestAnimationFrame(draw);
  };

  lockBtn.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    if (done) return;
    const tMs = Math.max(150, Date.now() - startedAt);
    const stage = spec.stages[stageIdx];
    const needle = evalFrequencyWave(stage, tMs);
    const hit = Math.abs(needle - stage.targetCenter) <= stage.halfWidth + 0.04;

    if (!hit) {
      done = true;
      missFreeze = { needle, targetCenter: stage.targetCenter };
      cancelAnimationFrame(rafId);
      draw();
      sfx.boom();
      haptic.notify('error');
      missTimer = window.setTimeout(() => {
        cb.onFail({ locks, elapsedMs: tMs, failed: true });
      }, 320);
      return;
    }

    locks.push({ stageIndex: stageIdx, tMs });
    lockFlashUntil = Date.now() + 260;
    sfx.lock(stageIdx);
    haptic.impact('medium');
    host.querySelector(`[data-pip="${stageIdx}"]`)?.classList.add('is-locked');
    stageIdx += 1;

    if (stageIdx >= spec.locksRequired) {
      done = true;
      cancelAnimationFrame(rafId);
      cb.onComplete({ locks, elapsedMs: Math.max(650, tMs) });
    } else {
      stageEl.textContent = `LOCK ${stageIdx + 1}/${spec.locksRequired}`;
    }
  });

  rafId = requestAnimationFrame(draw);
  return {
    destroy() {
      done = true;
      if (missTimer) clearTimeout(missTimer);
      cancelAnimationFrame(rafId);
    },
  };
}

// 4. STEADY HANDS (Accelerometer + Touch Fallback)
function mountSteadyHands(
  host: HTMLElement,
  spec: SteadyHandsSpec,
  startedAt: number,
  cb: PuzzleCallbacks,
): MountedPuzzle {
  let done = false;
  let rafId = 0;
  let motion: MotionHandle | null = null;
  let controlMode: 'accelerometer' | 'touch' = 'touch';

  // Normalized coordinates [-1, 1]
  let px = 0;
  let py = 0;
  let pointerOffsetX = 0;
  let pointerOffsetY = 0;
  let dragging = false;
  let lastPointerX = 0;
  let lastPointerY = 0;

  let holdMs = 0;
  let lastFrame = performance.now();
  let lastSampleAt = 0;
  const samples: Array<{ tMs: number; dist: number; inRing: boolean }> = [];

  host.innerHTML = `
    <div class="puzzle-card">
      <div class="serial-bar">
        <span class="badge-mono" id="steady-mode">MODE: TOUCH DRAG</span>
        <span class="badge-mono" id="steady-pct">HOLD 0%</span>
      </div>
      <p class="steady-hint" id="steady-hint">Drag anywhere on the scope (or tilt phone) to hold the dot inside the emerald ring for ${(spec.holdDurationMs / 1000).toFixed(1)}s.</p>
      <canvas class="tactical-canvas steady-canvas" id="steady-canvas" width="280" height="240"></canvas>
    </div>
  `;

  const canvas = host.querySelector('#steady-canvas') as HTMLCanvasElement;
  const modeEl = host.querySelector('#steady-mode') as HTMLElement;
  const pctEl = host.querySelector('#steady-pct') as HTMLElement;
  const ctx = canvas.getContext('2d')!;

  startTiltSensor().then((handle) => {
    if (done) {
      handle.stop();
      return;
    }
    motion = handle;
    controlMode = handle.mode;
    modeEl.textContent =
      controlMode === 'accelerometer' ? 'MODE: TILT / DRAG' : 'MODE: DRAG TO STABILIZE';
  });

  const onPointerDown = (e: PointerEvent) => {
    dragging = true;
    lastPointerX = e.clientX;
    lastPointerY = e.clientY;
    canvas.setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: PointerEvent) => {
    if (!dragging) return;
    const rect = canvas.getBoundingClientRect();
    const scale = Math.min(rect.width, rect.height) * 0.44;
    const dx = (e.clientX - lastPointerX) / scale;
    const dy = (e.clientY - lastPointerY) / scale;
    lastPointerX = e.clientX;
    lastPointerY = e.clientY;
    pointerOffsetX = Math.max(-0.95, Math.min(0.95, pointerOffsetX + dx));
    pointerOffsetY = Math.max(-0.95, Math.min(0.95, pointerOffsetY + dy));
  };
  const onPointerUp = () => {
    dragging = false;
  };

  canvas.addEventListener('pointerdown', onPointerDown);
  canvas.addEventListener('pointermove', onPointerMove);
  canvas.addEventListener('pointerup', onPointerUp);
  canvas.addEventListener('pointercancel', onPointerUp);

  const s1 = (spec.jitterSeed % 997) / 100;
  const s2 = ((spec.jitterSeed >> 8) % 997) / 100;

  const draw = (nowPerf: number) => {
    if (done) return;
    const dt = Math.min(50, Math.max(8, nowPerf - lastFrame));
    lastFrame = nowPerf;
    const tMs = Math.max(0, Date.now() - startedAt);
    const tSec = tMs / 1000;

    // Smooth 550ms ramp-in so dot spawns calm inside ring before full jitter
    const ramp = Math.min(1, tMs / 550);
    let driftX =
      (Math.sin(tSec * 2.1 + s1) * spec.jitterAmp * 0.72 +
        Math.cos(tSec * 4.3 + s2) * spec.jitterAmp * 0.35) *
      ramp;
    let driftY =
      (Math.cos(tSec * 1.9 + s2) * spec.jitterAmp * 0.72 +
        Math.sin(tSec * 3.8 + s1) * spec.jitterAmp * 0.35) *
      ramp;

    // Fakeout magnetic spike pulse
    let spikeActive = false;
    if (spec.spikeAtMs !== null && spec.spikeAngle !== null) {
      const deltaSpike = Math.abs(tMs - spec.spikeAtMs);
      if (deltaSpike < 380) {
        spikeActive = true;
        const mag = (1 - deltaSpike / 380) * 0.32;
        driftX += Math.cos(spec.spikeAngle) * mag;
        driftY += Math.sin(spec.spikeAngle) * mag;
      }
    }

    let tiltX = 0;
    let tiltY = 0;
    if (motion && controlMode === 'accelerometer') {
      const t = motion.readTilt();
      tiltX = Math.max(-0.9, Math.min(0.9, t.x * 0.14));
      tiltY = Math.max(-0.9, Math.min(0.9, -t.y * 0.14));
    }

    px = Math.max(-0.95, Math.min(0.95, driftX + pointerOffsetX + tiltX));
    py = Math.max(-0.95, Math.min(0.95, driftY + pointerOffsetY + tiltY));
    const dist = Math.hypot(px, py);
    const inRing = dist <= spec.safeRadius;

    if (inRing) {
      holdMs += dt;
    } else {
      holdMs = Math.max(0, holdMs - dt * 0.65);
    }

    if (tMs - lastSampleAt >= 180) {
      lastSampleAt = tMs;
      samples.push({ tMs, dist: +dist.toFixed(3), inRing });
    }

    const pct = Math.min(100, Math.round((holdMs / spec.holdDurationMs) * 100));
    pctEl.textContent = `HOLD ${pct}%`;

    // Render scope
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const rect = canvas.getBoundingClientRect();
    const w = Math.max(240, Math.round(rect.width));
    const h = Math.max(220, Math.round(rect.height));
    if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
      canvas.width = w * dpr;
      canvas.height = h * dpr;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const cx = w / 2;
    const cy = h / 2;
    const radiusUnit = Math.min(w, h) * 0.44;
    const safePx = spec.safeRadius * radiusUnit;

    ctx.fillStyle = '#070a0f';
    ctx.fillRect(0, 0, w, h);

    // Crosshairs & outer limit
    ctx.strokeStyle = 'rgba(255,255,255,0.08)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(cx, cy, radiusUnit, 0, Math.PI * 2);
    ctx.moveTo(cx - radiusUnit, cy);
    ctx.lineTo(cx + radiusUnit, cy);
    ctx.moveTo(cx, cy - radiusUnit);
    ctx.lineTo(cx, cy + radiusUnit);
    ctx.stroke();

    // Safe zone fill
    ctx.fillStyle = inRing ? 'rgba(0, 245, 160, 0.18)' : 'rgba(255, 46, 85, 0.14)';
    ctx.beginPath();
    ctx.arc(cx, cy, safePx, 0, Math.PI * 2);
    ctx.fill();

    // Safe ring outline
    ctx.strokeStyle = spikeActive ? '#ffb703' : inRing ? '#00f5a0' : '#ff2e55';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(cx, cy, safePx, 0, Math.PI * 2);
    ctx.stroke();

    // Progress arc around safe ring
    const progRatio = Math.min(1, holdMs / spec.holdDurationMs);
    ctx.strokeStyle = '#00f5a0';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.arc(cx, cy, safePx + 8, -Math.PI / 2, -Math.PI / 2 + progRatio * Math.PI * 2);
    ctx.stroke();

    // Voltage needle dot
    const dotX = cx + px * radiusUnit;
    const dotY = cy + py * radiusUnit;
    ctx.fillStyle = inRing ? '#00f5a0' : '#ff2e55';
    ctx.beginPath();
    ctx.arc(dotX, dotY, 10, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2;
    ctx.stroke();

    if (spikeActive) {
      ctx.fillStyle = '#ffb703';
      ctx.font = 'bold 12px monospace';
      ctx.textAlign = 'center';
      ctx.fillText('⚡ MAGNETIC SURGE!', cx, 20);
    }

    if (holdMs >= spec.holdDurationMs && samples.length >= 10) {
      done = true;
      cancelAnimationFrame(rafId);
      motion?.stop();
      cb.onComplete({
        holdMs: Math.round(holdMs),
        samples,
        sensorMode: controlMode,
        elapsedMs: Math.max(spec.holdDurationMs, tMs),
      });
      return;
    }

    rafId = requestAnimationFrame(draw);
  };

  rafId = requestAnimationFrame(draw);

  return {
    destroy() {
      done = true;
      cancelAnimationFrame(rafId);
      motion?.stop();
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerup', onPointerUp);
      canvas.removeEventListener('pointercancel', onPointerUp);
    },
  };
}

export function mountPuzzle(
  host: HTMLElement,
  spec: PuzzleSpec,
  startedAt: number,
  cb: PuzzleCallbacks,
): MountedPuzzle {
  switch (spec.type) {
    case 'wire_cut':
      return mountWireCut(host, spec, startedAt, cb);
    case 'grid_surge':
      return mountGridSurge(host, spec, startedAt, cb);
    case 'frequency_lock':
      return mountFrequencyLock(host, spec, startedAt, cb);
    case 'steady_hands':
      return mountSteadyHands(host, spec, startedAt, cb);
  }
}
