import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';

import { InnerTube } from '@/services/api/innertube';
import {
  CLOUD_DB_CONFIG,
  buildAccountFromCookie,
  clearActiveAccount,
  loadStoredAuth,
  persistAccountSession,
  removeStoredAccount,
  setGuestMode,
  switchActiveAccount,
} from '@/services/auth';
import type { SavedAccount } from '@/types/music';

export interface AuthContextValue {
  accounts: SavedAccount[];
  activeAccount: SavedAccount | null;
  isGuest: boolean;
  isSignedIn: boolean;
  isHydrated: boolean;
  cloudDbConfigured: boolean;
  signInWithYouTubeCookies: (
    cookie: string,
    visitorData?: string | null,
    dataSyncId?: string | null
  ) => Promise<SavedAccount | null>;
  switchAccount: (accountId: string) => Promise<void>;
  removeAccount: (accountId: string) => Promise<void>;
  signOut: () => Promise<void>;
  continueAsGuest: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export interface AuthProviderProps {
  children: React.ReactNode;
}

export function AuthProvider({ children }: AuthProviderProps) {
  const [accounts, setAccounts] = useState<SavedAccount[]>([]);
  const [activeAccount, setActiveAccount] = useState<SavedAccount | null>(null);
  const [isGuest, setIsGuest] = useState(false);
  const [isHydrated, setIsHydrated] = useState(false);

  useEffect(() => {
    let mounted = true;
    loadStoredAuth()
      .then((session) => {
        if (!mounted) return;
        setAccounts(session.accounts);
        setActiveAccount(session.activeAccount);
        setIsGuest(session.isGuest);

        // One-time backfill for already-logged-in accounts whose avatarUrl was saved
        // as null before `extractBestThumbnail` supported direct `{ thumbnails: [...] }`,
        // or strip `-rj` so animated GIF/WebP Google DPs play smoothly.
        const acc = session.activeAccount;
        if (acc && acc.avatarUrl && /-rj\b/i.test(acc.avatarUrl)) {
          const animatedAvatarUrl = acc.avatarUrl.replace(/-rj\b/i, '');
          const refreshed: SavedAccount = { ...acc, avatarUrl: animatedAvatarUrl };
          setActiveAccount(refreshed);
          void persistAccountSession(refreshed).then((updatedAccounts) => {
            if (!mounted) return;
            setAccounts(updatedAccounts);
          });
        } else if (acc && !acc.avatarUrl && acc.innerTubeCookie) {
          void InnerTube.accountInfo()
            .then(async (info) => {
              if (!mounted || !info?.avatarUrl) return;
              const refreshed: SavedAccount = {
                ...acc,
                avatarUrl: info.avatarUrl,
                name: info.name?.trim() || acc.name,
                email: info.email?.trim() || acc.email,
                channelHandle: info.channelHandle?.trim() || acc.channelHandle,
              };
              const updatedAccounts = await persistAccountSession(refreshed);
              if (!mounted) return;
              setAccounts(updatedAccounts);
              setActiveAccount(refreshed);
            })
            .catch(() => {
              // Non-fatal: keep existing account session intact.
            });
        }
      })
      .catch(() => {
        if (!mounted) return;
        setAccounts([]);
        setActiveAccount(null);
        setIsGuest(false);
      })
      .finally(() => {
        if (mounted) setIsHydrated(true);
      });

    return () => {
      mounted = false;
    };
  }, []);

  const signInWithYouTubeCookies = useCallback(
    async (
      cookie: string,
      visitorData?: string | null,
      dataSyncId?: string | null
    ): Promise<SavedAccount | null> => {
      const account = await buildAccountFromCookie(cookie, visitorData, dataSyncId);
      if (!account) return null;

      const updatedAccounts = await persistAccountSession(account);
      setAccounts(updatedAccounts);
      setActiveAccount(account);
      setIsGuest(false);
      return account;
    },
    []
  );

  const switchAccount = useCallback(
    async (accountId: string): Promise<void> => {
      const target = accounts.find((item) => item.id === accountId);
      if (!target) return;

      await switchActiveAccount(target);
      setActiveAccount(target);
      setIsGuest(false);
    },
    [accounts]
  );

  const removeAccount = useCallback(
    async (accountId: string): Promise<void> => {
      const updated = await removeStoredAccount(accountId);
      setAccounts(updated);

      if (activeAccount?.id === accountId) {
        if (updated.length > 0 && updated[0].innerTubeCookie.length > 0) {
          await switchActiveAccount(updated[0]);
          setActiveAccount(updated[0]);
          setIsGuest(false);
        } else {
          await clearActiveAccount();
          setActiveAccount(null);
        }
      }
    },
    [activeAccount]
  );

  const signOut = useCallback(async (): Promise<void> => {
    await clearActiveAccount();
    await setGuestMode(false);
    setActiveAccount(null);
    setIsGuest(false);
  }, []);

  const continueAsGuest = useCallback(async (): Promise<void> => {
    await clearActiveAccount();
    await setGuestMode(true);
    setActiveAccount(null);
    setIsGuest(true);
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      accounts,
      activeAccount,
      isGuest,
      isSignedIn: activeAccount !== null,
      isHydrated,
      cloudDbConfigured: CLOUD_DB_CONFIG.configured,
      signInWithYouTubeCookies,
      switchAccount,
      removeAccount,
      signOut,
      continueAsGuest,
    }),
    [
      accounts,
      activeAccount,
      isGuest,
      isHydrated,
      signInWithYouTubeCookies,
      switchAccount,
      removeAccount,
      signOut,
      continueAsGuest,
    ]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside an <AuthProvider>.');
  }
  return ctx;
}
