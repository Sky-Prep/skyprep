import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { Bell, Maximize2, Mic, MicOff, Phone, PhoneOff, PictureInPicture2, ShieldCheck } from 'lucide-react';
import { Capacitor } from '@capacitor/core';
import { BiometryType, NativeBiometric } from '@capgo/capacitor-native-biometric';
import { SKYCHAT_ORIGIN, chatUrl, clearSession, loadSession } from '../lib/skychat';
import { useApp } from '../store/store';

const STORAGE_PREFIX = 'skyprep.';
const LARGE_STORAGE_PREFIXES = ['skychat.cache.', 'skychat.chatbg.'];

function isLargeStorageKey(key: string): boolean {
  return LARGE_STORAGE_PREFIXES.some((prefix) => key.startsWith(prefix));
}

type DocumentPiP = {
  requestWindow: (options?: { width?: number; height?: number }) => Promise<Window>;
};

function documentPipApi(): DocumentPiP | undefined {
  return (window as unknown as { documentPictureInPicture?: DocumentPiP }).documentPictureInPicture;
}

function iframeCallStreams(iframe: HTMLIFrameElement | null): { remote: MediaStream | null; local: MediaStream | null } {
  try {
    const doc = iframe?.contentDocument;
    const remote = doc?.querySelector<HTMLVideoElement>('video.call-remote, video.call-mini-remote');
    const local = doc?.querySelector<HTMLVideoElement>('video.call-local, video.call-mini-local');
    return {
      remote: (remote?.srcObject as MediaStream | null) || null,
      local: (local?.srcObject as MediaStream | null) || null,
    };
  } catch {
    return { remote: null, local: null };
  }
}

function pipShell(): string {
  return `
    <style>
      :root { color-scheme: dark; }
      * { box-sizing: border-box; }
      html, body { margin: 0; height: 100%; background: #071e2e; overflow: hidden; }
      body { font-family: ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif; color: #eaf7ff; }
      .stage { position: relative; width: 100%; height: 100%; background: radial-gradient(circle at 70% 20%, #0d3b56, #071e2e 70%); }
      .remote { width: 100%; height: 100%; object-fit: cover; display: block; background: #071e2e; position: relative; z-index: 0; }
      .fallback { position: absolute; inset: 0; z-index: 1; display: grid; place-items: center; font-size: 54px; font-weight: 800; color: rgba(234,247,255,.75); background: radial-gradient(circle at 50% 30%, #0d3b56, #071e2e 70%); }
      .local { position: absolute; right: 10px; bottom: 54px; z-index: 2; width: 31%; aspect-ratio: 3 / 4; object-fit: cover; border: 2px solid rgba(234,247,255,.85); border-radius: 12px; transform: scaleX(-1); background: #0b2e44; box-shadow: 0 8px 24px rgba(0,0,0,.45); }
      .top { position: absolute; top: 10px; left: 10px; right: 10px; z-index: 3; display: flex; align-items: center; gap: 7px; font-size: 12px; text-shadow: 0 1px 4px rgba(0,0,0,.7); pointer-events: none; }
      .dot { width: 7px; height: 7px; border-radius: 50%; background: #4ade80; box-shadow: 0 0 0 3px rgba(74,222,128,.22); flex: none; }
      .top strong { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .top span { color: rgba(234,247,255,.72); font-size: 10.5px; }
      .actions { position: absolute; left: 8px; right: 8px; bottom: 8px; z-index: 3; display: flex; gap: 6px; padding: 6px; border-radius: 14px; background: rgba(3,24,37,.66); backdrop-filter: blur(10px); }
      .actions button { flex: 1; min-width: 0; height: 32px; border: 0; border-radius: 10px; background: rgba(255,255,255,.13); color: #eaf7ff; font-size: 10.5px; font-weight: 700; cursor: pointer; }
      .actions button.off { background: rgba(239,68,68,.78); }
      .actions button.end { background: #ef4444; }
      .actions button.return { background: rgba(56,189,248,.28); }
    </style>
    <div class="stage">
      <div class="fallback" id="pip-fallback"></div>
      <video class="remote" id="pip-remote" autoplay playsinline muted></video>
      <video class="local" id="pip-local" autoplay playsinline muted></video>
      <div class="top"><span class="dot"></span><strong id="pip-name"></strong><span id="pip-status"></span></div>
      <div class="actions">
        <button id="pip-mute" type="button">Mute</button>
        <button id="pip-camera" type="button">Camera off</button>
        <button id="pip-return" class="return" type="button">Return</button>
        <button id="pip-end" class="end" type="button">End</button>
      </div>
    </div>`;
}

export function SkyChat({ active = true }: { active?: boolean }) {
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const dockRemoteRef = useRef<HTMLVideoElement>(null);
  const dockLocalRef = useRef<HTMLVideoElement>(null);
  const dockFallbackRef = useRef<HTMLSpanElement>(null);
  const dockPipRef = useRef<Window | null>(null);
  const navigate = useNavigate();
  const [call, setCall] = useState<any>(null);
  const [callPipOpen, setCallPipOpen] = useState(false);
  const [alerts, setAlerts] = useState<NotificationPermission | 'unsupported'>(() => (
    typeof Notification === 'undefined' ? 'unsupported' : Notification.permission
  ));
  const ackedRef = useRef(false);
  const session = loadSession();
  const native = Capacitor.isNativePlatform();
  const messageTarget = native ? '*' : SKYCHAT_ORIGIN;
  const token = session?.offline ? '' : session?.token || '';
  const refreshToken = session?.refreshToken;
  const user = session?.user || null;
  const { state } = useApp();
  const [prefersDark, setPrefersDark] = useState(() => window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false);
  useEffect(() => {
    const media = window.matchMedia?.('(prefers-color-scheme: dark)');
    if (!media) return undefined;
    const update = () => setPrefersDark(media.matches);
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);
  const themeSetting = state.settings.theme ?? 'light';
  const theme = themeSetting === 'system'
    ? (prefersDark ? 'dark' : 'light')
    : themeSetting === 'black'
      ? 'dark'
      : themeSetting === 'gray' || themeSetting === 'love'
        ? 'light'
        : themeSetting;
  const skin = themeSetting === 'black' || themeSetting === 'gray' || themeSetting === 'love' ? themeSetting : 'sky';
  const accent = state.settings.accent ?? 'sky';
  const background = state.settings.background ?? 'clouds';
  const [src] = useState(() => chatUrl(theme, accent, background, skin));

  useEffect(() => {
    const onStorageMessage = (event: MessageEvent) => {
      if (event.source !== iframeRef.current?.contentWindow && event.origin !== SKYCHAT_ORIGIN) return;
      const data = event.data;
      if (typeof data?.type !== 'string' || !data.type.startsWith('skychat:storage:')) return;
      const key = String(data.key || '');
      if (!key.startsWith('skychat.')) return;
      let value: string | null = null;
      try {
        if (data.type === 'skychat:storage:get') {
          if (isLargeStorageKey(key)) {
            localStorage.removeItem(STORAGE_PREFIX + key);
          } else {
            value = localStorage.getItem(STORAGE_PREFIX + key);
            if (value == null) value = localStorage.getItem(key);
          }
        } else if (data.type === 'skychat:storage:set') {
          if (isLargeStorageKey(key)) localStorage.removeItem(STORAGE_PREFIX + key);
          else localStorage.setItem(STORAGE_PREFIX + key, String(data.value ?? ''));
        } else if (data.type === 'skychat:storage:remove') {
          localStorage.removeItem(STORAGE_PREFIX + key);
          localStorage.removeItem(key);
        }
      } catch {
        value = null;
      }
      iframeRef.current?.contentWindow?.postMessage(
        { type: 'skychat:storage:result', requestId: data.requestId, value },
        messageTarget
      );
    };
    window.addEventListener('message', onStorageMessage);
    return () => window.removeEventListener('message', onStorageMessage);
  }, []);

  useEffect(() => {
    const sendTheme = () => {
      iframeRef.current?.contentWindow?.postMessage({ type: 'skychat:theme', theme, accent, background, skin }, messageTarget);
    };
    const sendToken = () => {
      if (!token) return;
      iframeRef.current?.contentWindow?.postMessage({ type: 'skychat:token', token, refreshToken, user }, messageTarget);
    };
    const sendLock = () => {
      if (active) iframeRef.current?.contentWindow?.postMessage({ type: 'skychat:lock' }, messageTarget);
    };
    const sendActive = () => {
      iframeRef.current?.contentWindow?.postMessage({ type: 'skychat:active', active }, messageTarget);
    };
    const onMessage = async (event: MessageEvent) => {
      if (event.source !== iframeRef.current?.contentWindow && event.origin !== SKYCHAT_ORIGIN) return;
      const data = event.data;
      if (data?.type === 'skychat:biometric:available') {
        let available = false;
        if (Capacitor.isNativePlatform()) {
          try {
            const result = await NativeBiometric.isAvailable({ useFallback: true });
            available = Boolean(result.isAvailable);
          } catch {
            available = false;
          }
        }
        event.source?.postMessage(
          { type: 'skychat:biometric:result', requestId: data.requestId, available },
          { targetOrigin: event.origin }
        );
        return;
      }
      if (data?.type === 'skychat:biometric:verify') {
        try {
          if (!Capacitor.isNativePlatform()) throw new Error('Native biometric unlock is not available in this browser.');
          await NativeBiometric.verifyIdentity({
            title: 'Unlock SkyChat',
            subtitle: 'Confirm it’s you',
            description: 'Use your fingerprint, face, or phone screen lock.',
            negativeButtonText: 'Cancel',
            useFallback: true,
            maxAttempts: 3,
            allowedBiometryTypes: [
              BiometryType.FINGERPRINT,
              BiometryType.FACE_AUTHENTICATION,
              BiometryType.DEVICE_CREDENTIAL,
            ],
          });
          event.source?.postMessage(
            { type: 'skychat:biometric:result', requestId: data.requestId, ok: true },
            { targetOrigin: event.origin }
          );
        } catch (error) {
          event.source?.postMessage(
            {
              type: 'skychat:biometric:result',
              requestId: data.requestId,
              ok: false,
              error: error instanceof Error ? error.message : 'Fingerprint or phone screen-lock check failed.',
            },
            { targetOrigin: event.origin }
          );
        }
        return;
      }
      if (data?.type === 'skychat:call-state') {
        setCall(data.call || null);
        return;
      }
      if (data?.type === 'skychat:call-pip-state') {
        setCallPipOpen(Boolean(data.open));
        return;
      }
      if (data?.type === 'skychat:open-call') {
        navigate('/skychat');
        return;
      }
      if (data?.type === 'skychat:signout') {
        clearSession();
        window.location.reload();
        return;
      }
      if (data?.type === 'skychat:auth-ok') {
        ackedRef.current = true;
        return;
      }
      if (data?.type === 'skychat:ready') {
        sendToken();
        sendTheme();
        sendActive();
        sendLock();
      }
    };
    window.addEventListener('message', onMessage);
    sendTheme();
    return () => window.removeEventListener('message', onMessage);
  }, [active, token, theme, accent, background, skin, navigate]);

  useEffect(() => {
    if (!active) return;
    iframeRef.current?.contentWindow?.postMessage({ type: 'skychat:lock' }, messageTarget);
  }, [active]);

  useEffect(() => {
    if (!active) return undefined;
    document.body.classList.add('skychat-active');
    return () => document.body.classList.remove('skychat-active');
  }, [active]);

  // The iframe can finish loading before its message listener is ready, so
  // keep offering the session until the embedded app acknowledges it.
  useEffect(() => {
    ackedRef.current = false;
    if (!token) return undefined;
    const id = window.setInterval(() => {
      if (ackedRef.current) return;
      iframeRef.current?.contentWindow?.postMessage({ type: 'skychat:token', token, refreshToken, user }, messageTarget);
      iframeRef.current?.contentWindow?.postMessage({ type: 'skychat:theme', theme, accent, background, skin }, messageTarget);
    }, 700);
    const stop = window.setTimeout(() => window.clearInterval(id), 12000);
    return () => {
      window.clearInterval(id);
      window.clearTimeout(stop);
    };
  }, [token, theme, accent, background]);

  useEffect(() => {
    iframeRef.current?.contentWindow?.postMessage({ type: 'skychat:active', active }, messageTarget);
  }, [active]);

  useEffect(() => {
    if (!call || call.status !== 'incoming' || active) return undefined;
    if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return undefined;
    let alert: Notification | null = null;
    try {
      alert = new Notification(`${call.peer?.name || 'Someone'} is calling`, {
        body: `Incoming ${call.video ? 'video' : 'voice'} call`,
        tag: 'skychat-incoming-call',
        requireInteraction: true,
      });
      alert.onclick = () => {
        window.focus();
        navigate('/skychat');
        alert?.close();
      };
    } catch {
      // Notification construction can fail in a restricted WebView.
    }
    navigator.vibrate?.([220, 90, 220, 90, 420]);
    return () => alert?.close();
  }, [call?.status, call?.peer?.name, call?.video, active, navigate]);

  const postCall = (type: string, extra: Record<string, unknown> = {}) => {
    iframeRef.current?.contentWindow?.postMessage({ type, ...extra }, messageTarget);
  };

  const enableAlerts = async () => {
    if (typeof Notification === 'undefined') return;
    setAlerts(await Notification.requestPermission());
  };

  const answerCall = () => {
    navigate('/skychat');
  };

  const declineCall = () => {
    postCall('skychat:call-decline');
    setCall(null);
  };

  const endCall = () => {
    postCall('skychat:call-end');
    setCall(null);
  };

  const toggleCallMute = () => {
    postCall('skychat:call-mute');
    setCall((current: any) => (current ? { ...current, muted: !current.muted } : current));
  };

  const expandCall = () => {
    navigate('/skychat');
    postCall('skychat:call-expand');
  };

  const closeDockPip = () => {
    const pip = dockPipRef.current;
    dockPipRef.current = null;
    setCallPipOpen(false);
    postCall('skychat:call-pip-state', { open: false });
    postCall('skychat:call-pip-close');
    try { pip?.close(); } catch { /* the window may already be closed */ }
  };

  const openDockPip = async () => {
    const api = documentPipApi();
    if (!api) {
      postCall('skychat:call-pip');
      return;
    }
    if (dockPipRef.current) {
      dockPipRef.current.focus?.();
      return;
    }
    const { remote, local } = iframeCallStreams(iframeRef.current);
    if (!remote) {
      postCall('skychat:call-pip');
      return;
    }
    let pip: Window;
    try {
      pip = await api.requestWindow({ width: 380, height: 280 });
    } catch {
      return;
    }
    dockPipRef.current = pip;
    setCallPipOpen(true);
    postCall('skychat:call-pip-state', { open: true });
    const doc = pip.document;
    doc.title = 'SkyChat call';
    doc.body.innerHTML = pipShell();
    doc.getElementById('pip-name')!.textContent = call?.peer?.name || 'Someone';
    const fallback = doc.getElementById('pip-fallback')!;
    fallback.textContent = (call?.peer?.name || 'S').slice(0, 1).toUpperCase();
    const remoteVideo = doc.getElementById('pip-remote') as HTMLVideoElement;
    const localVideo = doc.getElementById('pip-local') as HTMLVideoElement;
    remoteVideo.srcObject = remote;
    void remoteVideo.play().catch(() => {});
    if (local) {
      localVideo.srcObject = local;
      void localVideo.play().catch(() => {});
    }
    const attachId = window.setInterval(() => {
      if (!dockPipRef.current) {
        window.clearInterval(attachId);
        return;
      }
      const latest = iframeCallStreams(iframeRef.current);
      if (latest.remote && remoteVideo.srcObject !== latest.remote) {
        remoteVideo.srcObject = latest.remote;
        fallback.style.display = 'none';
        void remoteVideo.play().catch(() => {});
      }
      if (latest.local && localVideo.srcObject !== latest.local) {
        localVideo.srcObject = latest.local;
        localVideo.style.display = cameraOff ? 'none' : '';
        void localVideo.play().catch(() => {});
      }
    }, 1200);
    fallback.style.display = 'none';
    let muted = Boolean(call?.muted);
    let cameraOff = Boolean(call?.cameraOff);
    const mute = doc.getElementById('pip-mute')!;
    const camera = doc.getElementById('pip-camera')!;
    const sync = () => {
      mute.textContent = muted ? 'Unmute' : 'Mute';
      mute.classList.toggle('off', muted);
      camera.textContent = cameraOff ? 'Camera on' : 'Camera off';
      camera.classList.toggle('off', cameraOff);
      localVideo.style.display = !localVideo.srcObject || cameraOff ? 'none' : '';
      doc.getElementById('pip-status')!.textContent = call?.status === 'active'
        ? 'On call'
        : call?.status === 'connecting'
          ? 'Connecting…'
          : 'Calling…';
    };
    mute.addEventListener('click', () => {
      toggleCallMute();
      muted = !muted;
      sync();
    });
    camera.addEventListener('click', () => {
      postCall('skychat:call-camera');
      cameraOff = !cameraOff;
      sync();
    });
    doc.getElementById('pip-return')!.addEventListener('click', () => {
      closeDockPip();
      expandCall();
    });
    doc.getElementById('pip-end')!.addEventListener('click', () => {
      endCall();
      closeDockPip();
    });
    pip.addEventListener('pagehide', () => {
      window.clearInterval(attachId);
      if (dockPipRef.current === pip) {
        dockPipRef.current = null;
        setCallPipOpen(false);
        postCall('skychat:call-pip-state', { open: false });
      }
    });
    sync();
  };

  useEffect(() => {
    if (active || !call?.video) return undefined;
    let stopped = false;
    const attach = () => {
      if (stopped) return;
      const { remote, local } = iframeCallStreams(iframeRef.current);
      const remoteVideo = dockRemoteRef.current;
      const localVideo = dockLocalRef.current;
      if (remoteVideo && remote && remoteVideo.srcObject !== remote) {
        remoteVideo.srcObject = remote;
        void remoteVideo.play().catch(() => {});
      }
      if (dockFallbackRef.current) dockFallbackRef.current.style.display = remote ? 'none' : '';
      if (localVideo && local && localVideo.srcObject !== local) {
        localVideo.srcObject = local;
        void localVideo.play().catch(() => {});
      }
    };
    attach();
    const id = window.setInterval(attach, 1200);
    return () => {
      stopped = true;
      window.clearInterval(id);
    };
  }, [active, call?.video, call?.status, call?.localVideo, call?.cameraOff]);

  useEffect(() => {
    const pip = dockPipRef.current;
    if (!pip) return;
    const doc = pip.document;
    const mute = doc.getElementById('pip-mute');
    if (mute) {
      mute.textContent = call?.muted ? 'Unmute' : 'Mute';
      mute.classList.toggle('off', Boolean(call?.muted));
    }
    const camera = doc.getElementById('pip-camera');
    if (camera) {
      camera.textContent = call?.cameraOff ? 'Camera on' : 'Camera off';
      camera.classList.toggle('off', Boolean(call?.cameraOff));
    }
    const local = doc.getElementById('pip-local') as HTMLVideoElement | null;
    if (local) local.style.display = (!local.srcObject || call?.cameraOff) ? 'none' : '';
    const status = doc.getElementById('pip-status');
    if (status) {
      status.textContent = call?.status === 'active'
        ? 'On call'
        : call?.status === 'connecting'
          ? 'Connecting…'
          : 'Calling…';
    }
  }, [call?.muted, call?.cameraOff, call?.status]);

  useEffect(() => {
    if (!call || active) closeDockPip();
  }, [call?.status, active]);

  useEffect(() => () => closeDockPip(), []);

  const dockStatus = call?.status === 'active'
    ? 'On call'
    : call?.status === 'outgoing'
      ? 'Calling…'
      : 'Reconnecting…';

  const callDock = call && !active ? createPortal(
    call.status === 'incoming' ? (
      <div className="sky-call-dock sky-call-dock-incoming" role="dialog" aria-label="Incoming SkyChat call">
        <div className="sky-call-dock-main">
          <span className="sky-call-avatar">
            {call.peer?.avatarUrl
              ? <img src={call.peer.avatarUrl} alt="" />
              : (call.peer?.name || 'S').slice(0, 1).toUpperCase()}
          </span>
          <span className="sky-call-dock-copy">
            <strong>{call.peer?.name || 'Someone'}</strong>
            <small>Incoming {call.video ? 'video' : 'voice'} call</small>
          </span>
        </div>
        <div className="sky-call-dock-actions">
          <button type="button" className="sky-call-answer" onClick={answerCall}>
            <Phone size={15} /> Answer
          </button>
          <button type="button" className="sky-call-hangup" onClick={declineCall} aria-label="Decline call">
            <PhoneOff size={16} />
          </button>
        </div>
      </div>
    ) : call.video ? (
      <div className="sky-call-dock sky-call-dock-video" role="dialog" aria-label="SkyChat call">
        <div
          className="sky-call-dock-stage"
          role="button"
          tabIndex={0}
          onClick={expandCall}
          onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') expandCall(); }}
          aria-label="Expand call"
        >
          <span ref={dockFallbackRef} className="sky-call-dock-fallback">{(call.peer?.name || 'S').slice(0, 1).toUpperCase()}</span>
          <video ref={dockRemoteRef} autoPlay playsInline muted />
          {call.localVideo && !call.cameraOff && <video ref={dockLocalRef} className="sky-call-dock-local" autoPlay playsInline muted />}
          <span className="sky-call-dock-badge"><i />{dockStatus}</span>
        </div>
        <div className="sky-call-dock-bar">
          <span className="sky-call-dock-copy">
            <strong>{call.peer?.name || 'Someone'}</strong>
            <small>{dockStatus}</small>
          </span>
          <div className="sky-call-dock-actions">
            <button
              type="button"
              className="sky-call-control"
              onClick={() => {
                if (dockPipRef.current) closeDockPip();
                else if (callPipOpen) postCall('skychat:call-pip-close');
                else void openDockPip();
              }}
              aria-label={callPipOpen ? 'Close pop-out video' : 'Pop out video'}
            >
              <PictureInPicture2 size={17} />
            </button>
            <button type="button" className="sky-call-control" onClick={toggleCallMute} aria-label={call.muted ? 'Unmute' : 'Mute'}>
              {call.muted ? <MicOff size={17} /> : <Mic size={17} />}
            </button>
            <button type="button" className="sky-call-hangup" onClick={endCall} aria-label="End call">
              <PhoneOff size={16} />
            </button>
          </div>
        </div>
      </div>
    ) : (
      <div className="sky-call-dock" role="dialog" aria-label="SkyChat call">
        <button type="button" className="sky-call-dock-main" onClick={expandCall}>
          <span className="sky-call-avatar">
            {call.peer?.avatarUrl
              ? <img src={call.peer.avatarUrl} alt="" />
              : (call.peer?.name || 'S').slice(0, 1).toUpperCase()}
          </span>
          <span className="sky-call-dock-copy">
            <strong>{call.peer?.name || 'Someone'}</strong>
            <small>{dockStatus}</small>
          </span>
          <Maximize2 size={15} />
        </button>
        <div className="sky-call-dock-actions">
          <button type="button" className="sky-call-control" onClick={toggleCallMute} aria-label={call.muted ? 'Unmute' : 'Mute'}>
            {call.muted ? <MicOff size={17} /> : <Mic size={17} />}
          </button>
          <button type="button" className="sky-call-hangup" onClick={endCall} aria-label="End call">
            <PhoneOff size={16} />
          </button>
        </div>
      </div>
    ),
    document.body
  ) : null;

  return (
    <div className={`page skychat-page${active ? '' : ' skychat-preload'}`} aria-hidden={!active}>
      <div className="skychat-head">
        <div>
          <div className="page-title">SkyChat</div>
          <div className="page-sub">A private place to study together.</div>
        </div>
        <div className="skychat-head-actions">
          {alerts !== 'granted' && alerts !== 'unsupported' && (
            <button type="button" className="skychat-alert-btn" onClick={() => void enableAlerts()}>
              <Bell size={14} /> {alerts === 'denied' ? 'Alerts blocked' : 'Call alerts'}
            </button>
          )}
          <span className="skychat-private">
            <ShieldCheck size={14} /> Private
          </span>
        </div>
      </div>
      {callDock}
      <div className="skychat-frame-card">
        <iframe
          ref={iframeRef}
          className="skychat-frame"
          src={src}
          title="SkyChat"
          onLoad={() => {
            if (token) {
              iframeRef.current?.contentWindow?.postMessage(
                { type: 'skychat:token', token, refreshToken, user },
                messageTarget
              );
            }
            iframeRef.current?.contentWindow?.postMessage(
              { type: 'skychat:theme', theme, accent, background, skin },
              messageTarget
            );
            iframeRef.current?.contentWindow?.postMessage({ type: 'skychat:active', active }, messageTarget);
            if (active) {
              iframeRef.current?.contentWindow?.postMessage({ type: 'skychat:lock' }, messageTarget);
            }
          }}
          allow="camera; microphone; display-capture; clipboard-write; picture-in-picture; fullscreen; identity-credentials-get; publickey-credentials-get; publickey-credentials-create"
        />
      </div>
    </div>
  );
}
