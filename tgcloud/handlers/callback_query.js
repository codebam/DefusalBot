import { db, api } from 'sdk';
import { eq } from 'sdk/db';
import { bombs } from '../schema.js';
import { formatDuration, formatLeaderboardText } from '../lib/game.js';
import {
  upsertUser,
  resolveIfExpired,
  updateLiveBombMessage,
  fetchLeaderboard,
  sendEphemeralNotice,
} from '../lib/service.js';

export default async function (cq) {
  if (!cq) return;
  const from = cq.from;
  if (from) await upsertUser(from);

  const data = String(cq.data || '');
  const chatId = cq.message?.chat?.id || null;

  if (data.startsWith('chk:')) {
    const bombId = data.slice(4);
    const bomb = await db.select().from(bombs).where(eq(bombs.id, bombId)).get();
    if (!bomb) {
      await api.answerCallbackQuery({
        callback_query_id: cq.id,
        text: 'Bomb not found.',
        show_alert: false,
      });
      return;
    }

    const now = Date.now();
    const resolved = await resolveIfExpired(bomb, now);
    if (resolved.detonated) {
      await api.answerCallbackQuery({
        callback_query_id: cq.id,
        text: '💥 BOOM! Fuse expired — detonation scorecard posted!',
        show_alert: true,
      });
      return;
    }

    if (bomb.status !== 'active') {
      await api.answerCallbackQuery({
        callback_query_id: cq.id,
        text: bomb.status === 'defused' ? '✅ Already defused!' : '💥 Already detonated!',
        show_alert: false,
      });
      return;
    }

    await updateLiveBombMessage(bomb, now);
    const rem = formatDuration(bomb.expiresAt - now);
    await api.answerCallbackQuery({
      callback_query_id: cq.id,
      text: `⏱ ${rem} left · Pot: ${bomb.pot} pts (${bomb.passCount} passes)`,
      show_alert: false,
    });
    return;
  }

  if (data.startsWith('lb:')) {
    const wantChat = data === 'lb:chat' && chatId && Number(chatId) < 0;
    const rows = await fetchLeaderboard({ scope: wantChat ? 'chat' : 'global', chatId });
    const html = formatLeaderboardText(rows, wantChat ? 'Group' : 'Global');

    await api.answerCallbackQuery({ callback_query_id: cq.id });
    if (from) {
      await sendEphemeralNotice(chatId, from.id, html, cq.id);
    }
    return;
  }

  await api.answerCallbackQuery({ callback_query_id: cq.id });
}
