import { db, api } from 'sdk';
import { eq } from 'sdk/db';
import { bombs } from '../schema.js';
import { parseDropCommand, formatBombCard, buildStartAppUrl, escapeHtml } from '../lib/game.js';
import { getBotUsername, upsertUser, createNewBomb } from '../lib/service.js';

// Bot API 10.0+ Guest Mode handler: handles `@DefusalBot drop @username` in any chat
// even when the bot is not a group member.
export default async function (guestMsg) {
  if (!guestMsg) return;
  const queryId = guestMsg.guest_query_id || guestMsg.id;
  if (!queryId) return;

  const caller = guestMsg.from || guestMsg.guest_bot_caller_user;
  const callerChat = guestMsg.chat || guestMsg.guest_bot_caller_chat;
  const text = (guestMsg.text || guestMsg.caption || '').trim();
  const botUsername = await getBotUsername();

  if (!caller) return;
  await upsertUser(caller);

  const parsed = parseDropCommand(text);
  const replyUser = guestMsg.reply_to_message?.from && !guestMsg.reply_to_message.from.is_bot
    ? guestMsg.reply_to_message.from
    : null;

  // If user didn't mention a target or say drop, still allow dropping an open bomb or show quick launch
  const wantsDrop = /\bdrop\b/i.test(text) || Boolean(parsed?.targetUsername) || Boolean(replyUser);

  if (!wantsDrop) {
    const launchUrl = buildStartAppUrl(botUsername, 'drop');
    await api.answerGuestQuery({
      guest_query_id: queryId,
      result: {
        type: 'article',
        id: `guest_help_${Date.now()}`,
        title: '💣 DefusalBot — Guest Drop',
        input_message_content: {
          message_text:
            `💣 <b>DefusalBot Guest Mode</b>\n` +
            `Mention <code>@${escapeHtml(botUsername)} drop @friend</code> (add <code>async</code> for 2h fuse) to drop a live bomb in this chat!`,
          parse_mode: 'HTML',
        },
        reply_markup: {
          inline_keyboard: [[{ text: '⚡ Open DefusalBot', url: launchUrl }]],
        },
      },
    });
    return;
  }

  const { bomb, deflected } = await createNewBomb({
    creator: caller,
    targetUser: replyUser,
    targetUsername: parsed?.targetUsername || null,
    chatId: callerChat?.id || null,
    mode: parsed?.mode || 'fast',
  });

  const card = formatBombCard(bomb, botUsername);
  const prefix = deflected
    ? `🦺 <b>KEVLAR DEFLECTION!</b> Target's vest bounced the bomb back with HALF fuse!\n\n`
    : '';

  const sent = await api.answerGuestQuery({
    guest_query_id: queryId,
    result: {
      type: 'article',
      id: `guest_bomb_${bomb.id}`,
      title: `💣 Live Bomb (${bomb.pot} pts)`,
      input_message_content: {
        message_text: prefix + card.text,
        parse_mode: card.parse_mode,
      },
      reply_markup: card.reply_markup,
    },
  });

  if (sent?.inline_message_id || sent?.message_id) {
    await db
      .update(bombs)
      .set({
        inlineMessageId: sent.inline_message_id || null,
        messageId: sent.message_id || null,
      })
      .where(eq(bombs.id, bomb.id))
      .run();
  }
}
