import { db, api, BotApiError, EndpointError } from 'sdk';
import { eq, and, or, lte, desc, inArray, sql } from 'sdk/db';
import { users, bombs, bombHistory, inventory, transactions } from '../schema.js';
import {
  BASE_POT,
  FUSE_MS,
  MODIFIER_IDS,
  SHOP_ITEMS,
  generateId,
  generateSeed,
  pickPuzzleType,
  detonationBounty,
  vestDeflectFuseMs,
  isBombExpired,
  normalizeUsername,
  formatBombCard,
  formatDetonationCard,
  formatDefusalCard,
  escapeHtml,
} from './game.js';

let cachedBotUsername = null;

export async function getBotUsername() {
  if (cachedBotUsername) return cachedBotUsername;
  try {
    const me = await api.getMe();
    cachedBotUsername = me?.username || 'DefusalBot';
  } catch {
    cachedBotUsername = 'DefusalBot';
  }
  return cachedBotUsername;
}

export async function upsertUser(tgUser) {
  if (!tgUser || !tgUser.id) return null;
  const now = Date.now();
  const id = Number(tgUser.id);
  const username = normalizeUsername(tgUser.username);
  const firstName = String(tgUser.first_name || tgUser.firstName || 'Agent').slice(0, 64);

  await db
    .insert(users)
    .values({
      id,
      username,
      firstName,
      score: 0,
      streak: 0,
      bestStreak: 0,
      kills: 0,
      deaths: 0,
      equippedCard: 'classic',
      createdAt: now,
    })
    .onConflictDoUpdate({
      target: users.id,
      set: {
        username,
        firstName,
      },
    })
    .run();

  return await db.select().from(users).where(eq(users.id, id)).get();
}

export async function getUserById(id) {
  if (!id) return null;
  return await db.select().from(users).where(eq(users.id, Number(id))).get();
}

export async function findUserByUsername(rawUsername) {
  const norm = normalizeUsername(rawUsername);
  if (!norm) return null;
  return await db
    .select()
    .from(users)
    .where(sql`lower(${users.username}) = ${norm}`)
    .get();
}

export async function getInventoryMap(userId) {
  const rows = await db.select().from(inventory).where(eq(inventory.userId, Number(userId))).all();
  const map = {};
  for (const row of rows) {
    if (row.quantity > 0) map[row.itemId] = row.quantity;
  }
  return map;
}

export async function grantItem(userId, itemId, qty = 1) {
  const uid = Number(userId);
  await db
    .insert(inventory)
    .values({ userId: uid, itemId, quantity: qty })
    .onConflictDoUpdate({
      target: [inventory.userId, inventory.itemId],
      set: { quantity: sql`${inventory.quantity} + ${qty}` },
    })
    .run();
}

export async function consumeItem(userId, itemId) {
  const uid = Number(userId);
  const res = await db
    .update(inventory)
    .set({ quantity: sql`${inventory.quantity} - 1` })
    .where(and(eq(inventory.userId, uid), eq(inventory.itemId, itemId), sql`${inventory.quantity} > 0`))
    .run();
  return res.rowsAffected === 1;
}

export async function recordStarPayment({ chargeId, userId, itemId, starsAmount }) {
  const existing = await db
    .select()
    .from(transactions)
    .where(eq(transactions.telegramPaymentChargeId, chargeId))
    .get();
  if (existing) return { duplicate: true };

  await db
    .insert(transactions)
    .values({
      telegramPaymentChargeId: chargeId,
      userId: Number(userId),
      itemId,
      starsAmount: Number(starsAmount),
      createdAt: Date.now(),
    })
    .run();

  await grantItem(userId, itemId, 1);
  return { duplicate: false };
}

export async function sendEphemeralNotice(chatId, userId, text, callbackQueryId = null) {
  const uid = Number(userId);
  if (!uid) return;
  const isGroup = chatId && Number(chatId) < 0;

  if (isGroup) {
    const ephemeralParams = callbackQueryId
      ? { callback_query_id: String(callbackQueryId) }
      : { receiver_user_id: uid };
    try {
      await api.sendMessage({
        chat_id: Number(chatId),
        text,
        parse_mode: 'HTML',
        ephemeral_message_parameters: ephemeralParams,
      });
      return;
    } catch (err) {
      if (!(err instanceof BotApiError)) console.warn('ephemeral fallback:', err);
    }
  }

  // Fallback to direct message (or private chat reply)
  try {
    await api.sendMessage({
      chat_id: uid,
      text,
      parse_mode: 'HTML',
    });
  } catch (err) {
    if (err instanceof BotApiError && (err.code === 400 || err.code === 403)) return;
    console.warn('dm notice failed:', err);
  }
}

export async function updateLiveBombMessage(bomb, nowMs = Date.now()) {
  const botUsername = await getBotUsername();
  const card = formatBombCard(bomb, botUsername, nowMs);

  try {
    if (bomb.inlineMessageId) {
      await api.editMessageText({
        inline_message_id: bomb.inlineMessageId,
        text: card.text,
        parse_mode: card.parse_mode,
        reply_markup: card.reply_markup,
      });
    } else if (bomb.chatId && bomb.messageId) {
      await api.editMessageText({
        chat_id: bomb.chatId,
        message_id: bomb.messageId,
        text: card.text,
        parse_mode: card.parse_mode,
        reply_markup: card.reply_markup,
      });
    }
  } catch (err) {
    if (err instanceof BotApiError && err.code === 400) return;
    console.warn('updateLiveBombMessage failed:', err);
  }
}

export async function detonateBomb(bomb, reason = 'FUSE_EXPIRED', nowMs = Date.now()) {
  const atomic = await db
    .update(bombs)
    .set({ status: 'detonated' })
    .where(and(eq(bombs.id, bomb.id), eq(bombs.status, 'active')))
    .run();

  if (atomic.rowsAffected !== 1) {
    const fresh = await db.select().from(bombs).where(eq(bombs.id, bomb.id)).get();
    return { alreadyResolved: true, detonated: false, bomb: fresh || bomb };
  }

  let victim = bomb.holderId ? await getUserById(bomb.holderId) : null;
  if (!victim && bomb.holderUsername) {
    victim = await findUserByUsername(bomb.holderUsername);
  }
  const killer = await getUserById(bomb.senderId);
  const bounty = detonationBounty(bomb.pot);
  const brokenStreak = victim ? victim.streak : 0;

  if (victim) {
    await db
      .update(users)
      .set({
        deaths: sql`${users.deaths} + 1`,
        streak: 0,
      })
      .where(eq(users.id, victim.id))
      .run();
  }

  if (killer && (!victim || killer.id !== victim.id)) {
    await db
      .update(users)
      .set({
        score: sql`${users.score} + ${bounty}`,
        kills: sql`${users.kills} + 1`,
      })
      .where(eq(users.id, killer.id))
      .run();
  }

  await db
    .insert(bombHistory)
    .values({
      bombId: bomb.id,
      actorId: victim ? victim.id : bomb.holderId || bomb.senderId,
      targetId: killer ? killer.id : bomb.senderId,
      chatId: bomb.chatId || null,
      action: 'detonate',
      potAtAction: bomb.pot,
      createdAt: nowMs,
    })
    .run();

  const victimLabel = victim
    ? victim.username
      ? `@${victim.username}`
      : victim.firstName
    : bomb.holderUsername
      ? `@${bomb.holderUsername}`
      : 'Unclaimed Target';

  const killerLabel = killer
    ? killer.username
      ? `@${killer.username}`
      : killer.firstName
    : bomb.senderName || 'The Fuse';

  const templateId = killer?.equippedCard || 'classic';
  const botUsername = await getBotUsername();
  const roast = formatDetonationCard(
    bomb,
    victimLabel,
    killerLabel,
    bounty,
    templateId,
    brokenStreak,
    botUsername,
  );

  // Update the live card in place
  try {
    if (bomb.inlineMessageId) {
      await api.editMessageText({
        inline_message_id: bomb.inlineMessageId,
        text: roast.text,
        parse_mode: roast.parse_mode,
        reply_markup: roast.reply_markup,
      });
    } else if (bomb.chatId && bomb.messageId) {
      await api.editMessageText({
        chat_id: bomb.chatId,
        message_id: bomb.messageId,
        text: roast.text,
        parse_mode: roast.parse_mode,
        reply_markup: roast.reply_markup,
      });
    }
  } catch (err) {
    if (!(err instanceof BotApiError && err.code === 400)) {
      console.warn('detonate edit failed:', err);
    }
  }

  // Also broadcast a fresh scorecard in group chats so everyone sees the roast!
  if (bomb.chatId && Number(bomb.chatId) < 0) {
    try {
      await api.sendMessage({
        chat_id: bomb.chatId,
        text: roast.text,
        parse_mode: roast.parse_mode,
        reply_markup: roast.reply_markup,
      });
    } catch (err) {
      if (!(err instanceof BotApiError && (err.code === 400 || err.code === 403))) {
        console.warn('detonate broadcast failed:', err);
      }
    }
  }

  const updatedBomb = await db.select().from(bombs).where(eq(bombs.id, bomb.id)).get();
  return {
    alreadyResolved: false,
    detonated: true,
    reason,
    bounty,
    brokenStreak,
    templateId,
    victimLabel,
    killerLabel,
    bomb: updatedBomb,
  };
}

export async function resolveIfExpired(bomb, nowMs = Date.now()) {
  if (!bomb || !isBombExpired(bomb, nowMs)) {
    return { detonated: false, bomb };
  }
  const res = await detonateBomb(bomb, 'FUSE_EXPIRED', nowMs);
  return { detonated: true, ...res };
}

export async function sweepExpiredBombs({ chatId = null, userId = null } = {}) {
  const now = Date.now();
  const filters = [eq(bombs.status, 'active'), lte(bombs.expiresAt, now)];
  if (chatId) {
    filters.push(eq(bombs.chatId, Number(chatId)));
  } else if (userId) {
    filters.push(or(eq(bombs.holderId, Number(userId)), eq(bombs.senderId, Number(userId))));
  }

  const expired = await db
    .select()
    .from(bombs)
    .where(and(...filters))
    .limit(5)
    .all();

  for (const b of expired) {
    await detonateBomb(b, 'FUSE_EXPIRED', now);
  }
  return expired.length;
}

export async function createNewBomb({
  creator,
  targetUser = null,
  targetUsername = null,
  chatId = null,
  mode = 'fast',
  modifier = null,
  inlineMessageId = null,
  messageId = null,
}) {
  const now = Date.now();
  const creatorRow = await upsertUser(creator);
  const safeMode = mode === 'async' ? 'async' : 'fast';
  const baseFuse = FUSE_MS[safeMode];

  let appliedModifier = null;
  if (modifier) {
    if (!MODIFIER_IDS.includes(modifier)) {
      throw new EndpointError('Unknown sabotage modifier', { code: 'INVALID_MODIFIER' });
    }
    const consumed = await consumeItem(creatorRow.id, modifier);
    if (!consumed) {
      throw new EndpointError('You do not own this sabotage item', { code: 'OUT_OF_STOCK' });
    }
    appliedModifier = modifier;
  }

  let resolvedTarget = targetUser ? await upsertUser(targetUser) : null;
  const cleanTargetUsername = normalizeUsername(resolvedTarget?.username || targetUsername);
  if (!resolvedTarget && cleanTargetUsername) {
    resolvedTarget = await findUserByUsername(cleanTargetUsername);
  }

  let holderId = resolvedTarget ? resolvedTarget.id : null;
  let holderUsername = resolvedTarget?.username || cleanTargetUsername || null;
  let senderId = creatorRow.id;
  let senderName = creatorRow.firstName;
  let fuseMs = baseFuse;
  let deflected = false;

  // Kevlar Vest check when dropping on another known player
  if (resolvedTarget && resolvedTarget.id !== creatorRow.id) {
    const vestTriggered = await consumeItem(resolvedTarget.id, 'kevlar_vest');
    if (vestTriggered) {
      deflected = true;
      holderId = creatorRow.id;
      holderUsername = creatorRow.username || null;
      senderId = resolvedTarget.id;
      senderName = resolvedTarget.firstName;
      fuseMs = vestDeflectFuseMs(baseFuse);
    }
  }

  const bombId = generateId(10);
  const seed = generateSeed();
  const puzzleType = pickPuzzleType(seed);

  const newBomb = {
    id: bombId,
    chatId: chatId ? Number(chatId) : null,
    inlineMessageId: inlineMessageId || null,
    messageId: messageId ? Number(messageId) : null,
    creatorId: creatorRow.id,
    senderId,
    senderName,
    holderId,
    holderUsername,
    pot: BASE_POT,
    passCount: 0,
    mode: safeMode,
    status: 'active',
    modifier: appliedModifier,
    puzzleSeed: seed,
    puzzleType,
    attemptAction: null,
    attemptStartedAt: null,
    attemptClearedAt: null,
    expiresAt: now + fuseMs,
    createdAt: now,
  };

  await db.insert(bombs).values(newBomb).run();
  await db
    .insert(bombHistory)
    .values({
      bombId,
      actorId: creatorRow.id,
      targetId: resolvedTarget ? resolvedTarget.id : null,
      chatId: newBomb.chatId,
      action: 'drop',
      potAtAction: BASE_POT,
      createdAt: now,
    })
    .run();

  if (deflected && resolvedTarget) {
    await db
      .insert(bombHistory)
      .values({
        bombId,
        actorId: resolvedTarget.id,
        targetId: creatorRow.id,
        chatId: newBomb.chatId,
        action: 'vest_deflect',
        potAtAction: BASE_POT,
        createdAt: now + 1,
      })
      .run();

    await sendEphemeralNotice(
      newBomb.chatId,
      resolvedTarget.id,
      `🦺 <b>Kevlar Vest Triggered!</b>\nYou auto-deflected <b>${escapeHtml(creatorRow.firstName)}</b>'s bomb right back at them with half fuse!`,
    );
  }

  return { bomb: newBomb, deflected, targetUser: resolvedTarget };
}

export async function claimUnassignedBomb(bomb, callerRow) {
  if (!bomb || bomb.status !== 'active' || bomb.holderId) {
    return { bomb, deflected: false };
  }

  const callerUserNorm = normalizeUsername(callerRow.username);
  const matchesUsername = bomb.holderUsername && callerUserNorm && bomb.holderUsername === callerUserNorm;
  const isPrivateSelfTest = Boolean(bomb.chatId && Number(bomb.chatId) === callerRow.id);
  const isOpenDrop = !bomb.holderUsername && (callerRow.id !== bomb.senderId || isPrivateSelfTest);

  if (!matchesUsername && !isOpenDrop) {
    return { bomb, deflected: false };
  }

  const now = Date.now();
  // Check Kevlar Vest if caller is not the sender
  if (callerRow.id !== bomb.senderId) {
    const vestTriggered = await consumeItem(callerRow.id, 'kevlar_vest');
    if (vestTriggered) {
      const sender = await getUserById(bomb.senderId);
      const remaining = Math.max(0, bomb.expiresAt - now);
      const newExpires = now + vestDeflectFuseMs(remaining);

      await db
        .update(bombs)
        .set({
          holderId: bomb.senderId,
          holderUsername: sender?.username || null,
          senderId: callerRow.id,
          senderName: callerRow.firstName,
          expiresAt: newExpires,
        })
        .where(and(eq(bombs.id, bomb.id), eq(bombs.status, 'active')))
        .run();

      await db
        .insert(bombHistory)
        .values({
          bombId: bomb.id,
          actorId: callerRow.id,
          targetId: bomb.senderId,
          chatId: bomb.chatId,
          action: 'vest_deflect',
          potAtAction: bomb.pot,
          createdAt: now,
        })
        .run();

      const updated = await db.select().from(bombs).where(eq(bombs.id, bomb.id)).get();
      await updateLiveBombMessage(updated, now);
      await sendEphemeralNotice(
        bomb.chatId,
        callerRow.id,
        `🦺 <b>Kevlar Vest Activated!</b> Bomb bounced back to <b>${escapeHtml(sender?.firstName || 'Sender')}</b> with half fuse!`,
      );
      return { bomb: updated, deflected: true };
    }
  }

  await db
    .update(bombs)
    .set({
      holderId: callerRow.id,
      holderUsername: callerUserNorm || bomb.holderUsername,
    })
    .where(and(eq(bombs.id, bomb.id), eq(bombs.status, 'active')))
    .run();

  const updated = await db.select().from(bombs).where(eq(bombs.id, bomb.id)).get();
  return { bomb: updated, deflected: false };
}

export async function postDefusalAnnouncement(bomb, actorRow, newStreak) {
  const botUsername = await getBotUsername();
  const actorLabel = actorRow.username ? `@${actorRow.username}` : actorRow.firstName;
  const card = formatDefusalCard(bomb, actorLabel, newStreak, botUsername);

  try {
    if (bomb.inlineMessageId) {
      await api.editMessageText({
        inline_message_id: bomb.inlineMessageId,
        text: card.text,
        parse_mode: card.parse_mode,
        reply_markup: card.reply_markup,
      });
    } else if (bomb.chatId && bomb.messageId) {
      await api.editMessageText({
        chat_id: bomb.chatId,
        message_id: bomb.messageId,
        text: card.text,
        parse_mode: card.parse_mode,
        reply_markup: card.reply_markup,
      });
    }
  } catch (err) {
    if (!(err instanceof BotApiError && err.code === 400)) {
      console.warn('defusal edit failed:', err);
    }
  }

  if (bomb.chatId && Number(bomb.chatId) < 0) {
    try {
      await api.sendMessage({
        chat_id: bomb.chatId,
        text: card.text,
        parse_mode: card.parse_mode,
        reply_markup: card.reply_markup,
      });
    } catch (err) {
      if (!(err instanceof BotApiError && (err.code === 400 || err.code === 403))) {
        console.warn('defusal broadcast failed:', err);
      }
    }
  }
}

export async function fetchLeaderboard({ scope = 'global', chatId = null, limit = 15 } = {}) {
  const safeLimit = Math.min(25, Math.max(1, Number(limit) || 15));

  if (scope === 'chat' && chatId) {
    const actors = await db
      .select({ actorId: bombHistory.actorId })
      .from(bombHistory)
      .where(eq(bombHistory.chatId, Number(chatId)))
      .distinct()
      .all();

    const ids = actors.map((a) => a.actorId).filter(Boolean);
    if (ids.length === 0) return [];
    return await db
      .select()
      .from(users)
      .where(inArray(users.id, ids))
      .orderBy(desc(users.score), desc(users.bestStreak))
      .limit(safeLimit)
      .all();
  }

  return await db
    .select()
    .from(users)
    .orderBy(desc(users.score), desc(users.bestStreak))
    .limit(safeLimit)
    .all();
}

export async function prepareShareableBombMessage(userId, bomb) {
  const botUsername = await getBotUsername();
  const card = formatBombCard(bomb, botUsername);
  const res = await api.savePreparedInlineMessage({
    user_id: Number(userId),
    result: {
      type: 'article',
      id: `share_${bomb.id}_${Date.now()}`,
      title: `💣 Live Bomb (${bomb.pot} pts)`,
      description: `Pass or Defuse in 15s before it detonates!`,
      input_message_content: {
        message_text: card.text,
        parse_mode: card.parse_mode,
      },
      reply_markup: card.reply_markup,
    },
    allow_user_chats: true,
    allow_group_chats: true,
    allow_bot_chats: false,
    allow_channel_chats: false,
  });

  return {
    preparedMessageId: res.id,
    expirationDate: res.expiration_date,
  };
}

export function getShopCatalog(invMap = {}, equippedCard = 'classic') {
  return Object.values(SHOP_ITEMS).map((item) => ({
    ...item,
    owned: invMap[item.id] || 0,
    equipped: item.id === 'detonation_card' ? equippedCard : undefined,
  }));
}
