import { db } from 'sdk';
import { bombs, bombHistory } from '../schema.js';
import {
  BASE_POT,
  FUSE_MS,
  generateSeed,
  pickPuzzleType,
  normalizeUsername,
  vestDeflectFuseMs,
} from '../lib/game.js';
import {
  upsertUser,
  findUserByUsername,
  consumeItem,
  updateLiveBombMessage,
  sendEphemeralNotice,
} from '../lib/service.js';

export default async function (chosen) {
  if (!chosen || !chosen.result_id) return;
  const parts = String(chosen.result_id).split(':');
  if (parts[0] !== 'drop' || !parts[1]) return;

  const bombId = parts[1];
  const mode = parts[2] === 'async' ? 'async' : 'fast';
  const targetUsername = normalizeUsername(parts[3]);
  const creator = await upsertUser(chosen.from);
  if (!creator) return;

  const now = Date.now();
  const baseFuse = FUSE_MS[mode];
  const targetRow = targetUsername ? await findUserByUsername(targetUsername) : null;

  let holderId = targetRow ? targetRow.id : null;
  let holderUsername = targetRow?.username || targetUsername || null;
  let senderId = creator.id;
  let senderName = creator.firstName;
  let fuseMs = baseFuse;
  let deflected = false;

  if (targetRow && targetRow.id !== creator.id) {
    const vestUsed = await consumeItem(targetRow.id, 'kevlar_vest');
    if (vestUsed) {
      deflected = true;
      holderId = creator.id;
      holderUsername = creator.username || null;
      senderId = targetRow.id;
      senderName = targetRow.firstName;
      fuseMs = vestDeflectFuseMs(baseFuse);
    }
  }

  const seed = generateSeed();
  const newBomb = {
    id: bombId,
    chatId: null,
    inlineMessageId: chosen.inline_message_id || null,
    messageId: null,
    creatorId: creator.id,
    senderId,
    senderName,
    holderId,
    holderUsername,
    pot: BASE_POT,
    passCount: 0,
    mode,
    status: 'active',
    modifier: null,
    puzzleSeed: seed,
    puzzleType: pickPuzzleType(seed),
    attemptAction: null,
    attemptStartedAt: null,
    attemptClearedAt: null,
    expiresAt: now + fuseMs,
    createdAt: now,
  };

  await db.insert(bombs).values(newBomb).onConflictDoNothing({ target: bombs.id }).run();
  await db
    .insert(bombHistory)
    .values({
      bombId,
      actorId: creator.id,
      targetId: targetRow ? targetRow.id : null,
      chatId: null,
      action: 'drop',
      potAtAction: BASE_POT,
      createdAt: now,
    })
    .run();

  if (deflected && targetRow) {
    await db
      .insert(bombHistory)
      .values({
        bombId,
        actorId: targetRow.id,
        targetId: creator.id,
        chatId: null,
        action: 'vest_deflect',
        potAtAction: BASE_POT,
        createdAt: now + 1,
      })
      .run();
    await updateLiveBombMessage(newBomb, now);
    await sendEphemeralNotice(
      null,
      targetRow.id,
      `🦺 <b>Kevlar Vest Triggered!</b> You deflected an inline bomb back to its sender with half fuse!`,
    );
  }
}
