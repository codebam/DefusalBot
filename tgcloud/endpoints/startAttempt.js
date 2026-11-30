import { db, EndpointError } from 'sdk';
import { eq, and } from 'sdk/db';
import { bombs } from '../schema.js';
import { generatePublicPuzzle } from '../lib/game.js';
import { upsertUser, resolveIfExpired, claimUnassignedBomb } from '../lib/service.js';

export default async function (input, ctx) {
  const tgUser = ctx?.initData?.user;
  if (!tgUser?.id) {
    throw new EndpointError('Missing verified Telegram user', { code: 'UNAUTHORIZED' });
  }

  const bombId = typeof input?.bombId === 'string' ? input.bombId.trim() : '';
  const action = input?.action === 'defuse' ? 'defuse' : 'pass';
  if (!bombId) {
    throw new EndpointError('bombId is required', { code: 'INVALID_INPUT' });
  }

  const now = Date.now();
  const caller = await upsertUser(tgUser);
  let bomb = await db.select().from(bombs).where(eq(bombs.id, bombId)).get();
  if (!bomb) {
    throw new EndpointError('Bomb not found', { code: 'NOT_FOUND' });
  }

  const exp = await resolveIfExpired(bomb, now);
  if (exp.detonated) {
    throw new EndpointError('Fuse already expired — bomb detonated!', {
      code: 'BOMB_DETONATED',
      bomb: exp.bomb,
    });
  }

  if (bomb.status !== 'active') {
    throw new EndpointError(`Bomb is already ${bomb.status}`, {
      code: 'BOMB_INACTIVE',
      status: bomb.status,
    });
  }

  if (!bomb.holderId) {
    const claimed = await claimUnassignedBomb(bomb, caller);
    bomb = claimed.bomb;
    if (claimed.deflected) {
      throw new EndpointError('Your Kevlar Vest deflected this bomb back to the sender!', {
        code: 'VEST_DEFLECTED',
        bomb,
      });
    }
  }

  if (bomb.holderId !== caller.id) {
    throw new EndpointError('Only the current bomb holder can engage this bomb', {
      code: 'NOT_HOLDER',
    });
  }

  if (bomb.attemptAction === 'pass' && bomb.attemptClearedAt) {
    throw new EndpointError('Puzzle already cleared — choose a target to pass the bomb!', {
      code: 'ALREADY_CLEARED',
    });
  }

  await db
    .update(bombs)
    .set({
      attemptAction: action,
      attemptStartedAt: now,
      attemptClearedAt: null,
    })
    .where(and(eq(bombs.id, bomb.id), eq(bombs.status, 'active')))
    .run();

  const puzzle = generatePublicPuzzle(bomb.puzzleSeed, bomb.puzzleType, {
    passCount: bomb.passCount,
    action,
    modifier: bomb.modifier,
  });

  return {
    bombId: bomb.id,
    action,
    attemptStartedAt: now,
    serverNow: now,
    expiresAt: bomb.expiresAt,
    pot: bomb.pot,
    passCount: bomb.passCount,
    puzzle,
  };
}
