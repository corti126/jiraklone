'use client';

import React, { createContext, useCallback, useContext, useEffect, useMemo, useState, ReactNode } from 'react';
import type { Session } from '@supabase/supabase-js';
import { getSupabaseClient, isSupabaseConfigured, SUPABASE_CONFIG_ERROR } from '../lib/supabaseClient';
import { API_BASE_URL } from '../lib/config';
import { markLoggingOut } from '../lib/api';

/**
 * Autenticación del frontend: Supabase Auth mediante @supabase/supabase-js
 * (único sistema de autenticación). La sesión, su persistencia y el refresh
 * del token los gestiona supabase-js. El perfil de la aplicación se obtiene
 * del backend Express (GET /api/auth/me) enviando el access token como Bearer.
 */

export interface AuthUser {
  id: string;
  email: string;
  full_name?: string | null;
  avatar_url?: string | null;
  role_base?: string;
}

interface AuthContextType {
  user: AuthUser | null;
  /** Access token vigente de Supabase (para Authorization: Bearer en la API). */
  token: string | null;
  isLoading: boolean;
  /** Mensaje si faltan las variables NEXT_PUBLIC_SUPABASE_*. */
  configError: string | null;
  signIn: (email: string, password: string) => Promise<{ error: Error | null }>;
  signUp: (
    email: string,
    password: string,
    userData?: { full_name?: string }
  ) => Promise<{ error: Error | null; needsEmailConfirmation: boolean }>;
  signOut: () => Promise<void>;
  refreshToken: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

async function fetchProfile(accessToken: string): Promise<AuthUser | null> {
  const response = await fetch(`${API_BASE_URL}/api/auth/me`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!response.ok) {
    const errorData = await response.json().catch(() => ({}));
    throw new Error(errorData.error || `HTTP ${response.status}`);
  }
  const data = await response.json();
  return data?.user ?? null;
}

const toError = (err: unknown): Error => (err instanceof Error ? err : new Error(String(err)));

export function AuthProvider({ children }: { children: ReactNode }) {
  const configured = isSupabaseConfigured();
  const [session, setSession] = useState<Session | null>(null);
  const [userProfile, setUserProfile] = useState<AuthUser | null>(null);
  const [sessionResolved, setSessionResolved] = useState(!configured);
  const [profileLoading, setProfileLoading] = useState(false);

  // Sesión inicial + suscripción a cambios (login, logout, refresh de token).
  useEffect(() => {
    if (!configured) return;
    const supabase = getSupabaseClient();
    let active = true;

    supabase.auth.getSession().then(({ data }) => {
      if (!active) return;
      setSession(data.session);
      setSessionResolved(true);
    });

    const { data: listener } = supabase.auth.onAuthStateChange((_event, newSession) => {
      setSession(newSession);
      setSessionResolved(true);
    });

    return () => {
      active = false;
      listener.subscription.unsubscribe();
    };
  }, [configured]);

  // Perfil de la aplicación desde el backend cuando cambia el access token.
  const accessToken = session?.access_token ?? null;
  useEffect(() => {
    if (!accessToken) {
      setUserProfile(null);
      return;
    }
    let cancelled = false;
    setProfileLoading(true);
    fetchProfile(accessToken)
      .then((profile) => {
        if (!cancelled) setUserProfile(profile);
      })
      .catch((error) => {
        console.error('Error obteniendo el perfil (/api/auth/me):', error);
        if (!cancelled) setUserProfile(null);
      })
      .finally(() => {
        if (!cancelled) setProfileLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [accessToken]);

  const signIn = useCallback<AuthContextType['signIn']>(async (email, password) => {
    if (!configured) return { error: new Error(SUPABASE_CONFIG_ERROR) };
    try {
      const { error } = await getSupabaseClient().auth.signInWithPassword({ email, password });
      return { error: error ? new Error(error.message) : null };
    } catch (err) {
      return { error: toError(err) };
    }
  }, [configured]);

  const signUp = useCallback<AuthContextType['signUp']>(async (email, password, userData = {}) => {
    if (!configured) return { error: new Error(SUPABASE_CONFIG_ERROR), needsEmailConfirmation: false };
    try {
      const { data, error } = await getSupabaseClient().auth.signUp({
        email,
        password,
        options: { data: userData },
      });
      if (error) return { error: new Error(error.message), needsEmailConfirmation: false };
      // Sin sesión tras el registro = el proyecto exige confirmar el email.
      return { error: null, needsEmailConfirmation: !data.session };
    } catch (err) {
      return { error: toError(err), needsEmailConfirmation: false };
    }
  }, [configured]);

  const signOut = useCallback<AuthContextType['signOut']>(async () => {
    markLoggingOut();
    if (configured) {
      const { error } = await getSupabaseClient().auth.signOut();
      if (error) console.error('Error al cerrar sesión:', error.message);
    }
    setSession(null);
    setUserProfile(null);
  }, [configured]);

  const refreshToken = useCallback<AuthContextType['refreshToken']>(async () => {
    if (!configured) return;
    const { error } = await getSupabaseClient().auth.refreshSession();
    if (error) console.error('Error refrescando la sesión:', error.message);
  }, [configured]);

  const value = useMemo<AuthContextType>(() => ({
    user: userProfile,
    token: accessToken,
    isLoading: !sessionResolved || profileLoading,
    configError: configured ? null : SUPABASE_CONFIG_ERROR,
    signIn,
    signUp,
    signOut,
    refreshToken,
  }), [userProfile, accessToken, sessionResolved, profileLoading, configured, signIn, signUp, signOut, refreshToken]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuthContext() {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error('useAuthContext must be used within an AuthProvider');
  }
  return context;
}
