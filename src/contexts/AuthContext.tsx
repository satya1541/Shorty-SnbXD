import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';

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
