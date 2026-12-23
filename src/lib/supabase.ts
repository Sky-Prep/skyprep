import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const url = import.meta.env.VITE_SUPABASE_URL || '';
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || '';

export const SUPABASE_URL = url;
export const SUPABASE_KEY = key;
export const SUPABASE_READY = Boolean(url && key);

let client: SupabaseClient | null = null;

export function getSupabase(): SupabaseClient | null {
  if (!SUPABASE_READY) return null;
  if (!client) {
    client = createClient(url, key, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
        flowType: 'pkce',
        storage: window.localStorage,
        storageKey: 'skyprep.supabase',
      },
    });
  }
  return client;
}

export function tokenClient(token: string): SupabaseClient | null {
  if (!SUPABASE_READY || !token) return null;
  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { headers: { Authorization: `Bearer ${token}` } },
  });
}

export function decodeJwt(token: string): Record<string, unknown> | null {
  try {
    const payload = token.split('.')[1];
    if (!payload) return null;
    const base64 = payload.replace(/-/g, '+').replace(/_/g, '/');
    return JSON.parse(decodeURIComponent(escape(atob(base64)))) as Record<string, unknown>;
  } catch {
    return null;
  }
}

export function tokenUserId(token: string): string {
  return String(decodeJwt(token)?.sub || '');
}

export async function getSession() {
  const supabase = getSupabase();
  if (!supabase) return null;
  const { data } = await supabase.auth.getSession();
  return data.session;
}

export async function refreshSessionTokens(refreshToken?: string) {
  const supabase = getSupabase();
  if (!supabase || !refreshToken) return null;
  const { data, error } = await supabase.auth.refreshSession({ refresh_token: refreshToken });
  if (error) return null;
  return data.session;
}

export async function setSessionTokens(accessToken: string, refreshToken?: string) {
  const supabase = getSupabase();
  if (!supabase || !accessToken || !refreshToken) return null;
  const claims = decodeJwt(accessToken);
  const expiring = !claims?.exp || Number(claims.exp) * 1000 <= Date.now() + 60_000;
  if (expiring) {
    const refreshed = await refreshSessionTokens(refreshToken);
    if (refreshed) return refreshed;
  }
  const { data, error } = await supabase.auth.setSession({
    access_token: accessToken,
    refresh_token: refreshToken,
  });
  if (error) return null;
  return data.session;
}

export async function signOutSupabase() {
  const supabase = getSupabase();
  if (supabase) await supabase.auth.signOut({ scope: 'local' }).catch(() => {});
}
