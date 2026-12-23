import { useCallback, useEffect, useRef, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { App as NativeApp } from '@capacitor/app';
import { Browser } from '@capacitor/browser';
import { HashRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { Cloud } from 'lucide-react';
import { AppProvider, useApp } from './store/store';
import { SessionProvider } from './store/session';
import { ToastProvider } from './components/ui';
import { Shell } from './components/layout/Shell';
import { QuickGuide } from './components/QuickGuide';
import { DriveOnboarding } from './components/DriveOnboarding';
import { VoiceWarmup } from './components/VoiceWarmup';
import { AuthScreen } from './pages/Auth';
import { clearSession, consumeAuthReturn, fetchSession, loadSession, restoreSupabaseSession, saveSession, type SkyAccount, type SkySession } from './lib/skychat';
import { Onboarding } from './pages/Onboarding';
import { Dashboard } from './pages/Dashboard';
import { StudyHub } from './pages/StudyHub';
import { Setup } from './pages/Setup';
import { SessionPage } from './pages/Session';
import { Library, SourceReader } from './pages/Library';
import { Upload } from './pages/Upload';
import { Bank } from './pages/Bank';
import { VideoReview } from './pages/VideoReview';
import { VideoLibrary } from './pages/VideoLibrary';
import { ProgressPage } from './pages/Progress';
import { Daily } from './pages/Daily';
import { Subjects } from './pages/Subjects';
import { Settings } from './pages/Settings';
import { Assistant } from './pages/Assistant';
import { Bible } from './pages/Bible';
import { SkyChat } from './pages/SkyChat';
import { DriveConnect } from './pages/DriveConnect';

function Splash() {
  return (
    <div className="splash">
      <div className="splash-inner">
        <div className="splash-logo">
          <Cloud size={36} strokeWidth={2.2} />
        </div>
        <div className="center">
          <div className="splash-name">SkyPrep</div>
          <div className="splash-sub">Board exam companion</div>
        </div>
        <div className="splash-bar">
          <span />
        </div>
      </div>
    </div>
  );
}

function Root({ account }: { account: SkyAccount }) {
  const { state, dispatch, ready } = useApp();
  const location = useLocation();
  const [showSplash, setShowSplash] = useState(true);

  useEffect(() => {
    if (!ready) return;
    const timer = setTimeout(() => setShowSplash(false), 260);
    return () => clearTimeout(timer);
  }, [ready]);

  useEffect(() => {
    if (ready && account.name && (!state.profile.name || state.profile.name === 'Friend')) {
      dispatch({ type: 'profile', patch: { name: account.name } });
    }
  }, [ready, account.name, state.profile.name, dispatch]);

  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const apply = () => {
      const setting = state.settings.theme ?? 'light';
      const theme = setting === 'system'
        ? (media.matches ? 'dark' : 'light')
        : setting === 'black'
          ? 'dark'
          : setting === 'gray' || setting === 'love'
            ? 'light'
            : setting;
      document.documentElement.dataset.theme = theme;
      document.documentElement.dataset.skin = setting === 'black' || setting === 'gray' || setting === 'love' ? setting : 'sky';
      document.documentElement.dataset.appTheme = setting;
      document.documentElement.style.colorScheme = theme;
    };
    apply();
    media.addEventListener('change', apply);
    return () => media.removeEventListener('change', apply);
  }, [state.settings.theme]);

  useEffect(() => {
    document.documentElement.dataset.background = state.settings.background ?? 'clouds';
  }, [state.settings.background]);

  if (!ready || showSplash) return <Splash />;
  if (!state.profile.onboarded) return <Onboarding />;

  return (
    <Shell>
      <Routes>
        <Route path="/" element={<Dashboard />} />
        <Route path="/study" element={<StudyHub />} />
        <Route path="/practice" element={<Setup mode="review" />} />
        <Route path="/flashcards" element={<Setup mode="flashcard" />} />
        <Route path="/exam" element={<Setup mode="exam" />} />
        <Route path="/session" element={<SessionPage />} />
        <Route path="/library" element={<Library />} />
        <Route path="/library/:id" element={<SourceReader />} />
        <Route path="/upload" element={<Upload />} />
        <Route path="/bank" element={<Bank />} />
        <Route path="/video" element={<VideoReview />} />
        <Route path="/videos" element={<VideoLibrary />} />
        <Route path="/progress" element={<ProgressPage />} />
        <Route path="/daily" element={<Daily />} />
        <Route path="/assistant" element={<Assistant />} />
        <Route path="/bible" element={<Bible />} />
        <Route path="/skychat" element={null} />
        <Route path="/subjects" element={<Subjects />} />
        <Route path="/settings" element={<Settings />} />
        <Route path="/drive-connect" element={<DriveConnect />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
      <SkyChat active={location.pathname === '/skychat'} />
      <QuickGuide />
    </Shell>
  );
}

export default function App() {
  const [session, setSession] = useState<SkySession | null>(() => {
    const returned = consumeAuthReturn();
    if (returned) {
      saveSession(returned);
      return returned;
    }
    const saved = loadSession();
    if (saved?.offline) {
      clearSession();
      return null;
    }
    return saved;
  });
  const [checking, setChecking] = useState(true);
  const restoredRef = useRef(Boolean(session));

  useEffect(() => {
    if (session || restoredRef.current) return;
    restoredRef.current = true;
    let live = true;
    restoreSupabaseSession()
      .then((restored) => {
        if (!live || !restored) return;
        saveSession(restored);
        setSession(restored);
      })
      .catch(() => undefined)
      .finally(() => {
        if (live) setChecking(false);
      });
    return () => {
      live = false;
    };
  }, [session]);

  useEffect(() => {
    if (!session?.token) {
      setChecking(false);
      return;
    }
    let live = true;
    setChecking(true);
    fetchSession(session)
      .then((next) => {
        if (!live) return;
        saveSession(next);
        setSession(next);
      })
      .catch((error: Error & { status?: number }) => {
        if (!live) return;
        if (error.status === 401) {
          clearSession();
          setSession(null);
        }
      })
      .finally(() => {
        if (live) setChecking(false);
      });
    return () => {
      live = false;
    };
  }, [session?.token]);

  const signedIn = useCallback((next: SkySession) => {
    setSession(next);
    setChecking(false);
  }, []);

  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    let listener: { remove: () => void } | undefined;
    const handleUrl = (raw: string) => {
      if (raw.startsWith('skyprep://drive-connected')) {
        void Browser.close().catch(() => {});
        window.dispatchEvent(new Event('skyprep:drive-connected'));
        return;
      }
      if (!raw.startsWith('skyprep://auth')) return;
      try {
        const url = new URL(raw);
        const token = url.searchParams.get('token');
        const rawUser = url.searchParams.get('user');
        const refreshToken = url.searchParams.get('refresh') || undefined;
        if (!token || !rawUser) return;
        const next = { token, refreshToken, user: JSON.parse(rawUser) as SkyAccount };
        saveSession(next);
        signedIn(next);
        void Browser.close().catch(() => {});
      } catch {
        // Ignore malformed auth links.
      }
    };
    void NativeApp.getLaunchUrl().then((result) => {
      if (result?.url) handleUrl(result.url);
    });
    void NativeApp.addListener('appUrlOpen', ({ url }) => handleUrl(url)).then((handle) => {
      listener = handle;
    });
    return () => {
      listener?.remove();
    };
  }, [signedIn]);

  if (checking) return <><VoiceWarmup /><Splash /></>;
  if (!session) return <><VoiceWarmup /><AuthScreen onSignedIn={signedIn} /></>;

  return (
    <AppProvider key={session.user.id} accountId={session.user.id}>
      <ToastProvider>
        <SessionProvider key={session.user.id}>
          <VoiceWarmup />
          <DriveOnboarding />
          <HashRouter>
            <Root account={session.user} />
          </HashRouter>
        </SessionProvider>
      </ToastProvider>
    </AppProvider>
  );
}
