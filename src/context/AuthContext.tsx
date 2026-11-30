import React, { createContext, useContext, useEffect, useState, useCallback, useRef } from 'react';
import {
  onAuthStateChanged,
  signInWithPopup,
  signOut as firebaseSignOut,
  User as FirebaseUser,
} from 'firebase/auth';
import { auth, googleAuthProvider } from '../lib/firebase.ts';
import { Permission } from '../lib/rbac.ts';
import { applyBrandColor } from '../lib/brand.ts';

export interface ProfileUser {
  id: number;
  uid: string;
  companyId: number;
  email: string;
  fullName: string;
  role: string;
  phone: string | null;
  isActive: boolean;
}

export interface CompanyInfo {
  id: number;
  code: string;
  name: string;
  gstin: string | null;
  address: string | null;
  currency: string;
  isDemoData: boolean;
  brandColor: string | null;
  logoUrl: string | null;
}

export interface AdapterStatus {
  storage: { provider: string; configured: boolean; setupNote: string };
  pushNotifications: { provider: string; configured: boolean; setupNote: string };
  emailNotifications: { provider: string; configured: boolean; setupNote: string };
  maps: { provider: string; configured: boolean; setupNote: string };
}

interface AuthContextValue {
  firebaseUser: FirebaseUser | null;
  user: ProfileUser | null;
  company: CompanyInfo | null;
  permissions: Set<Permission>;
  adapters: AdapterStatus | null;
  loading: boolean;
  authError: string | null;
  can: (perm: Permission) => boolean;
  signInWithGoogle: () => Promise<void>;
  signOut: () => Promise<void>;
  refreshProfile: () => Promise<void>;
  apiFetch: <T = unknown>(url: string, options?: RequestInit) => Promise<T>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [firebaseUser, setFirebaseUser] = useState<FirebaseUser | null>(null);
  const [user, setUser] = useState<ProfileUser | null>(null);
  const [company, setCompany] = useState<CompanyInfo | null>(null);
  const [permissions, setPermissions] = useState<Set<Permission>>(new Set());
  const [adapters, setAdapters] = useState<AdapterStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [authError, setAuthError] = useState<string | null>(null);

  // Token held strictly in memory (never localStorage)
  const tokenRef = useRef<string | null>(null);

  const getToken = useCallback(async (forceRefresh = false): Promise<string> => {
    const current = auth.currentUser;
    if (!current) {
      throw new Error('Not authenticated');
    }
    if (!tokenRef.current || forceRefresh) {
      tokenRef.current = await current.getIdToken(forceRefresh);
    }
    return tokenRef.current;
  }, []);

  const apiFetch = useCallback(
    async <T = unknown>(url: string, options: RequestInit = {}): Promise<T> => {
      const token = await getToken(false);
      const isFormData = options.body instanceof FormData;
      const headers: Record<string, string> = {
        Authorization: `Bearer ${token}`,
        ...(isFormData ? {} : { 'Content-Type': 'application/json' }),
        ...((options.headers as Record<string, string>) || {}),
      };

      let res = await fetch(url, { ...options, headers });
      if (res.status === 401 && auth.currentUser) {
        const freshToken = await getToken(true);
        res = await fetch(url, {
          ...options,
          headers: { ...headers, Authorization: `Bearer ${freshToken}` },
        });
      }

      const contentType = res.headers.get('content-type') || '';
      const payload = contentType.includes('application/json') ? await res.json() : await res.text();

      if (!res.ok) {
        const message =
          typeof payload === 'object' && payload && 'error' in payload
            ? String((payload as { error: string }).error)
            : `Request failed (${res.status})`;
        throw new Error(message);
      }
      return payload as T;
    },
    [getToken]
  );

  const loadProfile = useCallback(async () => {
    try {
      setAuthError(null);
      const data = await apiFetch<{
        user: ProfileUser;
        company: CompanyInfo;
        permissions: Permission[];
        adapters: AdapterStatus;
      }>('/api/me');
      setUser(data.user);
      setCompany(data.company);
      applyBrandColor(data.company?.brandColor);
      setPermissions(new Set(data.permissions));
      setAdapters(data.adapters);
    } catch (err) {
      console.error('Failed to load profile:', err);
      setAuthError(err instanceof Error ? err.message : 'Unable to sync account with server');
    }
  }, [apiFetch]);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (fbUser) => {
      setFirebaseUser(fbUser);
      if (fbUser) {
        try {
          tokenRef.current = await fbUser.getIdToken();
          await loadProfile();
        } catch (err) {
          setAuthError(err instanceof Error ? err.message : 'Authentication failed');
        }
      } else {
        tokenRef.current = null;
        setUser(null);
        setCompany(null);
        applyBrandColor(null);
        setPermissions(new Set());
      }
      setLoading(false);
    });
    return () => unsub();
  }, [loadProfile]);

  const signInWithGoogle = useCallback(async () => {
    setAuthError(null);
    try {
      const cred = await signInWithPopup(auth, googleAuthProvider);
      tokenRef.current = await cred.user.getIdToken();
      await loadProfile();
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code;
      if (code === 'auth/popup-closed-by-user') return;
      setAuthError(err instanceof Error ? err.message : 'Google Sign-In failed');
    }
  }, [loadProfile]);

  const signOut = useCallback(async () => {
    tokenRef.current = null;
    await firebaseSignOut(auth);
  }, []);

  const can = useCallback((perm: Permission) => permissions.has(perm), [permissions]);

  return (
    <AuthContext.Provider
      value={{
        firebaseUser,
        user,
        company,
        permissions,
        adapters,
        loading,
        authError,
        can,
        signInWithGoogle,
        signOut,
        refreshProfile: loadProfile,
        apiFetch,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
