import { useEffect, useRef, useState } from 'react';
import {
  BookOpen,
  Camera,
  Check,
  ImagePlus,
  LoaderCircle,
  Lock,
  Mail,
  MessageCircle,
  MoreVertical,
  Save,
  School,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { api } from '../api.js';
import { Avatar } from './Avatar.jsx';
import { isActiveNow, presenceLabel, usePresenceClock } from '../presence.js';
import { preparePhotoPair } from './ChatBackground.jsx';

export function NoteCloud({ note, onClick, label = 'Profile note', className = 'profile-note-cloud' }) {
  if (!note) return null;
  const preview = note.length > 24 ? `${note.slice(0, 24)}…` : note;
  if (onClick) {
    return (
      <button
        type="button"
        className={className}
        onClick={(event) => {
          event.stopPropagation();
          onClick();
        }}
        title={note}
        aria-label={`${label}: ${note}`}
      >
        <Sparkles size={9} />
        <span>{preview}</span>
      </button>
    );
  }
  return (
    <span className={className} title={note}>
      <Sparkles size={9} />
      <span>{preview}</span>
    </span>
  );
}

export function ProfilePanel({ userId, me, onClose, onOpenChat, onOpenNote, onOpenNoteDetail, onUserChange, onToast }) {
  const [profile, setProfile] = useState(null);
  const [form, setForm] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [saving, setSaving] = useState(false);
  const [coverBusy, setCoverBusy] = useState(false);
  const [coverMenuOpen, setCoverMenuOpen] = useState(false);
  const [avatarBusy, setAvatarBusy] = useState(false);
  usePresenceClock();
  const coverRef = useRef(null);
  const coverMenuRef = useRef(null);
  const avatarRef = useRef(null);
  const isMe = userId === me.id || profile?.isMe === true;

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');
    (async () => {
      try {
        const result = await api(`/api/users/${userId}/profile`);
        if (cancelled) return;
        const next = result.profile || result.user || null;
        setProfile(next);
        if (next) {
          setForm({
            avatarUrl: next.avatarUrl || '',
            avatarThumb: next.avatarThumb || '',
            coverUrl: next.coverUrl || '',
            coverThumb: next.coverThumb || '',
            bio: next.bio || '',
            memoryVerse: next.memoryVerse || '',
            school: next.school || '',
            course: next.course || '',
            note: next.note || '',
            notePrivacy: next.notePrivacy || 'buddies',
            showBio: next.showBio !== false,
            showVerse: next.showVerse !== false,
            showSchool: next.showSchool !== false,
            showCourse: next.showCourse !== false,
          });
        }
      } catch (err) {
        if (!cancelled) setError(err.message || 'Could not load this profile.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [isMe, userId]);

  useEffect(() => {
    const closeOnEscape = (event) => {
      if (event.key !== 'Escape') return;
      if (coverMenuOpen) {
        setCoverMenuOpen(false);
        return;
      }
      onClose();
    };
    document.addEventListener('keydown', closeOnEscape);
    return () => document.removeEventListener('keydown', closeOnEscape);
  }, [coverMenuOpen, onClose]);

  useEffect(() => {
    if (!coverMenuOpen) return;
    const closeOnOutsideClick = (event) => {
      if (!coverMenuRef.current?.contains(event.target)) setCoverMenuOpen(false);
    };
    document.addEventListener('mousedown', closeOnOutsideClick);
    return () => document.removeEventListener('mousedown', closeOnOutsideClick);
  }, [coverMenuOpen]);

  const field = (key) => ({
    value: form?.[key] || '',
    onChange: (event) => {
      setNotice('');
      setForm((current) => ({ ...current, [key]: event.target.value }));
    },
  });

  const toggle = (key) => ({
    checked: Boolean(form?.[key]),
    onChange: (event) => {
      setNotice('');
      setForm((current) => ({ ...current, [key]: event.target.checked }));
    },
  });

  const uploadCover = async (file) => {
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setError('Choose an image for the cover.');
      return;
    }
    setCoverBusy(true);
    setError('');
    try {
      const pair = await preparePhotoPair(file, { max: 1200, thumbMax: 640, quality: 0.78, thumbQuality: 0.7 });
      setForm((current) => ({ ...current, coverUrl: pair.url, coverThumb: pair.thumb }));
    } catch (err) {
      setError(err.message || 'That cover photo could not be prepared.');
    } finally {
      setCoverBusy(false);
    }
  };

  const uploadAvatar = async (file) => {
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setError('Choose an image for your profile photo.');
      return;
    }
    setAvatarBusy(true);
    setError('');
    try {
      const pair = await preparePhotoPair(file, { max: 512, thumbMax: 96, quality: 0.8, thumbQuality: 0.7 });
      setForm((current) => ({ ...current, avatarUrl: pair.url, avatarThumb: pair.thumb }));
    } catch (err) {
      setError(err.message || 'That profile photo could not be prepared.');
    } finally {
      setAvatarBusy(false);
    }
  };

  const saveProfile = async () => {
    if (!isMe || !form || saving) return;
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const result = await api('/api/me', {
        method: 'PATCH',
        body: {
          avatarUrl: form.avatarUrl,
          avatarThumb: form.avatarThumb,
          coverUrl: form.coverUrl,
          coverThumb: form.coverThumb,
          bio: form.bio,
          memoryVerse: form.memoryVerse,
          school: form.school,
          course: form.course,
          showBio: form.showBio,
          showVerse: form.showVerse,
          showSchool: form.showSchool,
          showCourse: form.showCourse,
        },
      });
      setProfile((current) => ({ ...current, ...result.user }));
      onUserChange?.(result.user);
      setNotice('Profile saved.');
      onToast?.('Profile saved.');
    } catch (err) {
      setError(err.message || 'Could not save your profile.');
    } finally {
      setSaving(false);
    }
  };

  const cover = isMe ? form?.coverUrl : profile?.coverUrl;
  const note = profile?.note || '';
  const displayProfile = profile
    ? { ...profile, avatarUrl: isMe ? (form?.avatarUrl ?? profile.avatarUrl) : profile.avatarUrl }
    : { name: 'Study buddy', avatarUrl: '' };

  return (
    <div className="modal-scrim profile-scrim" onMouseDown={onClose}>
      <section className="profile-panel" onMouseDown={(event) => event.stopPropagation()} aria-label="Profile">
        <div className="profile-panel-scroll">
          <div
            className={`profile-cover ${cover ? 'has-photo' : ''}`}
            style={cover ? { backgroundImage: `url(${cover})` } : undefined}
          >
            {isMe && (
              <>
                <input
                  ref={coverRef}
                  type="file"
                  accept="image/*"
                  hidden
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    event.target.value = '';
                    void uploadCover(file);
                  }}
                />
                <div className="profile-cover-menu-wrap" ref={coverMenuRef}>
                  <button
                    type="button"
                    className="profile-cover-menu-trigger"
                    onClick={() => setCoverMenuOpen((open) => !open)}
                    aria-label="Cover photo options"
                    aria-haspopup="menu"
                    aria-expanded={coverMenuOpen}
                  >
                    <MoreVertical size={16} />
                  </button>
                  {coverMenuOpen && (
                    <div className="profile-cover-menu" role="menu">
                      <button
                        type="button"
                        role="menuitem"
                        disabled={coverBusy}
                        onClick={() => {
                          setCoverMenuOpen(false);
                          coverRef.current?.click();
                        }}
                      >
                        {coverBusy ? <LoaderCircle size={14} className="spin" /> : <ImagePlus size={14} />}
                        {coverBusy ? 'Preparing…' : cover ? 'Change cover photo' : 'Add cover photo'}
                      </button>
                      {cover && (
                        <button
                          type="button"
                          role="menuitem"
                          className="profile-cover-menu-danger"
                          onClick={() => {
                            setCoverMenuOpen(false);
                            setForm((current) => ({ ...current, coverUrl: '', coverThumb: '' }));
                          }}
                        >
                          <Trash2 size={14} /> Remove cover photo
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </>
            )}
            <button type="button" className="profile-close" onClick={onClose} aria-label="Close profile">
              <X size={17} />
            </button>
          </div>
          {loading ? (
            <div className="center-pad"><LoaderCircle size={22} className="spin" /></div>
          ) : error && !profile ? (
            <div className="profile-error">{error}</div>
          ) : (
            <>
              <div className="profile-identity">
                <span className="profile-avatar-wrap">
                  <Avatar user={displayProfile} size={86} />
                  <NoteCloud note={note} onClick={isMe ? onOpenNote : (onOpenNoteDetail ? () => onOpenNoteDetail(userId) : undefined)} />
                  {!isMe && profile?.lastSeenAt && (
                    <span
                      className={`presence-dot${isActiveNow(profile.lastSeenAt) ? '' : ' offline'}`}
                      title={presenceLabel(profile.lastSeenAt)}
                      aria-label={presenceLabel(profile.lastSeenAt)}
                    />
                  )}
                  {isMe && (
                    <>
                      <input
                        ref={avatarRef}
                        type="file"
                        accept="image/*"
                        hidden
                        onChange={(event) => {
                          const file = event.target.files?.[0];
                          event.target.value = '';
                          void uploadAvatar(file);
                        }}
                      />
                      <button
                        type="button"
                        className="profile-avatar-edit"
                        onClick={() => avatarRef.current?.click()}
                        disabled={avatarBusy}
                        aria-label="Change profile picture"
                        title="Change profile picture"
                      >
                        {avatarBusy ? <LoaderCircle size={13} className="spin" /> : <Camera size={13} />}
                      </button>
                    </>
                  )}
                </span>
                <div className="profile-identity-copy">
                  <div className="profile-name-row">
                    <h2>{displayProfile.name || (isMe ? 'Your profile' : 'Study buddy')}</h2>
                    {isMe && <span className="profile-own-badge">You</span>}
                  </div>
                  {!isMe && (
                    <p className={`profile-presence${isActiveNow(profile?.lastSeenAt) ? ' online' : ''}`}>
                      {presenceLabel(profile?.lastSeenAt)}
                    </p>
                  )}
                  {isMe ? (
                    <p className="profile-hint">This is how your study buddies see you. Choose exactly what they can see below.</p>
                  ) : (
                    <div className="profile-detail-list">
                      {displayProfile.email && <span><Mail size={13} /> {displayProfile.email}</span>}
                      {displayProfile.school && <span><School size={13} /> {displayProfile.school}</span>}
                      {displayProfile.course && <span><BookOpen size={13} /> {displayProfile.course}</span>}
                    </div>
                  )}
                </div>
              </div>

              {error && <div className="profile-error">{error}</div>}
              {notice && <div className="profile-saved"><Check size={14} /> {notice}</div>}

              {isMe ? (
                <>
                  <div className="profile-section">
                    <span className="eyebrow">About you</span>
                    <textarea className="input profile-textarea" maxLength={400} placeholder="A little about you and your board exam journey…" {...field('bio')} />
                    <label className="label">Memory verse
                      <textarea className="input profile-textarea profile-verse-input" maxLength={240} placeholder="A verse you are holding onto…" {...field('memoryVerse')} />
                    </label>
                    <div className="profile-two-col">
                      <label className="label">School
                        <input className="input" maxLength={80} placeholder="School or university" {...field('school')} />
                      </label>
                      <label className="label">Course
                        <input className="input" maxLength={80} placeholder="Course or program" {...field('course')} />
                      </label>
                    </div>
                    <div className="profile-photo-actions">
                      <button type="button" className="btn btn-ghost profile-photo-button" onClick={() => avatarRef.current?.click()} disabled={avatarBusy}>
                        {avatarBusy ? <LoaderCircle size={14} className="spin" /> : <Camera size={14} />}
                        {avatarBusy ? 'Preparing…' : 'Change profile picture'}
                      </button>
                    </div>
                    <p className="profile-hint">Photos, about you, and your verse are saved when you tap Save changes below.</p>
                  </div>

                  <div className="profile-section">
                    <span className="eyebrow">What study buddies can see</span>
                    <div className="profile-privacy-grid">
                      <span className="profile-hint">Your email stays private and is never shown to other members.</span>
                      <label className="profile-toggle"><input type="checkbox" {...toggle('showBio')} /> About you</label>
                      <label className="profile-toggle"><input type="checkbox" {...toggle('showVerse')} /> Memory verse</label>
                      <label className="profile-toggle"><input type="checkbox" {...toggle('showSchool')} /> School</label>
                      <label className="profile-toggle"><input type="checkbox" {...toggle('showCourse')} /> Course</label>
                    </div>
                  </div>
                  </>
                ) : (
                  <>
                    {displayProfile.memoryVerse && (
                      <div className="profile-section">
                        <span className="eyebrow">Memory verse</span>
                        <blockquote className="profile-verse">
                          <BookOpen size={16} />
                          <p>{displayProfile.memoryVerse}</p>
                        </blockquote>
                      </div>
                    )}
                    {displayProfile.bio && (
                      <div className="profile-section">
                        <p className="profile-bio">{displayProfile.bio}</p>
                      </div>
                    )}
                    {!displayProfile.memoryVerse && !displayProfile.bio && !displayProfile.school && !displayProfile.course && !displayProfile.email && (
                      <div className="profile-section profile-empty">
                        <Lock size={18} />
                        <p>This study buddy keeps most profile details private.</p>
                      </div>
                    )}
                  </>
                )}


            </>
          )}
        </div>
        <div className="profile-panel-foot">
          {isMe ? (
            <button type="button" className="btn btn-primary" onClick={() => void saveProfile()} disabled={saving || !form}>
              {saving ? <LoaderCircle size={15} className="spin" /> : <Save size={15} />}
              {saving ? 'Saving…' : 'Save changes'}
            </button>
          ) : (
            <button type="button" className="btn btn-primary" onClick={() => onOpenChat?.(displayProfile.id)}>
              <MessageCircle size={15} /> Message {displayProfile.name?.split(' ')[0] || 'study buddy'}
            </button>
          )}
        </div>
      </section>
    </div>
  );
}
