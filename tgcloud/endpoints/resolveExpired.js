import { db, EndpointError } from 'sdk';
import { eq } from 'sdk/db';
import { bombs } from '../schema.js';
import { detonateBomb } from '../lib/service.js';

// Idempotent serverless expiration trigger: any client watching a ticking bomb
// can call this when local countdown hits 0. Server authoritatively checks
// Date.now() >= expiresAt and atomically transitions active -> detonated once.
export default async function (input) {
  const bombId = typeof input?.bombId === 'string' ? input.bombId.trim() : '';
  if (!bombId) {
    throw new EndpointError('bombId is required', { code: 'INVALID_INPUT' });
  }

  const now = Date.now();
  const bomb = await db.select().from(bombs).where(eq(bombs.id, bombId)).get();
  if (!bomb) {
    throw new EndpointError('Bomb not found', { code: 'NOT_FOUND' });
  }

  if (bomb.status !== 'active') {
    return {
      resolved: true,
      alreadyResolved: true,
      status: bomb.status,
      bomb,
    };
  }

  if (now < bomb.expiresAt) {
    return {
      resolved: false,
      alreadyResolved: false,
      status: 'active',
      remainingMs: bomb.expiresAt - now,
      serverNow: now,
    };
  }

  const detonation = await detonateBomb(bomb, 'FUSE_EXPIRED', now);
  return {
    resolved: true,
    alreadyResolved: detonation.alreadyResolved,
    status: 'detonated',
    detonation,
  };
}
