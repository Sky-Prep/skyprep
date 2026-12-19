import { useEffect, useRef, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { Link, useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  Bot,
  BookOpen,
  Check,
  Cloud,
  Compass,
  Download,
  Globe,
  Heart,
  Info,
  LogOut,
  MessageCircle,
  Mic,
  Minus,
  Monitor,
  Moon,
  Palette,
  Play,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldCheck,
  Smartphone,
  Star,
  Sun,
  Trash2,
  Upload,
  User,
  Volume2,
  Waves,
  Zap,
} from 'lucide-react';
import { useApp, migrateState } from '../store/store';
import { clearSession, loadSession } from '../lib/skychat';
import { downloadJson, plural, todayKey } from '../lib/utils';
import {
  AI_PROVIDERS,
  isAiConfigured,
  listAiModels,
  mergeGeminiModels,
  providerInfo,
  providerModels,
  testAiConnection,
} from '../lib/ai';
import { setLocalAiProgressListener } from '../lib/localAi';
import { SUPABASE_READY } from '../lib/supabase';
import { migrateFilesToR2 } from '../lib/studySync';
import {
  BUILTIN_VOICES,
  DEFAULT_CLONE_URL,
  EDGE_VOICES,
  edgeBaseUrl,
  loadTtsSettings,
  listTtsVoices,
  saveTtsSettings,
  testTts,
  ttsConfigured,
  type TtsSettings,
  type TtsVoice,
} from '../lib/tts';
import type { Accent, AiProvider, AppState, BackgroundTheme, Theme } from '../types';
import { Modal, SectionHead, Toggle, useToast } from '../components/ui';

const THEMES: { value: Theme; label: string; icon: typeof Sun; hint: string }[] = [
  { value: 'light', label: 'Light', icon: Sun, hint: 'Bright sky' },
  { value: 'dark', label: 'Dark', icon: Moon, hint: 'Night study' },
  { value: 'black', label: 'Black', icon: Moon, hint: 'Deep black' },
  { value: 'gray', label: 'Soft gray', icon: Cloud, hint: 'Quiet graphite' },
  { value: 'love', label: 'Love', icon: Heart, hint: 'Rose and blush' },
  { value: 'system', label: 'System', icon: Monitor, hint: 'Match device' },
];

const ACCENTS: { value: Accent; label: string; swatch: string }[] = [
  { value: 'sky', label: 'Classic sky', swatch: 'linear-gradient(135deg,#7dd3fc,#0284c7)' },
  { value: 'azure', label: 'Deep azure', swatch: 'linear-gradient(135deg,#38bdf8,#075985)' },
  { value: 'dawn', label: 'Soft dawn', swatch: 'linear-gradient(135deg,#bae6fd,#0ea5e9)' },
  { value: 'mint', label: 'Mint breeze', swatch: 'linear-gradient(135deg,#5eead4,#0d9488)' },
  { value: 'rose', label: 'Rose quartz', swatch: 'linear-gradient(135deg,#fecdd3,#be123c)' },
  { value: 'violet', label: 'Violet haze', swatch: 'linear-gradient(135deg,#ddd6fe,#6d28d9)' },
  { value: 'sunset', label: 'Sunset coral', swatch: 'linear-gradient(135deg,#fed7aa,#ea580c)' },
  { value: 'neon', label: 'Neon pulse', swatch: 'linear-gradient(135deg,#22d3ee,#d946ef 55%,#7c3aed)' },
];

const BACKGROUNDS: { value: BackgroundTheme; label: string; hint: string; icon: typeof Sun }[] = [
  { value: 'clouds', label: 'Soft clouds', hint: 'Drifting sky', icon: Cloud },
  { value: 'aurora', label: 'Aurora', hint: 'Living colour', icon: Waves },
  { value: 'neon', label: 'Neon grid', hint: 'Electric glow', icon: Zap },
  { value: 'stars', label: 'Starlight', hint: 'Quiet night', icon: Star },
  { value: 'minimal', label: 'Clean', hint: 'No motion', icon: Minus },
];

export function Settings() {
  const { state, dispatch, syncStatus, pendingSync, syncNow } = useApp();
  const toast = useToast();
  const navigate = useNavigate();
  const session = loadSession();
  const account = session?.user;
  const [syncingNow, setSyncingNow] = useState(false);
  const [releaseInfo, setReleaseInfo] = useState<{
    apk?: string;
    desktopVersion?: string;
    desktopWin64?: string;
    desktopWin32?: string;
  }>({});
  const nativeApp = Capacitor.isNativePlatform();
  const importInput = useRef<HTMLInputElement>(null);
  const [name, setName] = useState(state.profile.name);
  const [examName, setExamName] = useState(state.profile.examName);
  const [examDate, setExamDate] = useState(state.profile.examDate ?? '');
  const [dailyGoal, setDailyGoal] = useState(state.profile.dailyGoal);
  const [goalDraft, setGoalDraft] = useState(() => (
    [10, 20, 30, 50].includes(state.profile.dailyGoal) ? '' : String(state.profile.dailyGoal ?? '')
  ));
  const [passingScore, setPassingScore] = useState(state.profile.passingScore);
  const [confirm, setConfirm] = useState<'progress' | 'all' | null>(null);
  const [importError, setImportError] = useState('');
  const [r2Migration, setR2Migration] = useState<{
    busy: boolean;
    result?: { migrated: number; skipped: number; failed: number };
    error?: string;
  }>({ busy: false });
  const [testingAi, setTestingAi] = useState(false);
  const [refreshingModels, setRefreshingModels] = useState(false);
  const [customModelMode, setCustomModelMode] = useState(false);
  const [aiTest, setAiTest] = useState<{ tone: 'good' | 'bad'; message: string } | null>(null);
  const [tts, setTts] = useState<TtsSettings>(() => loadTtsSettings());
  const [ttsVoices, setTtsVoices] = useState<TtsVoice[]>([]);
  const [loadingTtsVoices, setLoadingTtsVoices] = useState(false);
  const [testingTts, setTestingTts] = useState(false);
  const [ttsTest, setTtsTest] = useState<{ tone: 'good' | 'bad'; message: string } | null>(null);
  const [ttsProgress, setTtsProgress] = useState('');

  useEffect(() => {
    let live = true;
    fetch('./release.json', { cache: 'no-store' })
      .then((response) => (response.ok ? response.json() : null))
      .then((data) => { if (live && data) setReleaseInfo(data); })
      .catch(() => {});
    return () => { live = false; };
  }, []);

  const desktopDownload = (file?: string) => (
    file && releaseInfo.desktopVersion
      ? `https://github.com/Sky-Prep/skyprep/releases/download/v${releaseInfo.desktopVersion}/${file}`
      : './downloads/'
  );

  const updateTts = (patch: Partial<TtsSettings>) => {
    const next = { ...tts, ...patch };
    setTts(next);
    saveTtsSettings(next);
    setTtsTest(null);
    setTtsProgress('');
  };

  const refreshTtsVoices = async () => {
    if (tts.engine === 'device') {
      setTtsTest({ tone: 'bad', message: 'Device voices are installed by the operating system. Choose a studio voice to load voices here.' });
      return;
    }
    if (!ttsConfigured(tts)) {
      setTtsTest({ tone: 'bad', message: 'Add the clone server URL and voice first.' });
      return;
    }
    setLoadingTtsVoices(true);
    setTtsTest(null);
    try {
      const voices = await listTtsVoices(tts);
      setTtsVoices(voices);
      if (!voices.length) {
        setTtsTest({ tone: 'bad', message: 'No voices were returned.' });
        return;
      }
      const selected =
        tts.engine === 'edge' ? tts.edgeVoice : tts.engine === 'builtin' ? tts.builtinVoice : tts.cloneVoice;
      if (!voices.some((voice) => voice.id === selected)) {
        updateTts(
          tts.engine === 'edge'
            ? { edgeVoice: voices[0].id }
            : tts.engine === 'builtin'
              ? { builtinVoice: voices[0].id }
              : { cloneVoice: voices[0].id }
        );
      }
      setTtsTest({ tone: 'good', message: `Found ${voices.length} voice${voices.length === 1 ? '' : 's'}.` });
    } catch (err) {
      setTtsTest({ tone: 'bad', message: err instanceof Error ? err.message : 'Could not load voices.' });
    } finally {
      setLoadingTtsVoices(false);
    }
  };

  const testStudioVoice = async () => {
    if (tts.engine === 'device') {
      setTtsTest({ tone: 'bad', message: 'Device voices are selected. Choose the built-in studio voice to test it.' });
      return;
    }
    if (!ttsConfigured(tts)) {
      setTtsTest({ tone: 'bad', message: 'Add the clone server URL and voice first.' });
      return;
    }
    setTestingTts(true);
    setTtsTest(null);
    setTtsProgress('');
    try {
      const message = await testTts(tts, setTtsProgress);
      setTtsTest({ tone: 'good', message });
    } catch (err) {
      setTtsTest({ tone: 'bad', message: err instanceof Error ? err.message : 'The studio voice could not be generated.' });
    } finally {
      setTestingTts(false);
      setTtsProgress('');
    }
  };

  const aiConfig = {
    provider: state.settings.aiProvider,
    apiKey: state.settings.aiApiKey,
    model: state.settings.aiModel,
    baseUrl: state.settings.aiBaseUrl,
  };
  const aiReady = state.settings.aiConnected && isAiConfigured(aiConfig);
  const provider = providerInfo(state.settings.aiProvider);
  const providerLabel = provider?.label ?? 'AI';
  const isWebllm = state.settings.aiProvider === 'webllm';
  const isLocalProvider = Boolean(provider?.local) || state.settings.aiProvider === 'custom';
  const availableModels = state.settings.aiModels?.length
    ? state.settings.aiModels
    : providerModels(state.settings.aiProvider);
  const showCustomModel =
    customModelMode ||
    availableModels.length === 0 ||
    (!!state.settings.aiModel && !availableModels.includes(state.settings.aiModel));

  const changeProvider = (next: AiProvider) => {
    const info = providerInfo(next);
    const models = providerModels(next);
    dispatch({
      type: 'settings',
      patch: {
        aiProvider: next,
        aiApiKey: '',
        aiBaseUrl: info?.defaultBaseUrl ?? '',
        aiModel: info?.defaultModel || models[0] || '',
        aiModels: models,
        aiConnected: next === 'skyprep' ? SUPABASE_READY : false,
      },
    });
    setCustomModelMode(false);
    setAiTest(null);
  };

  const refreshModels = async () => {
    if (!isAiConfigured(aiConfig)) {
      setAiTest({
        tone: 'bad',
        message: provider?.local
          ? 'Start the local AI server first, then try again.'
          : provider?.requiresKey
            ? 'Add the API key for this provider first, then try again.'
            : 'Add the server URL for this provider first, then try again.',
      });
      return;
    }
    setRefreshingModels(true);
    setAiTest(null);
    try {
      const discovered = await listAiModels(aiConfig);
      if (!discovered.length) throw new Error('No chat models were returned by this provider.');
      const merged = mergeGeminiModels(providerModels(state.settings.aiProvider), discovered);
      const preferred = state.settings.aiProvider === 'skyprep' ? discovered : merged;
      const selected = preferred.includes(state.settings.aiModel)
        ? state.settings.aiModel
        : preferred[0];
      setCustomModelMode(false);
      dispatch({
        type: 'settings',
        patch: { aiModels: merged, aiModel: selected, aiConnected: true },
      });
      setAiTest({
        tone: 'good',
        message: `Found ${discovered.length} model${discovered.length === 1 ? '' : 's'} available from ${providerLabel}.`,
      });
    } catch (err) {
      setAiTest({ tone: 'bad', message: err instanceof Error ? err.message : 'Could not load models.' });
    } finally {
      setRefreshingModels(false);
    }
  };

  useEffect(() => {
    if (state.settings.aiProvider !== 'skyprep' || !state.settings.aiConnected) return;
    void refreshModels();
    // Refresh once when Settings opens; model availability changes over time.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const saveProfile = () => {
    dispatch({
      type: 'profile',
      patch: {
        name: name.trim() || 'Friend',
        examName: examName.trim() || 'My board exam',
        examDate: examDate || null,
        dailyGoal: Number.isFinite(dailyGoal) ? Math.max(1, Math.round(dailyGoal)) : 1,
        passingScore: Math.min(100, Math.max(1, Math.round(passingScore))),
      },
    });
    toast({ title: 'Profile saved', message: 'Your countdown and goals are updated.', tone: 'good' });
  };

  const syncNowHandler = async () => {
    setSyncingNow(true);
    const result = await syncNow();
    setSyncingNow(false);
    if (result.status === 'synced') {
      toast({ title: 'Progress synced', message: 'Your saved results are now on your SkyChat account.', tone: 'good' });
    } else if (result.status === 'offline') {
      toast({ title: 'Still offline', message: 'Results are safe on this device and will sync when you reconnect.' });
    } else if (result.status === 'signed-out') {
      toast({ title: 'Sign in to sync', message: 'Your local progress stays here until you sign in.', tone: 'bad' });
    } else {
      toast({ title: 'Sync paused', message: 'We could not reach SkyChat. We will retry automatically.', tone: 'bad' });
    }
  };

  const exportBackup = () => {
    downloadJson(`skyprep-backup-${todayKey()}.json`, state);
    toast({ title: 'Backup downloaded', message: 'Keep it somewhere safe.', tone: 'good' });
  };

  const importBackup = async (file: File) => {
    setImportError('');
    try {
      const raw = await file.text();
      const parsed = JSON.parse(raw) as AppState;
      if (!parsed || !Array.isArray(parsed.subjects) || !Array.isArray(parsed.questions)) {
        throw new Error('This does not look like a SkyPrep backup.');
      }
      const next = migrateState(parsed);
      next.profile = { ...next.profile, onboarded: true };
      dispatch({ type: 'import', state: next });
      toast({ title: 'Backup restored', message: `${plural(next.questions.length, 'question')} loaded.`, tone: 'good' });
      navigate('/');
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'That file could not be imported.');
    }
  };

  const storageKb = Math.round(JSON.stringify(state).length / 1024);

  const testAi = async () => {
    if (!isAiConfigured(aiConfig)) {
      setAiTest({
        tone: 'bad',
        message: provider?.local
          ? 'Start the local AI server first, then try again.'
          : provider?.requiresKey
            ? 'Add the API key for this provider first, then try again.'
            : 'Add the server URL for this provider first, then try again.',
      });
      return;
    }
    setTestingAi(true);
    setAiTest(null);
    if (aiConfig.provider === 'webllm') {
      setLocalAiProgressListener((message) => setAiTest({ tone: 'good', message }));
    }
    try {
      const reply = await testAiConnection(aiConfig);
      dispatch({ type: 'settings', patch: { aiConnected: true } });
      setAiTest({ tone: 'good', message: `Connected — ${providerLabel} replied: ${reply.slice(0, 80)}` });
      toast({ title: 'AI connected', message: 'Your provider works. AI features are ready.', tone: 'good' });
    } catch (err) {
      dispatch({ type: 'settings', patch: { aiConnected: false } });
      setAiTest({
        tone: 'bad',
        message: err instanceof Error ? err.message : 'Could not reach the AI provider.',
      });
    } finally {
      setLocalAiProgressListener(null);
      setTestingAi(false);
    }
  };

  return (
    <div className="page">
      <div className="page-head">
        <div className="titles">
          <div className="eyebrow">Settings</div>
          <h1 className="page-title">Make SkyPrep yours</h1>
          <p className="page-sub">Your name, your exam, your colours — and your data, which stays on this device.</p>
        </div>
      </div>

      <div className="grid grid-2" style={{ alignItems: 'start' }}>
        <div className="stack stack-4">
          <div className="card card-pad stack stack-4">
          <SectionHead title="Profile" action={<User size={17} style={{ color: 'var(--accent)' }} />} />
          <div className="field">
            <label className="label" htmlFor="set-name">Your name</label>
            <input id="set-name" className="input" value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <div className="field">
            <label className="label" htmlFor="set-exam">Exam</label>
            <input id="set-exam" className="input" value={examName} onChange={(e) => setExamName(e.target.value)} />
          </div>
          <div className="input-row">
            <div className="field">
              <label className="label" htmlFor="set-date">Exam date</label>
              <input id="set-date" type="date" className="input" value={examDate} onChange={(e) => setExamDate(e.target.value)} />
            </div>
            <div className="field">
              <label className="label" htmlFor="set-pass">Passing score (%)</label>
              <input
                id="set-pass"
                type="number"
                min={1}
                max={100}
                className="input"
                value={passingScore}
                onChange={(e) => setPassingScore(Number(e.target.value))}
              />
            </div>
          </div>
          <div className="field">
            <label className="label" htmlFor="set-goal">Daily question goal</label>
            <div className="row row-wrap gap-8">
              {[10, 20, 30, 50].map((g) => (
                <button
                  type="button"
                  key={g}
                  className={`chip ${dailyGoal === g ? 'active' : ''}`}
                  onClick={() => {
                    setDailyGoal(g);
                    setGoalDraft('');
                  }}
                >
                  {g}
                </button>
              ))}
              <input
                id="set-goal"
                type="number"
                min={1}
                step={1}
                className="input input-sm"
                style={{ width: 96 }}
                placeholder="Custom"
                value={goalDraft}
                onChange={(e) => {
                  const raw = e.target.value;
                  setGoalDraft(raw);
                  const next = Number(raw);
                  setDailyGoal(raw === '' || !Number.isFinite(next) ? 0 : next);
                }}
                onBlur={() => {
                  const parsed = Math.round(Number(goalDraft));
                  const next = Number.isFinite(parsed) ? Math.max(1, parsed) : Math.max(1, Math.round(dailyGoal) || 1);
                  setDailyGoal(next);
                  setGoalDraft([10, 20, 30, 50].includes(next) ? '' : String(next));
                }}
              />
            </div>
          </div>
          <button type="button" className="btn btn-primary" style={{ alignSelf: 'flex-start' }} onClick={saveProfile}>
            <Save /> Save profile
          </button>
          </div>
          <div className="card card-pad stack stack-2">
            <SectionHead title="SkyChat account" action={<MessageCircle size={17} style={{ color: 'var(--accent)' }} />} />
            <p className="small muted" style={{ margin: 0 }}>
              {session?.offline ? (
                <>Offline mode. Your progress is saved here. Sign out and sign in when you are online to sync it.</>
              ) : (
                <>Signed in as <strong>{account?.email || 'your SkyChat account'}</strong>. SkyPrep and SkyChat share this account. Use Sign out to switch to another account.</>
              )}
            </p>
            {account?.buddyCode && (
              <div className="row row-wrap gap-8">
                <span className="tiny muted">Study buddy code</span>
                <code className="chip active" style={{ letterSpacing: '.06em' }}>{account.buddyCode}</code>
              </div>
            )}
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              style={{ alignSelf: 'flex-start' }}
              onClick={() => {
                clearSession();
                window.location.reload();
              }}
            >
              <LogOut size={14} /> Sign out / switch account
            </button>
          </div>
          <div className="card card-pad stack stack-2">
            <SectionHead title="Progress sync" action={<Cloud size={17} style={{ color: 'var(--accent)' }} />} />
            <p className="small muted" style={{ margin: 0 }}>
              Every answer is saved on this device first. Finished sessions, question banks, subjects, and AI study chats sync to your SkyChat account automatically whenever you are online, and again when the app comes back into view. Uploaded files also appear in the Library cloud locker for your other devices.
            </p>
            <div className="row row-wrap gap-8">
              <span className={`badge ${pendingSync === 0 ? 'good' : syncStatus === 'error' ? 'bad' : ''}`}>
                {pendingSync === 0 ? 'All results synced' : `${pendingSync} waiting`}
              </span>
              <span className="tiny muted">
                {syncStatus === 'offline'
                  ? 'Offline — will retry when connected'
                  : syncStatus === 'error'
                    ? 'Could not reach SkyChat — will retry'
                    : syncStatus === 'signed-out'
                      ? 'Sign in to sync'
                      : syncStatus === 'syncing'
                        ? 'Syncing now…'
                        : 'Saved on this device'}
              </span>
            </div>
            <button
              type="button"
              className="btn btn-soft btn-sm"
              style={{ alignSelf: 'flex-start' }}
              disabled={syncingNow || syncStatus === 'syncing'}
              onClick={() => void syncNowHandler()}
            >
              <RefreshCw size={14} className={syncingNow ? 'spin' : ''} /> {syncingNow ? 'Syncing…' : 'Sync now'}
            </button>
          </div>
          {!nativeApp && (
          <div className="card card-pad stack stack-2">
            <SectionHead title="SkyPrep for Android" action={<Smartphone size={17} style={{ color: 'var(--accent)' }} />} />
            <p className="small muted" style={{ margin: 0 }}>
              Install the Android app to test SkyPrep and SkyChat on your phone. It uses the same account and connects to the same SkyChat server.
            </p>
            <a className="btn btn-primary btn-sm" style={{ alignSelf: 'flex-start' }} href={`./downloads/${releaseInfo.apk || ''}`} download={releaseInfo.apk || undefined}>
              <Download size={14} /> Download APK
            </a>
            <span className="tiny muted">Android may ask you to allow installs from this browser. The APK is a debug build for testing.</span>
          </div>
          )}
          {!nativeApp && (
          <div className="card card-pad stack stack-2">
            <SectionHead title="SkyPrep for Windows" action={<Monitor size={17} style={{ color: 'var(--accent)' }} />} />
            <p className="small muted" style={{ margin: 0 }}>
              A portable Windows 10/11 desktop build. Unzip the folder, keep all files together, and run SkyPrep.exe.
            </p>
            <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
              <a className="btn btn-primary btn-sm" href={desktopDownload(releaseInfo.desktopWin64)}>
                <Download size={14} /> Download 64-bit ZIP
              </a>
              <a className="btn btn-soft btn-sm" href={desktopDownload(releaseInfo.desktopWin32)}>
                <Download size={14} /> 32-bit ZIP
              </a>
            </div>
            <span className="tiny muted">Extract the ZIP before running SkyPrep.exe. Google sign-in opens your default browser and returns to the app automatically. Windows may show a SmartScreen warning because the app is not code-signed.</span>
          </div>
          )}
          <div className="card card-pad">
            <SectionHead title="Quick guide" action={<Compass size={17} style={{ color: 'var(--accent)' }} />} />
            <p className="small muted mt-2" style={{ lineHeight: 1.55 }}>
              New here, or want a refresher? Reopen the five-step tour of practice, timed exams, uploads, the question
              bank, and progress.
            </p>
            <button
              type="button"
              className="btn btn-soft btn-sm mt-3"
              onClick={() => dispatch({ type: 'profile', patch: { guideSeen: false } })}
            >
              <Compass size={14} /> Open the guide
            </button>
          </div>
        </div>

        <div className="stack stack-4">
          <div className="card card-pad stack stack-4">
            <SectionHead title="Appearance" action={<Palette size={17} style={{ color: 'var(--accent)' }} />} />
            <div className="field">
              <label className="label">Theme</label>
              <div className="theme-grid">
                {THEMES.map(({ value, label, icon: Icon, hint }) => (
                  <button
                    type="button"
                    key={value}
                    className={`pick theme-pick ${(state.settings.theme ?? 'light') === value ? 'selected' : ''}`}
                    onClick={() => dispatch({ type: 'settings', patch: { theme: value } })}
                    aria-pressed={(state.settings.theme ?? 'light') === value}
                  >
                    <span className="theme-icon"><Icon size={17} /></span>
                    <span>
                      <span className="nm">{label}</span>
                      <span className="theme-hint">{hint}</span>
                    </span>
                    {(state.settings.theme ?? 'light') === value && <Check size={15} className="tick" />}
                  </button>
                ))}
              </div>
            </div>
            <div className="divider" />
            <div className="field">
              <label className="label">Background</label>
              <div className="theme-grid">
                {BACKGROUNDS.map(({ value, label, hint, icon: Icon }) => (
                  <button
                    type="button"
                    key={value}
                    className={`pick theme-pick ${(state.settings.background ?? 'clouds') === value ? 'selected' : ''}`}
                    onClick={() => dispatch({ type: 'settings', patch: { background: value } })}
                    aria-pressed={(state.settings.background ?? 'clouds') === value}
                  >
                    <span className="theme-icon"><Icon size={17} /></span>
                    <span>
                      <span className="nm">{label}</span>
                      <span className="theme-hint">{hint}</span>
                    </span>
                    {(state.settings.background ?? 'clouds') === value && <Check size={15} className="tick" />}
                  </button>
                ))}
              </div>
              <span className="help">Aurora, neon, and starlight follow your pointer while you study.</span>
            </div>
            <div className="divider" />
            <p className="small muted" style={{ lineHeight: 1.5 }}>
              Choose the colour that wraps the whole interface — cards, buttons, charts, and background included.
            </p>
            <div className="grid grid-2" style={{ gap: 8 }}>
              {ACCENTS.map((accent) => (
                <button
                  type="button"
                  key={accent.value}
                  className={`pick ${state.settings.accent === accent.value ? 'selected' : ''}`}
                  onClick={() => dispatch({ type: 'settings', patch: { accent: accent.value } })}
                  aria-pressed={state.settings.accent === accent.value}
                >
                  <span
                    style={{
                      width: 28,
                      height: 28,
                      borderRadius: 9,
                      background: accent.swatch,
                      flex: 'none',
                      boxShadow: 'inset 0 1px 0 rgba(255,255,255,.4)',
                    }}
                  />
                  <span className="nm">{accent.label}</span>
                  {state.settings.accent === accent.value && <Check size={15} className="tick" />}
                </button>
              ))}
            </div>
          </div>

          <div className="card card-pad stack stack-3">
            <SectionHead
              title="AI connection"
              action={
                <span className="ai-status" aria-label={aiReady ? 'AI provider connected' : 'AI provider not connected'}>
                  <span className={`status-dot ${aiReady ? 'on' : 'off'}`} />
                  {aiReady ? 'Connected' : 'Not connected'}
                </span>
              }
            />
            <p className="small muted" style={{ lineHeight: 1.55 }}>
              Choose a cloud provider with your own API key, or run a model on this device. Keys stay in this browser
              and are only sent to the provider you select.
            </p>

            <div className="field">
              <label className="label" htmlFor="set-ai-provider"><Bot size={13} /> Provider</label>
              <select
                id="set-ai-provider"
                className="select"
                value={state.settings.aiProvider}
                onChange={(event) => changeProvider(event.target.value as AiProvider)}
              >
                {AI_PROVIDERS.map((item) => (
                  <option key={item.value} value={item.value}>{item.label}</option>
                ))}
              </select>
              <span className="help">{provider?.hint}</span>
            </div>

            {!isWebllm && provider?.requiresKey && (
              <div className="field">
                <label className="label" htmlFor="set-ai-key">API key</label>
                <input
                  id="set-ai-key"
                  className="input"
                  type="password"
                  autoComplete="off"
                  spellCheck={false}
                  placeholder={`Paste your ${providerLabel} API key`}
                  value={state.settings.aiApiKey}
                  onChange={(event) =>
                    dispatch({
                      type: 'settings',
                      patch: { aiApiKey: event.target.value, aiConnected: false },
                    })
                  }
                />
                <span className="help">
                  Stored only on this device.{' '}
                  {provider.keyUrl && (
                    <a href={provider.keyUrl} target="_blank" rel="noreferrer">Get a key</a>
                  )}
                  {state.settings.aiProvider === 'gemini' && (
                    <> SkyPrep automatically discovers available Gemini models and falls back to the next working model if one is retired or rate-limited.</>
                  )}
                </span>
              </div>
            )}

            {!isWebllm && state.settings.aiProvider !== 'gemini' && state.settings.aiProvider !== 'skyprep' && (
              <div className="field">
                <label className="label" htmlFor="set-ai-base">Base URL</label>
                <input
                  id="set-ai-base"
                  className="input"
                  autoComplete="off"
                  spellCheck={false}
                  placeholder={provider?.defaultBaseUrl || 'https://your-server.example/v1'}
                  value={state.settings.aiBaseUrl}
                  onChange={(event) =>
                    dispatch({
                      type: 'settings',
                      patch: { aiBaseUrl: event.target.value, aiConnected: false },
                    })
                  }
                />
                <span className="help">
                  {isLocalProvider
                    ? 'Start the local server first. On a phone, use the computer’s LAN IP instead of localhost.'
                    : 'Leave blank to use the official endpoint, or point it at a compatible proxy.'}
                </span>
              </div>
            )}

            {state.settings.aiProvider === 'skyprep' && (
              <div className="banner" style={{ alignItems: 'flex-start' }}>
                <Info size={16} />
                <span className="flex-1">
                  SkyPrep AI is built in. No API key is needed. It uses your signed-in SkyPrep account and the private
                  proxy, so the Gemini key stays on the server.
                </span>
              </div>
            )}
            {isWebllm && (
              <div className="banner" style={{ alignItems: 'flex-start' }}>
                <Info size={16} />
                <span className="flex-1">
                  The first test downloads the model (about 0.8–2 GB) and caches it on this device. After that it works
                  offline with no usage limits. WebGPU is used when available; a CPU fallback keeps it working on other
                  devices, just more slowly.
                </span>
              </div>
            )}
            <div className="input-row">
              <div className="field">
                <div className="row between">
                  <label className="label" htmlFor="set-ai-model">Model</label>
                  <button
                    type="button"
                    className="btn-link tiny"
                    onClick={() => void refreshModels()}
                    disabled={refreshingModels}
                  >
                    <RefreshCw size={12} /> {refreshingModels ? 'Loading…' : 'Refresh available'}
                  </button>
                </div>
                <select
                  id="set-ai-model"
                  className="select"
                  value={showCustomModel ? '__custom__' : state.settings.aiModel}
                  onChange={(event) => {
                    const next = event.target.value;
                    if (next === '__custom__') {
                      setCustomModelMode(true);
                      return;
                    }
                    setCustomModelMode(false);
                    dispatch({
                      type: 'settings',
                      patch: { aiModel: next, aiConnected: false },
                    });
                  }}
                >
                  {!state.settings.aiModel && <option value="">Choose a model…</option>}
                  {availableModels.map((model) => (
                    <option key={model} value={model}>{model}</option>
                  ))}
                  <option value="__custom__">Custom model ID…</option>
                </select>
                {showCustomModel && (
                  <input
                    className="input mt-2"
                    placeholder={provider?.defaultModel || 'model ID from your provider'}
                    autoComplete="off"
                    spellCheck={false}
                    value={state.settings.aiModel}
                    onChange={(event) =>
                      dispatch({
                        type: 'settings',
                        patch: { aiModel: event.target.value, aiConnected: false },
                      })
                    }
                  />
                )}
                <span className="help">
                  {availableModels.length
                    ? `${availableModels.length} models ready. Pick one above, or choose Custom model ID.`
                    : 'No model list yet. Type the model ID your provider gave you, or refresh after adding the key.'}
                </span>
              </div>
              <div className="field">
                <label className="label">Connection</label>
                <button type="button" className="btn btn-soft" onClick={() => void testAi()} disabled={testingAi}>
                  {testingAi ? 'Testing…' : isWebllm ? 'Download & test' : isLocalProvider ? 'Test local model' : 'Test connection'}
                </button>
              </div>
            </div>

            {aiTest && (
              <div className={`banner ${aiTest.tone === 'good' ? 'good' : 'warn'}`} style={{ alignItems: 'flex-start' }}>
                {aiTest.tone === 'good' ? <Check size={16} /> : <AlertTriangle size={16} />}
                <span className="flex-1">{aiTest.message}</span>
              </div>
            )}

            <div className="row between">
              <div>
                <div className="small strong">Let AI write every question</div>
                <div className="tiny muted">
                  {isWebllm
                    ? 'Every upload and AI Generate set is written by the built-in engine on this device.'
                    : `Every upload and AI Generate set is written by ${providerLabel} when this is on. Reviewer questions are used as clues, never copied.`}
                </div>
              </div>
              <Toggle
                checked={state.settings.useAiForQuestions}
                onChange={(value) => dispatch({ type: 'settings', patch: { useAiForQuestions: value } })}
                label="Let AI write every question"
              />
            </div>
            <Link to="/assistant" className="btn btn-ghost btn-sm" style={{ alignSelf: 'flex-start' }}>
              <Bot size={14} /> Open AI study buddy
            </Link>
          </div>

          <div className="card card-pad stack stack-3">
            <SectionHead
              title="Voice studio"
              action={
                <span className="ai-status" aria-label={tts.engine === 'device' ? 'Device voices selected' : tts.engine === 'edge' ? 'Edge neural voice ready' : tts.engine === 'builtin' ? 'Built-in voice ready' : ttsConfigured(tts) ? 'Studio voice ready' : 'Studio voice setup needed'}>
                  <span className={`status-dot ${tts.engine === 'device' || tts.engine === 'builtin' || tts.engine === 'edge' || ttsConfigured(tts) ? 'on' : 'off'}`} />
                  {tts.engine === 'device' ? 'Device voices' : tts.engine === 'edge' ? 'Edge voice' : tts.engine === 'builtin' ? 'Built-in voice' : ttsConfigured(tts) ? 'Studio ready' : 'Setup needed'}
                </span>
              }
            />
            <p className="small muted" style={{ lineHeight: 1.55 }}>
              <strong>Edge neural voice</strong> uses free Microsoft neural voices and is the most natural option. The
              <strong> built-in studio voice</strong> runs fully on this device with no internet. Device voices and the
              self-hosted StyleTTS2 clone remain available as fallbacks.
            </p>

            <div className="field">
              <label className="label" htmlFor="set-tts-engine"><Mic size={13} /> Voice engine</label>
              <select
                id="set-tts-engine"
                className="select"
                value={tts.engine}
                onChange={(event) => {
                  const engine = event.target.value as TtsSettings['engine'];
                  updateTts({
                    engine,
                    ...(engine === 'clone' && !tts.cloneUrl.trim() ? { cloneUrl: DEFAULT_CLONE_URL } : {}),
                  });
                }}
              >
                <option value="edge">Edge neural voice · free, natural, online</option>
                <option value="builtin">Built-in studio voice · offline neural</option>
                <option value="device">Device voices · offline, no setup</option>
                <option value="clone">Studio clone · self-hosted StyleTTS2 (optional)</option>
              </select>
              <span className="help">
                {tts.engine === 'edge'
                  ? 'Uses Microsoft’s free Edge neural voices through the SkyPrep voice service. It needs internet. If the service is unreachable, SkyPrep falls back to the built-in voice automatically.'
                  : tts.engine === 'builtin'
                    ? 'Runs a bundled 92 MB neural voice model inside SkyPrep. SkyPrep starts loading it in the background as soon as the app opens, so the first Listen is usually ready.'
                    : tts.engine === 'device'
                      ? 'Uses the voices installed on this phone or browser. It works offline and needs no setup.'
                      : 'Optional. Runs on your GPU machine through the included tts-server proxy. On a phone, use the computer’s LAN IP instead of localhost.'}
              </span>
            </div>

            {tts.engine === 'edge' && (
              <>
                <div className="field">
                  <label className="label" htmlFor="set-tts-edge-voice"><Volume2 size={13} /> Edge voice</label>
                  <select
                    id="set-tts-edge-voice"
                    className="select"
                    value={tts.edgeVoice}
                    onChange={(event) => updateTts({ edgeVoice: event.target.value })}
                  >
                    {EDGE_VOICES.map((voice) => <option key={voice.id} value={voice.id}>{voice.name}</option>)}
                  </select>
                  <span className="help">Warm, natural voices for study. No API key or account is needed.</span>
                </div>
                <div className="field">
                  <label className="label" htmlFor="set-tts-edge-url"><Globe size={13} /> Voice server URL</label>
                  <input
                    id="set-tts-edge-url"
                    className="input"
                    placeholder={edgeBaseUrl({ edgeUrl: '' })}
                    autoComplete="off"
                    spellCheck={false}
                    value={tts.edgeUrl}
                    onChange={(event) => updateTts({ edgeUrl: event.target.value })}
                  />
                  <span className="help">
                    Leave blank to use the SkyPrep voice service. To run it yourself, start
                    <code> tts-server/edge_tts_server.py</code> and paste its URL here.
                  </span>
                </div>
                <div className="row gap-8" style={{ flexWrap: 'wrap' }}>
                  <button type="button" className="btn btn-soft btn-sm" onClick={() => void testStudioVoice()} disabled={testingTts}>
                    <Play size={13} /> {testingTts ? 'Preparing…' : 'Test Edge voice'}
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => {
                      updateTts({ engine: 'builtin' });
                      setTtsTest({ tone: 'good', message: 'Built-in studio voice selected. It works offline.' });
                    }}
                  >
                    Use offline voice instead
                  </button>
                </div>
                <div className="banner" style={{ alignItems: 'flex-start' }}>
                  <Info size={16} />
                  <span className="flex-1">
                    Edge voices are generated by Microsoft’s speech service, so the question text is sent there only
                    while this engine is selected. If you are offline or the service is down, SkyPrep switches to the
                    built-in voice so listening still works.
                  </span>
                </div>
              </>
            )}

            {tts.engine === 'builtin' && (
              <>
                <div className="field">
                  <label className="label" htmlFor="set-tts-builtin-voice"><Volume2 size={13} /> Built-in voice</label>
                  <select
                    id="set-tts-builtin-voice"
                    className="select"
                    value={tts.builtinVoice}
                    onChange={(event) => updateTts({ builtinVoice: event.target.value })}
                  >
                    {BUILTIN_VOICES.map((voice) => <option key={voice.id} value={voice.id}>{voice.name}</option>)}
                  </select>
                  <span className="help">All four voices are bundled with the app and work without internet.</span>
                </div>
                <div className="row gap-8" style={{ flexWrap: 'wrap' }}>
                  <button type="button" className="btn btn-soft btn-sm" onClick={() => void testStudioVoice()} disabled={testingTts}>
                    <Play size={13} /> {testingTts ? 'Preparing…' : 'Test built-in voice'}
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => {
                      updateTts({ engine: 'device' });
                      setTtsTest({ tone: 'good', message: 'Device voices selected. They start instantly and work offline.' });
                    }}
                  >
                    Use device voices instead
                  </button>
                </div>
                <div className="banner" style={{ alignItems: 'flex-start' }}>
                  <Info size={16} />
                  <span className="flex-1">
                    SkyPrep starts loading the model in the background when the app opens. On the web the first load
                    downloads 92 MB; the desktop app and APK already include it. The rest of the app stays usable while
                    it loads, and later questions reuse the model. Nothing is uploaded and no server needs to be running.
                  </span>
                </div>
              </>
            )}

            {tts.engine === 'clone' && (
              <>
                <div className="field">
                  <label className="label" htmlFor="set-tts-clone-url"><Globe size={13} /> Clone server URL</label>
                  <input
                    id="set-tts-clone-url"
                    className="input"
                    placeholder="http://localhost:12003"
                    autoComplete="off"
                    spellCheck={false}
                    value={tts.cloneUrl}
                    onChange={(event) => updateTts({ cloneUrl: event.target.value })}
                  />
                  <span className="help">Run the included <code>tts-server</code> proxy in front of the clone, then use its URL here. On a phone, use the computer’s LAN IP instead of localhost.</span>
                </div>
                <div className="field">
                  <label className="label" htmlFor="set-tts-clone-voice"><Volume2 size={13} /> Voice</label>
                  <input
                    id="set-tts-clone-voice"
                    className="input"
                    list="tts-clone-voices"
                    placeholder="woman"
                    autoComplete="off"
                    spellCheck={false}
                    value={tts.cloneVoice}
                    onChange={(event) => updateTts({ cloneVoice: event.target.value })}
                  />
                  <datalist id="tts-clone-voices">
                    {ttsVoices.map((voice) => <option key={voice.id} value={voice.id}>{voice.name}</option>)}
                  </datalist>
                </div>
                <div className="row gap-8" style={{ flexWrap: 'wrap' }}>
                  <button type="button" className="btn btn-soft btn-sm" onClick={() => void refreshTtsVoices()} disabled={loadingTtsVoices}>
                    <RefreshCw size={13} className={loadingTtsVoices ? 'spin' : ''} /> {loadingTtsVoices ? 'Loading…' : 'Load clone voices'}
                  </button>
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => void testStudioVoice()} disabled={testingTts}>
                    <Play size={13} /> {testingTts ? 'Testing…' : 'Test voice'}
                  </button>
                </div>
                <div className="banner" style={{ alignItems: 'flex-start' }}>
                  <Info size={16} />
                  <span className="flex-1">
                    The clone is a GPU service and does not include the StyleTTS2 checkpoint or reference WAV files.
                    Start it with the model files, run the included CORS proxy, then test here. If the clone is not running,
                    choose the built-in voice instead.
                  </span>
                </div>
              </>
            )}

            {ttsProgress && <div className="tiny muted">{ttsProgress}</div>}

            {ttsTest && (
              <div className={`banner ${ttsTest.tone === 'good' ? 'good' : 'warn'}`} style={{ alignItems: 'flex-start' }}>
                {ttsTest.tone === 'good' ? <Check size={16} /> : <AlertTriangle size={16} />}
                <span className="flex-1">{ttsTest.message}</span>
                {ttsTest.tone === 'bad' && (tts.engine === 'clone' || tts.engine === 'edge') && (
                  <button
                    type="button"
                    className="btn btn-soft btn-sm"
                    onClick={() => {
                      updateTts({ engine: 'builtin' });
                      setTtsTest({ tone: 'good', message: 'Built-in studio voice selected. Tap Test built-in voice below.' });
                    }}
                  >
                    Use built-in voice
                  </button>
                )}
                {ttsTest.tone === 'bad' && tts.engine !== 'device' && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => {
                      updateTts({ engine: 'device' });
                      setTtsTest({ tone: 'good', message: 'Device voices selected. They start instantly and work offline.' });
                    }}
                  >
                    Use device voices
                  </button>
                )}
              </div>
            )}
          </div>

          <div className="card card-pad stack stack-3">
            <SectionHead title="Study defaults" />
            <div className="row between">
              <div>
                <div className="small strong">Seconds per question</div>
                <div className="tiny muted">Used to auto-calculate exam time.</div>
              </div>
              <select
                className="select"
                style={{ width: 110 }}
                value={state.settings.defaultSecondsPerQuestion}
                onChange={(e) => dispatch({ type: 'settings', patch: { defaultSecondsPerQuestion: Number(e.target.value) } })}
              >
                {[30, 45, 60, 75, 90, 120].map((n) => (
                  <option key={n} value={n}>
                    {n}s
                  </option>
                ))}
              </select>
            </div>
            <div className="row between">
              <div>
                <div className="small strong">Sound feedback</div>
                <div className="tiny muted">A soft chime for correct and incorrect answers.</div>
              </div>
              <Toggle
                checked={state.settings.sound}
                onChange={(v) => dispatch({ type: 'settings', patch: { sound: v } })}
                label="Toggle sound feedback"
              />
            </div>
          </div>

          <div className="card card-pad">
            <SectionHead title="Subjects" action={<Link to="/subjects" className="section-link">Manage</Link>} />
            <p className="small muted mt-2" style={{ lineHeight: 1.55 }}>
              {plural(state.subjects.filter((s) => s.active).length, 'subject')} active out of {state.subjects.length}.
              Turn subjects on or off from the Subjects page.
            </p>
            <Link to="/subjects" className="btn btn-soft btn-sm mt-3">
              <BookOpen size={14} /> Choose subjects
            </Link>
          </div>

        </div>
      </div>

      <div className="card card-pad stack stack-4">
        <SectionHead title="Data & backup" action={<ShieldCheck size={17} style={{ color: 'var(--good)' }} />} />
        <div className="banner good" style={{ alignItems: 'flex-start' }}>
          <ShieldCheck size={17} />
          <div>
            <strong>Local-first, cloud-synced.</strong> Your notes, questions, and progress are saved in this browser
            first. When you are signed in, study data syncs to your account and uploaded files go to Cloudflare R2.
            SkyPrep also caches itself after the first visit so you can keep reviewing offline. Export a backup before
            clearing your browser data or switching devices.
          </div>
        </div>
        <div className="row row-wrap gap-12">
          <div className="stat" style={{ minWidth: 120 }}>
            <span className="stat-label">Sources</span>
            <span className="stat-value" style={{ fontSize: 22 }}>{state.sources.length}</span>
          </div>
          <div className="stat" style={{ minWidth: 120 }}>
            <span className="stat-label">Questions</span>
            <span className="stat-value" style={{ fontSize: 22 }}>{state.questions.length}</span>
          </div>
          <div className="stat" style={{ minWidth: 120 }}>
            <span className="stat-label">Sessions</span>
            <span className="stat-value" style={{ fontSize: 22 }}>{state.attempts.length}</span>
          </div>
          <div className="stat" style={{ minWidth: 120 }}>
            <span className="stat-label">Approx. size</span>
            <span className="stat-value" style={{ fontSize: 22 }}>{storageKb} KB</span>
          </div>
        </div>
        <div className="row row-wrap gap-8">
          <button type="button" className="btn btn-soft" onClick={exportBackup}>
            <Download /> Export backup
          </button>
          <button type="button" className="btn btn-ghost" onClick={() => importInput.current?.click()}>
            <Upload /> Import backup
          </button>
          <input
            ref={importInput}
            type="file"
            accept=".json,application/json"
            hidden
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void importBackup(file);
              e.target.value = '';
            }}
          />
          <span className="tiny muted">JSON backup · sources, questions, progress, and favorites</span>
        </div>
        {importError && <div className="error-text">{importError}</div>}
        <div className="divider" />
        <div className="row between row-wrap gap-12">
          <div>
            <div className="small strong">Move old files to Cloudflare R2</div>
            <div className="tiny muted">
              New uploads already use R2. This copies older reviewer and chat files out of Supabase, then removes the
              old copies.
            </div>
          </div>
          <button
            type="button"
            className="btn btn-soft"
            disabled={r2Migration.busy || !session}
            onClick={async () => {
              setR2Migration({ busy: true });
              try {
                const result = await migrateFilesToR2();
                setR2Migration({ busy: false, result });
                toast({
                  title: 'R2 migration finished',
                  message: `${result.migrated} moved · ${result.skipped} already there · ${result.failed} failed`,
                  tone: result.failed ? 'bad' : 'good',
                });
              } catch (err) {
                const message = err instanceof Error ? err.message : 'The files could not be moved.';
                setR2Migration({ busy: false, error: message });
                toast({ title: 'R2 migration failed', message, tone: 'bad' });
              }
            }}
          >
            <Cloud size={15} /> {r2Migration.busy ? 'Moving…' : 'Move files to R2'}
          </button>
        </div>
        {r2Migration.result && (
          <div className={`banner ${r2Migration.result.failed ? 'warn' : 'good'}`}>
            <Cloud size={16} />
            <span>
              {r2Migration.result.migrated} moved · {r2Migration.result.skipped} already in R2 ·{' '}
              {r2Migration.result.failed} failed
            </span>
          </div>
        )}
        {r2Migration.error && <div className="error-text">{r2Migration.error}</div>}
      </div>

      <div className="card card-pad stack stack-4">
        <SectionHead title="Reset" action={<AlertTriangle size={17} style={{ color: 'var(--warn)' }} />} />
        <div className="row between row-wrap gap-12">
          <div>
            <div className="small strong">Reset progress only</div>
            <div className="tiny muted">Keeps your sources, questions, bookmarks, and favorites. Clears mastery, history, and streaks.</div>
          </div>
          <button type="button" className="btn btn-ghost" onClick={() => setConfirm('progress')}>
            <RotateCcw size={15} /> Reset progress
          </button>
        </div>
        <hr className="divider" />
        <div className="row between row-wrap gap-12">
          <div>
            <div className="small strong">Start over completely</div>
            <div className="tiny muted">Removes all sources, questions, progress, and settings, then returns to onboarding.</div>
          </div>
          <button type="button" className="btn btn-danger" onClick={() => setConfirm('all')}>
            <Trash2 size={15} /> Reset everything
          </button>
        </div>
      </div>

      <div className="card card-pad">
        <SectionHead title="About SkyPrep" action={<Info size={17} style={{ color: 'var(--accent)' }} />} />
        <div className="grid grid-3 mt-2" style={{ gap: 18 }}>
          <div>
            <div className="small strong mb-2">Made for the long haul</div>
            <p className="tiny muted" style={{ lineHeight: 1.6 }}>
              Built around spaced repetition, small daily goals, and gentle encouragement — not cramming.
            </p>
          </div>
          <div>
            <div className="small strong mb-2">Questions from your notes</div>
            <p className="tiny muted" style={{ lineHeight: 1.6 }}>
              Generation runs entirely in your browser using the text you provide. Always review generated items
              before trusting them.
            </p>
          </div>
          <div>
            <div className="small strong mb-2">Scripture</div>
            <p className="tiny muted" style={{ lineHeight: 1.6 }}>
              English verse quotations are from the King James Version (public domain). Cebuano quotations are from
              the Revised Cebuano Popular Version (RCPV), © 1999 Philippine Bible Society, for personal study.
              Reflections are written for this app.
            </p>
          </div>
        </div>
        <div className="meta-line mt-3">
          <span className="badge">SkyPrep v{__APP_VERSION__}</span>
          <span className="dot-sep" />
          <span>Offline-first · no account required</span>
        </div>
      </div>

      <Modal
        open={confirm !== null}
        onClose={() => setConfirm(null)}
        title={confirm === 'all' ? 'Reset everything?' : 'Reset your progress?'}
        subtitle={confirm === 'all' ? 'This cannot be undone.' : 'Your materials stay; your history is cleared.'}
        footer={
          <>
            <button type="button" className="btn btn-ghost" onClick={() => setConfirm(null)}>
              Cancel
            </button>
            <button
              type="button"
              className="btn btn-danger"
              onClick={() => {
                if (confirm === 'all') {
                  dispatch({ type: 'reset/all' });
                  toast({ title: 'Everything reset', message: 'Welcome back to a clean slate.', tone: 'bad' });
                  setConfirm(null);
                  navigate('/');
                } else if (confirm === 'progress') {
                  dispatch({ type: 'reset/progress' });
                  toast({ title: 'Progress reset', message: 'Your questions and sources are safe.', tone: 'good' });
                  setConfirm(null);
                }
              }}
            >
              {confirm === 'all' ? 'Reset everything' : 'Reset progress'}
            </button>
          </>
        }
      >
        <div className="stack stack-3">
          <p className="small muted">
            {confirm === 'all'
              ? 'All sources, questions, mastery, attempts, streaks, and preferences will be removed from this device.'
              : 'Mastery levels, attempt history, activity, and streaks will be cleared. Your sources and questions remain.'}
          </p>
          <div className="banner warn">
            <AlertTriangle size={16} /> Consider exporting a backup first.
          </div>
        </div>
      </Modal>
    </div>
  );
}
