import { table, integer, text, index, primaryKey, sql } from 'sdk/db';

export const users = table(
  'users',
  {
    id: integer('id').primaryKey(),
    username: text('username'),
    firstName: text('first_name').notNull(),
    score: integer('score').notNull().default(0),
    streak: integer('streak').notNull().default(0),
    bestStreak: integer('best_streak').notNull().default(0),
    kills: integer('kills').notNull().default(0),
    deaths: integer('deaths').notNull().default(0),
    equippedCard: text('equipped_card').notNull().default('classic'),
    createdAt: integer('created_at').notNull(),
  },
  (t) => ({
    usernameIdx: index('idx_users_username').on(sql`lower(${t.username})`),
    scoreIdx: index('idx_users_score').on(t.score),
    bestStreakIdx: index('idx_users_best_streak').on(t.bestStreak),
  }),
);

export const bombs = table(
  'bombs',
  {
    id: text('id').primaryKey(),
    chatId: integer('chat_id'),
    inlineMessageId: text('inline_message_id'),
    messageId: integer('message_id'),
    creatorId: integer('creator_id').notNull(),
    senderId: integer('sender_id').notNull(),
    senderName: text('sender_name').notNull().default('Agent'),
    holderId: integer('holder_id'),
    holderUsername: text('holder_username'),
    pot: integer('pot').notNull().default(100),
    passCount: integer('pass_count').notNull().default(0),
    mode: text('mode').notNull().default('fast'),
    status: text('status').notNull().default('active'),
    modifier: text('modifier'),
    puzzleSeed: text('puzzle_seed').notNull(),
    puzzleType: text('puzzle_type').notNull(),
    attemptAction: text('attempt_action'),
    attemptStartedAt: integer('attempt_started_at'),
    attemptClearedAt: integer('attempt_cleared_at'),
    expiresAt: integer('expires_at').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (t) => ({
    statusExpiresIdx: index('idx_bombs_status_expires').on(t.status, t.expiresAt),
    holderStatusIdx: index('idx_bombs_holder_status').on(t.holderId, t.status),
    holderUsernameIdx: index('idx_bombs_holder_username').on(t.holderUsername, t.status),
    chatStatusIdx: index('idx_bombs_chat_status').on(t.chatId, t.status),
  }),
);

export const bombHistory = table(
  'bomb_history',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    bombId: text('bomb_id').notNull(),
    actorId: integer('actor_id').notNull(),
    targetId: integer('target_id'),
    chatId: integer('chat_id'),
    action: text('action').notNull(),
    potAtAction: integer('pot_at_action').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (t) => ({
    bombIdx: index('idx_bomb_history_bomb').on(t.bombId),
    chatIdx: index('idx_bomb_history_chat').on(t.chatId),
    actorIdx: index('idx_bomb_history_actor').on(t.actorId),
  }),
);

export const inventory = table(
  'inventory',
  {
    userId: integer('user_id').notNull(),
    itemId: text('item_id').notNull(),
    quantity: integer('quantity').notNull().default(0),
  },
  (t) => ({
    pk: primaryKey({ columns: [t.userId, t.itemId] }),
  }),
);

export const transactions = table(
  'transactions',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    telegramPaymentChargeId: text('telegram_payment_charge_id').notNull().unique(),
    userId: integer('user_id').notNull(),
    itemId: text('item_id').notNull(),
    starsAmount: integer('stars_amount').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (t) => ({
    userIdx: index('idx_transactions_user').on(t.userId),
  }),
);
