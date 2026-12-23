import { useRef, useState } from 'react';
import { ImagePlus, LoaderCircle, Palette, RotateCcw, X } from 'lucide-react';

const LOVE_HEARTS = `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='120' height='120' viewBox='0 0 120 120'%3E%3Cpath d='M60 84S34 68 34 50c0-10 8-18 18-18 5 0 9 2 12 6 3-4 7-6 12-6 10 0 18 8 18 18 0 18-26 34-26 34z' fill='%23fb7185' fill-opacity='.14'/%3E%3C/svg%3E")`;

export const BACKGROUND_PRESETS = [
  { id: 'sky', label: 'Sky blue', group: 'Light', tone: 'light', css: 'linear-gradient(160deg, #eefaff 0%, #dff4ff 55%, #f7fdff 100%)' },
  { id: 'clouds', label: 'Soft clouds', group: 'Light', tone: 'light', css: 'radial-gradient(circle at 18% 12%, #ffffff 0 18%, transparent 19%), radial-gradient(circle at 72% 28%, #f4fcff 0 22%, transparent 23%), linear-gradient(160deg, #e7f8ff, #d5f0ff)' },
  { id: 'mint', label: 'Mint air', group: 'Light', tone: 'light', css: 'linear-gradient(160deg, #effcf8, #dcf7ef 55%, #f7fffc)' },
  { id: 'rose', label: 'Rose paper', group: 'Light', tone: 'light', css: 'linear-gradient(160deg, #fff7fb, #ffe9f3 55%, #fffafc)' },
  { id: 'lavender', label: 'Lavender', group: 'Light', tone: 'light', css: 'linear-gradient(160deg, #f7f4ff, #eae2ff 55%, #fbfaff)' },
  { id: 'sand', label: 'Warm sand', group: 'Light', tone: 'light', css: 'linear-gradient(160deg, #fffaf0, #f8edd8 55%, #fffdf8)' },
  { id: 'love', label: 'Love letters', group: 'Love', tone: 'light', interactive: true, css: `${LOVE_HEARTS} 0 0 / 104px 104px repeat, radial-gradient(circle at var(--bg-x, 22%) var(--bg-y, 22%), rgba(251,113,133,.45), transparent 34%), radial-gradient(circle at 82% 78%, rgba(244,114,182,.34), transparent 38%), linear-gradient(145deg, #fff7fa, #ffe4ef 52%, #fff0f6)` },
  { id: 'gray', label: 'Soft graphite', group: 'Black & gray', tone: 'light', animated: true, interactive: true, css: 'radial-gradient(circle at var(--bg-x, 26%) var(--bg-y, 18%), rgba(148,163,184,.32), transparent 34%), radial-gradient(circle at 78% 82%, rgba(203,213,225,.38), transparent 40%), linear-gradient(150deg, #f7f8fa, #e7eaee 55%, #fbfcfd)' },
  { id: 'black', label: 'Black velvet', group: 'Black & gray', tone: 'dark', animated: true, interactive: true, css: 'radial-gradient(circle at var(--bg-x, 24%) var(--bg-y, 20%), rgba(148,163,184,.24), transparent 34%), radial-gradient(circle at 78% 80%, rgba(71,85,105,.3), transparent 42%), linear-gradient(150deg, #050506, #121317 55%, #020203)' },
  { id: 'night', label: 'Night sky', group: 'Dark', tone: 'dark', css: 'linear-gradient(160deg, #0b2e44, #123f5c 55%, #082239)' },
  { id: 'midnight', label: 'Midnight ink', group: 'Dark', tone: 'dark', css: 'linear-gradient(160deg, #050d17, #0a1e30 55%, #03080f)' },
  { id: 'deep-sea', label: 'Deep sea', group: 'Dark', tone: 'dark', css: 'linear-gradient(160deg, #041c2b, #0a3a4f 55%, #031420)' },
  { id: 'black-gold', label: 'Black & gold', group: 'Dark', tone: 'dark', css: 'radial-gradient(circle at 18% 12%, rgba(250,204,21,.14), transparent 34%), linear-gradient(160deg, #0a0906, #1a1408 55%, #060504)' },
  { id: 'neon-pulse', label: 'Neon pulse', group: 'Neon', tone: 'dark', animated: true, css: 'radial-gradient(circle at 20% 18%, rgba(255,47,208,.42), transparent 38%), radial-gradient(circle at 82% 76%, rgba(56,189,248,.45), transparent 42%), linear-gradient(145deg, #090016, #0b1430 55%, #03010c)' },
  { id: 'cyber-grid', label: 'Cyber grid', group: 'Neon', tone: 'dark', animated: true, css: 'repeating-linear-gradient(0deg, rgba(56,189,248,.08) 0 1px, transparent 1px 32px), repeating-linear-gradient(90deg, rgba(236,72,153,.08) 0 1px, transparent 1px 32px), radial-gradient(circle at 70% 30%, rgba(236,72,153,.32), transparent 46%), linear-gradient(160deg, #050716, #0b1028 60%, #03040d)' },
  { id: 'acid-pop', label: 'Acid pop', group: 'Neon', tone: 'dark', animated: true, css: 'radial-gradient(circle at 16% 22%, rgba(163,255,18,.34), transparent 36%), radial-gradient(circle at 84% 74%, rgba(0,255,224,.28), transparent 38%), linear-gradient(145deg, #06120c, #0a2420 58%, #020806)' },
  { id: 'aurora', label: 'Living aurora', group: 'Interactive', tone: 'dark', animated: true, interactive: true, css: 'radial-gradient(circle at var(--bg-x, 22%) var(--bg-y, 18%), rgba(56,189,248,.5), transparent 38%), radial-gradient(circle at calc(100% - var(--bg-x, 22%)) calc(100% - var(--bg-y, 18%)), rgba(168,85,247,.42), transparent 42%), linear-gradient(145deg, #041420, #0a2438 55%, #030c15)' },
  { id: 'starlight', label: 'Starlight', group: 'Interactive', tone: 'dark', animated: true, interactive: true, css: 'radial-gradient(circle at var(--bg-x, 30%) var(--bg-y, 30%), rgba(255,255,255,.32), transparent 12%), radial-gradient(circle at 70% 20%, rgba(125,211,252,.35), transparent 22%), radial-gradient(circle at 18% 82%, rgba(196,181,253,.28), transparent 26%), linear-gradient(160deg, #040a1b, #071630 55%, #02050d)' },
  { id: 'sunset-ripple', label: 'Sunset ripple', group: 'Interactive', tone: 'dark', animated: true, interactive: true, css: 'radial-gradient(circle at var(--bg-x, 50%) var(--bg-y, 50%), rgba(251,146,60,.45), transparent 26%), radial-gradient(circle at 18% 20%, rgba(244,63,94,.32), transparent 36%), linear-gradient(160deg, #1b0a12, #2b1020 55%, #0d0409)' },
];

const DEFAULT_BACKGROUND = { preset: 'sky', photo: '', photoThumb: '', transparency: 18, size: 100 };

function readAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('The photo could not be read.'));
    reader.readAsDataURL(file);
  });
}

async function resizeDataUrl(raw, max, quality) {
  const image = new Image();
  image.src = raw;
  await image.decode();
  const scale = Math.min(1, max / Math.max(image.width, image.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(image.width * scale));
  canvas.height = Math.max(1, Math.round(image.height * scale));
  const context = canvas.getContext('2d');
  if (!context) return raw;
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', quality);
}

export async function preparePhotoPair(source, options = {}) {
  const raw = typeof source === 'string' ? source : await readAsDataUrl(source);
  const max = Number(options.max) || 1600;
  const thumbMax = Number(options.thumbMax) || 96;
  const quality = Number(options.quality) || 0.82;
  const thumbQuality = Number(options.thumbQuality) || 0.7;
  const [url, thumb] = await Promise.all([
    resizeDataUrl(raw, max, quality),
    resizeDataUrl(raw, thumbMax, thumbQuality),
  ]);
  return { url, thumb };
}

export async function preparePhoto(file) {
  return (await preparePhotoPair(file, { max: 1600 })).url;
}

export function ChatBackground({ conversation, value, onSave, onClose }) {
  const initial = value || DEFAULT_BACKGROUND;
  const [preset, setPreset] = useState(initial.preset || 'sky');
  const [photo, setPhoto] = useState(initial.photo || '');
  const [photoThumb, setPhotoThumb] = useState(initial.photoThumb || '');
  const [transparency, setTransparency] = useState(initial.transparency ?? 18);
  const [size, setSize] = useState(initial.size ?? 100);
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const fileRef = useRef(null);

  const upload = async (file) => {
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setError('Choose an image file.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const pair = await preparePhotoPair(file, { max: 1400, thumbMax: 800, quality: 0.78, thumbQuality: 0.7 });
      setPhoto(pair.url);
      setPhotoThumb(pair.thumb);
    } catch (err) {
      setError(err.message || 'The photo could not be prepared.');
    } finally {
      setBusy(false);
    }
  };

  const save = async () => {
    if (saving) return;
    setSaving(true);
    try {
      const saved = await onSave({ preset, photo, photoThumb, transparency, size });
      if (saved !== false) onClose();
    } finally {
      setSaving(false);
    }
  };

  const activePreset = BACKGROUND_PRESETS.find((item) => item.id === preset);
  const groups = ['Light', 'Love', 'Dark', 'Black & gray', 'Neon', 'Interactive'];

  return (
    <div className="modal-scrim" onMouseDown={onClose}>
      <div className="modal chat-bg-modal" onMouseDown={(event) => event.stopPropagation()}>
        <div className="modal-head">
          <div>
            <span className="eyebrow">Shared chat theme</span>
            <h2>Choose a theme for both of you</h2>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close background editor"><X size={18} /></button>
        </div>

        <div className={`chat-bg-preview ${activePreset?.animated ? 'is-animated' : ''}`} data-tone={activePreset?.tone || 'light'} style={{
          backgroundImage: photo
            ? `linear-gradient(rgba(244,252,255,${transparency / 100}), rgba(244,252,255,${transparency / 100})), url(${photo})`
            : activePreset?.css,
          backgroundSize: photo ? `${size}% auto` : 'cover',
        }}>
          <span>Preview · {conversation?.peer?.name || 'Chat'}</span>
        </div>

        <p className="chat-bg-shared-note">This theme is saved for both of you, so your conversation always looks the same on each device.</p>
        <div className="chat-bg-section">
          <span className="label">Colour mood</span>
          {groups.map((group) => (
            <div key={group} className="chat-bg-group">
              <span className="chat-bg-group-label">{group}</span>
              <div className="chat-bg-swatches">
                {BACKGROUND_PRESETS.filter((item) => item.group === group).map((item) => (
                  <button
                    type="button"
                    key={item.id}
                    className={`chat-bg-swatch ${!photo && preset === item.id ? 'active' : ''}`}
                    data-tone={item.tone}
                    style={{ background: item.css }}
                    title={item.label}
                    onClick={() => { setPhoto(''); setPhotoThumb(''); setPreset(item.id); }}
                  >
                    <span>{item.label}</span>
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>

        <div className="chat-bg-section">
          <span className="label">Your own photo</span>
          <div className="row gap-8" style={{ flexWrap: 'wrap' }}>
            <button type="button" className="btn btn-soft btn-sm" onClick={() => fileRef.current?.click()} disabled={busy}>
              {busy ? <LoaderCircle size={14} className="spin" /> : <ImagePlus size={14} />} Upload photo
            </button>
            {photo && (
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => { setPhoto(''); setPhotoThumb(''); }}>
                <RotateCcw size={14} /> Remove photo
              </button>
            )}
            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              hidden
              onChange={(event) => void upload(event.target.files?.[0])}
            />
          </div>
          {error && <div className="error-text">{error}</div>}
        </div>

        {photo && (
          <>
            <label className="chat-bg-range">
              <span><strong>Transparency</strong><small>{transparency}%</small></span>
              <input type="range" min="0" max="95" value={transparency} onChange={(event) => setTransparency(Number(event.target.value))} />
            </label>
            <label className="chat-bg-range">
              <span><strong>Photo size</strong><small>{size}%</small></span>
              <input type="range" min="40" max="180" value={size} onChange={(event) => setSize(Number(event.target.value))} />
            </label>
          </>
        )}

        <div className="chat-bg-foot">
          <button type="button" className="btn btn-ghost" onClick={() => { setPreset('sky'); setPhoto(''); setPhotoThumb(''); setTransparency(18); setSize(100); }}>
            <Palette size={15} /> Reset
          </button>
          <button type="button" className="btn btn-primary" onClick={() => void save()} disabled={saving || busy}>
            {saving ? 'Sharing…' : 'Share this theme'}
          </button>
        </div>
      </div>
    </div>
  );
}
