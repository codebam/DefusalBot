import { api } from 'sdk';
import {
  BASE_POT,
  FUSE_MS,
  generateId,
  parseDropCommand,
  formatBombCard,
} from '../lib/game.js';
import { getBotUsername, upsertUser } from '../lib/service.js';

export default async function (iq) {
  if (!iq) return;
  const from = iq.from;
  if (from) await upsertUser(from);

  const botUsername = await getBotUsername();
  const parsed = parseDropCommand(iq.query || '');
  const targetUsername = parsed?.targetUsername || null;
  const targetLabel = targetUsername ? `@${targetUsername}` : 'anyone in chat';
  const now = Date.now();

  const fastId = generateId(10);
  const asyncId = generateId(10);

  const fastPreview = formatBombCard(
    {
      id: fastId,
      senderName: from?.first_name || 'Agent',
      holderUsername: targetUsername,
      pot: BASE_POT,
      passCount: 0,
      mode: 'fast',
      modifier: null,
      expiresAt: now + FUSE_MS.fast,
    },
    botUsername,
    now,
  );

  const asyncPreview = formatBombCard(
    {
      id: asyncId,
      senderName: from?.first_name || 'Agent',
      holderUsername: targetUsername,
      pot: BASE_POT,
      passCount: 0,
      mode: 'async',
      modifier: null,
      expiresAt: now + FUSE_MS.async,
    },
    botUsername,
    now,
  );

  await api.answerInlineQuery({
    inline_query_id: iq.id,
    cache_time: 0,
    is_personal: true,
    results: [
      {
        type: 'article',
        id: `drop:${fastId}:fast:${targetUsername || ''}`,
        title: `⚡ Drop FAST Bomb on ${targetLabel} (2m fuse)`,
        description: `100 pts base pot · 15s micro-puzzle · High pressure`,
        input_message_content: {
          message_text: fastPreview.text,
          parse_mode: fastPreview.parse_mode,
        },
        reply_markup: fastPreview.reply_markup,
      },
      {
        type: 'article',
        id: `drop:${asyncId}:async:${targetUsername || ''}`,
        title: `🕒 Drop ASYNC Bomb on ${targetLabel} (2h fuse)`,
        description: `100 pts base pot · Group chat slow burn`,
        input_message_content: {
          message_text: asyncPreview.text,
          parse_mode: asyncPreview.parse_mode,
        },
        reply_markup: asyncPreview.reply_markup,
      },
    ],
  });
}
