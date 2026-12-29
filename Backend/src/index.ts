import { createHash } from 'node:crypto';
import { serve } from '@hono/node-server';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { cors } from 'hono/cors';
import { z } from 'zod';
import { env } from './env.js';
import { requireAdminKey } from './middleware/adminAuth.js';
import { rateLimit } from './middleware/rateLimit.js';
import {
  createApkUploadUrl,
  deleteApkObject,
  getApkDownloadUrl,
  getReleasesPrefix,
  isS3Configured,
  isValidApkKey,
  sanitizeApkFileName,
} from './s3.js';
import {
  deleteRelease,
  getLatestRelease,
  getReleaseByVersion,
  getStoreSummary,
  incrementDownloadCount,
  listReleases,
  upsertRelease,
  type ReleaseChannel,
  type ReleaseRecord,
} from './store.js';

const VERSION_RE = /^[0-9]+(?:\.[0-9]+){1,3}(?:-[a-zA-Z0-9.-]+)?$/;
const SHA256_RE = /^[0-9a-fA-F]{64}$/;

const channelQuerySchema = z.enum(['stable', 'preview']).optional();

const uploadUrlSchema = z.object({
  version: z.string().trim().regex(VERSION_RE, 'Invalid version (e.g. 0.1.6 or 0.1.6.1)'),
  channel: z.enum(['stable', 'preview']).default('stable'),
  fileName: z.string().trim().max(120).optional(),
  sizeBytes: z.number().int().min(1).max(300 * 1024 * 1024),
});

const publishReleaseSchema = z.object({
  version: z.string().trim().regex(VERSION_RE, 'Invalid version (e.g. 0.1.6 or 0.1.6.1)'),
  versionCode: z.number().int().min(1).max(999_999),
  channel: z.enum(['stable', 'preview']).default('stable'),
  minVersion: z.string().trim().regex(VERSION_RE).nullable().optional(),
  forceUpdate: z.boolean().default(false),
  title: z.string().trim().max(120).nullable().optional(),
  notes: z.string().max(16_000).default(''),
  s3Key: z.string().trim().min(5).max(255),
  fileName: z.string().trim().max(120).optional(),
  sizeBytes: z.number().int().min(1).max(300 * 1024 * 1024).nullable().optional(),
  sha256: z.string().trim().regex(SHA256_RE, 'sha256 must be 64 hex chars').nullable().optional(),
});

function publicBase(): string {
  return env.PUBLIC_BASE_URL.replace(/\/+$/, '');
}

function serializeRelease(r: ReleaseRecord) {
  const base = publicBase();
  return {
    version: r.version,
    versionCode: r.versionCode,
    channel: r.channel,
    minVersion: r.minVersion,
    forceUpdate: r.forceUpdate,
    title: r.title,
    notes: r.notes,
    fileName: r.fileName,
    sizeBytes: r.sizeBytes,
    sha256: r.sha256,
    downloads: r.downloads,
    publishedAt: r.publishedAt,
    updatedAt: r.updatedAt,
    downloadUrl: `${base}/v1/releases/${encodeURIComponent(r.version)}/download?channel=${r.channel}`,
  };
}

function makeEtag(body: string): string {
  return `"${createHash('sha1').update(body).digest('hex').slice(0, 16)}"`;
}

function parseChannel(
  raw: string | undefined
): { ok: true; channel: ReleaseChannel | undefined } | { ok: false } {
  if (raw === undefined) return { ok: true, channel: undefined };
  const parsed = channelQuerySchema.safeParse(raw.trim().toLowerCase());
  if (!parsed.success || !parsed.data) return { ok: false };
  return { ok: true, channel: parsed.data };
}

const app = new Hono();

app.use(
  '*',
  cors({
    origin: '*',
    allowMethods: ['GET', 'POST', 'DELETE', 'OPTIONS'],
    allowHeaders: ['Content-Type', 'If-None-Match', 'x-admin-key'],
    exposeHeaders: ['ETag', 'X-RateLimit-Limit', 'X-RateLimit-Remaining', 'Retry-After'],
  })
);

app.use(
  '*',
  bodyLimit({
    maxSize: 64 * 1024,
    onError: (c) => c.json({ error: 'Request body too large (max 64 KB)' }, 413),
  })
);

// 1. Minimal health & ping
app.get('/ping', (c) => c.body(null, 204));

app.get('/health', async (c) => {
  const summary = await getStoreSummary();
  const mem = process.memoryUsage();
  return c.json({
    ok: true,
    service: 'shorty-releases',
    storage: 'json+s3',
    s3Enabled: isS3Configured(),
    s3Prefix: getReleasesPrefix(),
    releasesCount: summary.releasesCount,
    totalDownloads: summary.totalDownloads,
    uptimeSec: Math.floor(process.uptime()),
    memoryMb: {
      rss: Math.round((mem.rss / 1024 / 1024) * 10) / 10,
      heapUsed: Math.round((mem.heapUsed / 1024 / 1024) * 10) / 10,
    },
    timestamp: new Date().toISOString(),
  });
});

// 2. Latest build check
app.get(
  '/v1/releases/latest',
  rateLimit({ namespace: 'releases_latest', windowMs: 60_000, max: 120 }),
  async (c) => {
    const parsedChannel = parseChannel(c.req.query('channel'));
    if (!parsedChannel.ok) {
      return c.json({ error: 'Invalid channel (expected "stable" or "preview")' }, 400);
    }
    const latest = await getLatestRelease(parsedChannel.channel);
    if (!latest) {
      return c.json({ error: 'No releases published yet' }, 404);
    }

    const body = JSON.stringify(serializeRelease(latest));
    const etag = makeEtag(body);
    c.header('ETag', etag);
    c.header('Cache-Control', 'public, max-age=60');
    if (c.req.header('if-none-match') === etag) {
      return c.body(null, 304);
    }
    return c.body(body, 200, { 'Content-Type': 'application/json; charset=utf-8' });
  }
);

// 3. Download latest APK (increments counter + 302 redirect to S3)
app.get(
  '/v1/releases/latest/download',
  rateLimit({ namespace: 'releases_download', windowMs: 60_000, max: 30 }),
  async (c) => {
    if (!isS3Configured()) {
      return c.json({ error: 'S3 storage is not configured' }, 503);
    }
    const parsedChannel = parseChannel(c.req.query('channel'));
    if (!parsedChannel.ok) {
      return c.json({ error: 'Invalid channel (expected "stable" or "preview")' }, 400);
    }
    const latest = await getLatestRelease(parsedChannel.channel);
    if (!latest) {
      return c.json({ error: 'No releases published yet' }, 404);
    }

    const downloadUrl = await getApkDownloadUrl(latest.s3Key, latest.fileName);
    await incrementDownloadCount(latest.version, latest.channel);
    c.header('Cache-Control', 'no-store');
    return c.redirect(downloadUrl, 302);
  }
);

// 4. Download specific version APK (increments counter + 302 redirect to S3)
app.get(
  '/v1/releases/:version/download',
  rateLimit({ namespace: 'releases_download', windowMs: 60_000, max: 30 }),
  async (c) => {
    if (!isS3Configured()) {
      return c.json({ error: 'S3 storage is not configured' }, 503);
    }
    const version = c.req.param('version').trim();
    if (!VERSION_RE.test(version)) {
      return c.json({ error: 'Invalid version' }, 400);
    }
    const parsedChannel = parseChannel(c.req.query('channel'));
    if (!parsedChannel.ok) {
      return c.json({ error: 'Invalid channel (expected "stable" or "preview")' }, 400);
    }
    const release = await getReleaseByVersion(version, parsedChannel.channel);
    if (!release) {
      return c.json({ error: 'Release not found' }, 404);
    }

    const downloadUrl = await getApkDownloadUrl(release.s3Key, release.fileName);
    await incrementDownloadCount(release.version, release.channel);
    c.header('Cache-Control', 'no-store');
    return c.redirect(downloadUrl, 302);
  }
);

// 5. Release history list
app.get(
  '/v1/releases',
  rateLimit({ namespace: 'releases_list', windowMs: 60_000, max: 60 }),
  async (c) => {
    const parsedChannel = parseChannel(c.req.query('channel'));
    if (!parsedChannel.ok) {
      return c.json({ error: 'Invalid channel (expected "stable" or "preview")' }, 400);
    }
    const limit = Math.max(1, Math.min(100, Number(c.req.query('limit') ?? '20') || 20));
    const all = await listReleases(parsedChannel.channel);
    const items = all.slice(0, limit).map(serializeRelease);
    const body = JSON.stringify({ total: all.length, items });
    const etag = makeEtag(body);
    c.header('ETag', etag);
    c.header('Cache-Control', 'public, max-age=60');
    if (c.req.header('if-none-match') === etag) {
      return c.body(null, 304);
    }
    return c.body(body, 200, { 'Content-Type': 'application/json; charset=utf-8' });
  }
);

// 6. Admin: presigned S3 PUT URL for uploading a new APK strictly inside api/releases/
app.post(
  '/v1/admin/releases/upload-url',
  rateLimit({ namespace: 'admin_releases', windowMs: 60_000, max: 30 }),
  requireAdminKey,
  async (c) => {
    if (!isS3Configured()) {
      return c.json({ error: 'S3 storage is not configured' }, 503);
    }
    let raw: unknown;
    try {
      raw = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid JSON body' }, 400);
    }
    const parsed = uploadUrlSchema.safeParse(raw);
    if (!parsed.success) {
      return c.json({ error: 'Validation failed', details: parsed.error.flatten().fieldErrors }, 400);
    }
    const result = await createApkUploadUrl(parsed.data);
    return c.json(result, 200);
  }
);

// 7. Admin: publish or update release metadata in data/releases.json
app.post(
  '/v1/admin/releases',
  rateLimit({ namespace: 'admin_releases', windowMs: 60_000, max: 30 }),
  requireAdminKey,
  async (c) => {
    let raw: unknown;
    try {
      raw = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid JSON body' }, 400);
    }
    const parsed = publishReleaseSchema.safeParse(raw);
    if (!parsed.success) {
      return c.json({ error: 'Validation failed', details: parsed.error.flatten().fieldErrors }, 400);
    }
    const data = parsed.data;
    if (!isValidApkKey(data.s3Key)) {
      return c.json(
        { error: `s3Key must be inside "${getReleasesPrefix()}/" and end with .apk` },
        400
      );
    }
    const fileName = sanitizeApkFileName(
      data.version,
      data.fileName ?? data.s3Key.split('/').pop()
    );
    const saved = await upsertRelease({
      version: data.version,
      versionCode: data.versionCode,
      channel: data.channel,
      minVersion: data.minVersion ?? null,
      forceUpdate: data.forceUpdate,
      title: data.title ?? null,
      notes: data.notes,
      s3Key: data.s3Key,
      fileName,
      sizeBytes: data.sizeBytes ?? null,
      sha256: data.sha256 ? data.sha256.toLowerCase() : null,
    });
    return c.json({ ok: true, release: serializeRelease(saved) }, 201);
  }
);

// 8. Admin: delete a release (and optionally its S3 APK file)
app.delete(
  '/v1/admin/releases/:version',
  rateLimit({ namespace: 'admin_releases', windowMs: 60_000, max: 30 }),
  requireAdminKey,
  async (c) => {
    const version = c.req.param('version').trim();
    if (!VERSION_RE.test(version)) {
      return c.json({ error: 'Invalid version' }, 400);
    }
    const parsedChannel = parseChannel(c.req.query('channel'));
    if (!parsedChannel.ok) {
      return c.json({ error: 'Invalid channel (expected "stable" or "preview")' }, 400);
    }
    const deleteFile = c.req.query('deleteFile') === 'true';

    const removed = await deleteRelease(version, parsedChannel.channel);
    if (!removed) {
      return c.json({ error: 'Release not found' }, 404);
    }

    let s3Deleted = false;
    if (deleteFile && isS3Configured()) {
      try {
        await deleteApkObject(removed.s3Key);
        s3Deleted = true;
      } catch (err) {
        console.error('[releases] Failed to delete S3 object:', removed.s3Key, err);
      }
    }
    return c.json({ ok: true, removed: serializeRelease(removed), s3Deleted });
  }
);

app.notFound((c) => c.json({ error: 'Not found' }, 404));

app.onError((err, c) => {
  console.error('[server] Unhandled error:', err);
  return c.json({ error: 'Internal server error' }, 500);
});

const server = serve(
  {
    fetch: app.fetch,
    hostname: env.HOST,
    port: env.PORT,
  },
  (info) => {
    console.log(
      `[shorty-releases] Listening on http://${info.address}:${info.port} (public: ${env.PUBLIC_BASE_URL}, s3: ${isS3Configured()}, prefix: ${getReleasesPrefix()})`
    );
  }
);

const shutdown = (signal: string) => {
  console.log(`[shorty-releases] Received ${signal}, shutting down...`);
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(1), 5000).unref();
};

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
