import { decodeJwt, getSupabase, tokenClient, tokenUserId, signOutSupabase, refreshSessionTokens } from './supabase';
import { purgeDisposableStorage } from './storageCleanup';

const configured = import.meta.env.VITE_SKYCHAT_URL || '';
const configuredAuth = import.meta.env.VITE_SKYCHAT_AUTH_URL || '';
const browser = typeof window !== 'undefined' ? window : null;
const host = browser?.location.hostname || 'localhost';
const local = host === 'localhost' || host === '127.0.0.1';
const baseUri = browser?.document?.baseURI || browser?.location.href || '';
const sameOriginUrl = baseUri ? new URL('./skychat/', baseUri).toString().replace(/\/$/, '') : '';
const localDev = local && Boolean(browser?.location.port) && browser?.location.port !== '12001';
const packaged = Boolean(
  browser
  && (browser.location.protocol === 'file:'
    || (browser as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor?.isNativePlatform?.()
    || (browser as unknown as { skyprepDesktop?: { isDesktop?: boolean } }).skyprepDesktop?.isDesktop)
);
const relative = configured.startsWith('/') || configured.startsWith('./') || configured.startsWith('../');
const configuredUrl = configured && browser && !(packaged && relative)
  ? new URL(configured, baseUri).toString()
  : packaged ? '' : configured;

const originOf = (value: string) => {
  try {
    return new URL(value).origin;
  } catch {
    return 'http://localhost';
  }
};

export const SKYCHAT_URL = (configuredUrl || (localDev ? 'http://localhost:12001' : sameOriginUrl)).replace(/\/$/, '');
export const SKYCHAT_ORIGIN = originOf(SKYCHAT_URL);
export const SKYCHAT_AUTH_URL = (
  configuredAuth && browser ? new URL(configuredAuth, baseUri).toString() : SKYCHAT_URL
).replace(/\/$/, '');
export const SKYCHAT_AUTH_ORIGIN = originOf(SKYCHAT_AUTH_URL);
const appAuthBase = (() => {
  try {
    const url = new URL(SKYCHAT_AUTH_URL);
    if (/\/skychat\/?$/.test(url.pathname)) {
      url.pathname = url.pathname.replace(/\/skychat\/?$/, '/');
    }
    return url.toString().replace(/\/$/, '');
  } catch {
    return SKYCHAT_AUTH_URL;
  }
})();
export const APP_AUTH_URL = appAuthBase;
export const GOOGLE_AUTH_URL = `${APP_AUTH_URL}/?auth=google`;
export const SESSION_KEY = 'skyprep.skychat.session';
const CHAT_VERSION = '2026-12-22-02';

export interface SkyAccount {
  id: string;
  name: string;
  email: string;
  buddyCode?: string;
  avatarUrl?: string;
}

export interface SkySession {
  token: string;
  refreshToken?: string;
  user: SkyAccount;
  offline?: boolean;
}

function accountFromProfile(row: Record<string, unknown> | null | undefined): SkyAccount | null {
  if (!row?.id) return null;
  return {
    id: String(row.id),
    name: String(row.name || ''),
    email: String(row.email || ''),
    buddyCode: row.buddy_code ? String(row.buddy_code) : undefined,
    avatarUrl: row.avatar_url ? String(row.avatar_url) : undefined,
  };
}

export function loadSession(): SkySession | null {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(SESSION_KEY);
  } catch {
    // Fall through to sessionStorage.
  }
  if (!raw) {
    try {
      raw = sessionStorage.getItem(SESSION_KEY);
    } catch {
      // Storage can be unavailable.
    }
  }
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as SkySession;
    return parsed?.token && parsed?.user?.id ? parsed : null;
  } catch {
    return null;
  }
}

function writeSession(target: Storage, raw: string): boolean {
  try {
    target.setItem(SESSION_KEY, raw);
    return true;
  } catch {
    return false;
  }
}

export function saveSession(session: SkySession) {
  const raw = JSON.stringify(session);
  if (writeSession(localStorage, raw)) {
    try {
      sessionStorage.removeItem(SESSION_KEY);
    } catch {
      // No stale fallback to clear.
    }
    return;
  }

  // A full device can reject even a small session. Drop only disposable
  // caches first, then retry before falling back to per-tab storage.
  try {
    localStorage.removeItem(SESSION_KEY);
  } catch {
    // The retry below still handles quota errors.
  }
  purgeDisposableStorage(localStorage);
  if (writeSession(localStorage, raw)) {
    try {
      sessionStorage.removeItem(SESSION_KEY);
    } catch {
      // No stale fallback to clear.
    }
    return;
  }

  purgeDisposableStorage(localStorage, true);
  if (writeSession(localStorage, raw)) {
    try {
      sessionStorage.removeItem(SESSION_KEY);
    } catch {
      // No stale fallback to clear.
    }
    return;
  }

  try {
    sessionStorage.setItem(SESSION_KEY, raw);
  } catch {
    // The in-memory session still lets this tab finish signing in.
  }
}

export function clearSession() {
  try {
    localStorage.removeItem(SESSION_KEY);
  } catch {
    // Storage can be unavailable; the in-memory session is still cleared.
  }
  try {
    sessionStorage.removeItem(SESSION_KEY);
  } catch {
    // Storage can be unavailable; the in-memory session is still cleared.
  }
  try {
    localStorage.removeItem('skyprep.supabase');
    localStorage.removeItem('skyprep.supabase-code-verifier');
  } catch {
    // Storage can be unavailable; the in-memory session is still cleared.
  }
  void signOutSupabase();
}

export function currentAccountId(): string {
  return loadSession()?.user?.id || 'guest';
}

export async function hydrateSavedSession(): Promise<SkySession | null> {
  const saved = loadSession();
  if (!saved) return null;
  if (saved.refreshToken) {
    const refreshed = await refreshSessionTokens(saved.refreshToken);
    if (refreshed?.access_token) {
      const next = {
        ...saved,
        token: refreshed.access_token,
        refreshToken: refreshed.refresh_token || saved.refreshToken,
      };
      saveSession(next);
      return next;
    }
  }
  return saved;
}

export function consumeAuthReturn(): SkySession | null {
  if (typeof window === 'undefined') return null;
  const params = new URLSearchParams(window.location.search);
  const token = params.get('skyprep_token');
  const rawUser = params.get('skyprep_user');
  const refreshToken = params.get('skyprep_refresh') || undefined;
  if (!token || !rawUser) return null;
  try {
    const user = JSON.parse(rawUser) as SkyAccount;
    if (!user?.id) return null;
    params.delete('skyprep_token');
    params.delete('skyprep_user');
    params.delete('skyprep_refresh');
    const query = params.toString();
    window.history.replaceState({}, '', `${window.location.pathname}${query ? `?${query}` : ''}${window.location.hash}`);
    return { token, refreshToken, user };
  } catch {
    return null;
  }
}

async function profileForToken(token: string): Promise<SkyAccount> {
  const client = tokenClient(token);
  if (!client) throw new Error('Supabase is not configured.');
  const id = tokenUserId(token);
  if (!id) throw new Error('Sign in again.');
  const { data, error } = await client.from('profiles').select('id,name,buddy_code,avatar_url:avatar_card').eq('id', id).maybeSingle();
  if (error) {
    const failure = new Error(error.message) as Error & { status?: number };
    failure.status = (error as { status?: number }).status || 401;
    throw failure;
  }
  const account = accountFromProfile(data);
  if (!account) throw new Error('Your profile is not ready yet. Try again in a moment.');
  account.email = String(decodeJwt(token)?.email || '');
  return account;
}

export async function skySessionFromAccessToken(accessToken: string, refreshToken?: string): Promise<SkySession> {
  let lastError: unknown;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    try {
      return { token: accessToken, refreshToken, user: await profileForToken(accessToken) };
    } catch (error) {
      lastError = error;
      const status = (error as { status?: number }).status;
      if (status === 401) break;
      if (attempt < 3) await new Promise((resolve) => setTimeout(resolve, 400));
    }
  }
  throw lastError instanceof Error ? lastError : new Error('Could not load your profile.');
}

export async function startGoogleOAuth(redirectTo?: string): Promise<void> {
  const supabase = getSupabase();
  if (!supabase) throw new Error('Supabase is not configured for this build.');
  const target = redirectTo || `${window.location.origin}${window.location.pathname}`;
  const { error } = await supabase.auth.signInWithOAuth({
    provider: 'google',
    options: {
      redirectTo: target,
      queryParams: { prompt: 'select_account' },
    },
  });
  if (error) throw error;
}

export async function login(email: string, password: string): Promise<SkySession> {
  const supabase = getSupabase();
  if (!supabase) throw new Error('Supabase is not configured for this build.');
  const { data, error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) throw error;
  if (!data.session) throw new Error('Could not open the session.');
  return {
    token: data.session.access_token,
    refreshToken: data.session.refresh_token,
    user: await profileForToken(data.session.access_token),
  };
}

export async function register(name: string, email: string, password: string): Promise<SkySession> {
  const supabase = getSupabase();
  if (!supabase) throw new Error('Supabase is not configured for this build.');
  const { data, error } = await supabase.auth.signUp({
    email,
    password,
    options: { data: { name }, emailRedirectTo: `${window.location.origin}${window.location.pathname}` },
  });
  if (error) throw error;
  if (!data.session) {
    throw new Error('Check your email to confirm your account, then sign in.');
  }
  return {
    token: data.session.access_token,
    refreshToken: data.session.refresh_token,
    user: await profileForToken(data.session.access_token),
  };
}

export async function restoreSupabaseSession(): Promise<SkySession | null> {
  const supabase = getSupabase();
  if (!supabase) return null;
  const { data } = await supabase.auth.getSession();
  if (!data.session) return null;
  return fetchSession({
    token: data.session.access_token,
    refreshToken: data.session.refresh_token,
    user: {
      id: data.session.user.id,
      name: '',
      email: data.session.user.email || '',
    },
  });
}

export async function fetchSession(session: SkySession): Promise<SkySession> {
  let token = session.token;
  let refreshToken = session.refreshToken;
  const supabase = getSupabase();
  if (supabase) {
    const { data } = await supabase.auth.getSession();
    const current = data.session;
    if (current?.access_token && (!current.user?.id || current.user.id === session.user.id)) {
      token = current.access_token;
      refreshToken = current.refresh_token || refreshToken;
    }
  }
  let user: SkyAccount;
  try {
    user = await profileForToken(token);
  } catch (error) {
    if (!refreshToken) throw error;
    const refreshed = await refreshSessionTokens(refreshToken);
    if (!refreshed?.access_token) throw error;
    token = refreshed.access_token;
    refreshToken = refreshed.refresh_token || refreshToken;
    user = await profileForToken(token);
  }
  const next = { token, refreshToken, user };
  saveSession(next);
  return next;
}

export async function fetchAccount(token: string): Promise<SkyAccount> {
  const saved = loadSession();
  if (saved?.token === token) return (await fetchSession(saved)).user;
  try {
    return await profileForToken(token);
  } catch (error) {
    if (saved?.refreshToken) {
      const refreshed = await refreshSessionTokens(saved.refreshToken);
      if (refreshed?.access_token) return profileForToken(refreshed.access_token);
    }
    throw error;
  }
}

export function chatUrl(theme?: 'light' | 'dark', accent?: string, background?: string, skin?: string): string {
  const url = new URL(`${SKYCHAT_URL.replace(/\/$/, '')}/`);
  url.searchParams.set('embed', 'skyprep');
  url.searchParams.set('v', CHAT_VERSION);
  if (typeof window !== 'undefined') url.searchParams.set('parent', window.location.origin);
  if (theme) url.searchParams.set('theme', theme);
  if (accent) url.searchParams.set('accent', accent);
  if (background) url.searchParams.set('background', background);
  if (skin) url.searchParams.set('skin', skin);
  return url.toString();
}
