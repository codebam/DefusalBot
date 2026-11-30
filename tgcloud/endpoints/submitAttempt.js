import { db, EndpointError } from 'sdk';
import { eq, and, sql } from 'sdk/db';
import { users, bombs, bombHistory } from '../schema.js';
import {
  generatePuzzleInternal,
  verifyAttemptSubmission,
  nextPot,
} from '../lib/game.js';
import {
  upsertUser,
  resolveIfExpired,
  detonateBomb,
  postDefusalAnnouncement,
} from '../lib/service.js';

export default async function (input, ctx) {
  const tgUser = ctx?.initData?.user;
  if (!tgUser?.id) {
    throw new EndpointError('Missing verified Telegram user', { code: 'UNAUTHORIZED' });
  }

  const bombId = typeof input?.bombId === 'string' ? input.bombId.trim() : '';
  const submission = input?.submission;
  if (!bombId) {
    throw new EndpointError('bombId is required', { code: 'INVALID_INPUT' });
  }

  const now = Date.now();
  const caller = await upsertUser(tgUser);
  const bomb = await db.select().from(bombs).where(eq(bombs.id, bombId)).get();
  if (!bomb) {
    throw new EndpointError('Bomb not found', { code: 'NOT_FOUND' });
  }

  const exp = await resolveIfExpired(bomb, now);
  if (exp.detonated) {
    return {
      outcome: 'detonated',
      reason: 'FUSE_EXPIRED',
      detonation: exp,
    };
  }

  if (bomb.status !== 'active') {
    throw new EndpointError(`Bomb is already ${bomb.status}`, {
      code: 'BOMB_INACTIVE',
      status: bomb.status,
    });
  }

  if (bomb.holderId !== caller.id) {
    throw new EndpointError('Only the current bomb holder can submit an attempt', {
      code: 'NOT_HOLDER',
    });
  }

  if (!bomb.attemptStartedAt || !bomb.attemptAction) {
    throw new EndpointError('No active attempt started for this bomb', {
      code: 'NO_ATTEMPT',
    });
  }

  const puzzleInternal = generatePuzzleInternal(bomb.puzzleSeed, bomb.puzzleType, {
    passCount: bomb.passCount,
    action: bomb.attemptAction,
    modifier: bomb.modifier,
  });

  const verification = verifyAttemptSubmission(
    puzzleInternal,
    submission,
    now,
    bomb.attemptStartedAt,
  );

  if (!verification.ok) {
    const detonation = await detonateBomb(bomb, verification.reason, now);
    return {
      outcome: 'detonated',
      reason: verification.reason,
      elapsedMs: verification.elapsedMs,
      detonation,
    };
  }

  if (bomb.attemptAction === 'defuse') {
    const atomic = await db
      .update(bombs)
      .set({
        status: 'defused',
        attemptClearedAt: now,
      })
      .where(and(eq(bombs.id, bomb.id), eq(bombs.status, 'active')))
      .run();

    if (atomic.rowsAffected !== 1) {
      throw new EndpointError('Bomb already resolved', { code: 'ALREADY_RESOLVED' });
    }

    const prevBest = caller.bestStreak || 0;
    const newStreak = (caller.streak || 0) + 1;
    const newBest = Math.max(prevBest, newStreak);
    const isFirstDefusal = prevBest === 0 && (caller.score || 0) === 0;

    await db
      .update(users)
      .set({
        score: sql`${users.score} + ${bomb.pot}`,
        streak: newStreak,
        bestStreak: newBest,
      })
      .where(eq(users.id, caller.id))
      .run();

    await db
      .insert(bombHistory)
      .values({
        bombId: bomb.id,
        actorId: caller.id,
        targetId: bomb.senderId,
        chatId: bomb.chatId || null,
        action: 'defuse',
        potAtAction: bomb.pot,
        createdAt: now,
      })
      .run();

    await postDefusalAnnouncement(bomb, caller, newStreak);

    return {
      outcome: 'defused',
      banked: bomb.pot,
      newStreak,
      bestStreak: newBest,
      isFirstDefusal,
      elapsedMs: verification.elapsedMs,
    };
  }

  // Pass mode cleared! Extend fuse slightly if under 30s so user has time to pick target.
  const minSelectDeadline = now + 35_000;
  const updatedExpires = Math.max(bomb.expiresAt, minSelectDeadline);

  await db
    .update(bombs)
    .set({
      attemptClearedAt: now,
      expiresAt: updatedExpires,
    })
    .where(and(eq(bombs.id, bomb.id), eq(bombs.status, 'active')))
    .run();

  return {
    outcome: 'pass_ready',
    bombId: bomb.id,
    nextPot: nextPot(bomb.pot),
    nextPassCount: bomb.passCount + 1,
    elapsedMs: verification.elapsedMs,
  };
}
