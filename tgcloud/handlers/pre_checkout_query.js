import { api } from 'sdk';
import { SHOP_ITEMS } from '../lib/game.js';

export default async function (pcq) {
  if (!pcq) return;
  let payload = {};
  try {
    payload = JSON.parse(pcq.invoice_payload || '{}');
  } catch {
    payload = {};
  }

  const item = SHOP_ITEMS[payload.itemId];
  if (!item || pcq.currency !== 'XTR' || Number(pcq.total_amount) !== item.stars) {
    await api.answerPreCheckoutQuery({
      pre_checkout_query_id: pcq.id,
      ok: false,
      error_message: 'Invalid or expired sabotage item offer.',
    });
    return;
  }

  await api.answerPreCheckoutQuery({
    pre_checkout_query_id: pcq.id,
    ok: true,
  });
}
