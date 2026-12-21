import { useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import {
  BookOpen,
  Camera,
  Check,
  Copy,
  Heart,
  LoaderCircle,
  QrCode as QrIcon,
  ScanLine,
  Send,
  Sparkles,
  X,
} from 'lucide-react';

export const DEVOTIONS = [
  {
    ref: 'Philippians 4:6-7',
    title: 'Peace for the next page',
    text: 'Be careful for nothing; but in every thing by prayer and supplication with thanksgiving let your requests be made known unto God. And the peace of God, which passeth all understanding, shall keep your hearts and minds through Christ Jesus.',
    body: 'You do not have to carry the whole exam today. Bring the next chapter, the next question, and the next breath to God.',
    prayer: 'Lord, quiet the noise in my mind and help me study with a steady heart. Amen.',
  },
  {
    ref: 'Joshua 1:9',
    title: 'Be strong and of a good courage',
    text: 'Have not I commanded thee? Be strong and of a good courage; be not afraid, neither be thou dismayed: for the LORD thy God is with thee whithersoever thou goest.',
    body: 'Courage is not loud. Sometimes it looks like opening the reviewer again after a hard day.',
    prayer: 'God, give me courage for the small faithful steps today. Amen.',
  },
  {
    ref: 'Proverbs 3:5-6',
    title: 'Trust the path',
    text: 'Trust in the LORD with all thine heart; and lean not unto thine own understanding. In all thy ways acknowledge him, and he shall direct thy paths.',
    body: 'You cannot see the whole road to the board exam. Trust the One who can, and do the study that is in front of you.',
    prayer: 'Lord, I trust You with the result and with today. Guide my steps. Amen.',
  },
  {
    ref: 'Isaiah 41:10',
    title: 'Held and helped',
    text: 'Fear thou not; for I am with thee: be not dismayed; for I am thy God: I will strengthen thee; yea, I will help thee; yea, I will uphold thee with the right hand of my righteousness.',
    body: 'When the material feels too heavy, remember that you are not studying alone. Strength can come one page at a time.',
    prayer: 'Father, hold me up when I feel tired and help me keep going gently. Amen.',
  },
  {
    ref: 'Galatians 6:9',
    title: 'Do not grow weary',
    text: 'And let us not be weary in well doing: for in due season we shall reap, if we faint not.',
    body: 'Progress is often quiet. Keep showing up, even on the days when the score does not move yet.',
    prayer: 'Lord, help me be faithful in the unseen work of preparation. Amen.',
  },
  {
    ref: 'Psalm 46:1',
    title: 'A present help',
    text: 'God is our refuge and strength, a very present help in trouble.',
    body: 'You do not need to wait until everything is calm before you come to God. He is present in the middle of the pressure.',
    prayer: 'God, be my refuge today and remind me that I am not alone. Amen.',
  },
  {
    ref: '2 Timothy 1:7',
    title: 'A sound mind',
    text: 'For God hath not given us the spirit of fear; but of power, and of love, and of a sound mind.',
    body: 'A sound mind is built with rest, repetition, and grace. Study well, then let yourself rest.',
    prayer: 'Lord, guard my mind from fear and help me think clearly. Amen.',
  },
];

export function devotionOfDay(date = new Date()) {
  const start = new Date(date.getFullYear(), 0, 0);
  const day = Math.floor((date - start) / 86400000);
  return DEVOTIONS[day % DEVOTIONS.length];
}

export function encodeBuddy(user) {
  const payload = { v: 1, type: 'skychat-buddy', id: user.id, name: user.name, code: user.buddyCode || '' };
  const bytes = new TextEncoder().encode(JSON.stringify(payload));
  let binary = '';
  bytes.forEach((byte) => {
    binary += String.fromCharCode(byte);
  });
  return `SKYCHAT:${btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')}`;
}

export function decodeBuddy(raw) {
  try {
    const value = String(raw || '').trim();
    const encoded = value.replace(/^SKYCHAT:/i, '');
    const padded = encoded.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(encoded.length / 4) * 4, '=');
    const binary = atob(padded);
    const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
    const payload = JSON.parse(new TextDecoder().decode(bytes));
    if (payload?.type !== 'skychat-buddy' || !payload.id || !payload.name) return null;
    return payload;
  } catch {
    return null;
  }
}

export async function copyText(text) {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }
  const input = document.createElement('textarea');
  input.value = text;
  document.body.appendChild(input);
  input.select();
  document.execCommand('copy');
  input.remove();
}

export function QrCode({ value, size = 188 }) {
  const [src, setSrc] = useState('');
  useEffect(() => {
    let live = true;
    QRCode.toDataURL(value, {
      width: size,
      margin: 1,
      color: { dark: '#075985', light: '#ffffff' },
      errorCorrectionLevel: 'M',
    }).then((url) => {
      if (live) setSrc(url);
    });
    return () => {
      live = false;
    };
  }, [value, size]);
  return src ? (
    <img className="qr-image" src={src} width={size} height={size} alt="Contact QR code" />
  ) : (
    <div className="qr-placeholder" style={{ width: size, height: size }} />
  );
}

export function QrScanner({ onResult, onError }) {
  const videoRef = useRef(null);
  const [manual, setManual] = useState('');
  const [cameraError, setCameraError] = useState('');
  const [scanning, setScanning] = useState(false);

  useEffect(() => {
    if (!scanning) return undefined;
    let stream;
    let timer;
    let stopped = false;
    const start = async () => {
      if (!('BarcodeDetector' in window)) {
        setCameraError('This browser cannot scan QR codes. Paste the buddy code below instead.');
        setScanning(false);
        return;
      }
      try {
        const detector = new window.BarcodeDetector({ formats: ['qr_code'] });
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
        }
        timer = window.setInterval(async () => {
          if (stopped || !videoRef.current) return;
          try {
            const codes = await detector.detect(videoRef.current);
            if (codes[0]?.rawValue) {
              stopped = true;
              onResult(codes[0].rawValue);
            }
          } catch {
            // A frame can fail while the camera is focusing.
          }
        }, 420);
      } catch (error) {
        setCameraError(error instanceof Error ? error.message : 'The camera could not be opened.');
        setScanning(false);
      }
    };
    start();
    return () => {
      stopped = true;
      window.clearInterval(timer);
      stream?.getTracks().forEach((track) => track.stop());
    };
  }, [scanning, onResult]);

  return (
    <div className="qr-scanner">
      <div className={`qr-video-wrap ${scanning ? '' : 'off'}`}>
        <video ref={videoRef} playsInline muted />
        {!scanning && (
          <div className="qr-video-empty">
            <ScanLine size={26} />
            <span>Point the camera at a buddy QR code.</span>
          </div>
        )}
        {scanning && <span className="qr-scan-line" />}
      </div>
      {cameraError && <p className="tiny qr-error">{cameraError}</p>}
      <div className="row gap-6">
        {!scanning ? (
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() => {
              setCameraError('');
              setScanning(true);
            }}
          >
            <Camera size={15} /> Open camera
          </button>
        ) : (
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setScanning(false)}>
            Stop camera
          </button>
        )}
      </div>
      <div className="qr-divider">
        <span>or paste a buddy code</span>
      </div>
      <div className="row gap-6">
        <input
          className="input"
          value={manual}
          onChange={(event) => setManual(event.target.value)}
          placeholder="SKYCHAT:…"
        />
        <button
          type="button"
          className="btn btn-soft btn-sm"
          disabled={!manual.trim()}
          onClick={() => {
            const contact = decodeBuddy(manual);
            if (!contact) {
              onError?.('That code is not a valid SkyChat buddy code.');
              return;
            }
            onResult(manual.trim());
          }}
        >
          Add
        </button>
      </div>
    </div>
  );
}

export function BuddyQrPanel({ user, onScanned }) {
  const [tab, setTab] = useState('mine');
  const [copied, setCopied] = useState(false);
  const code = encodeBuddy(user);

  const receive = (raw) => {
    const contact = decodeBuddy(raw);
    if (!contact) {
      onScanned(null, 'That QR code is not a SkyChat study buddy card.');
      return;
    }
    onScanned(contact);
  };

  return (
    <div className="buddy-qr">
      <div className="auth-tabs small-tabs">
        <button type="button" className={tab === 'mine' ? 'active' : ''} onClick={() => setTab('mine')}>
          <QrIcon size={14} /> My QR
        </button>
        <button type="button" className={tab === 'scan' ? 'active' : ''} onClick={() => setTab('scan')}>
          <ScanLine size={14} /> Scan a buddy
        </button>
      </div>
      {tab === 'mine' ? (
        <div className="qr-card">
          <QrCode value={code} />
          <strong>{user.name}</strong>
          <p className="tiny muted center">Let your study buddy scan this to start a private chat.</p>
          <button
            type="button"
            className="btn btn-soft btn-sm"
            onClick={async () => {
              await copyText(code);
              setCopied(true);
              window.setTimeout(() => setCopied(false), 1800);
            }}
          >
            {copied ? <Check size={14} /> : <Copy size={14} />} {copied ? 'Copied' : 'Copy buddy code'}
          </button>
        </div>
      ) : (
        <QrScanner onResult={receive} onError={(message) => onScanned(null, message)} />
      )}
    </div>
  );
}

export function DevotionModal({ onClose, onSend, onStory }) {
  const [tab, setTab] = useState('today');
  const [fields, setFields] = useState(() => devotionOfDay());
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);

  const update = (key, value) => setFields((current) => ({ ...current, [key]: value }));
  const custom = tab === 'own';
  const valid = fields.ref.trim() && fields.title.trim() && fields.text.trim();

  const payload = () => ({
    body: `Shared a devotion: ${fields.title.trim()} — ${fields.ref.trim()}`,
    kind: 'devotion',
    meta: {
      devotion: {
        ref: fields.ref.trim(),
        title: fields.title.trim(),
        text: fields.text.trim(),
        body: fields.body?.trim() || '',
        prayer: fields.prayer?.trim() || '',
        custom,
      },
    },
  });

  const send = () => {
    if (!valid) {
      setError('Add a verse reference, a title, and the verse text.');
      return;
    }
    onSend(payload());
  };

  return (
    <div className="modal-scrim" onMouseDown={onClose}>
      <div className="modal devotion-modal" onMouseDown={(event) => event.stopPropagation()}>
        <div className="modal-head">
          <div>
            <span className="eyebrow">Daily light</span>
            <h2>Share a devotion</h2>
          </div>
          <button type="button" className="icon-btn" onClick={onClose}>
            <X size={18} />
          </button>
        </div>
        <div className="auth-tabs small-tabs">
          <button
            type="button"
            className={tab === 'today' ? 'active' : ''}
            onClick={() => {
              setTab('today');
              setFields(devotionOfDay());
            }}
          >
            <Sparkles size={14} /> Today’s verse
          </button>
          <button
            type="button"
            className={tab === 'own' ? 'active' : ''}
            onClick={() => {
              setTab('own');
              setFields({ ref: '', title: '', text: '', body: '', prayer: '' });
            }}
          >
            <Heart size={14} /> Write my own
          </button>
        </div>
        {tab === 'today' && (
          <div className="devotion-picks">
            {DEVOTIONS.slice(0, 4).map((item) => (
              <button
                type="button"
                key={item.ref}
                className={`devotion-pick ${fields.ref === item.ref ? 'active' : ''}`}
                onClick={() => setFields(item)}
              >
                <span>{item.ref}</span>
                <strong>{item.title}</strong>
              </button>
            ))}
          </div>
        )}
        <div className="stack-3 mt-3">
          <label className="field">
            <span className="label">Verse reference</span>
            <input className="input" value={fields.ref} onChange={(event) => update('ref', event.target.value)} placeholder="e.g. Psalm 46:1" />
          </label>
          <label className="field">
            <span className="label">Title</span>
            <input className="input" value={fields.title} onChange={(event) => update('title', event.target.value)} placeholder="A short title" />
          </label>
          <label className="field">
            <span className="label">Verse text · KJV</span>
            <textarea className="input devotion-textarea" value={fields.text} onChange={(event) => update('text', event.target.value)} placeholder="Write or paste the verse…" />
          </label>
          <label className="field">
            <span className="label">Message / reflection</span>
            <textarea className="input devotion-textarea" value={fields.body || ''} onChange={(event) => update('body', event.target.value)} placeholder="What do you want her to remember today?" />
          </label>
          <label className="field">
            <span className="label">Prayer · optional</span>
            <textarea className="input devotion-textarea short" value={fields.prayer || ''} onChange={(event) => update('prayer', event.target.value)} placeholder="A short prayer…" />
          </label>
        </div>
        <div className="devotion-preview">
          <span className="eyebrow">Preview</span>
          <strong>{fields.title || 'Your devotion title'}</strong>
          <small>{fields.ref || 'Verse reference'} · King James Version</small>
          <p>{fields.text ? `“${fields.text}”` : 'Your verse will appear here.'}</p>
        </div>
        {error && <p className="tiny qr-error">{error}</p>}
        <div className="row between mt-3">
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={async () => {
              await copyText(`${fields.title}\n${fields.ref}\n“${fields.text}”\n\n${fields.body || ''}\n\n${fields.prayer || ''}`);
              setCopied(true);
              window.setTimeout(() => setCopied(false), 1600);
            }}
          >
            {copied ? <Check size={14} /> : <Copy size={14} />} Copy
          </button>
          <div className="row gap-8">
            {onStory && (
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => onStory(payload())} disabled={!valid}>
                <Sparkles size={14} /> Share to story
              </button>
            )}
            <button type="button" className="btn btn-primary btn-sm" onClick={send} disabled={!valid}>
              <Send size={14} /> Share in chat
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export function ContactCard({ contact, mine }) {
  return (
    <div className="contact-card">
      <div className="contact-card-avatar">{(contact?.name || '?').slice(0, 1).toUpperCase()}</div>
      <div>
        <span className="eyebrow">{mine ? 'Your study buddy card' : 'Study buddy'}</span>
        <strong>{contact?.name || 'Study buddy'}</strong>
        {contact?.code && <small>Code {contact.code}</small>}
      </div>
      <BookOpen size={16} />
    </div>
  );
}

export function DevotionCard({ devotion, mine }) {
  if (!devotion) return null;
  return (
    <div className={`shared-devotion ${mine ? 'mine' : ''}`}>
      <div className="shared-devotion-head">
        <Sparkles size={14} />
        <span>{devotion.custom ? 'A personal devotion' : 'Daily light'}</span>
      </div>
      <strong>{devotion.title}</strong>
      <small>{devotion.ref} · King James Version</small>
      <blockquote>“{devotion.text}”</blockquote>
      {devotion.body && <p>{devotion.body}</p>}
      {devotion.prayer && <p className="shared-prayer">{devotion.prayer}</p>}
    </div>
  );
}

export function ForwardModal({ message, conversations, onClose, onForward }) {
  const [selected, setSelected] = useState([]);
  const [busy, setBusy] = useState(false);
  const toggle = (id) => setSelected((current) => (current.includes(id) ? current.filter((item) => item !== id) : [...current, id]));
  return (
    <div className="modal-scrim" onMouseDown={onClose}>
      <div className="modal" onMouseDown={(event) => event.stopPropagation()}>
        <div className="modal-head">
          <h2>Forward message</h2>
          <button type="button" className="icon-btn" onClick={onClose}>
            <X size={18} />
          </button>
        </div>
        <p className="small muted">Send this to another study buddy.</p>
        <div className="people-list">
          {conversations.map((conversation) => (
            <label className="person-row forward-row" key={conversation.id}>
              <input type="checkbox" checked={selected.includes(conversation.id)} onChange={() => toggle(conversation.id)} />
              <span className="contact-card-avatar small">{conversation.peer?.name?.[0] || '?'}</span>
              <span>
                <strong>{conversation.peer?.name}</strong>
                <small>{conversation.peer?.email}</small>
              </span>
            </label>
          ))}
        </div>
        <button
          type="button"
          className="btn btn-primary btn-wide mt-3"
          disabled={!selected.length || busy}
          onClick={async () => {
            setBusy(true);
            try {
              await onForward(selected);
            } finally {
              setBusy(false);
            }
          }}
        >
          {busy ? <LoaderCircle size={15} className="spin" /> : <Send size={15} />} Forward to {selected.length || '…'}
        </button>
      </div>
    </div>
  );
}
