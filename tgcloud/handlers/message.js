import { db, api } from 'sdk';
import { eq } from 'sdk/db';
import { bombs } from '../schema.js';
import {
  BOT_DISPLAY_NAME,
  SHOP_ITEMS,
  parseDropCommand,
  formatBombCard,
  formatLeaderboardText,
  buildStartAppUrl,
  escapeHtml,
} from '../lib/game.js';
import {
  getBotUsername,
  upsertUser,
  getInventoryMap,
  recordStarPayment,
  sendEphemeralNotice,
  sweepExpiredBombs,
  createNewBomb,
  fetchLeaderboard,
} from '../lib/service.js';

export default async function (msg) {
  if (!msg) return;
  const chatId = msg.chat?.id;
  const from = msg.from;

  if (from && !from.is_bot) {
    await upsertUser(from);
  }

  // 1. Handle Telegram Stars successful_payment
  if (msg.successful_payment) {
    const sp = msg.successful_payment;
    let payload = {};
    try {
      payload = JSON.parse(sp.invoice_payload || '{}');
    } catch {
      payload = {};
    }
    const item = SHOP_ITEMS[payload.itemId];
    if (item && from) {
      const res = await recordStarPayment({
        chargeId: sp.telegram_payment_charge_id,
        userId: from.id,
        itemId: item.id,
        starsAmount: sp.total_amount,
      });
      if (!res.duplicate) {
        const extra =
          item.id === 'kevlar_vest'
            ? 'It will automatically deflect the next bomb dropped on you.'
            : item.id === 'detonation_card'
              ? 'Open the Mini App Shop to equip your new custom roast templates!'
              : 'Attach it on your next pass inside the Mini App!';
        await api.sendMessage({
          chat_id: chatId,
          text: `${item.emoji} <b>${escapeHtml(item.name)}</b> added to your kit!\n<i>${extra}</i>`,
          parse_mode: 'HTML',
        });
      }
    }
    return;
  }

  // Sweep any expired bombs in this chat
  if (chatId) {
    await sweepExpiredBombs({ chatId });
  }

  const text = (msg.text || '').trim();
  if (!text) return;

  const botUsername = await getBotUsername();
  const cmdMatch = text.match(/^\/([a-z0-9_]+)(?:@[a-z0-9_]+)?(?:\s+([\s\S]*))?$/i);
  if (!cmdMatch) return;

  const cmd = cmdMatch[1].toLowerCase();
  const args = (cmdMatch[2] || '').trim();

  if (cmd === 'start' || cmd === 'help') {
    const startUrl = buildStartAppUrl(botUsername, 'home');
    const helpLines = [
      `💣 <b>${BOT_DISPLAY_NAME}</b> — Group-Chat Hot Potato`,
      ``,
      `Drop ticking bombs on friends. Beat a <b>15-second micro-puzzle</b> to:`,
      `• <b>PASS</b> — 2x pot, +15% faster, attach sabotage tricks`,
      `• <b>DEFUSE</b> — harder puzzle, bank 100% of the pot & build streak`,
      `• <b>BOOM</b> — fail or let fuse hit 0 → public roast scorecard`,
      ``,
      `<b>Commands:</b>`,
      `• <code>/drop @friend</code> — Fast Mode (2m fuse)`,
      `• <code>/drop @friend async</code> — Async Mode (2h fuse)`,
      `• Reply to someone with <code>/drop</code> to target them directly`,
      `• <code>/bag</code> — Private check of your Sabotage Kit & Kevlar Vests`,
      `• <code>/leaderboard</code> — Group & Global rankings`,
      `• Type <code>@${escapeHtml(botUsername)} drop @friend</code> in ANY chat (Guest / Inline Mode)`,
    ];

    await api.sendMessage({
      chat_id: chatId,
      text: helpLines.join('\n'),
      parse_mode: 'HTML',
      reply_markup: {
        inline_keyboard: [[{ text: '⚡ Launch DefusalBot Mini App', url: startUrl }]],
      },
    });
    return;
  }

  if (cmd === 'drop') {
    if (!from) return;
    const parsed = parseDropCommand(text);
    const replyUser = msg.reply_to_message?.from && !msg.reply_to_message.from.is_bot
      ? msg.reply_to_message.from
      : null;

    if (!replyUser && !parsed?.targetUsername && msg.chat?.type !== 'private') {
      await sendEphemeralNotice(
        chatId,
        from.id,
        `💣 Usage: <code>/drop @username</code> (or reply to a friend with <code>/drop</code>).\nAdd <code>async</code> for a 2-hour fuse!`,
      );
      return;
    }

    const { bomb, deflected } = await createNewBomb({
      creator: from,
      targetUser: replyUser,
      targetUsername: parsed?.targetUsername || (msg.chat?.type === 'private' ? from.username : null),
      chatId,
      mode: parsed?.mode || 'fast',
    });

    const card = formatBombCard(bomb, botUsername);
    const prefix = deflected
      ? `🦺 <b>KEVLAR DEFLECTION!</b> Target's vest bounced the bomb right back with HALF fuse!\n\n`
      : '';

    const sent = await api.sendMessage({
      chat_id: chatId,
      text: prefix + card.text,
      parse_mode: card.parse_mode,
      reply_markup: card.reply_markup,
    });

    if (sent?.message_id) {
      await db
        .update(bombs)
        .set({ messageId: sent.message_id })
        .where(eq(bombs.id, bomb.id))
        .run();
    }
    return;
  }

  if (cmd === 'bag' || cmd === 'inventory') {
    if (!from) return;
    const inv = await getInventoryMap(from.id);
    const lines = [`🎒 <b>Your Sabotage Kit</b> (private)`];
    let hasAny = false;
    for (const item of Object.values(SHOP_ITEMS)) {
      const qty = inv[item.id] || 0;
      if (qty > 0) {
        hasAny = true;
        lines.push(`${item.emoji} <b>${escapeHtml(item.name)}</b>: <code>x${qty}</code>`);
      }
    }
    if (!hasAny) {
      lines.push(`<i>Empty! Open the Mini App Shop to stock up with Telegram Stars.</i>`);
    }
    await sendEphemeralNotice(chatId, from.id, lines.join('\n'));
    return;
  }

  if (cmd === 'leaderboard' || cmd === 'top') {
    const isGroup = chatId && Number(chatId) < 0;
    const wantGlobal = args.toLowerCase().includes('global');
    const scope = isGroup && !wantGlobal ? 'chat' : 'global';
    const rows = await fetchLeaderboard({ scope, chatId });
    const textHtml = formatLeaderboardText(rows, scope === 'chat' ? 'Group' : 'Global');
    await api.sendMessage({
      chat_id: chatId,
      text: textHtml,
      parse_mode: 'HTML',
    });
  }
}
