import { db, EndpointError } from 'sdk';
import { eq, and, desc } from 'sdk/db';
import { bombs, bombHistory } from '../schema.js';
import {
  FUSE_MS,
  MODIFIER_IDS,
  nextPot,
  generateSeed,
  pickPuzzleType,
  normalizeUsername,
  vestDeflectFuseMs,
  escapeHtml,
} from '../lib/game.js';
import {
  upsertUser,
  getUserById,
  findUserByUsername,
  consumeItem,
  resolveIfExpired,
  createNewBomb,
  updateLiveBombMessage,
  sendEphemeralNotice,
  prepareShareableBombMessage,
} from '../lib/service.js';

export default async function (input, ctx) {
  const tgUser = ctx?.initData?.user;
  if (!tgUser?.id) {
    throw new EndpointError('Missing verified Telegram user', { code: 'UNAUTHORIZED' });
  }

  const now = Date.now();
  const caller = await upsertUser(tgUser);
  const modifier = input?.modifier ? String(input.modifier) : null;
  const rawTarget = input?.targetUsername ? String(input.targetUsername) : null;
  const targetUsername = normalizeUsername(rawTarget);
  const wantShare = input?.useShareMessage !== false;

  // Mode A: Drop a brand-new bomb straight from the Mini App
  if (input?.createNew === true) {
    const mode = input?.mode === 'async' ? 'async' : 'fast';
    const chatId = input?.chatId ? Number(input.chatId) : ctx?.initData?.chat?.id || null;
    const { bomb, deflected } = await createNewBomb({
      creator: tgUser,
      targetUsername,
      chatId,
      mode,
      modifier,
    });

    let prepared = null;
    if (wantShare && !deflected) {
      try {
        prepared = await prepareShareableBombMessage(caller.id, bomb);
      } catch (err) {
        console.warn('savePreparedInlineMessage failed:', err);
      }
    }

    return {
      action: 'dropped',
      bomb,
      deflected,
      preparedMessageId: prepared?.preparedMessageId || null,
    };
  }

  // Mode B: Pass an existing cleared bomb
  const bombId = typeof input?.bombId === 'string' ? input.bombId.trim() : '';
  if (!bombId) {
    throw new EndpointError('bombId is required', { code: 'INVALID_INPUT' });
  }

  const bomb = await db.select().from(bombs).where(eq(bombs.id, bombId)).get();
  if (!bomb) {
    throw new EndpointError('Bomb not found', { code: 'NOT_FOUND' });
  }

  const exp = await resolveIfExpired(bomb, now);
  if (exp.detonated) {
    throw new EndpointError('Bomb detonated before you passed it!', {
      code: 'BOMB_DETONATED',
      bomb: exp.bomb,
    });
  }

  if (bomb.status !== 'active') {
    throw new EndpointError(`Bomb is already ${bomb.status}`, { code: 'BOMB_INACTIVE' });
  }

  if (bomb.holderId !== caller.id) {
    throw new EndpointError('Only the current holder can pass this bomb', { code: 'NOT_HOLDER' });
  }

  if (bomb.attemptAction !== 'pass' || !bomb.attemptClearedAt) {
    throw new EndpointError('Beat the micro-puzzle before passing this bomb!', {
      code: 'PUZZLE_NOT_CLEARED',
    });
  }

  let appliedModifier = null;
  if (modifier) {
    if (!MODIFIER_IDS.includes(modifier)) {
      throw new EndpointError('Invalid sabotage modifier', { code: 'INVALID_MODIFIER' });
    }
    const consumed = await consumeItem(caller.id, modifier);
    if (!consumed) {
      throw new EndpointError('You do not own this sabotage item', { code: 'OUT_OF_STOCK' });
    }
    appliedModifier = modifier;
  }

  const callerNorm = normalizeUsername(caller.username);
  if (targetUsername && callerNorm && targetUsername === callerNorm) {
    throw new EndpointError('You cannot pass the bomb to yourself!', { code: 'SELF_TARGET' });
  }

  let targetRow = targetUsername ? await findUserByUsername(targetUsername) : null;
  if (targetRow && targetRow.id === caller.id) {
    throw new EndpointError('You cannot pass the bomb to yourself!', { code: 'SELF_TARGET' });
  }

  // If no explicit @username was given on a direct pass, bounce it to another participant
  // (previous sender -> original creator -> recent bomb/chat player) instead of self.
  if (!targetUsername && !targetRow && !wantShare) {
    const candidateIds = [];
    if (bomb.senderId && bomb.senderId !== caller.id) candidateIds.push(bomb.senderId);
    if (bomb.creatorId && bomb.creatorId !== caller.id && !candidateIds.includes(bomb.creatorId)) {
      candidateIds.push(bomb.creatorId);
    }

    const histRows = await db
      .select({ actorId: bombHistory.actorId, targetId: bombHistory.targetId })
      .from(bombHistory)
      .where(eq(bombHistory.bombId, bomb.id))
      .orderBy(desc(bombHistory.createdAt))
      .limit(10)
      .all();
    for (const h of histRows) {
      if (h.actorId && h.actorId !== caller.id && !candidateIds.includes(h.actorId)) {
        candidateIds.push(h.actorId);
      }
      if (h.targetId && h.targetId !== caller.id && !candidateIds.includes(h.targetId)) {
        candidateIds.push(h.targetId);
      }
    }

    if (candidateIds.length === 0 && bomb.chatId && Number(bomb.chatId) < 0) {
      const chatRows = await db
        .select({ actorId: bombHistory.actorId })
        .from(bombHistory)
        .where(eq(bombHistory.chatId, bomb.chatId))
        .orderBy(desc(bombHistory.createdAt))
        .limit(10)
        .all();
      for (const r of chatRows) {
        if (r.actorId && r.actorId !== caller.id && !candidateIds.includes(r.actorId)) {
          candidateIds.push(r.actorId);
        }
      }
    }

    for (const cid of candidateIds) {
      const u = await getUserById(cid);
      if (u && u.id !== caller.id) {
        targetRow = u;
        break;
      }
    }
  }

  const escalatedPot = nextPot(bomb.pot);
  const escalatedPasses = bomb.passCount + 1;
  const freshSeed = generateSeed();
  const freshPuzzleType = pickPuzzleType(freshSeed, bomb.puzzleType);
  const baseFuse = FUSE_MS[bomb.mode === 'async' ? 'async' : 'fast'];

  let nextHolderId = targetRow ? targetRow.id : null;
  let nextHolderUsername = targetRow?.username || targetUsername || null;
  let nextSenderId = caller.id;
  let nextSenderName = caller.firstName;
  let nextFuseMs = baseFuse;
  let deflected = false;

  // Kevlar Vest auto-deflection check
  if (targetRow) {
    const vestUsed = await consumeItem(targetRow.id, 'kevlar_vest');
    if (vestUsed) {
      deflected = true;
      nextHolderId = caller.id;
      nextHolderUsername = caller.username || null;
      nextSenderId = targetRow.id;
      nextSenderName = targetRow.firstName;
      nextFuseMs = vestDeflectFuseMs(baseFuse);
    }
  }

  const nextExpiresAt = now + nextFuseMs;

  await db
    .update(bombs)
    .set({
      senderId: nextSenderId,
      senderName: nextSenderName,
      holderId: nextHolderId,
      holderUsername: nextHolderUsername,
      pot: escalatedPot,
      passCount: escalatedPasses,
      modifier: appliedModifier,
      puzzleSeed: freshSeed,
      puzzleType: freshPuzzleType,
      attemptAction: null,
      attemptStartedAt: null,
      attemptClearedAt: null,
      expiresAt: nextExpiresAt,
    })
    .where(and(eq(bombs.id, bomb.id), eq(bombs.status, 'active')))
    .run();

  await db
    .insert(bombHistory)
    .values({
      bombId: bomb.id,
      actorId: caller.id,
      targetId: targetRow ? targetRow.id : null,
      chatId: bomb.chatId || null,
      action: 'pass',
      potAtAction: escalatedPot,
      createdAt: now,
    })
    .run();

  if (deflected && targetRow) {
    await db
      .insert(bombHistory)
      .values({
        bombId: bomb.id,
        actorId: targetRow.id,
        targetId: caller.id,
        chatId: bomb.chatId || null,
        action: 'vest_deflect',
        potAtAction: escalatedPot,
        createdAt: now + 1,
      })
      .run();

    await sendEphemeralNotice(
      bomb.chatId,
      targetRow.id,
      `🦺 <b>Kevlar Vest Triggered!</b> You bounced <b>${escapeHtml(caller.firstName)}</b>'s ${escalatedPot} pt bomb right back with half fuse!`,
    );
  }

  const updatedBomb = await db.select().from(bombs).where(eq(bombs.id, bomb.id)).get();
  await updateLiveBombMessage(updatedBomb, now);

  let prepared = null;
  if (wantShare && !deflected) {
    try {
      prepared = await prepareShareableBombMessage(caller.id, updatedBomb);
    } catch (err) {
      console.warn('savePreparedInlineMessage on pass failed:', err);
    }
  }

  return {
    action: 'passed',
    bomb: updatedBomb,
    deflected,
    preparedMessageId: prepared?.preparedMessageId || null,
  };
}
