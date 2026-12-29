import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { env } from './env.js';

export type ReleaseChannel = 'stable' | 'preview';

export interface ReleaseRecord {
  version: string;
  versionCode: number;
  channel: ReleaseChannel;
  minVersion: string | null;
  forceUpdate: boolean;
  title: string | null;
  notes: string;
  s3Key: string;
  fileName: string;
  sizeBytes: number | null;
  sha256: string | null;
  downloads: number;
  publishedAt: string;
  updatedAt: string;
}

interface StoreData {
  releases: ReleaseRecord[];
}

const DATA_PATH = path.resolve(env.DATA_FILE);

let writeQueue: Promise<void> = Promise.resolve();

function sortReleases(items: ReleaseRecord[]): ReleaseRecord[] {
  return [...items].sort((a, b) => {
    if (b.versionCode !== a.versionCode) return b.versionCode - a.versionCode;
    return b.publishedAt.localeCompare(a.publishedAt);
  });
}

async function readStore(): Promise<StoreData> {
  try {
    const raw = await readFile(DATA_PATH, 'utf8');
    const parsed = JSON.parse(raw) as Partial<StoreData>;
    return {
      releases: Array.isArray(parsed.releases) ? parsed.releases : [],
    };
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code === 'ENOENT') {
      return { releases: [] };
    }
    throw err;
  }
}

async function writeStoreAtomic(data: StoreData): Promise<void> {
  const dir = path.dirname(DATA_PATH);
  await mkdir(dir, { recursive: true });
  const tmpPath = `${DATA_PATH}.${process.pid}.${Date.now()}.tmp`;
  await writeFile(tmpPath, JSON.stringify(data, null, 2) + '\n', 'utf8');
  await rename(tmpPath, DATA_PATH);
}

function enqueueWrite<T>(fn: () => Promise<T>): Promise<T> {
  const run = writeQueue.then(fn, fn);
  writeQueue = run.then(
    () => undefined,
    () => undefined
  );
  return run;
}

export async function listReleases(channel?: ReleaseChannel): Promise<ReleaseRecord[]> {
  const store = await readStore();
  const filtered = channel ? store.releases.filter((r) => r.channel === channel) : store.releases;
  return sortReleases(filtered);
}

export async function getLatestRelease(channel?: ReleaseChannel): Promise<ReleaseRecord | null> {
  const items = await listReleases(channel);
  return items[0] ?? null;
}

export async function getReleaseByVersion(
  version: string,
  channel?: ReleaseChannel
): Promise<ReleaseRecord | null> {
  const store = await readStore();
  const matches = store.releases.filter(
    (r) => r.version === version && (!channel || r.channel === channel)
  );
  return sortReleases(matches)[0] ?? null;
}

export async function getStoreSummary(): Promise<{
  releasesCount: number;
  totalDownloads: number;
}> {
  const store = await readStore();
  const totalDownloads = store.releases.reduce((sum, r) => sum + (r.downloads || 0), 0);
  return { releasesCount: store.releases.length, totalDownloads };
}

export async function upsertRelease(input: {
  version: string;
  versionCode: number;
  channel: ReleaseChannel;
  minVersion?: string | null;
  forceUpdate?: boolean;
  title?: string | null;
  notes?: string;
  s3Key: string;
  fileName: string;
  sizeBytes?: number | null;
  sha256?: string | null;
}): Promise<ReleaseRecord> {
  return enqueueWrite(async () => {
    const store = await readStore();
    const now = new Date().toISOString();
    const idx = store.releases.findIndex(
      (r) => r.version === input.version && r.channel === input.channel
    );

    if (idx >= 0) {
      const existing = store.releases[idx];
      const updated: ReleaseRecord = {
        ...existing,
        versionCode: input.versionCode,
        minVersion: input.minVersion !== undefined ? input.minVersion : existing.minVersion,
        forceUpdate: input.forceUpdate !== undefined ? input.forceUpdate : existing.forceUpdate,
        title: input.title !== undefined ? input.title : existing.title,
        notes: input.notes !== undefined ? input.notes : existing.notes,
        s3Key: input.s3Key,
        fileName: input.fileName,
        sizeBytes: input.sizeBytes !== undefined ? input.sizeBytes : existing.sizeBytes,
        sha256: input.sha256 !== undefined ? input.sha256 : existing.sha256,
        updatedAt: now,
      };
      store.releases[idx] = updated;
      store.releases = sortReleases(store.releases);
      await writeStoreAtomic(store);
      return updated;
    }

    const created: ReleaseRecord = {
      version: input.version,
      versionCode: input.versionCode,
      channel: input.channel,
      minVersion: input.minVersion ?? null,
      forceUpdate: Boolean(input.forceUpdate),
      title: input.title ?? null,
      notes: input.notes ?? '',
      s3Key: input.s3Key,
      fileName: input.fileName,
      sizeBytes: input.sizeBytes ?? null,
      sha256: input.sha256 ?? null,
      downloads: 0,
      publishedAt: now,
      updatedAt: now,
    };
    store.releases = sortReleases([...store.releases, created]);
    await writeStoreAtomic(store);
    return created;
  });
}

export async function incrementDownloadCount(
  version: string,
  channel: ReleaseChannel
): Promise<ReleaseRecord | null> {
  return enqueueWrite(async () => {
    const store = await readStore();
    const target = store.releases.find((r) => r.version === version && r.channel === channel);
    if (!target) return null;
    target.downloads = (target.downloads || 0) + 1;
    await writeStoreAtomic(store);
    return target;
  });
}

export async function deleteRelease(
  version: string,
  channel?: ReleaseChannel
): Promise<ReleaseRecord | null> {
  return enqueueWrite(async () => {
    const store = await readStore();
    const idx = store.releases.findIndex(
      (r) => r.version === version && (!channel || r.channel === channel)
    );
    if (idx < 0) return null;
    const [removed] = store.releases.splice(idx, 1);
    await writeStoreAtomic(store);
    return removed;
  });
}
