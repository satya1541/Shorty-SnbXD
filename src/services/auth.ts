import { Platform } from 'react-native';

import {
  InnerTube,
  clearInnerTubeAuth,
  getInnerTubeAuth,
  hasLoginCookie,
  setInnerTubeAuth,
} from '@/services/api';
import {
  SafeStorage,
  getSavedAccounts,
  setSavedAccounts,
  setYouTubeCookie,
  setYouTubePoToken,
} from '@/services/storage';
import type { SavedAccount } from '@/types/music';

export const YOUTUBE_LOGIN_URL =
  'https://accounts.google.com/ServiceLogin?continue=https%3A%2F%2Fmusic.youtube.com';

/**
 * Clean mobile Chrome User-Agent without Android WebView (`; wv`) or `Version/x.x`
 * markers, matching YumaPlayer's `getCleanChromeUserAgent`.
 */
export const CLEAN_CHROME_USER_AGENT =
  Platform.OS === 'ios'
    ? 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_3 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/133.0.6943.84 Mobile/15E148 Safari/604.1'
    : 'Mozilla/5.0 (Linux; Android 15; Pixel 9 Pro) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.6943.121 Mobile Safari/537.36';

const ACTIVE_ACCOUNT_ID_KEY = '@shorty_active_account_id_v1';
const GUEST_MODE_KEY = '@shorty_guest_mode_v1';
const YOUTUBE_VISITOR_DATA_KEY = '@shorty_youtube_visitor_data_v1';
const YOUTUBE_DATA_SYNC_ID_KEY = '@shorty_youtube_data_sync_id_v1';

/**
 * Placeholder cloud sync / remote database configuration.
 * Flip `configured` to `true` once backend credentials are supplied.
 */
export const CLOUD_DB_CONFIG = {
  configured: false,
  provider: null as string | null,
  endpoint: '',
};

export interface StoredAuthSession {
  accounts: SavedAccount[];
  activeAccount: SavedAccount | null;
  isGuest: boolean;
}

export interface YouTubeLoginContext {
  visitorData?: string | null;
  dataSyncId?: string | null;
  poToken?: string | null;
}

function normalizeAuthValue(value?: string | null): string | null {
  const trimmed = value?.trim();
  if (!trimmed || trimmed.toLowerCase() === 'null') return null;
  return trimmed;
}

function stableHash(input: string): string {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

function deriveAccountId(
  email: string,
  channelHandle: string,
  name: string,
  cookie: string
): string {
  const seed = (email || channelHandle || name || cookie.slice(0, 64)).trim().toLowerCase();
  return `ytm_${stableHash(seed)}`;
}

/**
 * Persists extracted YouTube session context tokens (`visitorData`, `dataSyncId`, `poToken`)
 * into `SafeStorage` / `SecureVault` and updates InnerTube's live auth state.
 */
export async function saveYouTubeLoginContext(
  context: YouTubeLoginContext
): Promise<void> {
  const normalizedVisitor = normalizeAuthValue(context.visitorData);
  const normalizedDataSyncId = normalizeAuthValue(context.dataSyncId);
  const normalizedPoToken = normalizeAuthValue(context.poToken);

  if (!normalizedVisitor && !normalizedDataSyncId && !normalizedPoToken) {
    return;
  }

  const tasks: Promise<unknown>[] = [];
  if (normalizedVisitor) {
    tasks.push(SafeStorage.setItem(YOUTUBE_VISITOR_DATA_KEY, normalizedVisitor));
  }
  if (normalizedDataSyncId) {
    tasks.push(SafeStorage.setItem(YOUTUBE_DATA_SYNC_ID_KEY, normalizedDataSyncId));
  }
  if (normalizedPoToken) {
    tasks.push(setYouTubePoToken(normalizedPoToken));
  }

  await Promise.all(tasks);

  if (normalizedVisitor || normalizedDataSyncId) {
    setInnerTubeAuth({
      ...(normalizedVisitor ? { visitorData: normalizedVisitor } : {}),
      ...(normalizedDataSyncId ? { dataSyncId: normalizedDataSyncId } : {}),
    });
  }
}

/**
 * Applies YouTube Music cookies to InnerTube, verifies the account profile,
 * and constructs a `SavedAccount` record. Returns `null` if invalid or unauthorized.
 */
export async function buildAccountFromCookie(
  cookie: string,
  visitorData?: string | null,
  dataSyncId?: string | null,
  poToken?: string | null
): Promise<SavedAccount | null> {
  const trimmedCookie = cookie.trim();
  if (!trimmedCookie || !hasLoginCookie(trimmedCookie)) {
    return null;
  }

  const previousAuth = getInnerTubeAuth();
  const normalizedVisitor = normalizeAuthValue(visitorData);
  const normalizedDataSyncId = normalizeAuthValue(dataSyncId);
  const normalizedPoToken = normalizeAuthValue(poToken);

  setInnerTubeAuth({
    cookie: trimmedCookie,
    visitorData: normalizedVisitor,
    dataSyncId: normalizedDataSyncId,
  });

  try {
    const info = await InnerTube.accountInfo();
    if (!info) {
      setInnerTubeAuth(previousAuth);
      return null;
    }

    if (normalizedPoToken) {
      await setYouTubePoToken(normalizedPoToken);
    }

    const name = info.name?.trim() || 'YouTube Music User';
    const email = info.email?.trim() || '';
    const channelHandle = info.channelHandle?.trim() || '';

    return {
      id: deriveAccountId(email, channelHandle, name, trimmedCookie),
      name,
      email,
      channelHandle,
      avatarUrl: info.avatarUrl ?? null,
      innerTubeCookie: trimmedCookie,
      visitorData: normalizedVisitor ?? getInnerTubeAuth().visitorData ?? null,
      dataSyncId: normalizedDataSyncId,
      ytmSync: true,
      addedAt: Date.now(),
    };
  } catch {
    setInnerTubeAuth(previousAuth);
    return null;
  }
}

/**
 * Persists a signed-in account in the saved accounts list, marks it active,
 * disables guest mode, optionally persists `poToken`, and configures InnerTube auth state.
 */
export async function persistAccountSession(
  account: SavedAccount,
  poToken?: string | null
): Promise<SavedAccount[]> {
  const existing = await getSavedAccounts();
  const filtered = existing.filter((item) => item.id !== account.id);
  const next = [account, ...filtered];

  const normalizedVisitor = normalizeAuthValue(account.visitorData);
  const normalizedDataSyncId = normalizeAuthValue(account.dataSyncId);

  const tasks: Promise<unknown>[] = [
    setSavedAccounts(next),
    setYouTubeCookie(account.innerTubeCookie),
    SafeStorage.setItem(ACTIVE_ACCOUNT_ID_KEY, account.id),
    SafeStorage.setItem(GUEST_MODE_KEY, 'false'),
  ];

  if (normalizedVisitor) {
    tasks.push(SafeStorage.setItem(YOUTUBE_VISITOR_DATA_KEY, normalizedVisitor));
  } else {
    tasks.push(SafeStorage.removeItem(YOUTUBE_VISITOR_DATA_KEY));
  }

  if (normalizedDataSyncId) {
    tasks.push(SafeStorage.setItem(YOUTUBE_DATA_SYNC_ID_KEY, normalizedDataSyncId));
  } else {
    tasks.push(SafeStorage.removeItem(YOUTUBE_DATA_SYNC_ID_KEY));
  }

  if (poToken !== undefined) {
    tasks.push(setYouTubePoToken(normalizeAuthValue(poToken)));
  }

  await Promise.all(tasks);

  setInnerTubeAuth({
    cookie: account.innerTubeCookie,
    visitorData: normalizedVisitor,
    dataSyncId: normalizedDataSyncId,
  });

  return next;
}

/**
 * Switches the active authenticated session to an existing saved account.
 */
export async function switchActiveAccount(account: SavedAccount): Promise<void> {
  const normalizedVisitor = normalizeAuthValue(account.visitorData);
  const normalizedDataSyncId = normalizeAuthValue(account.dataSyncId);

  await Promise.all([
    setYouTubeCookie(account.innerTubeCookie),
    SafeStorage.setItem(ACTIVE_ACCOUNT_ID_KEY, account.id),
    SafeStorage.setItem(GUEST_MODE_KEY, 'false'),
    normalizedVisitor
      ? SafeStorage.setItem(YOUTUBE_VISITOR_DATA_KEY, normalizedVisitor)
      : SafeStorage.removeItem(YOUTUBE_VISITOR_DATA_KEY),
    normalizedDataSyncId
      ? SafeStorage.setItem(YOUTUBE_DATA_SYNC_ID_KEY, normalizedDataSyncId)
      : SafeStorage.removeItem(YOUTUBE_DATA_SYNC_ID_KEY),
  ]);

  setInnerTubeAuth({
    cookie: account.innerTubeCookie,
    visitorData: normalizedVisitor,
    dataSyncId: normalizedDataSyncId,
  });
}

/**
 * Removes an account from persistent storage (including its secure cookie).
 */
export async function removeStoredAccount(
  accountId: string
): Promise<SavedAccount[]> {
  const existing = await getSavedAccounts();
  const next = existing.filter((item) => item.id !== accountId);
  await setSavedAccounts(next);
  return next;
}

/**
 * Clears the currently active authenticated session from InnerTube and storage.
 */
export async function clearActiveAccount(): Promise<void> {
  clearInnerTubeAuth();
  await Promise.all([
    setYouTubeCookie(''),
    setYouTubePoToken(''),
    SafeStorage.removeItem(ACTIVE_ACCOUNT_ID_KEY),
    SafeStorage.removeItem(YOUTUBE_VISITOR_DATA_KEY),
    SafeStorage.removeItem(YOUTUBE_DATA_SYNC_ID_KEY),
  ]);
}

/**
 * Persists the guest browsing preference.
 */
export async function setGuestMode(isGuest: boolean): Promise<void> {
  await SafeStorage.setItem(GUEST_MODE_KEY, isGuest ? 'true' : 'false');
}

/**
 * Loads saved accounts, active session, and guest flag on app startup.
 * Automatically hydrates InnerTube auth if an active account is present.
 */
export async function loadStoredAuth(): Promise<StoredAuthSession> {
  const [accounts, activeId, guestRaw, storedVisitor, storedDataSyncId] =
    await Promise.all([
      getSavedAccounts(),
      SafeStorage.getItem(ACTIVE_ACCOUNT_ID_KEY),
      SafeStorage.getItem(GUEST_MODE_KEY),
      SafeStorage.getItem(YOUTUBE_VISITOR_DATA_KEY),
      SafeStorage.getItem(YOUTUBE_DATA_SYNC_ID_KEY),
    ]);

  const activeAccount = activeId
    ? accounts.find((item) => item.id === activeId && item.innerTubeCookie.length > 0) ?? null
    : null;

  if (activeAccount) {
    setInnerTubeAuth({
      cookie: activeAccount.innerTubeCookie,
      visitorData:
        normalizeAuthValue(activeAccount.visitorData) ?? normalizeAuthValue(storedVisitor),
      dataSyncId:
        normalizeAuthValue(activeAccount.dataSyncId) ?? normalizeAuthValue(storedDataSyncId),
    });
    return {
      accounts,
      activeAccount,
      isGuest: false,
    };
  }

  clearInnerTubeAuth();
  return {
    accounts,
    activeAccount: null,
    isGuest: guestRaw === 'true',
  };
}
