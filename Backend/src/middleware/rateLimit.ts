import { getConnInfo } from '@hono/node-server/conninfo';
import type { Context } from 'hono';
import { createMiddleware } from 'hono/factory';

interface Bucket {
  count: number;
  resetAt: number;
}

const MAX_TRACKED_KEYS = 5_000;
const LOOPBACK_IPS = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
const TRUSTED_PROXY_IPS = new Set(
  (process.env.TRUSTED_PROXY_IPS ?? '')
    .split(',')
    .map((ip) => ip.trim())
    .filter(Boolean)
);

function isTrustedProxy(remoteAddress: string): boolean {
  return LOOPBACK_IPS.has(remoteAddress) || TRUSTED_PROXY_IPS.has(remoteAddress);
}

function getClientIp(c: Context): string {
  let remoteAddress: string | undefined;
  try {
    remoteAddress = getConnInfo(c).remote.address?.trim();
  } catch {
    remoteAddress = undefined;
  }

  if (remoteAddress && isTrustedProxy(remoteAddress)) {
    const forwarded = c.req.header('x-forwarded-for');
    if (forwarded) {
      const hops = forwarded
        .split(',')
        .map((ip) => ip.trim())
        .filter(Boolean);
      const rightmost = hops[hops.length - 1];
      if (rightmost) return rightmost;
    }
    const realIp = c.req.header('x-real-ip')?.trim();
    if (realIp) return realIp;
  }

  return remoteAddress || 'unknown';
}

/**
 * Lightweight in-memory fixed-window per-IP rate limiter (zero Redis needed).
 */
export function rateLimit(opts: { windowMs: number; max: number; namespace: string }) {
  const buckets = new Map<string, Bucket>();

  return createMiddleware(async (c, next) => {
    const now = Date.now();
    const key = `${opts.namespace}:${getClientIp(c)}`;

    let bucket = buckets.get(key);
    if (!bucket || now >= bucket.resetAt) {
      if (buckets.size >= MAX_TRACKED_KEYS) {
        for (const [k, v] of buckets) {
          if (now >= v.resetAt) buckets.delete(k);
        }
        if (buckets.size >= MAX_TRACKED_KEYS) {
          const oldest = buckets.keys().next().value;
          if (oldest !== undefined) buckets.delete(oldest);
        }
      }
      bucket = { count: 0, resetAt: now + opts.windowMs };
      buckets.set(key, bucket);
    }

    bucket.count += 1;
    const remaining = Math.max(0, opts.max - bucket.count);
    c.header('X-RateLimit-Limit', String(opts.max));
    c.header('X-RateLimit-Remaining', String(remaining));

    if (bucket.count > opts.max) {
      const retryAfterSec = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
      c.header('Retry-After', String(retryAfterSec));
      return c.json({ error: 'Too many requests', retryAfterSec }, 429);
    }

    await next();
  });
}
