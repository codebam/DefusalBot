import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BASE_POT,
  PUZZLE_TYPES,
  nextPot,
  detonationBounty,
  computeSpeedScale,
  vestDeflectFuseMs,
  normalizeUsername,
  parseDropCommand,
  generatePuzzleInternal,
  evalFrequencyWave,
  verifyAttemptSubmission,
  formatBombCard,
  formatDefusalCard,
  formatDetonationCard,
  formatLeaderboardText,
} from '../tgcloud/lib/game.js';

test('pot, bounty, speed scaling, and vest deflection math', () => {
  assert.equal(nextPot(BASE_POT), 200);
  assert.equal(nextPot(400), 800);
  assert.equal(detonationBounty(500), 250);
  assert.equal(computeSpeedScale(0, 'pass'), 1);
  assert.ok(computeSpeedScale(3, 'pass') > 1.5);
  assert.ok(computeSpeedScale(2, 'defuse') > computeSpeedScale(2, 'pass'));
  assert.equal(vestDeflectFuseMs(120_000), 60_000);
  assert.equal(vestDeflectFuseMs(10_000), 15_000);
});

test('username normalization and drop command parsing', () => {
  assert.equal(normalizeUsername('@Alice_99'), 'alice_99');
  assert.equal(normalizeUsername('bad!'), null);
  assert.deepEqual(parseDropCommand('/drop @Bob async'), { targetUsername: 'bob', mode: 'async' });
  assert.deepEqual(parseDropCommand('@DefusalBot drop @Charlie'), {
    targetUsername: 'charlie',
    mode: 'fast',
  });
});

test('wire_cut generation is deterministic and verifies exact cuts', () => {
  const p1 = generatePuzzleInternal('seed-wire-01', 'wire_cut', { passCount: 2, action: 'defuse', modifier: 'fakeout' });
  const p2 = generatePuzzleInternal('seed-wire-01', 'wire_cut', { passCount: 2, action: 'defuse', modifier: 'fakeout' });
  assert.deepEqual(p1, p2);
  assert.equal(p1.solution.expectedCuts.length, 2);
  assert.ok(!p1.solution.expectedCuts.includes(p1.solution.decoyIndex));

  const start = 1_000_000;
  const ok = verifyAttemptSubmission(
    p1,
    { cutIndices: p1.solution.expectedCuts, elapsedMs: 3200 },
    start + 3300,
    start,
  );
  assert.equal(ok.ok, true);

  const bad = verifyAttemptSubmission(
    p1,
    { cutIndices: [p1.solution.decoyIndex, 0], elapsedMs: 3200 },
    start + 3300,
    start,
  );
  assert.equal(bad.ok, false);

  const tooFast = verifyAttemptSubmission(
    p1,
    { cutIndices: p1.solution.expectedCuts, elapsedMs: 200 },
    start + 250,
    start,
  );
  assert.equal(tooFast.ok, false);
  assert.equal(tooFast.reason, 'TOO_FAST');
});

test('grid_surge verifies exact sequence and rejects wrong cell', () => {
  const p = generatePuzzleInternal('seed-grid-02', 'grid_surge', { passCount: 1, action: 'pass', modifier: 'fakeout' });
  const start = 2_000_000;
  const ok = verifyAttemptSubmission(
    p,
    { tappedSequence: p.solution.expectedSequence, elapsedMs: 4100 },
    start + 4200,
    start,
  );
  assert.equal(ok.ok, true);

  const wrong = [...p.solution.expectedSequence];
  wrong[0] = (wrong[0] + 1) % (p.publicSpec.gridSize ** 2);
  const bad = verifyAttemptSubmission(p, { tappedSequence: wrong, elapsedMs: 4100 }, start + 4200, start);
  assert.equal(bad.ok, false);
});

test('frequency_lock verifies deterministic wave hit windows', () => {
  const p = generatePuzzleInternal('seed-freq-03', 'frequency_lock', { passCount: 0, action: 'pass' });
  const locks = [];
  let searchT = 400;
  for (const stage of p.solution.stages) {
    let foundT = null;
    for (let t = searchT; t < 14_500; t += 15) {
      if (Math.abs(evalFrequencyWave(stage, t) - stage.targetCenter) <= stage.halfWidth * 0.5) {
        foundT = t;
        break;
      }
    }
    assert.ok(foundT !== null, `stage ${stage.stageIndex} should have valid hit time`);
    locks.push({ stageIndex: stage.stageIndex, tMs: foundT });
    searchT = foundT + 300;
  }

  const start = 3_000_000;
  const ok = verifyAttemptSubmission(p, { locks, elapsedMs: searchT }, start + searchT, start);
  assert.equal(ok.ok, true);

  // Forge out-of-order timing
  const badOrder = verifyAttemptSubmission(
    p,
    { locks: [...locks].reverse(), elapsedMs: searchT },
    start + searchT,
    start,
  );
  assert.equal(badOrder.ok, false);
});

test('steady_hands verifies hold duration and sample telemetry', () => {
  const p = generatePuzzleInternal('seed-steady-04', 'steady_hands', { passCount: 0, action: 'pass' });
  const samples = [];
  for (let t = 200; t <= 4400; t += 200) {
    samples.push({ tMs: t, dist: p.solution.safeRadius * 0.5, inRing: true });
  }
  const start = 4_000_000;
  const ok = verifyAttemptSubmission(
    p,
    { holdMs: 4100, samples, sensorMode: 'touch', elapsedMs: 4400 },
    start + 4500,
    start,
  );
  assert.equal(ok.ok, true);

  // Recovery scenario: 2.5s out of ring, then 4.2s steady inside ring -> must PASS
  const recoverySamples = [];
  for (let t = 200; t <= 2400; t += 200) {
    recoverySamples.push({ tMs: t, dist: p.solution.safeRadius + 0.25, inRing: false });
  }
  for (let t = 2600; t <= 6800; t += 200) {
    recoverySamples.push({ tMs: t, dist: p.solution.safeRadius * 0.4, inRing: true });
  }
  const recovered = verifyAttemptSubmission(
    p,
    { holdMs: 4100, samples: recoverySamples, sensorMode: 'touch', elapsedMs: 6800 },
    start + 6900,
    start,
  );
  assert.equal(recovered.ok, true);

  // Reject impossible speedhack (holdMs > server elapsed)
  const speedhack = verifyAttemptSubmission(
    p,
    { holdMs: 4100, samples, sensorMode: 'touch', elapsedMs: 1200 },
    start + 1200,
    start,
  );
  assert.equal(speedhack.ok, false);
});

test('all 4 puzzles escalate difficulty as pot / passCount increases', () => {
  const w0 = generatePuzzleInternal('esc-w', 'wire_cut', { passCount: 0, action: 'pass' }).publicSpec;
  const w6 = generatePuzzleInternal('esc-w', 'wire_cut', { passCount: 6, action: 'pass' }).publicSpec;
  assert.ok(w6.wires.length > w0.wires.length);
  assert.ok(w6.requiredCuts > w0.requiredCuts);

  const g0 = generatePuzzleInternal('esc-g', 'grid_surge', { passCount: 0, action: 'pass' }).publicSpec;
  const g5 = generatePuzzleInternal('esc-g', 'grid_surge', { passCount: 5, action: 'pass' }).publicSpec;
  assert.ok(g5.gridSize > g0.gridSize);
  assert.ok(g5.sequence.length > g0.sequence.length);
  assert.ok(g5.flashMs < g0.flashMs);

  const f0 = generatePuzzleInternal('esc-f', 'frequency_lock', { passCount: 0, action: 'pass' }).publicSpec;
  const f5 = generatePuzzleInternal('esc-f', 'frequency_lock', { passCount: 5, action: 'pass' }).publicSpec;
  assert.ok(f5.stages[0].freq > f0.stages[0].freq);
  assert.ok(f5.stages[0].halfWidth < f0.stages[0].halfWidth);

  const s0 = generatePuzzleInternal('esc-s', 'steady_hands', { passCount: 0, action: 'pass' }).publicSpec;
  const s5 = generatePuzzleInternal('esc-s', 'steady_hands', { passCount: 5, action: 'pass' }).publicSpec;
  assert.ok(s5.safeRadius < s0.safeRadius);
  assert.ok(s5.jitterAmp > s0.jitterAmp);
});

test('all puzzle types generate cleanly and formatters produce HTML cards', () => {
  for (const t of PUZZLE_TYPES) {
    const p = generatePuzzleInternal(`seed-${t}`, t, { passCount: 4, action: 'defuse', modifier: 'silent_fuse' });
    assert.equal(p.publicSpec.type, t);
  }
  const bomb = {
    id: 'abc1234567',
    senderName: 'Alice',
    holderUsername: 'bob',
    pot: 400,
    passCount: 2,
    mode: 'fast',
    modifier: 'scrambled_wires',
    expiresAt: Date.now() + 60_000,
  };
  const card = formatBombCard(bomb, 'DefusalBot');
  assert.ok(card.text.includes('400 pts'));
  assert.ok(card.reply_markup.inline_keyboard[0][0].url.includes('startapp=bomb_abc1234567'));

  const defused = formatDefusalCard(bomb, 'Bob', 5, 'DefusalBot');
  assert.ok(defused.text.includes('BOMB DEFUSED'));

  const detonated = formatDetonationCard(bomb, '@bob', 'Alice', 200, 'nuclear', 3, 'DefusalBot');
  assert.ok(detonated.text.includes('TACTICAL MELTDOWN'));

  const lb = formatLeaderboardText([{ username: 'bob', firstName: 'Bob', score: 900, kills: 3, deaths: 1, bestStreak: 4 }]);
  assert.ok(lb.includes('@bob'));
});
