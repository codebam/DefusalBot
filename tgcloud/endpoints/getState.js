import { db, EndpointError } from 'sdk';
import { eq, and, or, asc, desc } from 'sdk/db';
import { users, bombs, bombHistory } from '../schema.js';
import { ROAST_CARDS, normalizeUsername } from '../lib/game.js';
import {
  getBotUsername,
  upsertUser,
  getInventoryMap,
  resolveIfExpired,
  sweepExpiredBombs,
  claimUnassignedBomb,
  getShopCatalog,
} from '../lib/service.js';

export default async function (input, ctx) {
  const tgUser = ctx?.initData?.user;
  if (!tgUser?.id) {
    throw new EndpointError('Missing verified Telegram user', { code: 'UNAUTHORIZED' });
  }

  const now = Date.now();
  const caller = await upsertUser(tgUser);
  const chatId = input?.chatId ? Number(input.chatId) : ctx?.initData?.chat?.id || null;

  await sweepExpiredBombs({ userId: caller.id });
  if (chatId) await sweepExpiredBombs({ chatId });

  // Determine requested bombId from explicit input or start_param (`bomb_<id>`)
  let requestedBombId = typeof input?.bombId === 'string' ? input.bombId.trim() : '';
  const startParam = String(ctx?.initData?.start_param || '');
  if (!requestedBombId && startParam.startsWith('bomb_')) {
    requestedBombId = startParam.slice(5).trim();
  }

  let activeBomb = null;
  let deflectedNotice = false;

  if (requestedBombId) {
    let bomb = await db.select().from(bombs).where(eq(bombs.id, requestedBombId)).get();
    if (bomb) {
      const exp = await resolveIfExpired(bomb, now);
      bomb = exp.bomb;
      if (bomb.status === 'active' && !bomb.holderId) {
        const claimed = await claimUnassignedBomb(bomb, caller);
        bomb = claimed.bomb;
        deflectedNotice = claimed.deflected;
      }
      activeBomb = bomb;
    }
  }

  const callerNorm = normalizeUsername(caller.username);
  const myBombFilters = callerNorm
    ? or(
        eq(bombs.holderId, caller.id),
        eq(bombs.senderId, caller.id),
        eq(bombs.holderUsername, callerNorm),
      )
    : or(eq(bombs.holderId, caller.id), eq(bombs.senderId, caller.id));

  const myBombs = await db
    .select()
    .from(bombs)
    .where(and(eq(bombs.status, 'active'), myBombFilters))
    .orderBy(asc(bombs.expiresAt))
    .limit(8)
    .all();

  if (!activeBomb && myBombs.length > 0) {
    const heldFirst = myBombs.find(
      (b) => b.holderId === caller.id || (callerNorm && b.holderUsername === callerNorm),
    );
    activeBomb = heldFirst || myBombs[0];
    if (activeBomb && !activeBomb.holderId) {
      const claimed = await claimUnassignedBomb(activeBomb, caller);
      activeBomb = claimed.bomb;
      deflectedNotice = claimed.deflected;
    }
  }

  // Recent targets for 1-tap pass suggestions
  const recentRows = await db
    .select({ targetId: bombHistory.targetId })
    .from(bombHistory)
    .where(eq(bombHistory.actorId, caller.id))
    .orderBy(desc(bombHistory.createdAt))
    .limit(12)
    .all();

  const seenTargetIds = new Set();
  const recentTargets = [];
  for (const r of recentRows) {
    if (!r.targetId || r.targetId === caller.id || seenTargetIds.has(r.targetId)) continue;
    seenTargetIds.add(r.targetId);
    const u = await db.select().from(users).where(eq(users.id, r.targetId)).get();
    if (u?.username) {
      recentTargets.push({ id: u.id, username: u.username, firstName: u.firstName });
    }
    if (recentTargets.length >= 6) break;
  }

  const inv = await getInventoryMap(caller.id);
  const topUser = await db.select().from(users).orderBy(desc(users.score), desc(users.bestStreak)).limit(1).get();
  const isTopDefuser = Boolean(topUser && topUser.id === caller.id && caller.score > 0);
  const hasPremiumCards = (inv.detonation_card || 0) > 0;
  const botUsername = await getBotUsername();

  const isHolder = Boolean(
    activeBomb &&
      activeBomb.status === 'active' &&
      (activeBomb.holderId === caller.id ||
        (!activeBomb.holderId && callerNorm && activeBomb.holderUsername === callerNorm)),
  );

  return {
    serverNow: Date.now(),
    botUsername,
    startParam,
    user: {
      ...caller,
      isTopDefuser,
    },
    inventory: inv,
    shop: getShopCatalog(inv, caller.equippedCard),
    roastCards: Object.values(ROAST_CARDS).map((c) => ({
      id: c.id,
      name: c.name,
      badge: c.badge,
      premium: c.premium,
      unlocked: !c.premium || hasPremiumCards,
      equipped: caller.equippedCard === c.id,
    })),
    activeBomb: activeBomb
      ? {
          ...activeBomb,
          isHolder,
          awaitingPassTarget: Boolean(
            isHolder && activeBomb.attemptAction === 'pass' && activeBomb.attemptClearedAt,
          ),
        }
      : null,
    myBombs,
    recentTargets,
    deflectedNotice,
  };
}
