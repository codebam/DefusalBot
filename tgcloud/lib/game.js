// Pure-JS game engine, deterministic micro-puzzle generator, anti-cheat verifier,
// and Bot API HTML card formatters for @DefusalBot. Zero runtime dependencies.

export const BOT_DISPLAY_NAME = 'DefusalBot';
export const BASE_POT = 100;
export const MAX_POT = 10_000_000;
export const PUZZLE_TIME_MS = 15_000;
export const ATTEMPT_MIN_MS = 600;
export const ATTEMPT_MAX_MS = 16_000;

export const FUSE_MS = Object.freeze({
  fast: 120_000,
  async: 7_200_000,
});

export const PUZZLE_TYPES = Object.freeze([
  'wire_cut',
  'grid_surge',
  'frequency_lock',
  'steady_hands',
]);

export const WIRE_COLORS = Object.freeze([
  'red',
  'blue',
  'yellow',
  'green',
  'white',
  'purple',
]);

export const SHOP_ITEMS = Object.freeze({
  scrambled_wires: {
    id: 'scrambled_wires',
    name: 'Scrambled Wires',
    stars: 15,
    kind: 'modifier',
    emoji: '🙃',
    shortDesc: 'Flips the target puzzle UI upside down.',
  },
  silent_fuse: {
    id: 'silent_fuse',
    name: 'Silent Fuse',
    stars: 15,
    kind: 'modifier',
    emoji: '🔇',
    shortDesc: 'Hides the countdown timer during their puzzle.',
  },
  fakeout: {
    id: 'fakeout',
    name: 'Fakeout',
    stars: 20,
    kind: 'modifier',
    emoji: '🎭',
    shortDesc: 'Injects one decoy step into the target puzzle.',
  },
  kevlar_vest: {
    id: 'kevlar_vest',
    name: 'Kevlar Vest',
    stars: 50,
    kind: 'passive',
    emoji: '🦺',
    shortDesc: 'Auto-deflects the next incoming bomb back to sender with half fuse.',
  },
  detonation_card: {
    id: 'detonation_card',
    name: 'Custom Detonation Card',
    stars: 30,
    kind: 'cosmetic',
    emoji: '🃏',
    shortDesc: 'Unlocks custom public roast templates when your bomb detonates.',
  },
});

export const MODIFIER_IDS = Object.freeze(['scrambled_wires', 'silent_fuse', 'fakeout']);

export const ROAST_CARDS = Object.freeze({
  classic: {
    id: 'classic',
    name: 'Classic Blast',
    premium: false,
    badge: '💥 KABOOM',
    headline: (victim, killer) => `${victim} tried to cut the wrong wire — courtesy of ${killer}.`,
    footer: 'Should have passed it while you had the chance.',
  },
  corporate: {
    id: 'corporate',
    name: 'HR Termination',
    premium: true,
    badge: '📋 PERFORMANCE REVIEW: VAPORIZED',
    headline: (victim, killer) => `${victim} failed to align with ${killer}'s explosive KPIs.`,
    footer: 'Please return your badge and remaining fingers to reception.',
  },
  nuclear: {
    id: 'nuclear',
    name: 'DEFCON 1',
    premium: true,
    badge: '☢️ TACTICAL MELTDOWN',
    headline: (victim, killer) => `${killer} turned ${victim} into a crater visible from orbit.`,
    footer: 'Geiger counter reading: 100% skill issue.',
  },
  cyber: {
    id: 'cyber',
    name: 'Kernel Panic',
    premium: true,
    badge: '⚡ 0xDEAD_FUSE // SEGFAULT',
    headline: (victim, killer) => `${victim} threw an unhandled detonation from ${killer}.`,
    footer: 'Core dumped directly into the group chat.',
  },
  meme: {
    id: 'meme',
    name: 'Certified Skill Issue',
    premium: true,
    badge: '💀 RATIO + DETONATED',
    headline: (victim, killer) => `${victim} really stared at a 15-second timer and folded to ${killer}.`,
    footer: 'Press F in chat to pay respects.',
  },
});

// --- Deterministic PRNG ---

export function hashSeed(str) {
  let h = 2166136261 >>> 0;
  const s = String(str);
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

export function createRng(seed) {
  let state = typeof seed === 'number' ? seed >>> 0 : hashSeed(seed);
  if (state === 0) state = 0x6d2b79f5;
  return function next() {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randInt(rng, min, max) {
  return min + Math.floor(rng() * (max - min + 1));
}

function pick(rng, arr) {
  return arr[Math.floor(rng() * arr.length)];
}

export function generateId(len = 10) {
  const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789';
  const bytes = new Uint8Array(len);
  if (typeof globalThis.crypto?.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < len; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  let out = '';
  for (let i = 0; i < len; i++) {
    out += alphabet[bytes[i] % alphabet.length];
  }
  return out;
}

export function generateSeed() {
  return generateId(16);
}

export function pickPuzzleType(seed, excludeType = null) {
  const rng = createRng(`${seed}:type`);
  const pool = excludeType ? PUZZLE_TYPES.filter((t) => t !== excludeType) : PUZZLE_TYPES;
  return pick(rng, pool);
}

// --- Scoring, Pot & Fuse Math ---

export function nextPot(currentPot) {
  return Math.min(MAX_POT, Math.max(BASE_POT, Math.floor(currentPot) * 2));
}

export function detonationBounty(pot) {
  return Math.floor(Math.max(0, pot) * 0.5);
}

export function computeMultiplier(passCount) {
  return Math.pow(2, Math.max(0, passCount));
}

export function computeSpeedScale(passCount, action = 'pass') {
  const base = Math.pow(1.15, Math.max(0, passCount));
  const modeMult = action === 'defuse' ? 1.3 : 1.0;
  return +Math.min(3.0, base * modeMult).toFixed(3);
}

export function vestDeflectFuseMs(remainingMs) {
  return Math.max(15_000, Math.floor(Math.max(0, remainingMs) / 2));
}

export function isBombExpired(bomb, nowMs = Date.now()) {
  return bomb.status === 'active' && nowMs >= bomb.expiresAt;
}

export function normalizeUsername(raw) {
  if (!raw || typeof raw !== 'string') return null;
  const cleaned = raw.trim().replace(/^@+/, '').toLowerCase();
  if (!/^[a-z0-9_]{3,32}$/.test(cleaned)) return null;
  return cleaned;
}

export function parseDropCommand(text) {
  if (!text || typeof text !== 'string') return null;
  const tokens = text.trim().split(/\s+/);
  let targetUsername = null;
  let mode = 'fast';
  for (const tok of tokens) {
    if (tok.startsWith('@') && tok.length > 1) {
      const candidate = normalizeUsername(tok);
      if (candidate && candidate !== 'defusalbot') {
        if (!targetUsername) targetUsername = candidate;
      }
    } else if (/^(async|slow|2h|long)$/i.test(tok)) {
      mode = 'async';
    } else if (/^(fast|quick|2m|blitz)$/i.test(tok)) {
      mode = 'fast';
    }
  }
  return { targetUsername, mode };
}

// --- Shared Wave Formula for Frequency Lock ---

export function evalFrequencyWave(stage, tMs) {
  return 0.5 + 0.45 * Math.sin((tMs / 1000) * stage.freq + stage.phase);
}

// --- Deterministic Micro-Puzzle Generators ---

function buildWireCut(seed, { passCount, action, modifier, speedScale }) {
  const rng = createRng(`${seed}:wire_cut:${action}:${passCount}`);
  const isHard = action === 'defuse';
  const hasFakeout = modifier === 'fakeout';
  const wireCount = Math.min(6, 4 + Math.floor(passCount / 2) + (isHard ? 1 : 0));

  const wires = [];
  for (let i = 0; i < wireCount; i++) {
    wires.push(pick(rng, WIRE_COLORS));
  }
  // Ensure at least 2 distinct colors
  if (new Set(wires).size === 1) {
    wires[wireCount - 1] = WIRE_COLORS[(WIRE_COLORS.indexOf(wires[0]) + 1) % WIRE_COLORS.length];
  }

  const serialDigits = `${randInt(rng, 100, 999)}`;
  const serialLetter = 'ABCDEFGHJKLMNPQRSTUVWXYZ'[randInt(rng, 0, 23)];
  const lastDigit = randInt(rng, 0, 9);
  const serial = `DF-${serialDigits}${serialLetter}${lastDigit}`;
  const serialOdd = lastDigit % 2 === 1;

  // Color counts
  const colorIndices = new Map();
  wires.forEach((c, idx) => {
    const list = colorIndices.get(c) || [];
    list.push(idx);
    colorIndices.set(c, list);
  });

  const repeatedColors = [...colorIndices.entries()].filter(([, idxs]) => idxs.length >= 2);
  const uniqueColors = [...colorIndices.entries()].filter(([, idxs]) => idxs.length === 1);

  let rule1 = '';
  let idx1 = 0;
  const ruleVariant = randInt(rng, 0, 3);

  if (ruleVariant === 0 && repeatedColors.length > 0) {
    const [col, idxs] = pick(rng, repeatedColors);
    rule1 = `Cut the 2nd ${col.toUpperCase()} wire if serial ends ODD; otherwise cut the 1st ${col.toUpperCase()} wire.`;
    idx1 = serialOdd ? idxs[1] : idxs[0];
  } else if (ruleVariant === 1 && uniqueColors.length > 0) {
    const [col, idxs] = pick(rng, uniqueColors);
    const altIdx = (idxs[0] + 1) % wireCount;
    rule1 = `If serial ends EVEN, cut the ONLY ${col.toUpperCase()} wire; otherwise cut wire #${altIdx + 1}.`;
    idx1 = !serialOdd ? idxs[0] : altIdx;
  } else if (ruleVariant === 2) {
    const [col, idxs] = pick(rng, [...colorIndices.entries()]);
    const afterIdx = (idxs[0] + 1) % wireCount;
    rule1 = `Cut the wire right AFTER the 1st ${col.toUpperCase()} wire (wraps to #1 if last).`;
    idx1 = afterIdx;
  } else {
    const targetCol = pick(rng, WIRE_COLORS);
    const idxs = colorIndices.get(targetCol) || [];
    const fallbackIdx = serialOdd ? wireCount - 1 : 0;
    rule1 = `If there is a ${targetCol.toUpperCase()} wire, cut the LAST ${targetCol.toUpperCase()} wire; else cut the ${serialOdd ? 'LAST' : '1st'} wire.`;
    idx1 = idxs.length > 0 ? idxs[idxs.length - 1] : fallbackIdx;
  }

  const expectedCuts = [idx1];
  const rules = [rule1];
  const targetCutCount = Math.min(
    wireCount - (hasFakeout ? 1 : 0),
    isHard ? (passCount >= 3 ? 3 : 2) : passCount >= 6 ? 3 : passCount >= 3 ? 2 : 1,
  );

  while (expectedCuts.length < targetCutCount) {
    const remaining = [];
    for (let i = 0; i < wireCount; i++) {
      if (!expectedCuts.includes(i)) remaining.push(i);
    }
    if (remaining.length === 0) break;
    const nextIdx = pick(rng, remaining);
    const nextCol = wires[nextIdx];
    const sameColorRem = remaining.filter((i) => wires[i] === nextCol);
    const prefix = expectedCuts.length === 1 ? 'THEN' : 'FINALLY';
    let nextRule = '';
    if (sameColorRem.length === 1) {
      nextRule = `${prefix} cut the remaining ${nextCol.toUpperCase()} wire.`;
    } else if (nextIdx === remaining[remaining.length - 1]) {
      nextRule = `${prefix} cut the LAST remaining wire (wire #${nextIdx + 1}).`;
    } else if (nextIdx === remaining[0]) {
      nextRule = `${prefix} cut the TOP remaining wire (wire #${nextIdx + 1}).`;
    } else {
      nextRule = `${prefix} cut wire #${nextIdx + 1} from the top.`;
    }
    expectedCuts.push(nextIdx);
    rules.push(nextRule);
  }

  let decoyIndex = null;
  if (hasFakeout) {
    const safeForDecoy = [];
    for (let i = 0; i < wireCount; i++) {
      if (!expectedCuts.includes(i)) safeForDecoy.push(i);
    }
    if (safeForDecoy.length > 0) {
      decoyIndex = pick(rng, safeForDecoy);
      rules.push('FAKEOUT: Ignore the blinking decoy wire — follow the manual only!');
    }
  }

  return {
    publicSpec: {
      type: 'wire_cut',
      wires,
      serial,
      rules,
      requiredCuts: expectedCuts.length,
      decoyIndex,
      timeLimitMs: PUZZLE_TIME_MS,
      speedScale,
      isHard,
      modifier: modifier || null,
    },
    solution: {
      expectedCuts,
      decoyIndex,
    },
  };
}

function buildGridSurge(seed, { passCount, action, modifier, speedScale }) {
  const rng = createRng(`${seed}:grid_surge:${action}:${passCount}`);
  const isHard = action === 'defuse';
  const hasFakeout = modifier === 'fakeout';
  const gridSize = passCount >= 3 || isHard ? 4 : 3;
  const totalCells = gridSize * gridSize;
  const seqLen = Math.min(7, 4 + Math.floor(passCount / 2) + (isHard ? 1 : 0));
  const flashMs = Math.max(220, Math.round(480 / speedScale));

  const sequence = [];
  let prev = -1;
  for (let i = 0; i < seqLen; i++) {
    let cell = randInt(rng, 0, totalCells - 1);
    while (cell === prev) {
      cell = randInt(rng, 0, totalCells - 1);
    }
    sequence.push(cell);
    prev = cell;
  }

  let decoyStep = null;
  let decoyCell = null;
  if (hasFakeout) {
    decoyStep = randInt(rng, 1, seqLen - 1);
    const forbidden = new Set([sequence[decoyStep - 1], sequence[decoyStep]]);
    let candidate = randInt(rng, 0, totalCells - 1);
    while (forbidden.has(candidate)) {
      candidate = (candidate + 1) % totalCells;
    }
    decoyCell = candidate;
  }

  return {
    publicSpec: {
      type: 'grid_surge',
      gridSize,
      sequence,
      flashMs,
      decoyStep,
      decoyCell,
      timeLimitMs: PUZZLE_TIME_MS,
      speedScale,
      isHard,
      modifier: modifier || null,
    },
    solution: {
      expectedSequence: sequence,
      decoyCell,
    },
  };
}

function buildFrequencyLock(seed, { passCount, action, modifier, speedScale }) {
  const rng = createRng(`${seed}:frequency_lock:${action}:${passCount}`);
  const isHard = action === 'defuse';
  const hasFakeout = modifier === 'fakeout';
  const locksRequired = isHard ? 4 : 3;
  const baseFreq = +Math.min(isHard ? 2.65 : 2.35, 1.3 * speedScale).toFixed(3);

  const stages = [];
  for (let i = 0; i < locksRequired; i++) {
    const targetCenter = +(0.24 + rng() * 0.52).toFixed(3);
    const halfWidth = +Math.max(
      0.088,
      (isHard ? 0.135 : 0.16) - i * 0.016 - Math.min(0.028, passCount * 0.005),
    ).toFixed(3);
    const freq = +Math.min(3.35, baseFreq * (1 + i * 0.11)).toFixed(3);
    const phase = +(rng() * Math.PI * 2).toFixed(3);
    let decoyCenter = null;
    if (hasFakeout && i === 1) {
      decoyCenter = targetCenter > 0.5 ? +(targetCenter - 0.32).toFixed(3) : +(targetCenter + 0.32).toFixed(3);
    }
    stages.push({
      stageIndex: i,
      targetCenter,
      halfWidth,
      freq,
      phase,
      decoyCenter,
    });
  }

  return {
    publicSpec: {
      type: 'frequency_lock',
      stages,
      locksRequired,
      timeLimitMs: PUZZLE_TIME_MS,
      speedScale,
      isHard,
      modifier: modifier || null,
    },
    solution: {
      stages,
      locksRequired,
    },
  };
}

function buildSteadyHands(seed, { passCount, action, modifier, speedScale }) {
  const rng = createRng(`${seed}:steady_hands:${action}:${passCount}`);
  const isHard = action === 'defuse';
  const hasFakeout = modifier === 'fakeout';
  const holdDurationMs = isHard ? 4500 : 4000;
  const safeRadius = +Math.max(
    0.18,
    (isHard ? 0.25 : 0.30) - Math.min(0.065, passCount * 0.011),
  ).toFixed(3);
  const jitterAmp = +Math.min(0.46, 0.20 * speedScale).toFixed(3);
  const jitterSeed = hashSeed(`${seed}:jitter:${passCount}`);
  const spikeAtMs = hasFakeout ? randInt(rng, 1500, 2800) : null;
  const spikeAngle = hasFakeout ? +(rng() * Math.PI * 2).toFixed(3) : null;

  return {
    publicSpec: {
      type: 'steady_hands',
      holdDurationMs,
      safeRadius,
      jitterAmp,
      jitterSeed,
      spikeAtMs,
      spikeAngle,
      timeLimitMs: PUZZLE_TIME_MS,
      speedScale,
      isHard,
      modifier: modifier || null,
    },
    solution: {
      holdDurationMs,
      safeRadius,
      spikeAtMs,
    },
  };
}

export function generatePuzzleInternal(seed, puzzleType, opts = {}) {
  const passCount = Math.max(0, Number(opts.passCount) || 0);
  const action = opts.action === 'defuse' ? 'defuse' : 'pass';
  const modifier = opts.modifier || null;
  const speedScale = computeSpeedScale(passCount, action);
  const ctx = { passCount, action, modifier, speedScale };

  switch (puzzleType) {
    case 'wire_cut':
      return buildWireCut(seed, ctx);
    case 'grid_surge':
      return buildGridSurge(seed, ctx);
    case 'frequency_lock':
      return buildFrequencyLock(seed, ctx);
    case 'steady_hands':
      return buildSteadyHands(seed, ctx);
    default:
      return buildWireCut(seed, ctx);
  }
}

export function generatePublicPuzzle(seed, puzzleType, opts = {}) {
  return generatePuzzleInternal(seed, puzzleType, opts).publicSpec;
}

// --- Server-Side Anti-Cheat Verification ---

export function verifyAttemptSubmission(puzzleInternal, submission, nowMs, attemptStartedAt) {
  if (!submission || typeof submission !== 'object') {
    return { ok: false, reason: 'MISSING_SUBMISSION', elapsedMs: 0 };
  }

  const serverElapsedMs = Math.max(0, nowMs - attemptStartedAt);
  const clientElapsedMs = Number(submission.elapsedMs);
  const elapsedMs = Number.isFinite(clientElapsedMs) && clientElapsedMs > 0
    ? Math.min(serverElapsedMs, clientElapsedMs)
    : serverElapsedMs;

  if (serverElapsedMs < ATTEMPT_MIN_MS) {
    return { ok: false, reason: 'TOO_FAST', elapsedMs: serverElapsedMs };
  }
  if (serverElapsedMs > ATTEMPT_MAX_MS) {
    return { ok: false, reason: 'TIME_EXPIRED', elapsedMs: serverElapsedMs };
  }
  if (submission.timedOut === true || submission.failed === true) {
    return { ok: false, reason: 'CLIENT_FAILED', elapsedMs: serverElapsedMs };
  }

  const { publicSpec, solution } = puzzleInternal;

  if (publicSpec.type === 'wire_cut') {
    const cuts = Array.isArray(submission.cutIndices) ? submission.cutIndices.map(Number) : [];
    const expected = solution.expectedCuts;
    if (cuts.length !== expected.length) {
      return { ok: false, reason: 'WRONG_WIRE_COUNT', elapsedMs };
    }
    for (let i = 0; i < expected.length; i++) {
      if (cuts[i] !== expected[i]) {
        return { ok: false, reason: 'WRONG_WIRE', elapsedMs };
      }
    }
    return { ok: true, elapsedMs };
  }

  if (publicSpec.type === 'grid_surge') {
    const tapped = Array.isArray(submission.tappedSequence)
      ? submission.tappedSequence.map(Number)
      : [];
    const expected = solution.expectedSequence;
    if (tapped.length !== expected.length) {
      return { ok: false, reason: 'WRONG_SEQUENCE_LENGTH', elapsedMs };
    }
    for (let i = 0; i < expected.length; i++) {
      if (tapped[i] !== expected[i]) {
        return { ok: false, reason: 'WRONG_GRID_CELL', elapsedMs };
      }
    }
    return { ok: true, elapsedMs };
  }

  if (publicSpec.type === 'frequency_lock') {
    const locks = Array.isArray(submission.locks) ? submission.locks : [];
    if (locks.length !== solution.locksRequired) {
      return { ok: false, reason: 'WRONG_LOCK_COUNT', elapsedMs };
    }
    let lastT = -1;
    for (let i = 0; i < solution.locksRequired; i++) {
      const lock = locks[i];
      const stage = solution.stages[i];
      const tMs = Number(lock?.tMs);
      if (!Number.isFinite(tMs) || tMs < 100 || tMs > ATTEMPT_MAX_MS || tMs <= lastT) {
        return { ok: false, reason: 'INVALID_LOCK_TIMING', elapsedMs };
      }
      lastT = tMs;
      const pos = evalFrequencyWave(stage, tMs);
      const dist = Math.abs(pos - stage.targetCenter);
      if (dist > stage.halfWidth + 0.06) {
        return { ok: false, reason: 'FREQUENCY_MISSED', elapsedMs };
      }
    }
    return { ok: true, elapsedMs };
  }

  if (publicSpec.type === 'steady_hands') {
    const holdMs = Number(submission.holdMs);
    const samples = Array.isArray(submission.samples) ? submission.samples : [];
    if (!Number.isFinite(holdMs) || holdMs < solution.holdDurationMs - 120) {
      return { ok: false, reason: 'INSUFFICIENT_HOLD', elapsedMs };
    }
    if (serverElapsedMs < solution.holdDurationMs - 450) {
      return { ok: false, reason: 'HOLD_FASTER_THAN_REALTIME', elapsedMs: serverElapsedMs };
    }
    if (samples.length < 10) {
      return { ok: false, reason: 'INSUFFICIENT_TELEMETRY', elapsedMs };
    }
    let prevT = -1;
    let validInRing = 0;
    let firstValidT = null;
    let lastValidT = null;
    for (const s of samples) {
      const tMs = Number(s?.tMs);
      const dist = Number(s?.dist);
      if (!Number.isFinite(tMs) || !Number.isFinite(dist) || tMs < prevT) {
        return { ok: false, reason: 'CORRUPT_TELEMETRY', elapsedMs };
      }
      prevT = tMs;
      if (dist <= solution.safeRadius + 0.035) {
        validInRing++;
        if (firstValidT === null) firstValidT = tMs;
        lastValidT = tMs;
      }
    }
    const minValidSamples = Math.max(10, Math.floor(solution.holdDurationMs / 260));
    const validSpanMs = firstValidT !== null && lastValidT !== null ? lastValidT - firstValidT : 0;
    if (validInRing < minValidSamples || validSpanMs < solution.holdDurationMs - 850) {
      return { ok: false, reason: 'OUT_OF_RING', elapsedMs };
    }
    return { ok: true, elapsedMs };
  }

  return { ok: false, reason: 'UNKNOWN_PUZZLE', elapsedMs };
}

// --- Bot API Rich HTML Formatting ---

export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function formatDuration(ms) {
  const totalSec = Math.max(0, Math.ceil(ms / 1000));
  const hours = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  if (hours > 0) return `${hours}h ${mins}m`;
  if (mins > 0) return `${mins}m ${String(secs).padStart(2, '0')}s`;
  return `${secs}s`;
}

export function buildStartAppUrl(botUsername, startParam) {
  const cleanBot = String(botUsername || 'DefusalBot').replace(/^@/, '');
  return `https://t.me/${cleanBot}?startapp=${encodeURIComponent(startParam)}`;
}

export function formatHolderLabel(bomb) {
  if (bomb.holderUsername) return `@${escapeHtml(bomb.holderUsername)}`;
  if (bomb.holderId) return `Agent #${bomb.holderId}`;
  if (bomb.senderName) return `Anyone except ${escapeHtml(bomb.senderName)}`;
  return 'Anyone who dares';
}

export function formatModifierBadge(modifierId) {
  const item = modifierId ? SHOP_ITEMS[modifierId] : null;
  if (!item) return null;
  return `${item.emoji} <b>${escapeHtml(item.name)}</b>`;
}

export function formatBombCard(bomb, botUsername, nowMs = Date.now()) {
  const remaining = Math.max(0, bomb.expiresAt - nowMs);
  const mult = computeMultiplier(bomb.passCount);
  const modeLabel = bomb.mode === 'async' ? 'ASYNC (2h)' : 'FAST (2m)';
  const modBadge = formatModifierBadge(bomb.modifier);
  const holder = formatHolderLabel(bomb);

  const lines = [
    `💣 <b>LIVE BOMB — ${BOT_DISPLAY_NAME}</b>`,
    ``,
    `🎯 <b>Target:</b> ${holder}`,
    `📤 <b>Dropped by:</b> ${escapeHtml(bomb.senderName || 'Agent')}`,
    `💰 <b>Pot:</b> <code>${bomb.pot.toLocaleString()} pts</code>  (<b>${mult}x</b> · ${bomb.passCount} ${bomb.passCount === 1 ? 'pass' : 'passes'})`,
    `⏱ <b>Fuse Left:</b> <code>${formatDuration(remaining)}</code>  [${modeLabel}]`,
  ];

  if (modBadge) {
    lines.push(`⚠️ <b>Sabotage Active:</b> ${modBadge}`);
  }

  lines.push(
    ``,
    `<i>Beat a 15s micro-puzzle to <b>PASS</b> (2x pot) or <b>DEFUSE</b> (bank 100%). Let it hit 0 and get roasted.</i>`,
  );

  const deepLink = buildStartAppUrl(botUsername, `bomb_${bomb.id}`);
  const ranksLink = buildStartAppUrl(botUsername, 'ranks');
  return {
    text: lines.join('\n'),
    parse_mode: 'HTML',
    reply_markup: {
      inline_keyboard: [
        [{ text: `⚡ OPEN BOMB (${bomb.pot} pts)`, url: deepLink }],
        [
          { text: '💥 Check Fuse', callback_data: `chk:${bomb.id}` },
          { text: '🏆 Leaderboard', url: ranksLink },
        ],
      ],
    },
  };
}

export function formatDefusalCard(bomb, actorName, newStreak, botUsername) {
  const mult = computeMultiplier(bomb.passCount);
  const lines = [
    `✅ <b>BOMB DEFUSED!</b>`,
    ``,
    `🦾 <b>${escapeHtml(actorName)}</b> kept ice in their veins and banked the entire pot!`,
    ``,
    `<pre>` +
      `BANKED   : +${bomb.pot.toLocaleString()} pts\n` +
      `MULTI    : ${mult}x (${bomb.passCount} passes)\n` +
      `STREAK   : ${newStreak} 🔥` +
      `</pre>`,
  ];

  const dropLink = buildStartAppUrl(botUsername, 'drop');
  return {
    text: lines.join('\n'),
    parse_mode: 'HTML',
    reply_markup: {
      inline_keyboard: [
        [{ text: '💣 Drop Another Bomb', url: dropLink }],
      ],
    },
  };
}

export function formatDetonationCard(bomb, victimLabel, killerLabel, bounty, templateId, brokenStreak, botUsername) {
  const card = ROAST_CARDS[templateId] || ROAST_CARDS.classic;
  const v = escapeHtml(victimLabel || 'Unknown Agent');
  const k = escapeHtml(killerLabel || 'The Fuse');
  const mult = computeMultiplier(bomb.passCount);

  const lines = [
    `<b>${card.badge}</b>`,
    ``,
    card.headline(`<b>${v}</b>`, `<b>${k}</b>`),
    ``,
    `<pre>` +
      `VICTIM   : ${String(victimLabel || 'Unknown').slice(0, 18)}\n` +
      `BOUNTY   : +${bounty.toLocaleString()} pts -> ${String(killerLabel || 'Sender').slice(0, 14)}\n` +
      `POT LOST : ${bomb.pot.toLocaleString()} pts (${mult}x)\n` +
      `PASSES   : ${bomb.passCount}\n` +
      `STREAK   : ${brokenStreak} -> 0 💀` +
      `</pre>`,
    `<i>${escapeHtml(card.footer)}</i>`,
  ];

  const rematchLink = buildStartAppUrl(botUsername, 'drop');
  const ranksLink = buildStartAppUrl(botUsername, 'ranks');
  return {
    text: lines.join('\n'),
    parse_mode: 'HTML',
    reply_markup: {
      inline_keyboard: [
        [
          { text: '💣 Rematch / Drop Bomb', url: rematchLink },
          { text: '🏆 Leaderboard', url: ranksLink },
        ],
      ],
    },
  };
}

export function formatLeaderboardText(rows, scopeLabel = 'Global') {
  if (!rows || rows.length === 0) {
    return `🏆 <b>${escapeHtml(scopeLabel)} Leaderboard</b>\n\n<i>No bombs defused yet. Use /drop @friend to start the chaos!</i>`;
  }

  const medals = ['🥇', '🥈', '🥉'];
  const header = '#  AGENT            PTS     K/D   🔥';
  const sep = '------------------------------------';
  const body = rows.slice(0, 10).map((r, i) => {
    const rank = String(i + 1).padEnd(2, ' ');
    const name = (r.username ? `@${r.username}` : r.firstName || 'Agent').slice(0, 15).padEnd(15, ' ');
    const pts = String(r.score ?? 0).padStart(6, ' ');
    const kd = `${r.kills ?? 0}/${r.deaths ?? 0}`.padStart(5, ' ');
    const st = String(r.bestStreak ?? 0).padStart(2, ' ');
    return `${rank} ${name} ${pts} ${kd}  ${st}`;
  });

  const topLine = rows[0]
    ? `${medals[0]} Top Bomb Squad: <b>${escapeHtml(rows[0].username ? `@${rows[0].username}` : rows[0].firstName)}</b>`
    : '';

  return [
    `🏆 <b>${BOT_DISPLAY_NAME} — ${escapeHtml(scopeLabel)} Leaderboard</b>`,
    topLine,
    `<pre>${escapeHtml([header, sep, ...body].join('\n'))}</pre>`,
  ].join('\n');
}
