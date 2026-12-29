import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { env } from './env.js';

export const APK_CONTENT_TYPE = 'application/vnd.android.package-archive';
export const MAX_APK_SIZE_BYTES = 300 * 1024 * 1024; // 300 MB safety cap
const UPLOAD_URL_EXPIRES_SEC = 15 * 60; // 15 min
const DOWNLOAD_URL_EXPIRES_SEC = 10 * 60; // 10 min

let client: S3Client | null = null;

export function isS3Configured(): boolean {
  return (
    env.S3_ENABLED &&
    Boolean(env.S3_BUCKET.trim()) &&
    Boolean(env.S3_ACCESS_KEY_ID.trim()) &&
    Boolean(env.S3_SECRET_ACCESS_KEY.trim())
  );
}

/**
 * Hard guard: every object written or read by this server MUST stay inside `api/`
 * in the configured S3 bucket.
 */
export function getReleasesPrefix(): string {
  const cleaned = env.S3_RELEASES_PREFIX.trim().replace(/^\/+|\/+$/g, '');
  if (!cleaned) return 'api/releases';
  if (cleaned === 'api' || cleaned.startsWith('api/')) return cleaned;
  return `api/${cleaned}`;
}

const SAFE_APK_KEY_RE = /^[a-zA-Z0-9/._-]+\/[a-zA-Z0-9._-]+\.apk$/i;

export function isValidApkKey(s3Key: string): boolean {
  const key = s3Key.trim();
  if (!key || key.includes('..') || key.includes('\\') || key.startsWith('/')) return false;
  if (!SAFE_APK_KEY_RE.test(key)) return false;
  const prefix = getReleasesPrefix();
  return key.startsWith(`${prefix}/`);
}

export function sanitizeApkFileName(version: string, rawFileName?: string): string {
  const fallback = `shorty-${version.replace(/[^a-zA-Z0-9._-]/g, '-')}.apk`;
  if (!rawFileName || !rawFileName.trim()) return fallback;
  const base = rawFileName
    .trim()
    .split(/[\\/]/)
    .pop()
    ?.replace(/[^a-zA-Z0-9._-]/g, '-');
  if (!base) return fallback;
  return /\.apk$/i.test(base) ? base : `${base}.apk`;
}

function getClient(): S3Client {
  if (client) return client;
  if (!isS3Configured()) {
    throw new Error('S3 is not configured');
  }
  client = new S3Client({
    region: env.S3_REGION || 'ap-south-2',
    forcePathStyle: env.S3_FORCE_PATH_STYLE,
    ...(env.S3_ENDPOINT.trim() ? { endpoint: env.S3_ENDPOINT.trim() } : {}),
    credentials: {
      accessKeyId: env.S3_ACCESS_KEY_ID.trim(),
      secretAccessKey: env.S3_SECRET_ACCESS_KEY.trim(),
    },
  });
  return client;
}

export async function createApkUploadUrl(params: {
  version: string;
  channel: 'stable' | 'preview';
  fileName?: string;
  sizeBytes?: number;
}): Promise<{
  uploadUrl: string;
  s3Key: string;
  fileName: string;
  contentType: string;
  maxBytes: number;
  expiresInSec: number;
}> {
  if (params.sizeBytes !== undefined && params.sizeBytes > MAX_APK_SIZE_BYTES) {
    throw new Error(`APK exceeds max size of ${MAX_APK_SIZE_BYTES} bytes`);
  }
  const safeVersion = params.version.replace(/[^a-zA-Z0-9._-]/g, '-');
  const fileName = sanitizeApkFileName(safeVersion, params.fileName);
  const s3Key = `${getReleasesPrefix()}/${params.channel}/${safeVersion}/${fileName}`;

  if (!isValidApkKey(s3Key)) {
    throw new Error('Generated S3 key failed safety validation');
  }

  const command = new PutObjectCommand({
    Bucket: env.S3_BUCKET.trim(),
    Key: s3Key,
    ContentType: APK_CONTENT_TYPE,
    ...(params.sizeBytes ? { ContentLength: params.sizeBytes } : {}),
  });

  const uploadUrl = await getSignedUrl(getClient(), command, { expiresIn: UPLOAD_URL_EXPIRES_SEC });
  return {
    uploadUrl,
    s3Key,
    fileName,
    contentType: APK_CONTENT_TYPE,
    maxBytes: MAX_APK_SIZE_BYTES,
    expiresInSec: UPLOAD_URL_EXPIRES_SEC,
  };
}

export async function getApkDownloadUrl(s3Key: string, fileName: string): Promise<string> {
  if (!isValidApkKey(s3Key)) {
    throw new Error('Invalid APK S3 key');
  }
  const publicBase = env.S3_PUBLIC_BASE_URL.trim().replace(/\/+$/, '');
  if (publicBase) {
    return `${publicBase}/${s3Key}`;
  }
  const safeDownloadName = sanitizeApkFileName('app', fileName).replace(/"/g, '');
  const command = new GetObjectCommand({
    Bucket: env.S3_BUCKET.trim(),
    Key: s3Key,
    ResponseContentType: APK_CONTENT_TYPE,
    ResponseContentDisposition: `attachment; filename="${safeDownloadName}"`,
  });
  return getSignedUrl(getClient(), command, { expiresIn: DOWNLOAD_URL_EXPIRES_SEC });
}

export async function deleteApkObject(s3Key: string): Promise<void> {
  if (!isValidApkKey(s3Key)) {
    throw new Error('Invalid APK S3 key');
  }
  await getClient().send(
    new DeleteObjectCommand({
      Bucket: env.S3_BUCKET.trim(),
      Key: s3Key,
    })
  );
}
