import { EndpointError } from 'sdk';
import { upsertUser, sweepExpiredBombs, fetchLeaderboard } from '../lib/service.js';

export default async function (input, ctx) {
  const tgUser = ctx?.initData?.user;
  if (!tgUser?.id) {
    throw new EndpointError('Missing verified Telegram user', { code: 'UNAUTHORIZED' });
  }

  const caller = await upsertUser(tgUser);
  const chatId = input?.chatId ? Number(input.chatId) : ctx?.initData?.chat?.id || null;
  const scope = input?.scope === 'chat' && chatId ? 'chat' : 'global';

  await sweepExpiredBombs(scope === 'chat' ? { chatId } : { userId: caller.id });
  const entries = await fetchLeaderboard({ scope, chatId, limit: 20 });

  const callerIdx = entries.findIndex((e) => e.id === caller.id);
  return {
    scope,
    entries,
    callerRank: callerIdx >= 0 ? callerIdx + 1 : null,
    topUserId: entries[0]?.id || null,
  };
}
