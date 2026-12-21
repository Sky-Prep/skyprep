import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Capacitor } from '@capacitor/core';
import { Browser } from '@capacitor/browser';
import { ArrowRight, Check, Cloud, LoaderCircle, LockKeyhole, Mail, MessageCircle, UserRound } from 'lucide-react';
import { verseOfDay } from '../lib/verses';
import { getSupabase } from '../lib/supabase';
import {
  GOOGLE_AUTH_URL,
  login,
  register,
  saveSession,
  skySessionFromAccessToken,
  startGoogleOAuth,
  type SkySession,
} from '../lib/skychat';

type Mode = 'login' | 'register';

function cleanOAuthParams() {
  const url = new URL(window.location.href);
  ['code', 'state', 'error', 'error_code', 'error_description', 'sb'].forEach((key) => url.searchParams.delete(key));
  window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
}

export function AuthScreen({ onSignedIn }: { onSignedIn: (session: SkySession) => void }) {
  const [mode, setMode] = useState<Mode>('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [googleBusy, setGoogleBusy] = useState(false);
  const [error, setError] = useState('');
  const { verse } = verseOfDay();

  const handledAuthRef = useRef(false);
  useEffect(() => {
    const desktop = window.skyprepDesktop;
    const applyAuth = (payload: { token: string; refreshToken?: string; user: { id: string; name: string; email: string; buddyCode?: string; avatarUrl?: string } }) => {
      if (handledAuthRef.current) return;
      handledAuthRef.current = true;
      setGoogleBusy(false);
      const next = { token: payload.token, refreshToken: payload.refreshToken, user: payload.user };
      saveSession(next);
      onSignedIn(next);
    };
    const stopComplete = desktop?.onAuthComplete?.(applyAuth);
    const stopError = desktop?.onAuthError?.((payload) => {
      setGoogleBusy(false);
      setError(payload.error || 'Google sign-in failed.');
    });
    void desktop?.getPendingAuth?.().then((payload) => {
      if (payload?.token) applyAuth(payload);
    }).catch(() => undefined);
    return () => {
      stopComplete?.();
      stopError?.();
    };
  }, [onSignedIn]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const oauthError = params.get('error_description') || params.get('error');
    if (oauthError) {
      setError(oauthError.replace(/\+/g, ' '));
      setGoogleBusy(false);
      cleanOAuthParams();
    }
    const supabase = getSupabase();
    if (!supabase) return undefined;
    let cancelled = false;
    const finish = async (session: { access_token?: string; refresh_token?: string } | null | undefined) => {
      if (!session?.access_token) return;
      setGoogleBusy(true);
      try {
        const next = await skySessionFromAccessToken(session.access_token, session.refresh_token);
        if (cancelled) return;
        saveSession(next);
        cleanOAuthParams();
        onSignedIn(next);
      } catch (err) {
        if (cancelled) return;
        setGoogleBusy(false);
        setError(err instanceof Error ? err.message : 'Google sign-in did not complete.');
      }
    };
    const { data } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'SIGNED_IN' || event === 'INITIAL_SESSION') void finish(session);
    });
    void supabase.auth.getSession().then(({ data: current }) => {
      if (current.session) void finish(current.session);
      else if (params.has('code')) setGoogleBusy(true);
    });
    return () => {
      cancelled = true;
      data.subscription.unsubscribe();
    };
  }, [onSignedIn]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError('');
    setBusy(true);
    try {
      const session = mode === 'login'
        ? await login(email.trim(), password)
        : await register(name.trim(), email.trim(), password);
      saveSession(session);
      onSignedIn(session);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not sign in.');
    } finally {
      setBusy(false);
    }
  };

  const google = async () => {
    setError('');
    if (window.skyprepDesktop?.isDesktop && window.skyprepDesktop.googleAuth) {
      setGoogleBusy(true);
      const result = await window.skyprepDesktop.googleAuth(GOOGLE_AUTH_URL);
      if (!result?.ok) {
        setGoogleBusy(false);
        setError(result?.error || 'Could not open Google sign-in.');
      }
      return;
    }
    if (Capacitor.isNativePlatform()) {
      setGoogleBusy(true);
      const url = new URL(GOOGLE_AUTH_URL);
      url.searchParams.set('native', '1');
      void Browser.open({ url: url.toString(), presentationStyle: 'popover' }).catch(() => {
        setGoogleBusy(false);
        setError('Could not open Google sign-in. Use email and password instead.');
      });
      return;
    }
    setGoogleBusy(true);
    try {
      await startGoogleOAuth();
    } catch (err) {
      setGoogleBusy(false);
      setError(err instanceof Error ? err.message : 'Could not open Google sign-in.');
    }
  };

  return (
    <div className="onboarding skyprep-auth">
      <div className="onboard-card">
        <aside className="onboard-aside">
          <div>
            <div className="row" style={{ gap: 11 }}>
              <span className="brand-mark">
                <Cloud size={21} />
              </span>
              <span>
                <span className="brand-name" style={{ color: '#fff' }}>SkyPrep</span>
                <span className="brand-sub" style={{ color: 'rgba(255,255,255,.75)' }}>Board exam companion</span>
              </span>
            </div>
            <h2>Your study life, in one calm place.</h2>
            <p>
              One account keeps your SkyPrep profile and SkyChat study buddies together. Your progress stays
              private, and your chat is end-to-end encrypted.
            </p>
            <div className="auth-benefits">
              <span><Check size={13} /> Same account in SkyPrep and SkyChat</span>
              <span><Check size={13} /> Private study buddy codes</span>
              <span><Check size={13} /> Progress and devotion streak saved on this device</span>
            </div>
          </div>
          <div className="onboard-verse">
            “{verse.text}”
            <span>{verse.ref} · KJV</span>
          </div>
        </aside>

        <div className="onboard-main">
          <div className="onboard-brand">
            <span className="brand-mark" style={{ width: 34, height: 34, borderRadius: 11 }}>
              <Cloud size={17} />
            </span>
            <span className="brand-name">SkyPrep</span>
          </div>

          <div>
            <div className="onboard-title">
              {mode === 'login' ? 'Welcome back.' : 'Create your account.'}
            </div>
            <div className="onboard-sub">
              {mode === 'login'
                ? 'Sign in once. SkyPrep and SkyChat will use the same account.'
                : 'Use the same account for your reviewer and your study-buddy chat. New accounts are invite-only.'}
            </div>
          </div>

          <div className="auth-tabs" role="tablist" aria-label="Account action">
            <button type="button" className={mode === 'login' ? 'active' : ''} onClick={() => { setMode('login'); setError(''); }}>
              Sign in
            </button>
            <button type="button" className={mode === 'register' ? 'active' : ''} onClick={() => { setMode('register'); setError(''); }}>
              Create account
            </button>
          </div>

          <button type="button" className="google-auth-btn" onClick={() => void google()} disabled={googleBusy}>
            <span className="google-g">G</span> {googleBusy ? 'Waiting for Google…' : 'Continue with Google'}
          </button>
          <p className="tiny muted" style={{ margin: '-2px 0 0', textAlign: 'center' }}>
            Use the Google account you were invited with. New sign-ups need owner approval.
          </p>
          <div className="auth-divider"><span>or use email</span></div>

          <form className="stack stack-3" onSubmit={submit}>
            {mode === 'register' && (
              <label className="field">
                <span className="label"><UserRound size={13} /> Your name</span>
                <input
                  className="input"
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  placeholder="What should I call you?"
                  autoComplete="name"
                  required
                />
              </label>
            )}
            <label className="field">
              <span className="label"><Mail size={13} /> Email</span>
              <input
                className="input"
                type="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                placeholder="you@example.com"
                autoComplete="email"
                required
              />
            </label>
            <label className="field">
              <span className="label"><LockKeyhole size={13} /> Password</span>
              <input
                className="input"
                type="password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                placeholder="At least 8 characters"
                autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                minLength={8}
                required
              />
            </label>

            {error && <div className="auth-error">{error}</div>}

            <button type="submit" className="btn btn-primary btn-wide" disabled={busy}>
              {busy ? <LoaderCircle size={16} className="spin" /> : <ArrowRight size={16} />}
              {mode === 'login' ? 'Sign in to SkyPrep' : 'Create my account'}
            </button>
          </form>

          <p className="auth-foot">
            <MessageCircle size={13} /> Sign in once to open SkyPrep and SkyChat together.
          </p>
        </div>
      </div>
    </div>
  );
}
