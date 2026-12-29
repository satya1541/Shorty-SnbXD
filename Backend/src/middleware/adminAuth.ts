import { timingSafeEqual } from 'node:crypto';
import { createMiddleware } from 'hono/factory';
import { env } from '../env.js';

function safeEquals(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

export const requireAdminKey = createMiddleware(async (c, next) => {
  const provided = c.req.header('x-admin-key')?.trim() ?? '';
  if (!provided || !safeEquals(provided, env.ADMIN_API_KEY)) {
    return c.json({ error: 'Unauthorized' }, 401);
  }
  await next();
});
