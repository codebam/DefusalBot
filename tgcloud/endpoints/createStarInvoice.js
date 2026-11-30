import { db, api, EndpointError } from 'sdk';
import { eq } from 'sdk/db';
import { users } from '../schema.js';
import { SHOP_ITEMS, ROAST_CARDS } from '../lib/game.js';
import { upsertUser, getInventoryMap } from '../lib/service.js';

export default async function (input, ctx) {
  const tgUser = ctx?.initData?.user;
  if (!tgUser?.id) {
    throw new EndpointError('Missing verified Telegram user', { code: 'UNAUTHORIZED' });
  }

  const caller = await upsertUser(tgUser);

  // Also allow equipping an unlocked roast card template from the Shop screen
  if (input?.action === 'equip_card') {
    const cardId = String(input.cardId || '');
    const card = ROAST_CARDS[cardId];
    if (!card) {
      throw new EndpointError('Unknown roast card template', { code: 'INVALID_CARD' });
    }
    if (card.premium) {
      const inv = await getInventoryMap(caller.id);
      if ((inv.detonation_card || 0) <= 0) {
        throw new EndpointError('Purchase Custom Detonation Card to unlock premium roasts', {
          code: 'LOCKED_CARD',
        });
      }
    }
    await db
      .update(users)
      .set({ equippedCard: cardId })
      .where(eq(users.id, caller.id))
      .run();
    return { equippedCard: cardId };
  }

  const itemId = String(input?.itemId || '');
  const item = SHOP_ITEMS[itemId];
  if (!item) {
    throw new EndpointError('Unknown shop item', { code: 'INVALID_ITEM' });
  }

  const invoiceUrl = await api.createInvoiceLink({
    title: `${item.emoji} ${item.name}`,
    description: item.shortDesc,
    payload: JSON.stringify({ itemId: item.id, userId: caller.id, ts: Date.now() }),
    currency: 'XTR',
    prices: [{ label: item.name, amount: item.stars }],
  });

  return {
    invoiceUrl,
    item,
  };
}
