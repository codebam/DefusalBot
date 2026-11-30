// Local browser dev mock bridge — mirrors tgcloud/endpoints/* using the exact
// pure-JS game engine from tgcloud/lib/game.js when Telegram.WebApp.Serverless is absent.

import {
  BASE_POT,
  FUSE_MS,
  PUZZLE_TYPES,
  ROAST_CARDS,
  SHOP_ITEMS,
  generateId,
  generateSeed,
  generatePuzzleInternal,
  verifyAttemptSubmission,
  nextPot,
  detonationBounty,
  normalizeUsername,
} from '../../tgcloud/lib/game.js';
import type {
  AppStateResponse,
  BombRecord,
  LeaderboardResponse,
  ModifierId,
  PassBombResponse,
  PuzzleType,
  StartAttemptResponse,
  SubmitAttemptResponse,
  UserProfile,
} from './types';

interface MockStore {
  user: UserProfile;
  inventory: Record<string, number>;
  bombs: BombRecord[];
  leaderboard: UserProfile[];
}

function makeFreshBomb(
  puzzleType: PuzzleType = 'wire_cut',
  modifier: ModifierId | null = null,
  pot = BASE_POT,
  passCount = 0,
): BombRecord {
  const now = Date.now();
  return {
    id: generateId(10),
    chatId: -100999,
    inlineMessageId: null,
    messageId: 42,
    creatorId: 9001,
    senderId: 9001,
    senderName: 'ZeroCool',
    holderId: 1337,
    holderUsername: 'dev_agent',
    pot,
    passCount,
    mode: 'fast',
    status: 'active',
    modifier,
    puzzleSeed: generateSeed(),
    puzzleType,
    attemptAction: null,
    attemptStartedAt: null,
    attemptClearedAt: null,
    expiresAt: now + FUSE_MS.fast,
    createdAt: now,
  };
}

const store: MockStore = {
  user: {
    id: 1337,
    username: 'dev_agent',
    firstName: 'Dev Agent',
    score: 1200,
    streak: 2,
    bestStreak: 4,
    kills: 5,
    deaths: 1,
    equippedCard: 'classic',
    isTopDefuser: false,
  },
  inventory: {
    scrambled_wires: 2,
    silent_fuse: 1,
    fakeout: 1,
    kevlar_vest: 1,
  },
  bombs: [makeFreshBomb('wire_cut', null, 400, 2)],
  leaderboard: [
    {
      id: 9001,
      username: 'zerocool',
      firstName: 'ZeroCool',
      score: 2800,
      streak: 3,
      bestStreak: 6,
      kills: 9,
      deaths: 2,
      equippedCard: 'nuclear',
    },
    {
      id: 1337,
      username: 'dev_agent',
      firstName: 'Dev Agent',
      score: 1200,
      streak: 2,
      bestStreak: 4,
      kills: 5,
      deaths: 1,
      equippedCard: 'classic',
    },
    {
      id: 9002,
      username: 'acidburn',
      firstName: 'AcidBurn',
      score: 950,
      streak: 1,
      bestStreak: 3,
      kills: 4,
      deaths: 3,
      equippedCard: 'cyber',
    },
  ],
};

export function mockSpawnTestBomb(puzzleType: PuzzleType, modifier: ModifierId | null): void {
  store.bombs.unshift(makeFreshBomb(puzzleType, modifier, 400, 2));
}

export async function mockServerlessCall<T = unknown>(
  endpoint: string,
  input: Record<string, unknown> = {},
): Promise<T> {
  await new Promise((r) => setTimeout(r, 90));
  const now = Date.now();

  if (endpoint === 'getState') {
    const reqId = typeof input.bombId === 'string' ? input.bombId : '';
    let active = reqId ? store.bombs.find((b) => b.id === reqId) || null : null;
    if (!active) {
      active = store.bombs.find((b) => b.status === 'active') || store.bombs[0] || null;
    }
    if (active && active.status === 'active' && now >= active.expiresAt) {
      active.status = 'detonated';
    }
    const hasPremium = (store.inventory.detonation_card || 0) > 0;
    const isTop = store.leaderboard.every((u) => store.user.score >= u.score);

    const res: AppStateResponse = {
      serverNow: now,
      botUsername: 'DefusalBot',
      startParam: '',
      user: { ...store.user, isTopDefuser: isTop },
      inventory: { ...store.inventory },
      shop: Object.values(SHOP_ITEMS).map((item) => ({
        ...item,
        owned: store.inventory[item.id] || 0,
        equipped: item.id === 'detonation_card' ? store.user.equippedCard : undefined,
      })),
      roastCards: Object.values(ROAST_CARDS).map((c) => ({
        id: c.id,
        name: c.name,
        badge: c.badge,
        premium: c.premium,
        unlocked: !c.premium || hasPremium,
        equipped: store.user.equippedCard === c.id,
      })),
      activeBomb: active
        ? {
            ...active,
            isHolder: active.status === 'active' && active.holderId === store.user.id,
            awaitingPassTarget: Boolean(
              active.status === 'active' &&
                active.holderId === store.user.id &&
                active.attemptAction === 'pass' &&
                active.attemptClearedAt,
            ),
          }
        : null,
      myBombs: store.bombs.filter((b) => b.status === 'active').slice(0, 6),
      recentTargets: [
        { id: 9001, username: 'zerocool', firstName: 'ZeroCool' },
        { id: 9002, username: 'acidburn', firstName: 'AcidBurn' },
        { id: 9003, username: 'crash_override', firstName: 'Crash' },
      ],
      deflectedNotice: false,
    };
    return res as T;
  }

  if (endpoint === 'startAttempt') {
    const bomb = store.bombs.find((b) => b.id === input.bombId);
    if (!bomb || bomb.status !== 'active') throw new Error('Bomb not active');
    const action = input.action === 'defuse' ? 'defuse' : 'pass';
    bomb.attemptAction = action;
    bomb.attemptStartedAt = now;
    bomb.attemptClearedAt = null;
    const internal = generatePuzzleInternal(bomb.puzzleSeed, bomb.puzzleType, {
      passCount: bomb.passCount,
      action,
      modifier: bomb.modifier,
    });
    const res: StartAttemptResponse = {
      bombId: bomb.id,
      action,
      attemptStartedAt: now,
      serverNow: now,
      expiresAt: bomb.expiresAt,
      pot: bomb.pot,
      passCount: bomb.passCount,
      puzzle: internal.publicSpec as unknown as StartAttemptResponse['puzzle'],
    };
    return res as T;
  }

  if (endpoint === 'submitAttempt') {
    const bomb = store.bombs.find((b) => b.id === input.bombId);
    if (!bomb || bomb.status !== 'active' || !bomb.attemptStartedAt || !bomb.attemptAction) {
      throw new Error('No active attempt');
    }
    const internal = generatePuzzleInternal(bomb.puzzleSeed, bomb.puzzleType, {
      passCount: bomb.passCount,
      action: bomb.attemptAction,
      modifier: bomb.modifier,
    });
    const check = verifyAttemptSubmission(
      internal,
      input.submission as Record<string, unknown>,
      now,
      bomb.attemptStartedAt,
    );
    if (!check.ok) {
      bomb.status = 'detonated';
      const brokenStreak = store.user.streak;
      store.user.streak = 0;
      store.user.deaths += 1;
      const res: SubmitAttemptResponse = {
        outcome: 'detonated',
        reason: check.reason,
        elapsedMs: check.elapsedMs,
        detonation: {
          bounty: detonationBounty(bomb.pot),
          brokenStreak,
          templateId: 'nuclear',
          victimLabel: '@dev_agent',
          killerLabel: bomb.senderName,
        },
      };
      return res as T;
    }

    if (bomb.attemptAction === 'defuse') {
      bomb.status = 'defused';
      store.user.score += bomb.pot;
      store.user.streak += 1;
      store.user.bestStreak = Math.max(store.user.bestStreak, store.user.streak);
      const lbMe = store.leaderboard.find((u) => u.id === store.user.id);
      if (lbMe) Object.assign(lbMe, store.user);
      const res: SubmitAttemptResponse = {
        outcome: 'defused',
        banked: bomb.pot,
        newStreak: store.user.streak,
        bestStreak: store.user.bestStreak,
        isFirstDefusal: store.user.streak === 1,
        elapsedMs: check.elapsedMs,
      };
      return res as T;
    }

    bomb.attemptClearedAt = now;
    bomb.expiresAt = Math.max(bomb.expiresAt, now + 40_000);
    const res: SubmitAttemptResponse = {
      outcome: 'pass_ready',
      bombId: bomb.id,
      nextPot: nextPot(bomb.pot),
      nextPassCount: bomb.passCount + 1,
      elapsedMs: check.elapsedMs,
    };
    return res as T;
  }

  if (endpoint === 'passBomb') {
    const mod = (input.modifier as ModifierId | null) || null;
    if (mod) {
      if ((store.inventory[mod] || 0) <= 0) throw new Error('Out of stock');
      store.inventory[mod] -= 1;
    }

    if (input.createNew === true) {
      const target = normalizeUsername(String(input.targetUsername || '')) || 'zerocool';
      const nextType = PUZZLE_TYPES[Math.floor(Math.random() * PUZZLE_TYPES.length)] as PuzzleType;
      const fresh = makeFreshBomb(nextType, mod, BASE_POT, 0);
      fresh.mode = input.mode === 'async' ? 'async' : 'fast';
      fresh.expiresAt = now + FUSE_MS[fresh.mode];
      fresh.holderUsername = target;
      fresh.holderId = target === 'dev_agent' ? store.user.id : 9001;
      fresh.senderId = store.user.id;
      fresh.senderName = store.user.firstName;
      store.bombs.unshift(fresh);
      return {
        action: 'dropped',
        bomb: fresh,
        deflected: false,
        preparedMessageId: 'mock_prepared_drop',
      } as PassBombResponse as T;
    }

    const bomb = store.bombs.find((b) => b.id === input.bombId);
    if (!bomb) throw new Error('Bomb not found');
    const target = normalizeUsername(String(input.targetUsername || '')) || 'zerocool';
    bomb.pot = nextPot(bomb.pot);
    bomb.passCount += 1;
    bomb.modifier = mod;
    bomb.senderId = store.user.id;
    bomb.senderName = store.user.firstName;
    bomb.holderId = 9001;
    bomb.holderUsername = target;
    bomb.puzzleSeed = generateSeed();
    const otherTypes = PUZZLE_TYPES.filter((t) => t !== bomb.puzzleType);
    bomb.puzzleType = otherTypes[Math.floor(Math.random() * otherTypes.length)] as PuzzleType;
    bomb.attemptAction = null;
    bomb.attemptStartedAt = null;
    bomb.attemptClearedAt = null;
    bomb.expiresAt = now + FUSE_MS[bomb.mode];

    return {
      action: 'passed',
      bomb: { ...bomb },
      deflected: false,
      preparedMessageId: 'mock_prepared_pass',
    } as PassBombResponse as T;
  }

  if (endpoint === 'resolveExpired') {
    const bomb = store.bombs.find((b) => b.id === input.bombId);
    if (!bomb) return { resolved: true, alreadyResolved: true, status: 'detonated' } as T;
    if (now < bomb.expiresAt) {
      return { resolved: false, remainingMs: bomb.expiresAt - now, status: bomb.status } as T;
    }
    bomb.status = 'detonated';
    return {
      resolved: true,
      alreadyResolved: false,
      status: 'detonated',
      detonation: {
        bounty: detonationBounty(bomb.pot),
        brokenStreak: store.user.streak,
        templateId: 'classic',
        victimLabel: '@dev_agent',
        killerLabel: bomb.senderName,
      },
    } as T;
  }

  if (endpoint === 'createStarInvoice') {
    if (input.action === 'equip_card') {
      store.user.equippedCard = String(input.cardId || 'classic');
      return { equippedCard: store.user.equippedCard } as T;
    }
    const itemId = String(input.itemId || '');
    const item = (SHOP_ITEMS as Record<string, { id: string }>)[itemId];
    if (!item) throw new Error('Invalid item');
    store.inventory[itemId] = (store.inventory[itemId] || 0) + 1;
    return { invoiceUrl: `mock://stars/${itemId}`, item } as T;
  }

  if (endpoint === 'getLeaderboard') {
    const sorted = [...store.leaderboard].sort((a, b) => b.score - a.score);
    const rank = sorted.findIndex((u) => u.id === store.user.id) + 1;
    const res: LeaderboardResponse = {
      scope: input.scope === 'chat' ? 'chat' : 'global',
      entries: sorted,
      callerRank: rank || null,
      topUserId: sorted[0]?.id || null,
    };
    return res as T;
  }

  throw new Error(`Unknown endpoint: ${endpoint}`);
}
