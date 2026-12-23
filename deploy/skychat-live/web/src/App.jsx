import { session, storage } from './storage.js';
import { useEffect, useState } from 'react';
import { Cloud, LoaderCircle } from 'lucide-react';
import { api, getRefreshToken, getToken, setRefreshToken, setToken } from './api.js';
import { Auth } from './components/Auth.jsx';
import { ChatApp } from './components/ChatApp.jsx';
import { preparePhotoPair } from './components/ChatBackground.jsx';
import { applyAppTheme, readAppTheme } from './themes.js';

const USER_CACHE = 'skychat.cache.user';
const MEDIA_MIGRATION = 'skychat.media.migrated.v1';

function readSkyPrepSession() {
  try {
    const raw = storage.getItem('skyprep.skychat.session');
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed?.offline || !parsed?.token || !parsed?.user?.id) return null;
    return { token: String(parsed.token), user: parsed.user };
  } catch {
    return null;
  }
}

function readCachedUser(token) {
  try {
    const cached = JSON.parse(storage.getItem(USER_CACHE) || 'null');
    return cached?.token === token ? cached.user : null;
  } catch {
    return null;
  }
}

function writeCachedUser(token, user) {
  try {
    if (token && user) storage.setItem(USER_CACHE, JSON.stringify({ token, user }));
    else storage.removeItem(USER_CACHE);
  } catch {
    // The cached profile is optional.
  }
}

const EMBEDDED = typeof window !== 'undefined' && window.parent !== window;
const AUTH_PARAMS = typeof window !== 'undefined'
  ? new URLSearchParams(window.location.search)
  : new URLSearchParams();
const AUTH_HANDOFF = AUTH_PARAMS.get('connect') === 'skyprep';
const AUTH_CALLBACK = AUTH_PARAMS.has('code')
  || AUTH_PARAMS.has('error')
  || AUTH_PARAMS.has('error_description')
  || (typeof window !== 'undefined' && window.location.hash.includes('access_token='));
const SKYPREP_SESSION = typeof window !== 'undefined' ? readSkyPrepSession() : null;

function applyTheme(theme, accent, background, embedded = false, skin = '') {
  const saved = readAppTheme();
  if (!embedded && saved !== 'system') {
    applyAppTheme(saved);
  } else {
    const next = theme === 'dark' ? 'dark' : 'light';
    document.documentElement.dataset.theme = next;
    document.documentElement.dataset.skin = skin || 'sky';
    document.documentElement.style.colorScheme = next;
  }
  document.documentElement.dataset.accent = accent || 'sky';
  document.documentElement.dataset.background = background || 'clouds';
}

function safeReturnUrl(value) {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (!['http:', 'https:'].includes(url.protocol)) return null;
    const paired = window.location.hostname.startsWith('work-2-')
      && url.hostname === window.location.hostname.replace(/^work-2-/, 'work-1-');
    const local = ['localhost', '127.0.0.1'].includes(url.hostname);
    return paired || local || url.origin === window.location.origin ? url : null;
  } catch {
    return null;
  }
}

export function App() {
  const parentSession = AUTH_HANDOFF || AUTH_CALLBACK ? null : SKYPREP_SESSION;
  const initialToken = AUTH_HANDOFF || AUTH_CALLBACK ? '' : getToken() || parentSession?.token || '';
  const initialUser = initialToken
    ? readCachedUser(initialToken) || (parentSession?.token === initialToken ? parentSession.user : null)
    : null;
  const [token, setLocalToken] = useState(initialToken);
  const [user, setUser] = useState(initialUser);
  const [loading, setLoading] = useState((Boolean(initialToken) && !initialUser) || (EMBEDDED && !initialToken));
  const [handoff, setHandoff] = useState('');
  const [openerOrigin] = useState(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('opener')) return params.get('opener');
    const saved = session.getItem('skychat.opener');
    if (saved) return saved;
    try {
      return new URL(document.referrer).origin;
    } catch {
      return '';
    }
  });

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const embedded = params.get('embed') === 'skyprep' || EMBEDDED;
    document.documentElement.dataset.embed = embedded ? '1' : '0';
    const initialTheme = params.get('theme') || (window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
    const initialSkin = params.get('skin') || '';
    applyTheme(initialTheme, params.get('accent'), params.get('background'), embedded, initialSkin);
    let parentOrigin = params.get('parent') || '';
    if (!parentOrigin) {
      try {
        parentOrigin = new URL(document.referrer).origin;
      } catch {
        parentOrigin = '';
      }
    }
    let readyTimer = 0;
    let readyTimeout = 0;
    const stopReady = () => {
      if (readyTimer) window.clearInterval(readyTimer);
      if (readyTimeout) window.clearTimeout(readyTimeout);
      readyTimer = 0;
      readyTimeout = 0;
    };
    const parentTarget = /^https?:/i.test(parentOrigin) ? parentOrigin : '*';
    const acceptParentToken = async (nextToken, nextUser = null, nextRefreshToken = '') => {
      if (!nextToken) return;
      setToken(nextToken);
      setLocalToken(nextToken);
      if (nextRefreshToken) setRefreshToken(nextRefreshToken);
      const cached = nextUser || readCachedUser(nextToken);
      if (cached) {
        setUser(cached);
        setLoading(false);
      } else {
        setLoading(true);
      }
      try {
        const result = await api('/api/me', { token: nextToken });
        setUser(result.user);
        writeCachedUser(nextToken, result.user);
      } catch (error) {
        if (error?.status === 401) {
          setToken('');
          setLocalToken('');
          setUser(null);
          writeCachedUser('', null);
        } else if (!cached) {
          setUser(null);
        }
      } finally {
        setLoading(false);
      }
    };
    const onMessage = (event) => {
      // Desktop builds load the app from file://, where the parent origin is
      // reported as "null" or "file://" even though event.source is the parent.
      const fromParent = event.source === window.parent
        || !parentOrigin
        || event.origin === parentOrigin;
      const fromChat = event.origin === window.location.origin;
      if (!fromParent && !fromChat) return;
      const data = event.data;
      if (data?.type === 'skychat:theme') {
        applyTheme(data.theme, data.accent, data.background, embedded, data.skin);
        return;
      }
      if (data?.type === 'skychat:auth' && data.token && data.user) {
        stopReady();
        setToken(String(data.token));
        if (data.refreshToken) setRefreshToken(String(data.refreshToken));
        setLocalToken(String(data.token));
        setUser(data.user);
        writeCachedUser(String(data.token), data.user);
        setLoading(false);
        return;
      }
      if (data?.type === 'skychat:token' && data.token) {
        stopReady();
        window.parent.postMessage({ type: 'skychat:auth-ok' }, parentTarget);
        void acceptParentToken(
          String(data.token),
          data.user || null,
          data.refreshToken ? String(data.refreshToken) : ''
        );
      }
    };
    window.addEventListener('message', onMessage);
    if (window.parent !== window) {
      const announce = () => window.parent.postMessage({ type: 'skychat:ready' }, parentTarget);
      announce();
      readyTimer = window.setInterval(announce, 600);
      readyTimeout = window.setTimeout(stopReady, 15000);
    }
    return () => {
      stopReady();
      window.removeEventListener('message', onMessage);
    };
  }, []);

  useEffect(() => {
    if (!EMBEDDED) return undefined;
    const timer = window.setTimeout(() => setLoading(false), 1400);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (!user || !token) return;
    const params = new URLSearchParams(window.location.search);
    const connect = params.get('connect') === 'skyprep' || session.getItem('skychat.connect') === 'skyprep';
    if (!connect) return;
    const native = params.get('native') === '1' || session.getItem('skychat.native') === '1';
    if (native) {
      session.removeItem('skychat.connect');
      session.removeItem('skychat.native');
      session.removeItem('skychat.opener');
      const refresh = getRefreshToken();
      const query = `token=${encodeURIComponent(token)}&refresh=${encodeURIComponent(refresh)}&user=${encodeURIComponent(JSON.stringify(user))}`;
      const intent = `intent://auth?${query}#Intent;scheme=skyprep;package=com.skyprep.app;end`;
      setHandoff(intent);
      window.setTimeout(() => {
        window.location.href = intent;
      }, 400);
      return;
    }
    if (window.opener) {
      const target = openerOrigin || window.location.origin;
      window.opener.postMessage({ type: 'skychat:auth', token, refreshToken: getRefreshToken(), user }, target);
      session.removeItem('skychat.connect');
      session.removeItem('skychat.native');
      session.removeItem('skychat.opener');
      window.setTimeout(() => window.close(), 200);
      return;
    }
    const returnTo = safeReturnUrl(params.get('return') || session.getItem('skychat.return'));
    if (!returnTo) return;
    session.removeItem('skychat.connect');
    session.removeItem('skychat.return');
    returnTo.searchParams.set('skyprep_token', token);
    const refresh = getRefreshToken();
    if (refresh) returnTo.searchParams.set('skyprep_refresh', refresh);
    returnTo.searchParams.set('skyprep_user', JSON.stringify(user));
    const target = returnTo.toString();
    setHandoff(target);
    window.setTimeout(() => {
      window.location.href = target;
    }, 500);
  }, [user, token, openerOrigin]);

  useEffect(() => {
    if (!token) return undefined;
    const migrationKey = `${MEDIA_MIGRATION}:${readCachedUser(token)?.id || token.slice(-16)}`;
    if (storage.getItem(migrationKey) === '1') return undefined;
    let cancelled = false;
    (async () => {
      try {
        const result = await api('/api/me?media=full');
        const current = result.user;
        if (!current || cancelled) return;
        const patch = {};
        if (String(current.avatarUrl || '').startsWith('data:image/')
          && (!current.avatarThumb || String(current.avatarUrl).length > 120_000)) {
          const pair = await preparePhotoPair(current.avatarUrl, {
            max: 512, thumbMax: 96, quality: 0.8, thumbQuality: 0.7,
          });
          patch.avatarUrl = pair.url;
          patch.avatarThumb = pair.thumb;
        }
        if (String(current.coverUrl || '').startsWith('data:image/')
          && (!current.coverThumb || String(current.coverUrl).length > 300_000)) {
          const pair = await preparePhotoPair(current.coverUrl, {
            max: 1200, thumbMax: 640, quality: 0.78, thumbQuality: 0.7,
          });
          patch.coverUrl = pair.url;
          patch.coverThumb = pair.thumb;
        }
        if (!cancelled && Object.keys(patch).length) {
          const saved = await api('/api/me', { method: 'PATCH', body: patch });
          if (!cancelled && saved?.user) setUser(saved.user);
        }
        if (!cancelled) storage.setItem(migrationKey, '1');
      } catch {
        // Media migration is best-effort; the app still works with initials.
      }
    })();
    return () => { cancelled = true; };
  }, [token]);

  useEffect(() => {
    if (!token) {
      if (!EMBEDDED) setLoading(false);
      return;
    }
    let cancelled = false;
    const cached = readCachedUser(token);
    if (cached) {
      setUser(cached);
      setLoading(false);
    }
    api('/api/me')
      .then((result) => {
        if (cancelled) return;
        setUser(result.user);
        writeCachedUser(token, result.user);
      })
      .catch((error) => {
        if (cancelled) return;
        if (error?.status === 401) {
          setToken('');
          setLocalToken('');
          setUser(null);
          writeCachedUser('', null);
        } else if (!cached) {
          setUser(null);
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [token]);

  const signedIn = (nextUser, nextToken) => {
    setLocalToken(nextToken);
    setUser(nextUser);
    writeCachedUser(nextToken, nextUser);
  };

  if (loading) {
    return (
      <div className="splash">
        <span className="splash-mark"><Cloud size={42} /></span>
        <div className="brand-name">SkyChat</div>
        <LoaderCircle size={19} className="spin muted-icon" />
      </div>
    );
  }
  if (!user) return <Auth onSignedIn={signedIn} />;
  if (handoff) {
    return (
      <div className="splash">
        <span className="splash-mark"><Cloud size={42} /></span>
        <div className="brand-name">Signed in</div>
        <p className="muted">Returning to SkyPrep…</p>
        <a className="btn btn-primary" href={handoff}>Return to SkyPrep</a>
      </div>
    );
  }
  return <ChatApp token={token} user={user} onUserChange={setUser} />;
}
