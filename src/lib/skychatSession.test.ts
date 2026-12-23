import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('./supabase', () => ({
  getSupabase: () => ({
    auth: {
      getSession: async () => ({
        data: {
          session: {
            access_token: 'fresh-token',
            refresh_token: 'fresh-refresh',
            user: { id: 'user-1' },
          },
        },
      }),
    },
  }),
  tokenClient: () => ({
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({
            data: { id: 'user-1', name: 'Sky', buddy_code: 'SKY1', avatar_url: '' },
            error: null,
          }),
        }),
      }),
    }),
  }),
  tokenUserId: () => 'user-1',
  decodeJwt: () => ({ email: 'sky@example.com' }),
  refreshSessionTokens: async () => null,
  signOutSupabase: async () => undefined,
}));

import { fetchSession, loadSession } from './skychat';

afterEach(() => {
  vi.unstubAllGlobals();
});

function memoryStorage() {
  const data = new Map<string, string>();
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => { data.set(key, value); },
    removeItem: (key: string) => { data.delete(key); },
    clear: () => data.clear(),
    key: () => null,
    length: 0,
  };
}

describe('SkyPrep session refresh', () => {
  it('stores the refreshed access and refresh tokens', async () => {
    vi.stubGlobal('localStorage', memoryStorage());
    vi.stubGlobal('sessionStorage', memoryStorage());

    const next = await fetchSession({
      token: 'expired-token',
      refreshToken: 'expired-refresh',
      user: { id: 'user-1', name: 'Sky', email: 'sky@example.com' },
    });

    expect(next.token).toBe('fresh-token');
    expect(next.refreshToken).toBe('fresh-refresh');
    expect(loadSession()?.token).toBe('fresh-token');
  });
});
