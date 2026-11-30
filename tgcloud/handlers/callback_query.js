import { db, api, BotApiError } from 'sdk';
import { eq } from 'sdk/db';
import { bombs } from '../schema.js';
import { formatDuration, formatLeaderboardText } from '../lib/game.js';
import {
  upsertUser,
  resolveIfExpired,
  updateLiveBombMessage,
  fetchLeaderboard,
} from '../lib/service.js';

function formatCompactLeaderboardAlert(rows, scopeLabel) {
  if (!rows || rows.length === 0) {
    return `🏆 ${scopeLabel} Leaderboard\nNo defusals yet! Use /drop @friend to start.`;
  }
  const medals = ['🥇', '🥈', '🥉', '4.', '5.'];
  const lines = [`🏆 ${scopeLabel} Top 5`];
  rows.slice(0, 5).forEach((r, i) => {
    const name = r.username ? `@${r.username}` : r.firstName || 'Agent';
    lines.push(`${medals[i]} ${name}: ${r.score ?? 0} pts (${r.bestStreak ?? 0}🔥)`);
  });
  return lines.join('\n').slice(0, 198);
}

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
    const isGroup = Boolean(chatId && Number(chatId) < 0);
    const wantChat = data === 'lb:chat' && isGroup;
    const scopeLabel = wantChat ? 'Group' : 'Global';
    const rows = await fetchLeaderboard({ scope: wantChat ? 'chat' : 'global', chatId });
    const html = formatLeaderboardText(rows, scopeLabel);

    // Inline / Guest messages have no chat_id -> show instant alert popup
    if (!chatId) {
      await api.answerCallbackQuery({
        callback_query_id: cq.id,
        text: formatCompactLeaderboardAlert(rows, scopeLabel),
        show_alert: true,
      });
      return;
    }

    // Group chat: try Bot API 10.2 ephemeral message BEFORE answering callback,
    // then fall back to normal group reply if ephemeral is unavailable.
    let sent = false;
    if (isGroup && from) {
      try {
        await api.sendMessage({
          chat_id: Number(chatId),
          text: html,
          parse_mode: 'HTML',
          ephemeral_message_parameters: { callback_query_id: String(cq.id) },
        });
        sent = true;
      } catch (err) {
        if (!(err instanceof BotApiError)) console.warn('ephemeral lb failed:', err);
      }
    }

    if (!sent) {
      try {
        await api.sendMessage({
          chat_id: Number(chatId),
          text: html,
          parse_mode: 'HTML',
        });
        sent = true;
      } catch (err) {
        console.warn('fallback lb sendMessage failed:', err);
      }
    }

    try {
      await api.answerCallbackQuery({
        callback_query_id: cq.id,
        text: sent ? undefined : formatCompactLeaderboardAlert(rows, scopeLabel),
        show_alert: !sent,
      });
    } catch {
      // Ephemeral response may have already consumed callback_query_id
    }
    return;
  }

  await api.answerCallbackQuery({ callback_query_id: cq.id });
}
