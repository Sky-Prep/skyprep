import { parentStorage, storage } from '../storage.js';
import { Component, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { callLogMatches, dedupeCallLogs } from '../callLogs.js';
import {
  Archive,
  ArrowDown,
  ArrowLeft,
  Ban,
  Bell,
  BellOff,
  Bookmark,
  BookmarkMinus,
  Camera,
  Check,
  CheckCheck,
  ChevronRight,
  Cloud,
  Copy,
  Download,
  EyeOff,
  FileText,
  Forward,
  Heart,
  Image as ImageIcon,
  ImagePlus,
  Images,
  LoaderCircle,
  LockKeyhole,
  LogOut,
  Maximize2,
  MessageSquare,
  Monitor,
  MonitorOff,
  Minimize2,
  Mic,
  MicOff,
  MoreHorizontal,
  MoreVertical,
  Palette,
  Paperclip,
  Pencil,
  Phone,
  PhoneIncoming,
  PhoneMissed,
  PhoneOff,
  PhoneOutgoing,
  PictureInPicture2,
  Pin,
  PinOff,
  Plus,
  QrCode,
  Reply,
  Save,
  Search,
  Send,
  Settings2,
  ShieldCheck,
  Smile,
  SmilePlus,
  Sparkles,
  Square,
  Trash2,
  UserMinus,
  UserPlus,
  UserRound,
  Users,
  Video,
  VideoOff,
  Volume2,
  VolumeX,
  Play,
  Pause,
  X,
} from 'lucide-react';
import { api, fileUrl, formatBytes, formatTime, setToken } from '../api.js';
import { connectRealtime } from '../supabaseRealtime.js';
import { clearSupabaseSession, getAccessToken } from '../supabase.js';
import { Avatar } from './Avatar.jsx';
import { StoriesRail, StoryComposer, StoryReplyCard, StoryViewer, storyIsLive } from './Stories.jsx';
import { decryptConversation, decryptFile, decryptMessage } from '../e2e.js';
import { canEditMessage, messageEditRemaining } from '../messageEdit.js';
import { filesFromClipboard } from '../clipboardFiles.js';
import { PinLock } from './PinLock.jsx';
import { clearTrustedDevice, isTrustedDevice } from '../chatPin.js';
import { ChatBackground, BACKGROUND_PRESETS, preparePhotoPair } from './ChatBackground.jsx';
import { NoteCloud, ProfilePanel } from './ProfilePanel.jsx';
import { NoteSheet } from './NoteSheet.jsx';
import { ProfileNoteComposer } from './ProfileNoteComposer.jsx';
import { playChatChime, playReactionPop, playTypingTone, startRingtone, stopRingtone, unlockChatSound } from '../sound.js';
import { isActiveNow, presenceLabel, usePresenceClock } from '../presence.js';
import { APP_THEMES, applyAppTheme, readAppTheme, saveAppTheme } from '../themes.js';
import { missingSavedIds, removeSavedId, savedMessagesFor, toggleSavedId } from '../savedMessages.js';
import { addRecentReaction, normalizeRecentReactions } from '../recentReactions.js';
import { sortConversations } from '../conversationSort.js';
import {
  BuddyQrPanel,
  ContactCard,
  DevotionCard,
  DevotionModal,
  ForwardModal,
  QrCode as QrImage,
  copyText,
  encodeBuddy,
} from './MessageExtras.jsx';

const TURN_URL = import.meta.env.VITE_TURN_URL || '';
const TURN_USER = import.meta.env.VITE_TURN_USER || '';
const TURN_PASS = import.meta.env.VITE_TURN_PASS || '';
const TURN_API = import.meta.env.VITE_TURN_API || '';
const TURN_FALLBACK = [];
let dynamicTurnServers = [];
let dynamicTurnPromise = null;
let dynamicTurnFetchedAt = 0;
const COMPOSER_EMOJIS = ['😊', '❤️', '🙏', '👍', '🎉', '😍', '😂', '🥹', '✨', '💙', '📚', '✅', '🔥', '😭', '🤍', '🌻', '☀️', '🕊️', '💪', '🙌', '😅', '🤗', '🌟', '💐'];
const STUN_FALLBACK = [
  'stun:stun.l.google.com:19302',
  'stun:stun1.l.google.com:19302',
  'stun:stun.cloudflare.com:3478',
  'stun:global.stun.twilio.com:3478',
];
const REACTIONS = ['👍', '❤️', '😂', '😮', '😢', '🙏'];
const DEFAULT_QUICK_EMOJI = '👍';
const RECENT_REACTIONS_KEY = 'skychat.recentReactions';

function recentReactionsKey(userId) {
  return `${RECENT_REACTIONS_KEY}.${userId || 'guest'}`;
}

function readRecentReactions(userId) {
  try {
    const raw = storage.getItem(recentReactionsKey(userId));
    return normalizeRecentReactions(raw ? JSON.parse(raw) : [], REACTIONS);
  } catch {
    return [];
  }
}

function writeRecentReactions(userId, list) {
  try {
    storage.setItem(recentReactionsKey(userId), JSON.stringify(list));
  } catch {
    // A full cache must not block reacting.
  }
}

function isTestProfile(person) {
  const email = String(person?.email || '').toLowerCase();
  const name = String(person?.name || '').toLowerCase();
  return email.startsWith('skyprep.test') || email.startsWith('skyprep_test') || name.includes('skyprep test');
}

function firstGrapheme(value) {
  const text = String(value || '').trim();
  if (!text) return '';
  try {
    const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
    return segmenter.segment(text)[Symbol.iterator]().next().value?.segment || '';
  } catch {
    return Array.from(text)[0] || '';
  }
}

function formatCallDuration(seconds = 0) {
  const total = Math.max(0, Math.round(Number(seconds) || 0));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hours) return `${hours}:${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  return `${minutes}:${String(secs).padStart(2, '0')}`;
}

function validTurnUrl(url) {
  if (!/^(stuns?|turns?):/i.test(url)) return false;
  const port = url.match(/:(\d+)(?:\?|$)/);
  return !port || (Number(port[1]) > 0 && Number(port[1]) <= 65535);
}

function turnUrls() {
  const configured = TURN_URL.split(',')
    .map((url) => url.trim())
    .filter(validTurnUrl);
  return configured.length ? configured : TURN_FALLBACK;
}

function turnServerList(data) {
  if (Array.isArray(data)) return data;
  if (Array.isArray(data?.iceServers)) return data.iceServers;
  return [];
}

function withTimeout(promise, ms, message) {
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => reject(new Error(message)), ms);
    promise.then(
      (value) => { window.clearTimeout(timer); resolve(value); },
      (error) => { window.clearTimeout(timer); reject(error); },
    );
  });
}

function warmTurnServers() {
  if (!TURN_API) return Promise.resolve(turnUrls().length > 0);
  if (dynamicTurnPromise && (!dynamicTurnFetchedAt || Date.now() - dynamicTurnFetchedAt < 12 * 60 * 60 * 1000)) {
    return dynamicTurnPromise;
  }
  dynamicTurnPromise = withTimeout(
    getAccessToken()
      .catch(() => '')
      .then((token) => fetch(TURN_API, {
        cache: 'no-store',
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      }))
      .then((response) => {
        if (!response.ok) throw new Error(`TURN credentials failed: ${response.status}`);
        return response.json();
      })
      .then((data) => {
        dynamicTurnServers = turnServerList(data)
          .map((server) => {
            const urls = (Array.isArray(server?.urls) ? server.urls : [server?.urls])
              .filter((url) => /^turns?:/i.test(String(url || '')));
            return urls.length ? { urls, username: server.username, credential: server.credential } : null;
          })
          .filter(Boolean);
        dynamicTurnFetchedAt = dynamicTurnServers.length ? Date.now() : 0;
        return turnUrls().length > 0 || dynamicTurnServers.length > 0;
      }),
    7000,
    'TURN credentials timed out',
  ).catch(() => {
    dynamicTurnServers = [];
    dynamicTurnPromise = null;
    dynamicTurnFetchedAt = 0;
    return false;
  });
  return dynamicTurnPromise;
}

function rtcConfiguration() {
  const turnServers = turnUrls();
  const iceServers = [
    { urls: STUN_FALLBACK },
    ...(turnServers.length ? [{ urls: turnServers, username: TURN_USER, credential: TURN_PASS }] : []),
    ...dynamicTurnServers,
  ];
  return {
    iceServers,
    iceCandidatePoolSize: 10,
    iceTransportPolicy: 'all',
    bundlePolicy: 'max-bundle',
    rtcpMuxPolicy: 'require',
  };
}

function waitForIceGathering(pc, timeout = 2500) {
  if (!pc || pc.iceGatheringState === 'complete') return Promise.resolve();
  return new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      pc.removeEventListener?.('icegatheringstatechange', onChange);
      window.clearTimeout(timer);
      resolve();
    };
    const onChange = () => {
      if (pc.iceGatheringState === 'complete') finish();
    };
    pc.addEventListener?.('icegatheringstatechange', onChange);
    const timer = window.setTimeout(finish, timeout);
    if (pc.iceGatheringState === 'complete') finish();
  });
}

function sdpHasVideo(description) {
  return /^m=video /m.test(description?.sdp || '');
}

function ensureVideoSender(pc) {
  let sender = pc.getSenders().find((item) => item.track?.kind === 'video' || item.__skychatVideo);
  if (!sender) {
    const transceiver = pc.addTransceiver('video', { direction: 'sendrecv' });
    sender = transceiver.sender;
    sender.__skychatVideo = true;
  }
  return sender;
}

const CONVERSATION_CACHE = 'skychat.cache.conversations';
const MESSAGE_CACHE_PREFIX = 'skychat.cache.messages.';
const CACHE_LIMIT = 200;

function readCache(key) {
  try {
    const raw = storage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function writeCache(key, value) {
  try {
    storage.setItem(key, JSON.stringify(value));
  } catch {
    // A full or unavailable cache must not stop live chat.
  }
}

function cacheMessages(conversationId, messages) {
  if (!conversationId || !Array.isArray(messages)) return;
  writeCache(`${MESSAGE_CACHE_PREFIX}${conversationId}`, messages.slice(-CACHE_LIMIT));
}

function cacheMessage(conversationId, message) {
  if (!conversationId || !message?.id) return;
  const key = `${MESSAGE_CACHE_PREFIX}${conversationId}`;
  const cached = readCache(key);
  const list = Array.isArray(cached) ? cached : [];
  if (list.some((item) => item.id === message.id)) return;
  cacheMessages(conversationId, [...list, message]);
}

function updateCachedMessage(conversationId, message) {
  if (!conversationId || !message?.id) return;
  const key = `${MESSAGE_CACHE_PREFIX}${conversationId}`;
  const cached = readCache(key);
  if (!Array.isArray(cached)) return;
  cacheMessages(conversationId, cached.map((item) => (item.id === message.id ? { ...item, ...message } : item)));
}

function unsentPatch(messageId) {
  return {
    id: messageId,
    body: '',
    kind: 'unsent',
    meta: {},
    encrypted: false,
    replyTo: null,
    file: null,
    reactions: [],
    deletedAt: new Date().toISOString(),
  };
}

function markCachedUnsent(conversationId, messageId) {
  updateCachedMessage(conversationId, unsentPatch(messageId));
}

function removeCachedConversation(conversationId) {
  if (!conversationId) return;
  clearCachedMessages(conversationId);
  const cached = readCache(CONVERSATION_CACHE);
  if (Array.isArray(cached)) {
    writeCache(CONVERSATION_CACHE, cached.filter((conversation) => conversation.id !== conversationId));
  }
}

function clearCachedMessages(conversationId) {
  if (!conversationId) return;
  try {
    storage.removeItem(`${MESSAGE_CACHE_PREFIX}${conversationId}`);
  } catch {
    // Cache cleanup is best effort.
  }
}

function readChatBackground(conversationId) {
  try {
    const raw = storage.getItem(`skychat.chatbg.${conversationId}`);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function mergeMessage(list, message) {
  if (!message) return list;
  if (list.some((item) => item.id === message.id)) return list;
  return [...list, message].sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
}


export function ChatApp({ token, user, onUserChange }) {
  const embedded = window.parent !== window;
  const [conversations, setConversations] = useState([]);
  const [activeId, setActiveId] = useState('');
  const [messages, setMessages] = useState([]);
  const [draft, setDraft] = useState('');
  const [attachments, setAttachments] = useState([]);
  const [draggingFiles, setDraggingFiles] = useState(false);
  const [sending, setSending] = useState(false);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [newMessageCount, setNewMessageCount] = useState(0);
  const [typing, setTyping] = useState('');
  const [error, setError] = useState('');
  const [toast, setToast] = useState('');
  const [newChat, setNewChat] = useState(false);
  const [newChatTab, setNewChatTab] = useState('search');
  const [groupNameDraft, setGroupNameDraft] = useState('');
  const [groupMemberIds, setGroupMemberIds] = useState([]);
  const [groupBusy, setGroupBusy] = useState(false);
  const [threadMenuOpen, setThreadMenuOpen] = useState(false);
  const [groupInfoOpen, setGroupInfoOpen] = useState(false);
  const [groupInfoName, setGroupInfoName] = useState('');
  const [groupInfoPhoto, setGroupInfoPhoto] = useState('');
  const [groupInfoPhotoThumb, setGroupInfoPhotoThumb] = useState('');
  const [groupInfoBusy, setGroupInfoBusy] = useState(false);
  const [sharedMediaOpen, setSharedMediaOpen] = useState(false);
  const [quickEmojiDraft, setQuickEmojiDraft] = useState('');
  const [quickEmojiOpen, setQuickEmojiOpen] = useState(false);
  const [blockedIds, setBlockedIds] = useState([]);
  const [blockedOpen, setBlockedOpen] = useState(false);
  const [appTheme, setAppTheme] = useState(() => readAppTheme());
  const [recording, setRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const [playingVoiceId, setPlayingVoiceId] = useState('');
  const [voiceProgress, setVoiceProgress] = useState(0);
  const [voiceDuration, setVoiceDuration] = useState(0);
  const [voiceMessageId, setVoiceMessageId] = useState('');
  const [search, setSearch] = useState('');
  const [people, setPeople] = useState([]);
  const [searching, setSearching] = useState(false);
  const [buddyCodeInput, setBuddyCodeInput] = useState('');
  const [buddyCodeBusy, setBuddyCodeBusy] = useState(false);
  const [mobileList, setMobileList] = useState(true);
  const [profileOpen, setProfileOpen] = useState(false);
  const [buddyProfileId, setBuddyProfileId] = useState('');
  const [noteComposerOpen, setNoteComposerOpen] = useState(false);
  const [noteSheetId, setNoteSheetId] = useState('');
  const [archivedOpen, setArchivedOpen] = useState(false);
  const [nickname, setNickname] = useState(user.name || '');
  const [nicknameBusy, setNicknameBusy] = useState(false);
  const [nicknameError, setNicknameError] = useState('');
  const [signingOut, setSigningOut] = useState(false);
  const [replyTo, setReplyTo] = useState(null);
  const [actionMessage, setActionMessage] = useState(null);
  const [editingMessage, setEditingMessage] = useState(null);
  const [editBody, setEditBody] = useState('');
  const [editBusy, setEditBusy] = useState(false);
  const [editError, setEditError] = useState('');
  const [customReactionOpen, setCustomReactionOpen] = useState(false);
  const [customReactionValue, setCustomReactionValue] = useState('');
  const [recentReactions, setRecentReactions] = useState(() => readRecentReactions(user.id));
  const [forwarding, setForwarding] = useState(null);
  const [devotionOpen, setDevotionOpen] = useState(false);
  const [contactOpen, setContactOpen] = useState(false);
  const [composerFocused, setComposerFocused] = useState(false);
  const [composerActionsOpen, setComposerActionsOpen] = useState(false);
  const [composerPlusOpen, setComposerPlusOpen] = useState(false);
  const [cameraMenuOpen, setCameraMenuOpen] = useState(false);
  const [composerEmojiOpen, setComposerEmojiOpen] = useState(false);
  const [webcamMode, setWebcamMode] = useState('');
  const [webcamReady, setWebcamReady] = useState(false);
  const [webcamBusy, setWebcamBusy] = useState(false);
  const [webcamRecording, setWebcamRecording] = useState(false);
  const [webcamSaving, setWebcamSaving] = useState(false);
  const [webcamSeconds, setWebcamSeconds] = useState(0);
  const [webcamError, setWebcamError] = useState('');
  const [locked, setLocked] = useState(true);
  const [bgOpen, setBgOpen] = useState(false);
  const [chatBg, setChatBg] = useState(null);
  const [deleteChatOpen, setDeleteChatOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [rowMenu, setRowMenu] = useState('');
  const [soundOn, setSoundOn] = useState(() => storage.getItem('skychat.sound') !== 'off');
  const [stories, setStories] = useState([]);
  const [storiesLoading, setStoriesLoading] = useState(false);
  const [storyComposer, setStoryComposer] = useState(false);
  const [storyDraft, setStoryDraft] = useState(null);
  const [storyView, setStoryView] = useState(null);
  const [call, setCall] = useState(null);
  usePresenceClock();
  const [callMinimized, setCallMinimized] = useState(false);
  const [embeddedActive, setEmbeddedActive] = useState(!embedded);
  const [cameras, setCameras] = useState([]);
  const [muted, setMuted] = useState(false);
  const [cameraOff, setCameraOff] = useState(false);
  const [mediaViewer, setMediaViewer] = useState(null);
  const [nicknameOpen, setNicknameOpen] = useState(false);
  const [nicknameDraft, setNicknameDraft] = useState('');
  const [selfNicknameDraft, setSelfNicknameDraft] = useState('');
  const [nicknameSaving, setNicknameSaving] = useState(false);
  const [nicknameSaveError, setNicknameSaveError] = useState('');
  const [messageSearch, setMessageSearch] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [savedIds, setSavedIds] = useState([]);
  const [hiddenIds, setHiddenIds] = useState([]);
  const [savedOpen, setSavedOpen] = useState(false);
  const [mutedChats, setMutedChats] = useState(() => {
    try {
      return JSON.parse(storage.getItem('skychat.muted') || '[]');
    } catch {
      return [];
    }
  });

  const socketRef = useRef(null);
  const activeIdRef = useRef('');
  const conversationsRef = useRef([]);
  const mutedChatsRef = useRef(mutedChats);
  const actionMessageRef = useRef(null);
  const composerRef = useRef(null);
  const messagesRef = useRef(null);
  const messageScrollRef = useRef({ conversationId: '', lastMessageId: '', lastCount: 0, nearBottom: true });
  const fileRef = useRef(null);
  const mediaRef = useRef(null);
  const cameraPhotoRef = useRef(null);
  const cameraVideoRef = useRef(null);
  const webcamVideoRef = useRef(null);
  const webcamStreamRef = useRef(null);
  const webcamRecorderRef = useRef(null);
  const webcamChunksRef = useRef([]);
  const webcamTimerRef = useRef(0);
  const webcamDiscardRef = useRef(false);
  const dragDepthRef = useRef(0);
  const pickerOpenRef = useRef(false);
  const pickerGuardUntilRef = useRef(0);
  const typingTimer = useRef(0);
  const typingClearRef = useRef(0);
  const typingPresenceRef = useRef(0);
  const typingSoundRef = useRef(0);
  const pcRef = useRef(null);
  const localStreamRef = useRef(null);
  const audioSenderRef = useRef(null);
  const remoteStreamRef = useRef(null);
  const callRef = useRef(null);
  const callTimeoutRef = useRef(0);
  const callRetryRef = useRef(0);
  const answerRetryRef = useRef(0);
  const iceSendQueueRef = useRef(Promise.resolve());
  const iceStatsRef = useRef({});
  const pipWindowRef = useRef(null);
  const parentPipOpenRef = useRef(false);
  const mutedRef = useRef(false);
  const cameraOffRef = useRef(false);
  const callLogDoneRef = useRef(false);
  const toastTimerRef = useRef(0);
  const lockedRef = useRef(true);
  lockedRef.current = locked;
  mutedRef.current = muted;
  cameraOffRef.current = cameraOff;
  const pendingIce = useRef([]);
  useEffect(() => () => {
    if (callRetryRef.current) window.clearInterval(callRetryRef.current);
  }, []);
  const groupPcRef = useRef(new Map());
  const groupPendingIceRef = useRef(new Map());
  const groupAudioSendersRef = useRef(new Map());
  const remoteVideoRef = useRef(null);
  const localVideoRef = useRef(null);
  const profileRef = useRef(null);
  const profileButtonRef = useRef(null);
  const embeddedActiveRef = useRef(!embedded);
  embeddedActiveRef.current = embeddedActive;
  const longPressRef = useRef({ timer: 0, x: 0, y: 0, fired: false });
  const groupPhotoRef = useRef(null);
  const mediaRecorderRef = useRef(null);
  const recordChunksRef = useRef([]);
  const recordStreamRef = useRef(null);
  const recordTimerRef = useRef(0);
  const screenStreamRef = useRef(null);
  const cameraStreamRef = useRef(null);
  const voiceAudioRef = useRef(null);
  const blockedIdsRef = useRef([]);

  blockedIdsRef.current = blockedIds;

  useEffect(() => {
    void warmTurnServers();
  }, []);

  useEffect(() => {
    let stopped = false;
    const ping = () => {
      if (stopped) return;
      api('/api/presence', { method: 'POST' }).catch(() => {});
    };
    ping();
    const timer = window.setInterval(ping, 45000);
    const onVisible = () => {
      if (document.visibilityState === 'visible') ping();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      stopped = true;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);

  const active = conversations.find((conversation) => conversation.id === activeId) || null;
  const activePeer = active?.peer || null;
  const buddyIds = useMemo(
    () => new Set(conversations.map((conversation) => conversation.peer?.id).filter(Boolean)),
    [conversations]
  );
  const attachmentPreviews = useMemo(() => {
    if (!attachments.length || typeof URL === 'undefined') return [];
    return attachments.map((file) => ({
      file,
      type: file.type,
      url: URL.createObjectURL(file),
    }));
  }, [attachments]);

  useEffect(() => {
    return () => {
      attachmentPreviews.forEach((preview) => URL.revokeObjectURL(preview.url));
    };
  }, [attachmentPreviews]);

  const pickerGuardActive = () =>
    pickerOpenRef.current || Date.now() < pickerGuardUntilRef.current;

  const beginFilePick = (ref) => {
    pickerOpenRef.current = true;
    pickerGuardUntilRef.current = Date.now() + 2 * 60_000;
    if (ref.current) {
      ref.current.value = '';
      ref.current.click();
    }
  };

  const finishFilePick = () => {
    pickerOpenRef.current = false;
    pickerGuardUntilRef.current = Date.now() + 2500;
  };

  const chooseAttachments = (event) => {
    finishFilePick();
    const picked = Array.from(event.target.files || []);
    if (!picked.length) return;
    setAttachments((current) => [...current, ...picked]);
    event.target.value = '';
  };

  const dragHasFiles = (event) => Array.from(event.dataTransfer?.types || []).includes('Files');

  const clearDragOverlay = () => {
    dragDepthRef.current = 0;
    setDraggingFiles(false);
  };

  useEffect(() => {
    window.addEventListener('dragend', clearDragOverlay);
    window.addEventListener('drop', clearDragOverlay);
    window.addEventListener('blur', clearDragOverlay);
    return () => {
      window.removeEventListener('dragend', clearDragOverlay);
      window.removeEventListener('drop', clearDragOverlay);
      window.removeEventListener('blur', clearDragOverlay);
    };
  }, []);

  const handleDragEnter = (event) => {
    if (!active || !dragHasFiles(event)) return;
    event.preventDefault();
    dragDepthRef.current += 1;
    setDraggingFiles(true);
  };

  const handleDragOver = (event) => {
    if (!active || !dragHasFiles(event)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
  };

  const handleDragLeave = (event) => {
    if (!dragDepthRef.current) return;
    event.preventDefault();
    // relatedTarget is null when the pointer leaves the browser window.
    if (event.relatedTarget && event.currentTarget.contains(event.relatedTarget)) return;
    clearDragOverlay();
  };

  const addAttachments = (files) => {
    const next = files.filter(Boolean);
    if (next.length) setAttachments((current) => [...current, ...next]);
  };

  const handleDrop = (event) => {
    event.preventDefault();
    clearDragOverlay();
    if (!active) return;
    addAttachments(Array.from(event.dataTransfer?.files || []));
  };

  const removeAttachment = (index) => {
    setAttachments((current) => current.filter((_, itemIndex) => itemIndex !== index));
  };

  const clearAttachments = () => {
    setAttachments([]);
    if (fileRef.current) fileRef.current.value = '';
    if (mediaRef.current) mediaRef.current.value = '';
    if (cameraPhotoRef.current) cameraPhotoRef.current.value = '';
    if (cameraVideoRef.current) cameraVideoRef.current.value = '';
  };
  const displayName = (conversation) => (
    conversation?.kind === 'group'
      ? conversation?.name || 'Study group'
      : conversation?.peer?.name || 'Someone'
  );
  const memberName = (memberId, fallback = '') => {
    const member = active?.members?.find((item) => item.id === memberId);
    return member?.nickname || member?.name || fallback;
  };
  const activeDisplayName = displayName(active);
  const activeIsGroup = active?.kind === 'group';
  const activePeerDisplay = activePeer ? { ...activePeer, name: activeDisplayName } : activePeer;
  const activeAvatar = activeIsGroup
    ? { name: activeDisplayName, avatarUrl: active?.photo || '', accent: 'sky' }
    : activePeerDisplay;
  const composerCompact = (composerFocused || Boolean(draft.trim())) && !composerActionsOpen;

  useEffect(() => {
    if (embedded) return undefined;
    applyAppTheme(appTheme);
    if (appTheme !== 'system' || !window.matchMedia) return undefined;
    const query = window.matchMedia('(prefers-color-scheme: dark)');
    const sync = () => applyAppTheme('system');
    query.addEventListener?.('change', sync);
    return () => query.removeEventListener?.('change', sync);
  }, [appTheme, embedded]);

  useEffect(() => {
    let live = true;
    if (locked) return undefined;
    api('/api/blocks')
      .then((result) => { if (live) setBlockedIds(result.blockedIds || []); })
      .catch(() => {});
    return () => { live = false; };
  }, [locked]);

  useEffect(() => () => {
    window.clearInterval(recordTimerRef.current);
    recordStreamRef.current?.getTracks().forEach((track) => track.stop());
    if (mediaRecorderRef.current) {
      mediaRecorderRef.current.onstop = null;
      if (mediaRecorderRef.current.state === 'recording') mediaRecorderRef.current.stop();
    }
  }, []);

  const setCallState = (next) => {
    callRef.current = next;
    setCall(next);
  };

  const revealRemoteVideo = () => {
    const current = callRef.current;
    if (!current || current.video) return;
    const next = { ...current, video: true };
    callRef.current = next;
    setCall((value) => (value ? { ...value, video: true } : value));
  };

  const acceptRenegotiation = async (pc, payload, remoteId = '') => {
    const polite = String(user.id) > String(payload.from?.id || '');
    if (!polite && pc.signalingState !== 'stable') return;
    if (pc.signalingState !== 'stable') {
      try { await pc.setLocalDescription({ type: 'rollback' }); } catch { /* peer already moved on */ }
    }
    await pc.setRemoteDescription(payload.sdp);
    const queued = remoteId
      ? (groupPendingIceRef.current.get(remoteId) || []).splice(0)
      : pendingIce.current.splice(0);
    for (const candidate of queued) await pc.addIceCandidate(candidate);
    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    socketRef.current?.emit('call:answer', {
      conversationId: payload.conversationId,
      ...(remoteId ? { to: remoteId } : {}),
      sdp: pc.localDescription || answer,
      renegotiate: true,
    });
  };

  const negotiateVideo = async (pc, conversationId, remoteId = '') => {
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    socketRef.current?.emit('call:offer', {
      conversationId,
      ...(remoteId ? {
        to: remoteId,
        group: true,
        groupName: callRef.current?.peer?.name || 'Study group',
        members: (callRef.current?.members || []).map(({ alias, ...member }) => ({ ...member, name: member.nickname || member.name })),
      } : {}),
      callId: callRef.current?.callId,
      sdp: pc.localDescription || offer,
      video: true,
      renegotiate: true,
    });
  };

  const showToast = (message, duration = 3800) => {
    window.clearTimeout(toastTimerRef.current);
    setToast(message);
    toastTimerRef.current = window.setTimeout(() => setToast(''), duration);
  };

  useEffect(() => {
    setNickname(user.name || '');
  }, [user.name]);

  useEffect(() => {
    setComposerFocused(false);
    setComposerActionsOpen(false);
    setComposerPlusOpen(false);
    setCameraMenuOpen(false);
    setComposerEmojiOpen(false);
  }, [activeId]);

  useEffect(() => {
    const input = composerRef.current;
    if (!input) return;
    input.style.height = 'auto';
    input.style.height = `${Math.min(input.scrollHeight, 120)}px`;
    input.style.overflowY = input.scrollHeight > 120 ? 'auto' : 'hidden';
  }, [draft]);

  useEffect(() => {
    if (!composerPlusOpen && !cameraMenuOpen && !composerEmojiOpen) return undefined;
    const closeMenus = (event) => {
      if (event.target.closest?.('.composer')) return;
      setComposerPlusOpen(false);
      setCameraMenuOpen(false);
      setComposerEmojiOpen(false);
    };
    document.addEventListener('pointerdown', closeMenus);
    return () => document.removeEventListener('pointerdown', closeMenus);
  }, [composerPlusOpen, cameraMenuOpen, composerEmojiOpen]);

  useEffect(() => {
    if (!profileOpen) return undefined;
    const closeOnOutside = (event) => {
      if (profileRef.current?.contains(event.target) || profileButtonRef.current?.contains(event.target)) return;
      setProfileOpen(false);
    };
    const closeOnEscape = (event) => {
      if (event.key === 'Escape') setProfileOpen(false);
    };
    document.addEventListener('mousedown', closeOnOutside);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('mousedown', closeOnOutside);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [profileOpen]);

  const saveNickname = async () => {
    const next = nickname.trim().replace(/\s+/g, ' ');
    if (!next) {
      setNicknameError('Add a nickname first.');
      return;
    }
    if (next === user.name) {
      setProfileOpen(false);
      return;
    }
    setNicknameBusy(true);
    setNicknameError('');
    try {
      const result = await api('/api/me', { method: 'PATCH', body: { nickname: next } });
      onUserChange?.(result.user);
      setNickname(result.user?.name || next);
      setProfileOpen(false);
      void sendSystemNotice(`${user.name || 'Your study buddy'} changed their nickname to ${result.user?.name || next}.`);
      showToast('Nickname saved.');
    } catch (error) {
      setNicknameError(error instanceof Error ? error.message : 'Could not save the nickname.');
    } finally {
      setNicknameBusy(false);
    }
  };

  const openBuddyProfile = (person) => {
    const id = typeof person === 'string' ? person : person?.id;
    if (!id) return;
    setBuddyProfileId(id);
    setProfileOpen(false);
    setRowMenu('');
    setThreadMenuOpen(false);
  };

  const setConversationArchived = async (conversation, archived = !conversation?.archived) => {
    if (!conversation?.id) return;
    try {
      const result = await api(`/api/conversations/${conversation.id}/archive`, {
        method: 'PATCH',
        body: { archived },
      });
      setConversations((current) => current.map((item) => (
        item.id === conversation.id ? { ...item, ...result.conversation } : item
      )));
      setRowMenu('');
      setThreadMenuOpen(false);
      showToast(archived ? 'Chat archived.' : 'Chat restored.');
    } catch (err) {
      showToast(err.message);
    }
  };

  const setConversationPinned = async (conversation, pinned = !conversation?.pinned) => {
    if (!conversation?.id) return;
    try {
      const result = await api(`/api/conversations/${conversation.id}/pin`, {
        method: 'PATCH',
        body: { pinned },
      });
      setConversations((current) => current.map((item) => (
        item.id === conversation.id ? { ...item, ...result.conversation } : item
      )));
      setRowMenu('');
      setThreadMenuOpen(false);
      showToast(pinned ? 'Chat pinned to the top.' : 'Chat unpinned.');
    } catch (err) {
      showToast(err.message);
    }
  };

  const openProfileChat = async (personId) => {
    if (!personId) return;
    setBuddyProfileId('');
    const existing = conversations.find((item) => item.kind !== 'group' && item.peer?.id === personId);
    if (existing) {
      if (existing.archived) await setConversationArchived(existing, false);
      await openConversation(existing.id, existing);
      return;
    }
    try {
      const result = await api('/api/conversations', { body: { peerId: personId } });
      await loadConversations();
      await openConversation(result.conversation.id, result.conversation);
    } catch (err) {
      showToast(err.message);
    }
  };

  const openContactNickname = () => {
    if (!active) return;
    const peer = active.members?.find((member) => member.id === activePeer?.id);
    setNicknameDraft(peer?.nickname || active.peer?.nickname || '');
    setSelfNicknameDraft(active.myNickname || active.members?.find((member) => member.id === user.id)?.nickname || '');
    setNicknameSaveError('');
    setNicknameOpen(true);
  };

  const saveContactNickname = async (overrideSelf = null, overridePeer = null) => {
    if (!active || nicknameSaving) return;
    const next = String(overridePeer ?? nicknameDraft).trim().replace(/\s+/g, ' ');
    const selfNext = String(overrideSelf ?? selfNicknameDraft).trim().replace(/\s+/g, ' ');
    const conversationId = active.id;
    setNicknameSaving(true);
    setNicknameSaveError('');
    try {
      const result = await api(`/api/conversations/${conversationId}/nicknames`, {
        method: 'PUT',
        body: activeIsGroup
          ? { selfNickname: selfNext }
          : { selfNickname: selfNext, peerNickname: next },
      });
      setConversations((current) => current.map((item) => (
        item.id === conversationId && result.conversation ? result.conversation : item
      )));
      await loadConversations();
      const previousSelf = active.myNickname
        || active.members?.find((member) => member.id === user.id)?.nickname
        || '';
      const peerMember = active.members?.find((member) => member.id === activePeer?.id);
      const previousPeer = peerMember?.nickname || active.peer?.nickname || '';
      const who = user.name || 'Your study buddy';
      if (selfNext !== previousSelf) {
        void sendSystemNotice(selfNext
          ? `${who} changed their nickname in this chat to ${selfNext}.`
          : `${who} cleared their nickname in this chat.`);
      }
      if (!activeIsGroup && next !== previousPeer) {
        const peerName = peerMember?.name || activePeer?.name || 'your study buddy';
        void sendSystemNotice(next
          ? `${who} set ${peerName}'s nickname in this chat to ${next}.`
          : `${who} cleared ${peerName}'s nickname in this chat.`);
      }
      setNicknameOpen(false);
      showToast('Names saved for this chat.');
    } catch (error) {
      setNicknameSaveError(error instanceof Error ? error.message : 'Could not save those names.');
    } finally {
      setNicknameSaving(false);
    }
  };

  const clearLocalChatData = () => {
    try {
      const keys = [];
      for (let index = 0; index < storage.length; index += 1) {
        const key = storage.key(index);
        if (key && (key.startsWith('skychat.cache.')
          || key.startsWith('skychat.chatbg.')
          || key.startsWith('skychat.saved.')
          || key.startsWith('skychat.hidden.'))) keys.push(key);
      }
      keys.forEach((key) => storage.removeItem(key));
    } catch {
      // The reload below still ends the session even if storage is unavailable.
    }
  };

  const signOut = async () => {
    setSigningOut(true);
    try {
      await clearTrustedDevice(user.id);
      await clearSupabaseSession();
      clearLocalChatData();
    } finally {
      setToken('');
      if (window.parent !== window) {
        window.parent.postMessage({ type: 'skychat:signout' }, '*');
      }
      setProfileOpen(false);
      window.location.reload();
    }
  };

  const loadConversations = useCallback(async () => {
    if (lockedRef.current) return;
    try {
      const result = await api('/api/conversations');
      writeCache(CONVERSATION_CACHE, result.conversations);
      const decrypted = await Promise.all(
        result.conversations.map((conversation) => decryptConversation(conversation, user.id))
      );
      setConversations(decrypted.filter((conversation) => !isTestProfile(conversation.peer)));
    } catch (err) {
      const cached = readCache(CONVERSATION_CACHE);
      if (Array.isArray(cached) && cached.length) {
        const decrypted = (await Promise.all(
          cached.map((conversation) => decryptConversation(conversation, user.id).catch(() => null))
        )).filter(Boolean);
        setConversations(decrypted.filter((conversation) => !isTestProfile(conversation.peer)));
        setError('You are offline. Showing your saved conversations.');
      } else {
        setError(err.message);
      }
    }
  }, [user.id]);

  const loadStories = useCallback(async () => {
    if (lockedRef.current) return;
    setStoriesLoading(true);
    try {
      const result = await api('/api/stories');
      setStories(result.stories.filter(storyIsLive));
    } catch {
      setStories([]);
    } finally {
      setStoriesLoading(false);
    }
  }, []);

  useEffect(() => {
    if (locked) return;
    loadConversations();
    loadStories();
  }, [locked, loadConversations, loadStories]);

  useEffect(() => {
    if (locked) return undefined;
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') loadConversations();
    }, 60000);
    return () => window.clearInterval(timer);
  }, [locked, loadConversations]);

  useEffect(() => {
    const pruneExpiredStories = () => {
      setStories((current) => {
        const next = current.filter(storyIsLive);
        return next.length === current.length ? current : next;
      });
      setStoryView((current) => {
        if (!current) return current;
        const next = current.stories.filter(storyIsLive);
        if (next.length === current.stories.length) return current;
        if (!next.length) return null;
        return { ...current, stories: next, index: Math.min(current.index, next.length - 1) };
      });
    };
    pruneExpiredStories();
    const timer = window.setInterval(pruneExpiredStories, 30_000);
    window.addEventListener('focus', pruneExpiredStories);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', pruneExpiredStories);
    };
  }, []);

  useEffect(() => {
    if (!locked) return;
    setActiveId('');
    activeIdRef.current = '';
    setMessages([]);
    setActionMessage(null);
    setReplyTo(null);
    setMobileList(true);
  }, [locked]);

  useEffect(() => {
    cancelVoiceRecording();
    setRowMenu('');
    setThreadMenuOpen(false);
    setGroupInfoOpen(false);
    setSharedMediaOpen(false);
  }, [activeId]);

  useEffect(() => {
    if (!threadMenuOpen) return undefined;
    const closeMenu = (event) => {
      if (!event.target.closest('.thread-actions')) setThreadMenuOpen(false);
    };
    document.addEventListener('pointerdown', closeMenu);
    return () => document.removeEventListener('pointerdown', closeMenu);
  }, [threadMenuOpen]);

  useEffect(() => {
    if (!rowMenu) return undefined;
    const closeMenu = (event) => {
      if (!event.target.closest('.conversation-more-wrap')) setRowMenu('');
    };
    document.addEventListener('pointerdown', closeMenu);
    return () => document.removeEventListener('pointerdown', closeMenu);
  }, [rowMenu]);

  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return undefined;
    const syncHeight = () => {
      document.documentElement.style.setProperty('--chat-app-height', `${Math.round(viewport.height)}px`);
    };
    syncHeight();
    viewport.addEventListener('resize', syncHeight);
    viewport.addEventListener('scroll', syncHeight);
    return () => {
      viewport.removeEventListener('resize', syncHeight);
      viewport.removeEventListener('scroll', syncHeight);
      document.documentElement.style.removeProperty('--chat-app-height');
    };
  }, []);

  useEffect(() => {
    const lockUnlessTrusted = async () => {
      if (await isTrustedDevice(user.id)) return;
      setLocked(true);
    };
    const onMessage = (event) => {
      if (event.data?.type === 'skychat:lock' && !pickerGuardActive() && !callRef.current) {
        void lockUnlessTrusted();
      }
    };
    const onVisibility = () => {
      if (document.hidden) {
        if (!pickerGuardActive() && !callRef.current) void lockUnlessTrusted();
        return;
      }
      if (pickerOpenRef.current) {
        pickerOpenRef.current = false;
        pickerGuardUntilRef.current = Date.now() + 2500;
      }
    };
    const onFocus = () => {
      if (!pickerOpenRef.current) return;
      // Keep the picker guard through the focus event; some mobile pickers
      // fire focus before the selected file reaches onChange.
      pickerGuardUntilRef.current = Date.now() + 2500;
    };
    const onGesture = () => unlockChatSound();
    window.addEventListener('message', onMessage);
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('focus', onFocus);
    window.addEventListener('pointerdown', onGesture, { once: true });
    window.addEventListener('keydown', onGesture, { once: true });
    return () => {
      window.removeEventListener('message', onMessage);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('pointerdown', onGesture);
      window.removeEventListener('keydown', onGesture);
    };
  }, [user.id]);

  useEffect(() => {
    setRecentReactions(readRecentReactions(user.id));
  }, [user.id]);

  useEffect(() => {
    if (!activeId) {
      setChatBg(null);
      return undefined;
    }
    let cancelled = false;
    const shared = conversations.find((item) => item.id === activeId)?.theme || null;
    if (shared) {
      setChatBg((current) => (JSON.stringify(current) === JSON.stringify(shared) ? current : shared));
      try {
        const raw = JSON.stringify(shared);
        storage.setItem(`skychat.chatbg.${activeId}`, raw);
        if (embedded) void parentStorage.setItem(`skychat.chatbg.${activeId}`, raw);
      } catch {
        /* keep the live copy */
      }
      return undefined;
    }
    setChatBg(readChatBackground(activeId));
    if (embedded) {
      parentStorage.getItem(`skychat.chatbg.${activeId}`).then((raw) => {
        if (cancelled || !raw) return;
        try {
          setChatBg(JSON.parse(raw));
        } catch {
          /* keep the local copy */
        }
      });
    }
    return () => {
      cancelled = true;
    };
  }, [activeId, embedded, conversations]);

  useEffect(() => {
    if (!activeId) return undefined;
    let cancelled = false;
    api(`/api/conversations/${activeId}`)
      .then(async (result) => {
        const conversation = result.conversation;
        if (!conversation || cancelled) return;
        if (conversation.photo?.startsWith('data:image/')
          && (!conversation.photoThumb || conversation.photo.length > 300_000)) {
          try {
            const pair = await preparePhotoPair(conversation.photo, {
              max: 512, thumbMax: 96, quality: 0.8, thumbQuality: 0.7,
            });
            await api(`/api/conversations/${activeId}`, {
              method: 'PATCH',
              body: { photo: pair.url, photoThumb: pair.thumb },
            });
            conversation.photo = pair.url;
            conversation.photoThumb = pair.thumb;
          } catch {
            // Keep the original group photo if the one-time resize fails.
          }
        }
        const theme = conversation.theme;
        if (theme?.photo?.startsWith('data:image/') && theme.photo.length > 500_000) {
          try {
            const pair = await preparePhotoPair(theme.photo, {
              max: 1400, thumbMax: 800, quality: 0.78, thumbQuality: 0.7,
            });
            const nextTheme = { ...theme, photo: pair.url, photoThumb: pair.thumb };
            await api(`/api/conversations/${activeId}/theme`, { method: 'PUT', body: nextTheme });
            conversation.theme = nextTheme;
          } catch {
            // Keep the original theme if the one-time resize fails.
          }
        }
        if (cancelled) return;
        setConversations((current) => current.map((item) => item.id === activeId ? { ...item, ...conversation } : item));
        if (conversation.theme) setChatBg(conversation.theme);
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [activeId]);

  useEffect(() => {
    setSearchOpen(false);
    setMessageSearch('');
    if (!activeId) {
      setSavedIds([]);
      setHiddenIds([]);
      return;
    }
    try {
      setSavedIds(JSON.parse(storage.getItem(`skychat.saved.${activeId}`) || '[]'));
      setHiddenIds(JSON.parse(storage.getItem(`skychat.hidden.${activeId}`) || '[]'));
    } catch {
      setSavedIds([]);
      setHiddenIds([]);
    }
  }, [activeId]);

  useEffect(() => {
    mutedChatsRef.current = mutedChats;
  }, [mutedChats]);

  useEffect(() => {
    activeIdRef.current = activeId;
  }, [activeId]);

  useEffect(() => {
    actionMessageRef.current = actionMessage;
  }, [actionMessage]);

  useEffect(() => {
    conversationsRef.current = conversations;
  }, [conversations]);

  useEffect(() => {
    if (!messages.length || !conversations.length) return;
    const names = new Map();
    for (const conversation of conversations) {
      for (const member of conversation.members || []) {
        if (member?.id) names.set(`${conversation.id}:${member.id}`, member.nickname || member.name || '');
      }
    }
    setMessages((current) => {
      let changed = false;
      const next = current.map((message) => {
        const name = names.get(`${message.conversationId}:${message.senderId}`);
        if (!name || !message.sender || message.sender.name === name) return message;
        changed = true;
        return { ...message, sender: { ...message.sender, name } };
      });
      return changed ? next : current;
    });
  }, [conversations, messages.length]);

  useEffect(() => {
    const socket = connectRealtime({ token, user });
    socketRef.current = socket;

    socket.on('message:new', async (message) => {
      const conversation = conversationsRef.current.find((item) => item.id === message.conversationId);
      if (conversation?.clearedAt && message.createdAt
        && new Date(message.createdAt) <= new Date(conversation.clearedAt)) {
        return;
      }
      if (message.senderId !== user.id && message.kind !== 'system' && soundOn
        && !mutedChatsRef.current.includes(message.conversationId)) {
        playChatChime();
      }
      cacheMessage(message.conversationId, message);
      if (message.kind === 'call' && message.senderId !== user.id) {
        const activeCall = callRef.current;
        if (activeCall?.conversationId === message.conversationId && callLogMatches(message, activeCall)) {
          const call = message.meta?.call || {};
          const reason = call.status === 'declined' ? 'declined' : 'hangup';
          cleanupCall(false, reason, { reason, duration: call.duration });
        }
      }
      if (lockedRef.current) return;
      let next = message;
      if (message.encrypted && conversation) {
        next = await decryptMessage(conversation, message, user.id);
      }
      if (message.conversationId === activeIdRef.current) {
        setMessages((current) => mergeMessage(current, next));
        if (message.senderId !== user.id && !lockedRef.current) {
          socket.emit('conversation:read', { conversationId: message.conversationId });
        }
      }
      loadConversations();
    });
    socket.on('message:updated', (message) => {
      updateCachedMessage(message.conversationId, message);
      if (message.conversationId === activeIdRef.current) {
        setMessages((current) => current.map((item) => (item.id === message.id ? { ...item, ...message } : item)));
      }
      if (actionMessageRef.current?.id === message.id) {
        setActionMessage((current) => (current ? { ...current, ...message } : current));
      }
      loadConversations();
    });
    socket.on('message:status', ({ conversationId, deliveredAt, readAt }) => {
      if (conversationId !== activeIdRef.current) return;
      setMessages((current) =>
        current.map((message) =>
          message.senderId === user.id
            ? {
                ...message,
                deliveredAt: deliveredAt || message.deliveredAt,
                readAt: readAt || message.readAt,
              }
            : message
        )
      );
    });
    socket.on('message:deleted', ({ conversationId, messageId }) => {
      const target = conversationId || activeIdRef.current;
      markCachedUnsent(target, messageId);
      if (!conversationId || conversationId === activeIdRef.current) {
        setMessages((current) => current.map((item) => (item.id === messageId ? { ...item, ...unsentPatch(messageId) } : item)));
      }
      if (actionMessageRef.current?.id === messageId) setActionMessage(null);
      loadConversations();
    });
    socket.on('conversation:deleted', ({ conversationId }) => {
      removeCachedConversation(conversationId);
      setConversations((current) => current.filter((item) => item.id !== conversationId));
      if (conversationId === activeIdRef.current) {
        setActiveId('');
        activeIdRef.current = '';
        setMessages([]);
      }
    });
    socket.on('message:reaction', (payload) => {
      setMessages((current) => current.map((item) => item.id === payload.messageId ? { ...item, reactions: payload.reactions } : item));
      if (actionMessageRef.current?.id === payload.messageId) {
        setActionMessage((current) => current ? { ...current, reactions: payload.reactions } : current);
      } else {
        playReactionPop();
      }
    });
    socket.on('conversation:changed', () => loadConversations());
    socket.on('user:updated', ({ userId, profile }) => {
      loadConversations();
      if (profile?.name) {
        setMessages((current) => current.map((message) => (
          message.senderId === userId && message.sender
            ? { ...message, sender: { ...message.sender, name: profile.name } }
            : message
        )));
      }
      if (userId === user.id) {
        api('/api/me')
          .then((result) => onUserChange?.(result.user))
          .catch(() => {});
      }
    });
    socket.on('conversation:theme', ({ conversationId, theme }) => {
      setConversations((current) => current.map((item) => (item.id === conversationId ? { ...item, theme } : item)));
      if (conversationId !== activeIdRef.current) return;
      setChatBg(theme);
      try {
        const raw = JSON.stringify(theme);
        storage.setItem(`skychat.chatbg.${conversationId}`, raw);
        if (embedded) void parentStorage.setItem(`skychat.chatbg.${conversationId}`, raw);
      } catch {
        /* keep the live copy */
      }
    });
    socket.on('story:new', () => loadStories());
    socket.on('typing', (payload) => {
      if (payload.conversationId !== activeIdRef.current) return;
      const senderId = payload.userId || payload.user?.id;
      if (senderId === user.id) return;
      if (payload.typing && soundOn && document.visibilityState === 'visible') {
        const now = Date.now();
        if (now - typingSoundRef.current > 3000) {
          typingSoundRef.current = now;
          playTypingTone();
        }
      }
      window.clearTimeout(typingClearRef.current);
      if (!payload.typing) {
        setTyping('');
        return;
      }
      const conversation = conversationsRef.current.find((item) => item.id === payload.conversationId);
      const member = (conversation?.members || []).find((item) => item.id === senderId);
      const name = member?.nickname
        || conversation?.peer?.name
        || payload.user?.name
        || 'Someone';
      setTyping(`${name} is typing…`);
      typingClearRef.current = window.setTimeout(() => setTyping(''), 6000);
    });
    socket.on('call:offer', (payload) => {
      if (payload.to && payload.to !== user.id) return;
      if (blockedIdsRef.current.includes(payload.from?.id)) return;
      const current = callRef.current;
      if (current?.group && current.status === 'active' && payload.group && payload.conversationId === current.conversationId) {
        const remoteId = payload.from?.id || '';
        if (!remoteId) return;
        const existing = groupPcRef.current.get(remoteId);
        if (existing) {
          void acceptRenegotiation(existing, payload, remoteId)
            .catch((err) => showToast(`Could not refresh that group call: ${err.message}`));
          return;
        }
        const stream = localStreamRef.current;
        if (!stream) return;
        void (async () => {
          try {
            await prepareCallNetwork();
            const pc = makeGroupPeer(payload.conversationId, remoteId);
            stream.getTracks().forEach((track) => pc.addTrack(track, stream));
            groupAudioSendersRef.current.set(remoteId, pc.getSenders().find((sender) => sender.track?.kind === 'audio') || null);
            if (sdpHasVideo(payload.sdp) && !stream.getVideoTracks().length) ensureVideoSender(pc);
            await pc.setRemoteDescription(payload.sdp);
            const queued = groupPendingIceRef.current.get(remoteId) || [];
            for (const candidate of queued.splice(0)) await pc.addIceCandidate(candidate);
            const answer = await pc.createAnswer();
            await pc.setLocalDescription(answer);
            await sendCallSignal('call:answer', {
              conversationId: payload.conversationId,
              to: remoteId,
              sdp: pc.localDescription || answer,
            });
          } catch (err) {
            showToast(`Could not join that group call: ${err.message}`);
          }
        })();
        return;
      }
      if (current && !current.group && payload.renegotiate && pcRef.current) {
        void acceptRenegotiation(pcRef.current, payload)
          .catch((err) => showToast(`Could not refresh the call: ${err.message}`));
        return;
      }
      if (current) {
        const sameCaller = current.conversationId === payload.conversationId
          && current.callerId === payload.from?.id
          && Boolean(current.group) === Boolean(payload.group);
        const sameCall = sameCaller && (
          (payload.callId && current.callId === payload.callId)
          || (!payload.callId && current.status !== 'outgoing')
        );
        if (sameCall && current.status !== 'failed') return;
        if (current.status === 'failed'
          || (current.status === 'incoming' && Date.now() - (current.startedAt || 0) > 90000)) {
          cleanupCall(false, 'failed');
        } else {
          socket.emit('call:end', { conversationId: payload.conversationId });
          return;
        }
      }
      const conversation = conversationsRef.current.find((item) => item.id === payload.conversationId);
      const caller = conversation?.members?.find((member) => member.id === payload.from?.id);
      const peer = {
        ...payload.from,
        name: caller?.nickname
          || conversation?.peer?.name
          || payload.from?.name,
      };
      setCallMinimized(false);
      callLogDoneRef.current = false;
      setCallState({
        status: 'incoming',
        incoming: true,
        group: Boolean(payload.group),
        callId: payload.callId || '',
        callerId: payload.from?.id || '',
        video: Boolean(payload.video),
        peer,
        groupName: payload.groupName || '',
        members: payload.members || [],
        conversationId: payload.conversationId,
        sdp: payload.sdp,
        remoteStreams: {},
        startedAt: Date.now(),
        connectedAt: null,
      });
      startRingtone('incoming');
      navigator.vibrate?.([140, 70, 140]);
      if (!embedded && typeof Notification !== 'undefined' && Notification.permission === 'granted') {
        try {
          const alert = new Notification(`${peer.name || 'Someone'} is calling`, {
            body: `Incoming ${payload.video ? 'video' : 'voice'} call`,
            tag: 'skychat-incoming-call',
            requireInteraction: true,
          });
          alert.onclick = () => {
            window.focus();
            window.parent.postMessage({ type: 'skychat:open-call' }, '*');
            alert.close();
          };
        } catch {
          // Some mobile browsers only allow notifications from a service worker.
        }
      }
    });
    socket.on('call:joined', (payload) => {
      const current = callRef.current;
      if (!current?.group || current.status !== 'active' || payload.conversationId !== current.conversationId) return;
      const joinedId = payload.from?.id || '';
      if (!joinedId || joinedId === user.id || joinedId === current.callerId) return;
      const members = [...(current.members || [])];
      for (const member of payload.members || []) {
        if (!members.some((item) => item.id === member.id)) members.push(member);
      }
      setCallState({ ...current, members });
      if (groupPcRef.current.has(joinedId)) return;
      const stream = localStreamRef.current;
      if (!stream) return;
      void (async () => {
        try {
          await prepareCallNetwork();
          const pc = makeGroupPeer(current.conversationId, joinedId);
          stream.getTracks().forEach((track) => pc.addTrack(track, stream));
          groupAudioSendersRef.current.set(joinedId, pc.getSenders().find((sender) => sender.track?.kind === 'audio') || null);
          if (current.video && !stream.getVideoTracks().length) ensureVideoSender(pc);
          const offer = await pc.createOffer();
          await pc.setLocalDescription(offer);
          await sendCallSignal('call:offer', {
            conversationId: current.conversationId,
            to: joinedId,
            group: true,
            callId: current.callId,
            groupName: current.peer?.name || 'Study group',
            members,
            sdp: pc.localDescription || offer,
            video: Boolean(current.video),
          });
        } catch (err) {
          showToast(`Could not connect to that group member: ${err.message}`);
        }
      })();
    });
    socket.on('call:answer', async (payload) => {
      const remoteId = payload.from?.id || '';
      const groupPc = remoteId ? groupPcRef.current.get(remoteId) : null;
      const pc = groupPc || pcRef.current;
      if (!pc) return;
      if (pc.signalingState === 'stable' && pc.remoteDescription) {
        markCallAnswered(pc);
        return;
      }
      try {
        await pc.setRemoteDescription(payload.sdp);
        const queued = groupPc ? (groupPendingIceRef.current.get(remoteId) || []).splice(0) : pendingIce.current.splice(0);
        for (const candidate of queued) await pc.addIceCandidate(candidate);
        markCallAnswered(pc);
      } catch (err) {
        showToast(`Call answer failed: ${err.message}`);
      }
    });
    socket.on('call:ice', async (payload) => {
      if (!payload?.candidate) return;
      const remoteId = payload.from?.id || '';
      const groupPc = remoteId ? groupPcRef.current.get(remoteId) : null;
      if (groupPc) {
        if (!groupPc.remoteDescription) {
          const queue = groupPendingIceRef.current.get(remoteId) || [];
          queue.push(payload.candidate);
          groupPendingIceRef.current.set(remoteId, queue);
          return;
        }
        try { await groupPc.addIceCandidate(payload.candidate); } catch { /* stale candidate */ }
        return;
      }
      if (!pcRef.current || !pcRef.current.remoteDescription) {
        pendingIce.current.push(payload.candidate);
        return;
      }
      try {
        await pcRef.current.addIceCandidate(payload.candidate);
      } catch {
        // A stale candidate can arrive after the call ends.
      }
    });
    socket.on('call:end', (payload) => {
      const activeCall = callRef.current;
      if (activeCall && payload?.callId && activeCall.callId && payload.callId !== activeCall.callId) return;
      const remoteId = payload?.from?.id || '';
      if (remoteId && groupPcRef.current.has(remoteId)) {
        const pc = groupPcRef.current.get(remoteId);
        try { pc.close(); } catch { /* best effort */ }
        groupPcRef.current.delete(remoteId);
        groupPendingIceRef.current.delete(remoteId);
        groupAudioSendersRef.current.delete(remoteId);
        const current = callRef.current;
        if (current) {
          const remoteStreams = { ...(current.remoteStreams || {}) };
          delete remoteStreams[remoteId];
          setCallState({ ...current, remoteStreams });
          if (!groupPcRef.current.size && current.group) cleanupCall(false, payload?.reason || 'hangup', payload);
        }
        return;
      }
      cleanupCall(false, payload?.reason || 'hangup', payload);
    });

    return () => {
      stopRingtone();
      window.clearTimeout(typingClearRef.current);
      const currentId = activeIdRef.current;
      if (currentId) sendTypingState(currentId, false);
      socket.disconnect();
      socketRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, soundOn, loadConversations, loadStories]);

  useEffect(() => {
    if (!newChat || !search.trim()) {
      setPeople([]);
      setSearching(false);
      return undefined;
    }
    let cancelled = false;
    setSearching(true);
    const timer = window.setTimeout(async () => {
      try {
        const result = await api(`/api/users?q=${encodeURIComponent(search)}`);
        if (!cancelled) setPeople(result.users);
      } catch (err) {
        if (!cancelled) setError(err.message);
      } finally {
        if (!cancelled) setSearching(false);
      }
    }, 220);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [search, newChat]);

  useEffect(() => {
    const node = messagesRef.current;
    if (!node || loadingMessages || !messages.length) return;
    const latest = messages[messages.length - 1];
    const state = messageScrollRef.current;
    const sameConversation = state.conversationId === activeIdRef.current;
    const previousCount = sameConversation ? state.lastCount : 0;
    const previousId = sameConversation ? state.lastMessageId : '';
    const changedLatest = Boolean(previousId) && latest.id !== previousId;
    const removed = messages.length < previousCount;
    const incoming = changedLatest && !removed && messages.length >= previousCount;

    state.conversationId = activeIdRef.current;
    state.lastMessageId = latest.id;
    state.lastCount = messages.length;

    const scrollToLatest = (behavior = 'auto') => {
      node.scrollTo({ top: node.scrollHeight, behavior });
      state.nearBottom = true;
    };

    if (!sameConversation || !previousId) {
      scrollToLatest('auto');
      requestAnimationFrame(() => {
        const frameNode = messagesRef.current;
        if (!frameNode) return;
        frameNode.scrollTop = frameNode.scrollHeight;
        state.nearBottom = true;
      });
      setNewMessageCount(0);
      return;
    }

    if (!incoming) return;

    if (latest.senderId === user.id || state.nearBottom) {
      scrollToLatest('smooth');
      setNewMessageCount(0);
      return;
    }

    const previousIndex = messages.findIndex((message) => message.id === previousId);
    const added = previousIndex >= 0 ? messages.length - previousIndex - 1 : 1;
    setNewMessageCount((count) => Math.max(1, count + added));
  }, [loadingMessages, messages, user.id]);

  useEffect(() => {
    const node = messagesRef.current;
    if (!node || typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(() => {
      const state = messageScrollRef.current;
      if (!state.nearBottom) return;
      node.scrollTop = node.scrollHeight;
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [activeId]);

  const handleMessagesScroll = () => {
    const node = messagesRef.current;
    if (!node) return;
    const nearBottom = node.scrollHeight - node.scrollTop - node.clientHeight <= 72;
    messageScrollRef.current.nearBottom = nearBottom;
    if (nearBottom && newMessageCount) setNewMessageCount(0);
  };

  const jumpToLatest = () => {
    const node = messagesRef.current;
    if (!node) return;
    node.scrollTo({ top: node.scrollHeight, behavior: 'smooth' });
    messageScrollRef.current.nearBottom = true;
    setNewMessageCount(0);
  };

  useEffect(() => {
    if (localVideoRef.current) localVideoRef.current.srcObject = call?.localStream || null;
  }, [call?.localStream]);

  const sendTypingState = (conversationId, typing) => {
    if (!conversationId) return;
    void api(`/api/conversations/${conversationId}/typing`, { method: 'POST', body: { typing } }).catch(() => {});
  };

  const openConversation = async (conversationId, hint = null) => {
    const previousId = activeIdRef.current;
    if (previousId && previousId !== conversationId) {
      window.clearTimeout(typingTimer.current);
      typingPresenceRef.current = 0;
      sendTypingState(previousId, false);
    }
    setActiveId(conversationId);
    activeIdRef.current = conversationId;
    messageScrollRef.current = { conversationId, lastMessageId: '', lastCount: 0, nearBottom: true };
    setNewMessageCount(0);
    setMobileList(false);
    setMessages([]);
    window.clearTimeout(typingClearRef.current);
    setTyping('');
    setReplyTo(null);
    setActionMessage(null);
    setForwarding(null);
    setLoadingMessages(true);
    socketRef.current?.emit('conversation:join', conversationId);
    try {
      const result = await api(`/api/conversations/${conversationId}/messages`);
      cacheMessages(conversationId, result.messages);
      const conversation = hint || conversationsRef.current.find((item) => item.id === conversationId);
      const decrypted = conversation
        ? await Promise.all(result.messages.map((message) => decryptMessage(conversation, message, user.id)))
        : result.messages;
      setMessages(decrypted);
      socketRef.current?.emit('conversation:read', { conversationId });
    } catch (err) {
      const cached = readCache(`${MESSAGE_CACHE_PREFIX}${conversationId}`);
      const conversation = hint || conversationsRef.current.find((item) => item.id === conversationId);
      if (Array.isArray(cached) && cached.length && conversation) {
        const decrypted = (await Promise.all(
          cached.map((message) => decryptMessage(conversation, message, user.id).catch(() => null))
        )).filter(Boolean);
        setMessages(decrypted);
        setError('You are offline. Showing saved messages from this conversation.');
      } else {
        setError(err.message);
      }
    } finally {
      setLoadingMessages(false);
    }
  };

  const sendSystemNotice = async (body) => {
    if (!active || !body) return;
    try {
      const form = new FormData();
      form.append('body', body);
      form.append('kind', 'system');
      const result = await api(`/api/conversations/${active.id}/messages`, { form });
      cacheMessage(active.id, result.message);
      const incoming = result.message.encrypted
        ? await decryptMessage(active, result.message, user.id)
        : result.message;
      setMessages((current) => mergeMessage(current, incoming));
      void loadConversations();
    } catch {
      // A small activity notice should never block the actual change.
    }
  };

  const sendMessage = async (override = null) => {
    if (!active || sending) return false;
    const payload = override || { body: draft.trim(), kind: 'text', meta: null };
    const body = String(payload.body || '').trim();
    const hasMeta = payload.meta && Object.keys(payload.meta).length > 0;
    const files = override ? [] : attachments;
    if (!body && !files.length && !hasMeta) return false;
    setSending(true);
    setError('');
    const failed = [];
    let sentCount = 0;
    let bodySent = false;
    let firstSent = false;
    try {
      for (const file of files) {
        const form = new FormData();
        if (body && !bodySent) form.append('body', body);
        form.append('file', file);
        if (payload.kind && payload.kind !== 'text') form.append('kind', payload.kind);
        if (!firstSent && Object.keys(payload.meta || {}).length) form.append('meta', JSON.stringify(payload.meta));
        if (!firstSent && replyTo?.id) form.append('replyToId', replyTo.id);
        try {
          const result = await api(`/api/conversations/${active.id}/messages`, { form });
          cacheMessage(active.id, result.message);
          const incoming = result.message.encrypted
            ? await decryptMessage(active, result.message, user.id)
            : result.message;
          setMessages((current) => mergeMessage(current, incoming));
          sentCount += 1;
          firstSent = true;
          if (body) bodySent = true;
        } catch (err) {
          failed.push(file);
        }
      }
      if (!files.length) {
        const outgoing = {
          body,
          kind: payload.kind || 'text',
          meta: payload.meta || {},
        };
        const form = new FormData();
        if (outgoing.body) form.append('body', outgoing.body);
        if (outgoing.kind !== 'text') form.append('kind', outgoing.kind);
        if (Object.keys(outgoing.meta || {}).length) form.append('meta', JSON.stringify(outgoing.meta));
        if (replyTo?.id) form.append('replyToId', replyTo.id);
        const result = await api(`/api/conversations/${active.id}/messages`, { form });
        cacheMessage(active.id, result.message);
        const incoming = result.message.encrypted
          ? await decryptMessage(active, result.message, user.id)
          : result.message;
        setMessages((current) => mergeMessage(current, incoming));
        sentCount = 1;
      }
      if (failed.length) {
        setAttachments(failed);
        setError(`${failed.length} attachment${failed.length === 1 ? '' : 's'} could not be sent. Tap send to retry.`);
      } else {
        setDraft('');
        setAttachments([]);
        setReplyTo(null);
      }
      if (fileRef.current) fileRef.current.value = '';
      if (mediaRef.current) mediaRef.current.value = '';
      if (cameraPhotoRef.current) cameraPhotoRef.current.value = '';
      if (cameraVideoRef.current) cameraVideoRef.current.value = '';
      if (sentCount) {
        window.clearTimeout(typingTimer.current);
        typingPresenceRef.current = 0;
        socketRef.current?.emit('typing', { conversationId: active.id, typing: false });
        sendTypingState(active.id, false);
        loadConversations();
      }
      return failed.length === 0;
    } catch (err) {
      setError(err.message);
      return false;
    } finally {
      setSending(false);
    }
  };

  const sendQuickEmoji = async () => {
    if (!active || sending) return;
    await sendMessage({ body: active.quickEmoji || DEFAULT_QUICK_EMOJI, kind: 'text', meta: null });
  };

  const startVoiceRecording = async () => {
    if (recording || sending) return;
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      showToast('Voice messages are not supported in this browser.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mime = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'].find((type) => MediaRecorder.isTypeSupported(type)) || '';
      const recorder = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
      recordChunksRef.current = [];
      recordStreamRef.current = stream;
      recorder.ondataavailable = (event) => {
        if (event.data?.size) recordChunksRef.current.push(event.data);
      };
      recorder.onstop = () => {
        stream.getTracks().forEach((track) => track.stop());
        recordStreamRef.current = null;
        const seconds = Math.max(1, Math.round((Date.now() - (recorder.startedAt || Date.now())) / 1000));
        const blob = new Blob(recordChunksRef.current, { type: recorder.mimeType || 'audio/webm' });
        recordChunksRef.current = [];
        if (blob.size > 0) void sendVoiceBlob(blob, seconds);
      };
      recorder.startedAt = Date.now();
      mediaRecorderRef.current = recorder;
      recorder.start();
      setRecording(true);
      setRecordSeconds(0);
      recordTimerRef.current = window.setInterval(() => {
        setRecordSeconds((value) => value + 1);
      }, 1000);
    } catch (err) {
      showToast(`Could not start recording: ${err.message}`);
    }
  };

  const stopVoiceRecording = () => {
    window.clearInterval(recordTimerRef.current);
    recordTimerRef.current = 0;
    setRecording(false);
    if (mediaRecorderRef.current?.state === 'recording') mediaRecorderRef.current.stop();
    mediaRecorderRef.current = null;
  };

  const cancelVoiceRecording = () => {
    window.clearInterval(recordTimerRef.current);
    recordTimerRef.current = 0;
    recordChunksRef.current = [];
    recordStreamRef.current?.getTracks().forEach((track) => track.stop());
    recordStreamRef.current = null;
    setRecording(false);
    if (mediaRecorderRef.current) {
      mediaRecorderRef.current.onstop = null;
      if (mediaRecorderRef.current.state === 'recording') mediaRecorderRef.current.stop();
    }
    mediaRecorderRef.current = null;
  };

  const webcamHelp = (error) => {
    const name = String(error?.name || '');
    if (name === 'NotAllowedError' || name === 'SecurityError') {
      return 'Camera permission is blocked. Allow camera access for SkyChat in your browser, then try again.';
    }
    if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
      return 'No camera was found on this device.';
    }
    if (name === 'NotReadableError' || name === 'TrackStartError') {
      return 'The camera is busy or blocked by another app. Close other camera apps, then try again.';
    }
    return 'Could not open the camera. Check your camera permissions and try again.';
  };

  const closeWebcam = () => {
    webcamDiscardRef.current = true;
    const recorder = webcamRecorderRef.current;
    webcamRecorderRef.current = null;
    if (recorder && recorder.state !== 'inactive') {
      try { recorder.stop(); } catch { /* the stream is being closed anyway */ }
    }
    window.clearInterval(webcamTimerRef.current);
    webcamTimerRef.current = 0;
    webcamStreamRef.current?.getTracks().forEach((track) => track.stop());
    webcamStreamRef.current = null;
    if (webcamVideoRef.current) webcamVideoRef.current.srcObject = null;
    setWebcamMode('');
    setWebcamReady(false);
    setWebcamBusy(false);
    setWebcamRecording(false);
    setWebcamSaving(false);
    setWebcamSeconds(0);
    setWebcamError('');
  };

  const startWebcam = async (mode) => {
    setCameraMenuOpen(false);
    if (!navigator.mediaDevices?.getUserMedia) {
      beginFilePick(mode === 'photo' ? cameraPhotoRef : cameraVideoRef);
      return;
    }
    closeWebcam();
    setWebcamMode(mode);
    setWebcamBusy(true);
    setWebcamSaving(false);
    setWebcamError('');
    try {
      const video = { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 } };
      let stream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video, audio: mode === 'video' });
      } catch (error) {
        if (mode !== 'video') throw error;
        stream = await navigator.mediaDevices.getUserMedia({ video, audio: false });
        setWebcamError('Microphone unavailable. The video will have no sound.');
      }
      webcamStreamRef.current = stream;
      setWebcamReady(true);
    } catch (error) {
      setWebcamError(webcamHelp(error));
    } finally {
      setWebcamBusy(false);
    }
  };

  const captureWebcamPhoto = () => {
    const video = webcamVideoRef.current;
    if (!video || !video.videoWidth) {
      setWebcamError('The camera is not ready yet.');
      return;
    }
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    canvas.getContext('2d')?.drawImage(video, 0, 0, canvas.width, canvas.height);
    canvas.toBlob((blob) => {
      if (!blob) {
        setWebcamError('Could not capture that photo.');
        return;
      }
      const file = new File([blob], `camera-${Date.now()}.jpg`, { type: 'image/jpeg' });
      setAttachments((current) => [...current, file]);
      closeWebcam();
    }, 'image/jpeg', 0.92);
  };

  const startWebcamVideo = () => {
    const stream = webcamStreamRef.current;
    if (!stream || typeof MediaRecorder === 'undefined') {
      setWebcamError('Video recording is not supported in this browser.');
      return;
    }
    const mime = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4']
      .find((type) => MediaRecorder.isTypeSupported(type)) || '';
    let recorder;
    try {
      recorder = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
    } catch {
      setWebcamError('The camera could not start recording.');
      return;
    }
    webcamChunksRef.current = [];
    webcamDiscardRef.current = false;
    recorder.ondataavailable = (event) => {
      if (event.data?.size) webcamChunksRef.current.push(event.data);
    };
    recorder.onstop = () => {
      const type = recorder.mimeType || 'video/webm';
      const blob = new Blob(webcamChunksRef.current, { type });
      webcamChunksRef.current = [];
      if (!webcamDiscardRef.current && blob.size > 0) {
        const extension = type.includes('mp4') ? 'mp4' : 'webm';
        const file = new File([blob], `camera-${Date.now()}.${extension}`, { type });
        setAttachments((current) => [...current, file]);
      }
      closeWebcam();
    };
    webcamRecorderRef.current = recorder;
    recorder.start(250);
    setWebcamRecording(true);
    setWebcamSeconds(0);
    webcamTimerRef.current = window.setInterval(() => setWebcamSeconds((value) => value + 1), 1000);
  };

  const stopWebcamVideo = () => {
    const recorder = webcamRecorderRef.current;
    if (!recorder || recorder.state === 'inactive') return;
    webcamDiscardRef.current = false;
    window.clearInterval(webcamTimerRef.current);
    webcamTimerRef.current = 0;
    setWebcamRecording(false);
    setWebcamSaving(true);
    recorder.stop();
  };

  const openCameraAction = (mode) => {
    setCameraMenuOpen(false);
    const ua = navigator.userAgent || '';
    const mobile = /Android|iPhone|iPad|iPod|Mobile/i.test(ua)
      || (navigator.maxTouchPoints > 1 && /Macintosh/i.test(ua));
    if (mobile && window.matchMedia?.('(pointer: coarse)').matches) {
      beginFilePick(mode === 'photo' ? cameraPhotoRef : cameraVideoRef);
    } else {
      void startWebcam(mode);
    }
  };

  useEffect(() => {
    const video = webcamVideoRef.current;
    const stream = webcamStreamRef.current;
    if (!webcamMode || !webcamReady || !video || !stream) return undefined;
    video.srcObject = stream;
    const playing = video.play();
    if (playing?.catch) playing.catch(() => {});
    return () => {
      if (video.srcObject === stream) video.srcObject = null;
    };
  }, [webcamMode, webcamReady]);

  useEffect(() => () => {
    window.clearInterval(webcamTimerRef.current);
    webcamStreamRef.current?.getTracks().forEach((track) => track.stop());
  }, []);

  const sendVoiceBlob = async (blob, seconds) => {
    if (!active) return;
    const extension = blob.type.includes('mp4') ? 'm4a' : 'webm';
    const file = new File([blob], `voice-${Date.now()}.${extension}`, { type: blob.type || 'audio/webm' });
    const form = new FormData();
    form.append('file', file);
    form.append('kind', 'voice');
    form.append('meta', JSON.stringify({ voice: { duration: seconds, mime: file.type } }));
    if (replyTo?.id) form.append('replyToId', replyTo.id);
    try {
      setSending(true);
      const result = await api(`/api/conversations/${active.id}/messages`, { form });
      cacheMessage(active.id, result.message);
      setMessages((current) => mergeMessage(current, result.message));
      setReplyTo(null);
      loadConversations();
    } catch (err) {
      showToast(err.message);
    } finally {
      setSending(false);
    }
  };

  const startVoicePlayback = (message, position = 0) => {
    const audio = voiceAudioRef.current;
    if (!audio) return;
    const expected = Number(message.meta?.voice?.duration) || 0;
    if (voiceMessageId !== message.id) {
      audio.src = message.file?.url || '';
      setVoiceDuration(expected);
      setVoiceProgress(0);
    }
    setVoiceMessageId(message.id);
    const target = Math.max(0, Math.min(Number(position) || 0, audio.duration || expected || 0));
    try {
      audio.currentTime = target;
    } catch {
      // Metadata may still be loading; playback starts from the beginning.
    }
    audio.play()
      .then(() => {
        setPlayingVoiceId(message.id);
        setVoiceProgress(target);
      })
      .catch(() => showToast('The voice message could not play.'));
  };

  const toggleVoicePlayback = (message) => {
    const audio = voiceAudioRef.current;
    if (!audio) return;
    if (playingVoiceId === message.id) {
      audio.pause();
      setPlayingVoiceId('');
      return;
    }
    startVoicePlayback(message, voiceMessageId === message.id ? voiceProgress : 0);
  };

  const seekVoicePlayback = (message, value) => {
    const audio = voiceAudioRef.current;
    if (!audio) return;
    if (playingVoiceId !== message.id) {
      startVoicePlayback(message, value);
      return;
    }
    try {
      audio.currentTime = Number(value) || 0;
      setVoiceProgress(Number(value) || 0);
    } catch {
      // Ignore a seek before the audio metadata is ready.
    }
  };

  const reactToMessage = async (message, value) => {
    const emoji = firstGrapheme(value);
    if (!emoji) {
      showToast('Choose an emoji first.');
      return;
    }
    setActionMessage(null);
    setCustomReactionOpen(false);
    setCustomReactionValue('');
    try {
      const result = await api(`/api/messages/${message.id}/reactions`, { body: { emoji } });
      setMessages((current) => current.map((item) => item.id === message.id ? { ...item, reactions: result.reactions } : item));
      if (!REACTIONS.includes(emoji)) {
        setRecentReactions((current) => {
          const next = addRecentReaction(current, emoji, REACTIONS);
          writeRecentReactions(user.id, next);
          return next;
        });
      }
      playReactionPop();
    } catch (err) {
      showToast(err.message);
    }
  };

  const startEditing = (message) => {
    if (!canEditMessage(message, user.id)) {
      showToast('You can only edit your own text messages within 10 minutes.');
      return;
    }
    setEditingMessage(message);
    setEditBody(message.body || '');
    setEditError('');
    setActionMessage(null);
  };

  const cancelEditing = () => {
    if (editBusy) return;
    setEditingMessage(null);
    setEditBody('');
    setEditError('');
  };

  const saveEditedMessage = async () => {
    if (!editingMessage || editBusy) return;
    const body = editBody.trim();
    if (!body) {
      setEditError('Write a message before saving.');
      return;
    }
    if (body === editingMessage.body) {
      cancelEditing();
      return;
    }
    setEditBusy(true);
    setEditError('');
    try {
      const result = await api(`/api/messages/${editingMessage.id}/edit`, {
        method: 'PATCH',
        body: { body },
      });
      updateCachedMessage(result.message.conversationId, result.message);
      setMessages((current) => current.map((item) => (item.id === result.message.id ? { ...item, ...result.message } : item)));
      setEditingMessage(null);
      setEditBody('');
      showToast('Message updated.');
      loadConversations();
    } catch (err) {
      setEditError(err.message);
    } finally {
      setEditBusy(false);
    }
  };

  const persistSavedIds = (next) => {
    storage.setItem(`skychat.saved.${activeId}`, JSON.stringify(next));
    setSavedIds(next);
  };

  const toggleSaved = (message) => {
    setSavedIds((current) => {
      const next = toggleSavedId(current, message.id);
      storage.setItem(`skychat.saved.${activeId}`, JSON.stringify(next));
      return next;
    });
    setActionMessage(null);
  };

  const unsaveMessage = (messageId) => {
    setSavedIds((current) => {
      const next = removeSavedId(current, messageId);
      storage.setItem(`skychat.saved.${activeId}`, JSON.stringify(next));
      return next;
    });
  };

  const clearSavedMessages = () => {
    persistSavedIds([]);
    showToast('Saved messages cleared.');
  };

  const toggleMuted = (conversationId) => {
    setMutedChats((current) => {
      const next = current.includes(conversationId)
        ? current.filter((id) => id !== conversationId)
        : [...current, conversationId];
      storage.setItem('skychat.muted', JSON.stringify(next));
      return next;
    });
  };

  const copyMessage = async (message) => {
    const text = message.kind === 'devotion'
      ? `${message.meta?.devotion?.title || 'Devotion'}\n${message.meta?.devotion?.ref || ''}\n“${message.meta?.devotion?.text || ''}”\n\n${message.meta?.devotion?.body || ''}`
      : message.kind === 'contact'
        ? `${message.meta?.contact?.name || 'Study buddy'}${message.meta?.contact?.code ? ` — ${message.meta.contact.code}` : ''}`
        : message.body || message.file?.name || '';
    await copyText(text);
    setActionMessage(null);
    showToast('Copied.');
  };

  const sendContact = async ({ close = true } = {}) => {
    const ok = await sendMessage({
      body: `Shared my study buddy card — ${user.name}`,
      kind: 'contact',
      meta: { contact: { id: user.id, name: user.name, code: user.buddyCode || '' } },
    });
    if (ok && close) setContactOpen(false);
  };

  const shareDevotion = async (payload) => {
    const ok = await sendMessage(payload);
    if (ok) setDevotionOpen(false);
  };

  const shareDevotionToStory = (payload) => {
    const devotion = payload?.meta?.devotion;
    if (!devotion) return;
    const text = [
      devotion.title,
      devotion.ref,
      `“${devotion.text}”`,
      devotion.body,
      devotion.prayer,
    ].filter(Boolean).join('\n\n').slice(0, 600);
    setDevotionOpen(false);
    setStoryDraft({ kind: 'text', background: 'dawn', text });
    setStoryComposer(true);
  };

  const updateStoryReactions = (storyId, reactions) => {
    const patch = (story) => (story.id === storyId ? { ...story, reactions } : story);
    setStories((current) => current.map(patch));
    setStoryView((current) => (current
      ? { ...current, stories: current.stories.map(patch) }
      : current));
  };

  const markStoryViewed = useCallback((storyId) => {
    const patch = (story) => (story.id === storyId ? { ...story, viewed: true } : story);
    setStories((current) => current.map(patch));
    setStoryView((current) => (current
      ? { ...current, stories: current.stories.map(patch) }
      : current));
  }, []);

  const startStoryChat = async (person) => {
    if (!person?.id) return;
    try {
      const result = await api('/api/conversations', { body: { peerId: person.id } });
      await loadConversations();
      setStoryView(null);
      await openConversation(result.conversation.id, result.conversation);
    } catch (err) {
      showToast(err.message);
    }
  };

  const redirectNoteInteraction = async (personId, body) => {
    if (!personId || !String(body || '').trim()) return;
    const result = await api('/api/conversations', { body: { peerId: personId } });
    const conversation = result.conversation;
    const form = new FormData();
    form.append('body', String(body).trim());
    form.append('kind', 'text');
    await api(`/api/conversations/${conversation.id}/messages`, { form });
    setNoteSheetId('');
    await loadConversations();
    await openConversation(conversation.id, conversation);
  };

  const replyToStory = async (story, text) => {
    if (!story?.owner?.id || !text.trim()) return;
    const result = await api('/api/conversations', { body: { peerId: story.owner.id } });
    const conversation = result.conversation;
    const form = new FormData();
    form.append('body', text.trim());
    form.append('kind', 'story');
    form.append('meta', JSON.stringify({
      story: {
        id: story.id,
        kind: story.kind,
        text: story.text,
        caption: story.caption,
        owner: { id: story.owner.id, name: story.owner.name },
        createdAt: story.createdAt,
      },
    }));
    await api(`/api/conversations/${conversation.id}/messages`, { form });
    await loadConversations();
    setStoryView(null);
    await openConversation(conversation.id, conversation);
    showToast('Story reply sent.');
  };

  const forwardMessage = async (conversationIds) => {
    if (!forwarding) return;
    try {
      await api(`/api/messages/${forwarding.id}/forward`, { body: { conversationIds } });
      showToast('Forwarded.');
      setForwarding(null);
      setActionMessage(null);
      loadConversations();
    } catch (err) {
      showToast(err.message);
    }
  };

  const addStudyBuddy = async (person) => {
    try {
      const result = await api('/api/conversations', { body: { peerId: person.id } });
      setNewChat(false);
      setSearch('');
      setBuddyCodeInput('');
      await loadConversations();
      await openConversation(result.conversation.id, result.conversation);
    } catch (err) {
      showToast(err.message);
    }
  };

  const addByBuddyCode = async () => {
    const code = buddyCodeInput.trim();
    if (!code || buddyCodeBusy) return;
    setBuddyCodeBusy(true);
    try {
      const result = await api('/api/conversations', { body: { code } });
      setNewChat(false);
      setBuddyCodeInput('');
      await loadConversations();
      await openConversation(result.conversation.id, result.conversation);
    } catch (err) {
      showToast(err.message);
    } finally {
      setBuddyCodeBusy(false);
    }
  };

  const toggleGroupMember = (personId) => {
    setGroupMemberIds((current) => current.includes(personId)
      ? current.filter((id) => id !== personId)
      : [...current, personId]);
  };

  const createGroup = async () => {
    if (!groupMemberIds.length || groupBusy) {
      showToast('Choose at least one study buddy for the group.');
      return;
    }
    setGroupBusy(true);
    try {
      const result = await api('/api/conversations', {
        body: { kind: 'group', name: groupNameDraft.trim() || 'Study group', memberIds: groupMemberIds },
      });
      setNewChat(false);
      setGroupNameDraft('');
      setGroupMemberIds([]);
      await loadConversations();
      await openConversation(result.conversation.id, result.conversation);
    } catch (err) {
      showToast(err.message);
    } finally {
      setGroupBusy(false);
    }
  };

  const openGroupInfo = () => {
    if (!active) return;
    setGroupInfoName(active.name || 'Study group');
    setGroupInfoPhoto(active.photo || '');
    setGroupInfoPhotoThumb(active.photoThumb || '');
    setThreadMenuOpen(false);
    setGroupInfoOpen(true);
    api(`/api/conversations/${active.id}`)
      .then((result) => {
        const conversation = result.conversation;
        if (!conversation) return;
        setGroupInfoPhoto(conversation.photo || '');
        setGroupInfoPhotoThumb(conversation.photoThumb || '');
      })
      .catch(() => {});
  };

  const saveGroupInfo = async () => {
    if (!active || groupInfoBusy) return;
    setGroupInfoBusy(true);
    try {
      const result = await api(`/api/conversations/${active.id}`, {
        method: 'PATCH',
        body: { name: groupInfoName.trim() || 'Study group', photo: groupInfoPhoto, photoThumb: groupInfoPhotoThumb },
      });
      setConversations((current) => current.map((item) => item.id === active.id ? { ...item, ...result.conversation } : item));
      setGroupInfoOpen(false);
      showToast('Group updated.');
    } catch (err) {
      showToast(err.message);
    } finally {
      setGroupInfoBusy(false);
    }
  };

  const uploadGroupPhoto = async (file) => {
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      showToast('Choose an image for the group photo.');
      return;
    }
    try {
      const pair = await preparePhotoPair(file, { max: 512, thumbMax: 96, quality: 0.8, thumbQuality: 0.7 });
      setGroupInfoPhoto(pair.url);
      setGroupInfoPhotoThumb(pair.thumb);
    } catch (err) {
      showToast(err.message || 'The group photo could not be prepared.');
    }
  };

  const leaveGroup = async () => {
    if (!active || active.kind !== 'group') return;
    if (!window.confirm(`Leave “${activeDisplayName}”?`)) return;
    try {
      await api(`/api/conversations/${active.id}/leave`, { method: 'POST' });
      removeCachedConversation(active.id);
      setConversations((current) => current.filter((item) => item.id !== active.id));
      setActiveId('');
      activeIdRef.current = '';
      setMessages([]);
      setGroupInfoOpen(false);
      setThreadMenuOpen(false);
      setMobileList(true);
      showToast('You left the group.');
    } catch (err) {
      showToast(err.message);
    }
  };

  const blockPeer = async () => {
    if (!activePeer) return;
    if (!window.confirm(`Block ${activeDisplayName}? They will not be able to message or call you.`)) return;
    try {
      await api(`/api/blocks/${activePeer.id}`, { method: 'POST' });
      setBlockedIds((current) => [...new Set([...current, activePeer.id])]);
      setConversations((current) => current.map((item) => item.peer?.id === activePeer.id ? { ...item, blocked: true } : item));
      setThreadMenuOpen(false);
      showToast('Contact blocked.');
    } catch (err) {
      showToast(err.message);
    }
  };

  const unblockPeer = async (personId) => {
    try {
      await api(`/api/blocks/${personId}`, { method: 'DELETE' });
      setBlockedIds((current) => current.filter((id) => id !== personId));
      setConversations((current) => current.map((item) => item.peer?.id === personId ? { ...item, blocked: false } : item));
      showToast('Contact unblocked.');
    } catch (err) {
      showToast(err.message);
    }
  };

  const saveQuickEmoji = async () => {
    if (!active) return;
    const emoji = firstGrapheme(quickEmojiDraft);
    if (!emoji) {
      showToast('Choose an emoji first.');
      return;
    }
    try {
      const result = await api(`/api/conversations/${active.id}`, {
        method: 'PATCH',
        body: { quickEmoji: emoji },
      });
      setConversations((current) => current.map((item) => item.id === active.id ? { ...item, ...result.conversation } : item));
      setQuickEmojiOpen(false);
      setQuickEmojiDraft('');
      void sendSystemNotice(`${user.name || 'Your study buddy'} changed the quick emoji to ${emoji}.`);
      showToast('Quick emoji updated for both of you.');
    } catch (err) {
      showToast(err.message);
    }
  };

  const copyMyBuddyCode = async () => {
    if (!user.buddyCode) return;
    await copyText(user.buddyCode);
    showToast('Your study buddy code was copied.');
  };

  const onDraft = (value) => {
    setDraft(value);
    if (!active) return;
    const isTyping = Boolean(value);
    window.clearTimeout(typingTimer.current);
    if (!isTyping) {
      typingPresenceRef.current = 0;
      socketRef.current?.emit('typing', { conversationId: active.id, typing: false });
      sendTypingState(active.id, false);
      return;
    }
    const now = Date.now();
    if (now - typingPresenceRef.current > 1800) {
      typingPresenceRef.current = now;
      socketRef.current?.emit('typing', { conversationId: active.id, typing: true });
      sendTypingState(active.id, true);
    }
    typingTimer.current = window.setTimeout(() => {
      typingPresenceRef.current = 0;
      socketRef.current?.emit('typing', { conversationId: active.id, typing: false });
      sendTypingState(active.id, false);
    }, 1600);
  };

  const clearCallRetry = () => {
    if (callRetryRef.current) window.clearInterval(callRetryRef.current);
    callRetryRef.current = 0;
  };

  const clearAnswerRetry = () => {
    if (answerRetryRef.current) window.clearInterval(answerRetryRef.current);
    answerRetryRef.current = 0;
  };

  const markCallConnected = () => {
    stopRingtone();
    clearAnswerRetry();
    clearCallRetry();
    if (callTimeoutRef.current) window.clearTimeout(callTimeoutRef.current);
    callTimeoutRef.current = 0;
    const connectedAt = callRef.current?.connectedAt || Date.now();
    setCall((current) => (current ? {
      ...current,
      status: 'active',
      connectedAt: current.connectedAt || connectedAt,
    } : current));
    callRef.current = callRef.current ? {
      ...callRef.current,
      status: 'active',
      connectedAt: callRef.current.connectedAt || connectedAt,
    } : callRef.current;
  };

  const markCallAnswered = (pc = null) => {
    stopRingtone();
    clearCallRetry();
    if (!callRef.current) return;
    if (callRef.current.connectedAt || pc?.connectionState === 'connected') {
      markCallConnected();
      return;
    }
    if (callTimeoutRef.current) window.clearTimeout(callTimeoutRef.current);
    setCall((current) => (current ? { ...current, status: 'connecting' } : current));
    callRef.current = callRef.current ? { ...callRef.current, status: 'connecting' } : callRef.current;
    callTimeoutRef.current = window.setTimeout(() => {
      const current = callRef.current;
      if (current && !current.connectedAt && current.status !== 'failed') {
        showToast('The call could not connect. Try again, or switch one device to Wi-Fi if this repeats.', 8000);
        cleanupCall(true, 'failed');
      }
    }, 20000);
  };

  const insertCallLog = async (current, status, duration) => {
    const form = new FormData();
    form.append('kind', 'call');
    form.append('meta', JSON.stringify({
      call: {
        type: current.video ? 'video' : 'voice',
        status,
        duration: Math.max(0, Math.round(Number(duration) || 0)),
        callerId: current.callerId,
        callId: current.callId || '',
      },
    }));
    const result = await api(`/api/conversations/${current.conversationId}/messages`, { form });
    if (!result?.message) return;
    cacheMessage(current.conversationId, result.message);
    if (activeIdRef.current === current.conversationId) {
      setMessages((items) => mergeMessage(items, result.message));
    }
    loadConversations();
  };

  const logCall = async (current, status, duration) => {
    if (!current?.conversationId || callLogDoneRef.current) return;
    callLogDoneRef.current = true;
    try {
      await insertCallLog(current, status, duration);
    } catch {
      // A call log is useful but must never block hanging up.
    }
  };

  const cleanupCall = (notify = true, reason = 'hangup', remote = null) => {
    stopRingtone();
    clearCallRetry();
    clearAnswerRetry();
    iceSendQueueRef.current = Promise.resolve();
    iceStatsRef.current = {};
    setCallMinimized(false);
    const current = callRef.current;
    const duration = remote?.duration != null
      ? Math.max(0, Math.round(Number(remote.duration) || 0))
      : current?.connectedAt
        ? Math.max(1, Math.round((Date.now() - current.connectedAt) / 1000))
        : 0;
    const status = remote?.reason === 'declined' || reason === 'declined'
      ? 'declined'
      : reason === 'failed' ? 'failed'
        : duration > 0 ? 'completed' : 'missed';
    // The side that ends the call writes the log; the side receiving call:end
    // must not write a second copy.
    if (remote) callLogDoneRef.current = true;
    if (current?.conversationId) void logCall(current, status, duration);
    if (notify && current && socketRef.current) {
      const socket = socketRef.current;
      const payload = {
        conversationId: current.conversationId,
        callId: current.callId || '',
        reason,
        status,
        callerId: current.callerId,
        video: Boolean(current.video),
        duration,
      };
      for (const delay of [0, 600, 1500, 3000, 6000]) {
        if (!delay) socket.emit('call:end', payload);
        else window.setTimeout(() => socket.emit('call:end', payload), delay);
      }
    }
    if (callTimeoutRef.current) window.clearTimeout(callTimeoutRef.current);
    callTimeoutRef.current = 0;
    localStreamRef.current?.getTracks().forEach((track) => track.stop());
    screenStreamRef.current?.getTracks().forEach((track) => track.stop());
    screenStreamRef.current = null;
    cameraStreamRef.current = null;
    pcRef.current?.close();
    for (const pc of groupPcRef.current.values()) {
      try { pc.close(); } catch { /* best effort */ }
    }
    groupPcRef.current.clear();
    groupPendingIceRef.current.clear();
    groupAudioSendersRef.current.clear();
    localStreamRef.current = null;
    audioSenderRef.current = null;
    remoteStreamRef.current = null;
    pcRef.current = null;
    pendingIce.current = [];
    setMuted(false);
    setCameraOff(false);
    setCallMinimized(false);
    setCallState(null);
  };

  const checkRemoteCallEnded = async (current) => {
    if (!current?.conversationId) return false;
    try {
      const result = await api(`/api/conversations/${current.conversationId}/messages`);
      const log = (result?.messages || []).find((message) =>
        message.senderId !== user.id && callLogMatches(message, current));
      if (!log) return false;
      const stillCurrent = callRef.current
        && callRef.current.conversationId === current.conversationId
        && (current.callId
          ? callRef.current.callId === current.callId
          : callRef.current.startedAt === current.startedAt);
      if (stillCurrent) {
        const call = log.meta?.call || {};
        const reason = call.status === 'declined' ? 'declined' : 'hangup';
        cleanupCall(false, reason, { reason, duration: call.duration });
      }
      return true;
    } catch {
      return false;
    }
  };

  const failCall = (message) => {
    const current = callRef.current;
    if (!current || current.group || current.status === 'failed' || current.connectedAt) return;
    showToast(message, 7000);
    cleanupCall(true, 'failed');
  };

  const recordIce = (candidate) => {
    const type = candidate?.type || 'unknown';
    iceStatsRef.current = { ...iceStatsRef.current, [type]: (iceStatsRef.current[type] || 0) + 1 };
    if (callRef.current) callRef.current = { ...callRef.current, ice: { ...iceStatsRef.current } };
    setCallState((current) => (current ? { ...current, ice: { ...iceStatsRef.current } } : current));
  };

  const sendIce = (conversationId, candidate, to = '') => {
    iceSendQueueRef.current = iceSendQueueRef.current
      .then(() => socketRef.current?.emit('call:ice', {
        conversationId,
        ...(to ? { to } : {}),
        candidate,
      }))
      .catch(() => {});
    return iceSendQueueRef.current;
  };

  const restartDirectIce = async (pc, conversationId) => {
    const current = callRef.current;
    if (!current || current.group || current.connectedAt) return false;
    if (pc.signalingState !== 'stable' || !pc.remoteDescription) return false;
    const offer = await pc.createOffer({ iceRestart: true });
    await pc.setLocalDescription(offer);
    const sent = await sendCallSignal('call:offer', {
      conversationId,
      callId: current.callId || '',
      sdp: pc.localDescription || offer,
      video: Boolean(current.video),
      renegotiate: true,
    });
    if (!sent) return false;
    if (callTimeoutRef.current) window.clearTimeout(callTimeoutRef.current);
    callTimeoutRef.current = window.setTimeout(() => {
      if (pc.connectionState !== 'connected') {
        showToast('The call could not connect. Try again, or switch one device to Wi-Fi if this repeats.', 8000);
        cleanupCall(true, 'failed');
      }
    }, 20000);
    return true;
  };

  const makePeer = (conversationId) => {
    void warmTurnServers();
    const pc = new RTCPeerConnection(rtcConfiguration());
    pc.onicecandidate = (event) => {
      if (!event.candidate) return;
      recordIce(event.candidate);
      if (socketRef.current) {
        void sendIce(conversationId, event.candidate.toJSON ? event.candidate.toJSON() : event.candidate);
      }
    };
    pc.ontrack = (event) => {
      const stream = remoteStreamRef.current || new MediaStream();
      const tracks = event.streams[0]?.getTracks() || (event.track ? [event.track] : []);
      for (const track of tracks) {
        if (!stream.getTracks().some((existing) => existing.id === track.id)) stream.addTrack(track);
        if (track.kind === 'video' && !track.__skychatReveal) {
          track.__skychatReveal = true;
          if (track.muted) track.addEventListener('unmute', revealRemoteVideo, { once: true });
          else revealRemoteVideo();
        }
      }
      if (!stream.getTracks().length) return;
      remoteStreamRef.current = stream;
      setCall((current) => (current ? { ...current, remoteStream: stream } : current));
      callRef.current = callRef.current ? { ...callRef.current, remoteStream: stream } : callRef.current;
    };
    pc.onconnectionstatechange = () => {
      if (pcRef.current !== pc) return;
      if (pc.connectionState === 'connected') {
        markCallConnected();
      } else if (pc.connectionState === 'disconnected') {
        const current = callRef.current;
        if (!current?.connectedAt) return;
        const sameCall = () => {
          const active = callRef.current;
          return Boolean(active)
            && active.conversationId === current.conversationId
            && (current.callId ? active.callId === current.callId : active.startedAt === current.startedAt);
        };
        if (callTimeoutRef.current) window.clearTimeout(callTimeoutRef.current);
        // A remote hang-up closes the peer connection before call:end can
        // arrive. Check the call log first so an intentional end does not
        // flash "Reconnecting…".
        const earlyCheck = window.setTimeout(async () => {
          if (pc.connectionState === 'connected' || !sameCall()) return;
          if (await checkRemoteCallEnded(current)) return;
          if (!sameCall()) return;
          setCall((value) => (value ? { ...value, status: 'reconnecting' } : value));
          callRef.current = callRef.current ? { ...callRef.current, status: 'reconnecting' } : callRef.current;
        }, 900);
        callTimeoutRef.current = window.setTimeout(async () => {
          window.clearTimeout(earlyCheck);
          if (pc.connectionState === 'connected') return;
          if (await checkRemoteCallEnded(current)) return;
          if (!sameCall()) return;
          if (pc.connectionState !== 'connected') {
            showToast('The call was lost. Try calling again.', 7000);
            cleanupCall(false, 'failed');
          }
        }, 6000);
      } else if (pc.connectionState === 'failed') {
        if (callRef.current?.connectedAt) {
          showToast('The call was lost. Try calling again.', 7000);
          cleanupCall(false, 'failed');
          return;
        }
        if (!pc.__skychatIceRestarted) {
          pc.__skychatIceRestarted = true;
          void restartDirectIce(pc, conversationId)
            .then((restarted) => {
              if (!restarted) failCall('The call could not connect. Try again, or switch one device to Wi-Fi if this repeats.');
            })
            .catch(() => failCall('The call could not connect. Try again, or switch one device to Wi-Fi if this repeats.'));
          return;
        }
        failCall('The call could not connect. Try again, or switch one device to Wi-Fi if this repeats.');
      }
    };
    pcRef.current = pc;
    return pc;
  };

  const makeGroupPeer = (conversationId, remoteId) => {
    void warmTurnServers();
    const pc = new RTCPeerConnection(rtcConfiguration());
    pc.onicecandidate = (event) => {
      if (!event.candidate) return;
      recordIce(event.candidate);
      if (socketRef.current) {
        void sendIce(conversationId, event.candidate.toJSON ? event.candidate.toJSON() : event.candidate, remoteId);
      }
    };
    pc.ontrack = (event) => {
      const current = callRef.current;
      if (!current) return;
      const stream = new MediaStream();
      for (const track of current.remoteStreams?.[remoteId]?.getTracks() || []) stream.addTrack(track);
      const tracks = event.streams[0]?.getTracks() || (event.track ? [event.track] : []);
      for (const track of tracks) {
        if (!stream.getTracks().some((existing) => existing.id === track.id)) stream.addTrack(track);
        if (track.kind === 'video' && !track.__skychatReveal) {
          track.__skychatReveal = true;
          const reveal = () => {
            const latest = callRef.current;
            if (latest && !latest.video) setCallState({ ...latest, video: true });
          };
          if (track.muted) track.addEventListener('unmute', reveal, { once: true });
          else reveal();
        }
      }
      if (!stream.getTracks().length) return;
      const remoteStreams = { ...(current.remoteStreams || {}), [remoteId]: stream };
      setCallState({ ...current, remoteStreams });
    };
    pc.onconnectionstatechange = () => {
      if (groupPcRef.current.get(remoteId) !== pc) return;
      if (pc.connectionState === 'connected') {
        markCallConnected();
      } else if (pc.connectionState === 'failed') {
        try { pc.close(); } catch { /* best effort */ }
        groupPcRef.current.delete(remoteId);
        const current = callRef.current;
        if (!groupPcRef.current.size) {
          showToast('The group call could not connect. Try again.', 7000);
          cleanupCall(true, 'failed');
          return;
        }
        showToast('A group call participant could not connect.');
        if (current) {
          const remoteStreams = { ...(current.remoteStreams || {}) };
          delete remoteStreams[remoteId];
          setCallState({ ...current, remoteStreams });
        }
      }
    };
    groupPcRef.current.set(remoteId, pc);
    return pc;
  };

  const mediaHelp = (error, video = true) => {
    const name = String(error?.name || '');
    const device = video ? 'camera and microphone' : 'microphone';
    if (name === 'NotAllowedError' || name === 'SecurityError') {
      return /Electron/i.test(navigator.userAgent)
        ? `${video ? 'Camera or microphone' : 'Microphone'} permission is blocked. In Windows, open Settings → Privacy & security → ${video ? 'Camera' : 'Microphone'} and allow desktop apps, then retry the call.`
        : `${video ? 'Camera or microphone' : 'Microphone'} permission is blocked. Allow ${device} access for SkyChat in your browser or system settings, then retry the call.`;
    }
    if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
      return video
        ? 'No camera was found. Connect a camera (or use the phone for video) and retry the call.'
        : 'No microphone was found. Connect a microphone and retry the call.';
    }
    if (name === 'NotReadableError' || name === 'TrackStartError') {
      return `The ${device} is busy or blocked by another app. Close other apps using it, then retry the call.`;
    }
    return `${video ? 'Camera or microphone' : 'Microphone'} unavailable. Check your browser and system privacy settings, then retry the call.`;
  };

  const getMedia = async (video) => {
    const savedCameraId = storage.getItem('skychat.cameraId') || '';
    const virtualCamera = (label) => /virtual|obs|manycam|snap camera|droidcam|iriun/i.test(label || '');
    const open = async (constraints) => {
      const stream = await navigator.mediaDevices.getUserMedia(constraints);
      const initialTrack = stream.getVideoTracks()[0];
      // Windows often makes a virtual camera the default. Prefer a real camera when no camera was chosen.
      if (initialTrack && !savedCameraId && virtualCamera(initialTrack.label)) {
        try {
          const devices = await navigator.mediaDevices.enumerateDevices();
          const currentId = initialTrack.getSettings?.().deviceId;
          const candidates = devices.filter((device) => (
            device.kind === 'videoinput'
            && device.deviceId !== currentId
            && !virtualCamera(device.label)
          ));
          for (const device of candidates) {
            try {
              const replacement = await navigator.mediaDevices.getUserMedia({
                video: { deviceId: { exact: device.deviceId }, width: { ideal: 1280 }, height: { ideal: 720 } },
              });
              stream.getAudioTracks().forEach((track) => replacement.addTrack(track));
              initialTrack.stop();
              localStreamRef.current = replacement;
              cameraStreamRef.current = replacement;
              return {
                stream: replacement,
                localVideo: true,
                videoError: '',
                cameraId: replacement.getVideoTracks()[0]?.getSettings?.().deviceId || device.deviceId,
              };
            } catch {
              // Try the next physical camera.
            }
          }
        } catch {
          // Keep the default stream if devices cannot be listed.
        }
      }
      localStreamRef.current = stream;
      cameraStreamRef.current = stream;
      const cameraId = initialTrack?.getSettings?.().deviceId || '';
      return { stream, localVideo: stream.getVideoTracks().length > 0, videoError: '', cameraId };
    };
    if (!video) return open({ audio: true, video: false });
    const hd = (deviceId) => (deviceId
      ? { deviceId: { exact: deviceId }, width: { ideal: 1280 }, height: { ideal: 720 } }
      : { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: 'user' });
    try {
      return await open({ audio: true, video: hd(savedCameraId) });
    } catch {
      // Some desktop cameras reject the HD/facing constraint; try the simplest camera request before giving up.
      try {
        return await open({ audio: true, video: true });
      } catch (combinedError) {
        // A missing or blocked microphone must not stop the camera from being sent.
        let firstVideoError = null;
        const tryVideoOnly = async (constraints) => {
          const videoOnly = await navigator.mediaDevices.getUserMedia({ video: constraints });
          let audioError = '';
          try {
            const audioOnly = await navigator.mediaDevices.getUserMedia({ audio: true });
            audioOnly.getAudioTracks().forEach((track) => videoOnly.addTrack(track));
          } catch {
            audioError = 'Microphone unavailable; the other person can see you but cannot hear you.';
          }
          localStreamRef.current = videoOnly;
          cameraStreamRef.current = videoOnly;
          return {
            stream: videoOnly,
            localVideo: true,
            videoError: audioError,
            cameraId: videoOnly.getVideoTracks()[0]?.getSettings?.().deviceId || '',
          };
        };
        try {
          return await tryVideoOnly(hd(savedCameraId));
        } catch (error) {
          firstVideoError = error;
        }
        // If the saved/default camera is a virtual or unavailable device, try the physical cameras next.
        try {
          const devices = await navigator.mediaDevices.enumerateDevices();
          const inputs = devices.filter((device) => device.kind === 'videoinput' && device.deviceId !== savedCameraId);
          const physical = inputs.filter((device) => !/virtual|obs|manycam|snap camera|droidcam|iriun/i.test(device.label));
          for (const device of [...physical, ...inputs.filter((item) => !physical.includes(item))]) {
            try {
              return await tryVideoOnly({ deviceId: { exact: device.deviceId }, width: { ideal: 1280 }, height: { ideal: 720 } });
            } catch (error) {
              firstVideoError = firstVideoError || error;
            }
          }
        } catch {
          // Enumerating devices can fail before permission; fall through to the audio-only path.
        }
        const help = mediaHelp(firstVideoError || combinedError);
        showToast(`${help} The call is starting with audio only.`, 7000);
        const audioOnly = await open({ audio: true, video: false });
        return { ...audioOnly, videoError: `${help} The other person cannot see your video.` };
      }
    }
  };

  const prepareCallNetwork = async () => {
    const relayReady = await warmTurnServers().catch(() => false);
    if (relayReady === false) {
      showToast('The call relay is unavailable right now. The call may not connect on strict mobile networks.', 7000);
    }
    return relayReady !== false;
  };

  const sendCallSignal = async (event, payload) => {
    if (!socketRef.current) {
      showToast('SkyChat is still connecting. Try the call again in a moment.', 6000);
      return false;
    }
    const result = await withTimeout(
      Promise.resolve(socketRef.current.emit(event, payload)),
      9000,
      'Call signal timed out',
    ).catch(() => false);
    if (result === false) {
      showToast('Could not reach your study buddy. Check your connection and try the call again.', 7000);
      return false;
    }
    return true;
  };

  const startGroupCall = async (video) => {
    if (!active || !activeIsGroup) return;
    if (callRef.current) {
      if (callRef.current.status === 'failed') cleanupCall(false, 'failed');
      else {
        showToast('Finish the current call first.');
        return;
      }
    }
    const peers = (active.members || []).filter((member) => member.id !== user.id);
    if (!peers.length) {
      showToast('There is no one else in this group yet.');
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      showToast('This browser does not support calls.');
      return;
    }
    try {
      const { stream, localVideo, videoError, cameraId } = await getMedia(video);
      const relayReady = await prepareCallNetwork();
      const callId = crypto.randomUUID?.() || `call-${Date.now()}-${Math.random().toString(36).slice(2)}`;
      callLogDoneRef.current = false;
      setCallState({
        status: 'outgoing',
        incoming: false,
        group: true,
        callId,
        callerId: user.id,
        video: Boolean(video),
        localVideo,
        videoError,
        cameraId,
        relayReady,
        ice: { ...iceStatsRef.current },
        peer: { name: activeDisplayName, avatarUrl: active.photo || '', accent: 'sky' },
        members: (active.members || []).map(({ alias, ...member }) => ({ ...member, name: member.nickname || member.name })),
        conversationId: active.id,
        localStream: stream,
        remoteStreams: {},
        startedAt: Date.now(),
        connectedAt: null,
      });
      startRingtone('outgoing');
      for (const member of peers) {
        const pc = makeGroupPeer(active.id, member.id);
        stream.getTracks().forEach((track) => pc.addTrack(track, stream));
        groupAudioSendersRef.current.set(member.id, pc.getSenders().find((sender) => sender.track?.kind === 'audio') || null);
        if (video && !localVideo) ensureVideoSender(pc);
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        const sent = await sendCallSignal('call:offer', {
          conversationId: active.id,
          to: member.id,
          group: true,
          callId,
          groupName: activeDisplayName,
          members: (active.members || []).map(({ alias, ...member }) => ({ ...member, name: member.nickname || member.name })),
          sdp: pc.localDescription || offer,
          video: Boolean(video),
        });
        if (!sent) {
          cleanupCall(true, 'failed');
          return;
        }
      }
      if (callTimeoutRef.current) window.clearTimeout(callTimeoutRef.current);
      callTimeoutRef.current = window.setTimeout(() => {
        const current = callRef.current;
        if (current && current.status !== 'active') {
          showToast('No answer. The group call was cancelled.', 7000);
          cleanupCall(true, 'timeout');
        }
      }, 45000);
    } catch (err) {
      cleanupCall(false);
      showToast(mediaHelp(err, video));
    }
  };

  const startCall = async (video) => {
    setCallMinimized(false);
    if (activeIsGroup) {
      await startGroupCall(video);
      return;
    }
    if (callRef.current) {
      if (callRef.current.status === 'failed') cleanupCall(false, 'failed');
      else {
        showToast('Finish the current call first.');
        return;
      }
    }
    if (typeof Notification !== 'undefined' && Notification.permission === 'default') {
      void Notification.requestPermission();
    }
    if (!activePeer || !active) {
      showToast('Open a conversation first.');
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      showToast('This browser does not support calls.');
      return;
    }
    try {
      const { stream, localVideo, videoError, cameraId } = await getMedia(video);
      const relayReady = await prepareCallNetwork();
      const pc = makePeer(active.id);
      stream.getTracks().forEach((track) => pc.addTrack(track, stream));
      audioSenderRef.current = pc.getSenders().find((sender) => sender.track?.kind === 'audio') || null;
      if (video && !stream.getVideoTracks().length) ensureVideoSender(pc);
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      callLogDoneRef.current = false;
      const callId = crypto.randomUUID?.() || `call-${Date.now()}-${Math.random().toString(36).slice(2)}`;
      setCallState({
        status: 'outgoing',
        incoming: false,
        callId,
        callerId: user.id,
        video: Boolean(video),
        localVideo,
        videoError,
        cameraId,
        relayReady,
        ice: { ...iceStatsRef.current },
        peer: activePeerDisplay,
        conversationId: active.id,
        localStream: stream,
        sdp: pc.localDescription || offer,
        startedAt: Date.now(),
        connectedAt: null,
      });
      startRingtone('outgoing');
      await waitForIceGathering(pc);
      const offerPayload = {
        conversationId: active.id,
        callId,
        sdp: pc.localDescription || offer,
        video: Boolean(video),
      };
      const sent = await sendCallSignal('call:offer', offerPayload);
      if (!sent) {
        cleanupCall(true, 'failed');
        return;
      }
      clearCallRetry();
      callRetryRef.current = window.setInterval(() => {
        const current = callRef.current;
        if (!current || current.callId !== callId || current.connectedAt || current.status !== 'outgoing') {
          clearCallRetry();
          return;
        }
        void Promise.resolve(socketRef.current?.emit('call:offer', {
          ...offerPayload,
          sdp: pcRef.current?.localDescription || offerPayload.sdp,
        })).catch(() => {});
      }, 3500);
      if (callTimeoutRef.current) window.clearTimeout(callTimeoutRef.current);
      callTimeoutRef.current = window.setTimeout(() => {
        const current = callRef.current;
        if (current && current.status !== 'active') {
          showToast('No answer. The call was cancelled.', 7000);
          cleanupCall(true, 'timeout');
        }
      }, 45000);
    } catch (err) {
      cleanupCall(false);
      showToast(mediaHelp(err, video));
    }
  };

  const waitForCallSurface = async () => {
    for (let attempt = 0; attempt < 100; attempt += 1) {
      if (document.body?.clientWidth > 0 && document.documentElement?.clientWidth > 0) {
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 40));
    }
  };

  const acceptCall = async (withVideo) => {
    setCallMinimized(false);
    setLocked(false);
    await waitForCallSurface();
    if (typeof Notification !== 'undefined' && Notification.permission === 'default') {
      void Notification.requestPermission();
    }
    const incoming = callRef.current;
    if (!incoming) return;
    stopRingtone();
    try {
      const { stream, localVideo, videoError, cameraId } = await getMedia(withVideo);
      const relayReady = await prepareCallNetwork();
      const groupCall = Boolean(incoming.group);
      const pc = groupCall
        ? makeGroupPeer(incoming.conversationId, incoming.callerId)
        : makePeer(incoming.conversationId);
      stream.getTracks().forEach((track) => pc.addTrack(track, stream));
      if (sdpHasVideo(incoming.sdp) && !stream.getVideoTracks().length) ensureVideoSender(pc);
      const sender = pc.getSenders().find((item) => item.track?.kind === 'audio') || null;
      if (groupCall) groupAudioSendersRef.current.set(incoming.callerId, sender);
      else audioSenderRef.current = sender;
      await pc.setRemoteDescription(incoming.sdp);
      const queued = groupCall
        ? (groupPendingIceRef.current.get(incoming.callerId) || []).splice(0)
        : pendingIce.current.splice(0);
      for (const candidate of queued) await pc.addIceCandidate(candidate);
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      await waitForIceGathering(pc);
      const sent = await sendCallSignal('call:answer', {
        conversationId: incoming.conversationId,
        to: incoming.callerId,
        sdp: pc.localDescription || answer,
      });
      if (!sent) {
        cleanupCall(true, 'failed');
        return;
      }
      const alreadyConnected = pc.connectionState === 'connected';
      setCallState({
        ...incoming,
        incoming: false,
        status: alreadyConnected ? 'active' : 'connecting',
        video: groupCall ? Boolean(incoming.video) : Boolean(withVideo),
        localVideo,
        videoError,
        cameraId,
        relayReady: relayReady && incoming.relayReady !== false,
        ice: { ...iceStatsRef.current },
        localStream: stream,
        remoteStream: groupCall ? null : (callRef.current?.remoteStream || incoming.remoteStream || null),
        remoteStreams: groupCall ? (callRef.current?.remoteStreams || {}) : {},
        connectedAt: alreadyConnected ? Date.now() : null,
      });
      markCallAnswered(pc);
      const answerPayload = {
        conversationId: incoming.conversationId,
        to: incoming.callerId,
        sdp: pc.localDescription || answer,
      };
      clearAnswerRetry();
      answerRetryRef.current = window.setInterval(() => {
        const current = callRef.current;
        if (!current || current.callId !== incoming.callId || current.connectedAt || current.status === 'failed') {
          clearAnswerRetry();
          return;
        }
        void Promise.resolve(socketRef.current?.emit('call:answer', {
          ...answerPayload,
          sdp: pcRef.current?.localDescription || answerPayload.sdp,
        })).catch(() => {});
      }, 3000);
      if (groupCall) {
        socketRef.current?.emit('call:joined', {
          conversationId: incoming.conversationId,
          group: true,
          callId: incoming.callId,
          groupName: incoming.groupName,
          members: (incoming.members || []).map(({ alias, ...member }) => ({ ...member, name: member.nickname || member.name })),
        });
      }
    } catch (err) {
      cleanupCall();
      showToast(mediaHelp(err, withVideo));
    }
  };

  const toggleMute = () => {
    const next = !mutedRef.current;
    mutedRef.current = next;
    const track = localStreamRef.current?.getAudioTracks()[0] || null;
    if (track) track.enabled = !next;
    const senders = [audioSenderRef.current, ...groupAudioSendersRef.current.values()].filter(Boolean);
    for (const sender of senders) {
      if (next) void sender.replaceTrack(null).catch(() => {});
      else if (track) void sender.replaceTrack(track).catch(() => {});
    }
    setMuted(next);
    showToast(next ? 'Microphone muted.' : 'Microphone on.', 1600);
  };

  const toggleCamera = () => {
    const next = !cameraOffRef.current;
    cameraOffRef.current = next;
    localStreamRef.current?.getVideoTracks().forEach((track) => {
      track.enabled = !next;
    });
    setCameraOff(next);
  };

  const syncCallPip = () => {
    const pip = pipWindowRef.current;
    if (!pip) return;
    const doc = pip.document;
    const current = callRef.current;
    const mute = doc.getElementById('pip-mute');
    if (mute) {
      mute.textContent = mutedRef.current ? 'Unmute' : 'Mute';
      mute.classList.toggle('off', mutedRef.current);
    }
    const camera = doc.getElementById('pip-camera');
    if (camera) {
      camera.textContent = cameraOffRef.current ? 'Camera on' : 'Camera off';
      camera.classList.toggle('off', cameraOffRef.current);
    }
    const local = doc.getElementById('pip-local');
    if (local) local.style.display = cameraOffRef.current ? 'none' : '';
    const status = doc.getElementById('pip-status');
    if (status) {
      status.textContent = current?.status === 'active'
        ? 'On call'
        : current?.status === 'connecting'
          ? 'Connecting…'
          : 'Calling…';
    }
  };

  const closeCallPip = () => {
    const pip = pipWindowRef.current;
    pipWindowRef.current = null;
    if (pip) window.parent.postMessage({ type: 'skychat:call-pip-state', open: false }, '*');
    try { pip?.close(); } catch { /* the window may already be closed */ }
  };

  const openCallPip = async () => {
    const current = callRef.current;
    if (!current?.video) return;
    setCallMinimized(true);
    const api = window.documentPictureInPicture;
    if (!api) {
      showToast('Pop-out video needs Chrome or Edge on a computer.', 4500);
      return;
    }
    if (pipWindowRef.current) {
      pipWindowRef.current.focus?.();
      return;
    }
    let pip;
    try {
      pip = await api.requestWindow({ width: 380, height: 280 });
    } catch {
      showToast('Could not open the floating video window.', 4000);
      return;
    }
    pipWindowRef.current = pip;
    const doc = pip.document;
    doc.title = 'SkyChat call';
    doc.body.innerHTML = `
      <style>
        :root { color-scheme: dark; }
        * { box-sizing: border-box; }
        html, body { margin: 0; height: 100%; background: #071e2e; overflow: hidden; }
        body { font-family: ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif; color: #eaf7ff; }
        .stage { position: relative; width: 100%; height: 100%; background: radial-gradient(circle at 70% 20%, #0d3b56, #071e2e 70%); }
        #pip-remote { width: 100%; height: 100%; object-fit: cover; display: block; background: #071e2e; position: relative; z-index: 0; }
        #pip-avatar { position: absolute; inset: 0; z-index: 1; display: grid; place-items: center; font-size: 54px; font-weight: 800; color: rgba(234,247,255,.75); background: radial-gradient(circle at 50% 30%, #0d3b56, #071e2e 70%); }
        #pip-local { position: absolute; right: 10px; bottom: 54px; z-index: 2; width: 31%; aspect-ratio: 3 / 4; object-fit: cover; border: 2px solid rgba(234,247,255,.85); border-radius: 12px; transform: scaleX(-1); background: #0b2e44; box-shadow: 0 8px 24px rgba(0,0,0,.45); }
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
        <div id="pip-avatar"></div>
        <video id="pip-remote" autoplay playsinline muted></video>
        <video id="pip-local" autoplay playsinline muted></video>
        <div class="top"><span class="dot"></span><strong id="pip-name"></strong><span id="pip-status"></span></div>
        <div class="actions">
          <button id="pip-mute" type="button">Mute</button>
          <button id="pip-camera" type="button">Camera off</button>
          <button id="pip-return" class="return" type="button">Return</button>
          <button id="pip-end" class="end" type="button">End</button>
        </div>
      </div>`;
    doc.getElementById('pip-name').textContent = current.peer?.name || 'Someone';
    const avatar = doc.getElementById('pip-avatar');
    avatar.textContent = (current.peer?.name || 'S').slice(0, 1).toUpperCase();
    const remote = doc.getElementById('pip-remote');
    const local = doc.getElementById('pip-local');
    const remoteStream = remoteStreamRef.current
      || current.remoteStream
      || Object.values(current.remoteStreams || {})[0]
      || null;
    const localStream = localStreamRef.current || current.localStream || null;
    if (remoteStream) {
      avatar.style.display = 'none';
      remote.srcObject = remoteStream;
      void remote.play().catch(() => {});
    }
    if (localStream) {
      local.srcObject = localStream;
      void local.play().catch(() => {});
    }
    doc.getElementById('pip-mute').onclick = () => { toggleMute(); syncCallPip(); };
    doc.getElementById('pip-camera').onclick = () => { toggleCamera(); syncCallPip(); };
    doc.getElementById('pip-return').onclick = () => {
      closeCallPip();
      setCallMinimized(false);
      window.focus();
      window.parent.postMessage({ type: 'skychat:open-call' }, '*');
    };
    doc.getElementById('pip-end').onclick = () => {
      cleanupCall(true, 'hangup');
      closeCallPip();
    };
    pip.addEventListener('pagehide', () => {
      if (pipWindowRef.current === pip) {
        pipWindowRef.current = null;
        window.parent.postMessage({ type: 'skychat:call-pip-state', open: false }, '*');
      }
    });
    window.parent.postMessage({ type: 'skychat:call-pip-state', open: true }, '*');
    syncCallPip();
  };

  const minimizeCall = () => {
    setCallMinimized(true);
    if (callRef.current?.video && window.documentPictureInPicture && !parentPipOpenRef.current) {
      void openCallPip();
    }
  };

  useEffect(() => {
    syncCallPip();
  }, [muted, cameraOff, call?.status]);

  useEffect(() => {
    const pip = pipWindowRef.current;
    if (!pip) return;
    const doc = pip.document;
    const current = callRef.current;
    const remote = doc.getElementById('pip-remote');
    const local = doc.getElementById('pip-local');
    const remoteStream = remoteStreamRef.current
      || current?.remoteStream
      || Object.values(current?.remoteStreams || {})[0]
      || null;
    const localStream = localStreamRef.current || current?.localStream || null;
    if (remote && remoteStream && remote.srcObject !== remoteStream) {
      remote.srcObject = remoteStream;
      const avatar = doc.getElementById('pip-avatar');
      if (avatar) avatar.style.display = 'none';
      void remote.play().catch(() => {});
    }
    if (local && localStream && local.srcObject !== localStream) {
      local.srcObject = localStream;
      local.style.display = cameraOff ? 'none' : '';
      void local.play().catch(() => {});
    }
  }, [call?.remoteStream, call?.status, call?.localVideo, cameraOff]);

  useEffect(() => {
    if (!call) closeCallPip();
  }, [call?.status]);

  useEffect(() => () => closeCallPip(), []);

  useEffect(() => {
    let live = true;
    if (!call?.video) {
      setCameras([]);
      return undefined;
    }
    navigator.mediaDevices?.enumerateDevices()
      .then((devices) => {
        if (live) setCameras(devices.filter((device) => device.kind === 'videoinput'));
      })
      .catch(() => {});
    return () => { live = false; };
  }, [call?.video, call?.status, call?.cameraId]);

  const switchCamera = async (deviceId) => {
    const pcs = groupPcRef.current.size ? [...groupPcRef.current.values()] : [pcRef.current].filter(Boolean);
    if (!deviceId || !pcs.length) return;
    try {
      if (screenStreamRef.current) await stopScreenShare();
      const videoOnly = await navigator.mediaDevices.getUserMedia({
        video: { deviceId: { exact: deviceId }, width: { ideal: 1280 }, height: { ideal: 720 } },
      });
      const track = videoOnly.getVideoTracks()[0];
      let replaced = 0;
      for (const pc of pcs) {
        const sender = pc.getSenders().find((item) => item.track?.kind === 'video');
        if (!sender) continue;
        await sender.replaceTrack(track);
        replaced += 1;
      }
      if (!replaced) {
        videoOnly.getTracks().forEach((item) => item.stop());
        throw new Error('The video sender is not ready yet.');
      }
      const previous = localStreamRef.current;
      previous?.getVideoTracks().forEach((item) => item.stop());
      const next = new MediaStream([track, ...(previous?.getAudioTracks() || [])]);
      localStreamRef.current = next;
      cameraStreamRef.current = next;
      const current = callRef.current;
      if (current) {
        setCallState({ ...current, localStream: next, localVideo: true, videoError: '', cameraId: deviceId });
      }
      setCameraOff(false);
      storage.setItem('skychat.cameraId', deviceId);
      showToast('Camera switched.', 1800);
    } catch (error) {
      showToast(mediaHelp(error));
    }
  };

  const stopScreenShare = async () => {
    const screen = screenStreamRef.current;
    screenStreamRef.current = null;
    screen?.getTracks().forEach((track) => track.stop());
    const cameraTrack = cameraStreamRef.current?.getVideoTracks()[0] || null;
    const pcs = groupPcRef.current.size ? [...groupPcRef.current.values()] : [pcRef.current].filter(Boolean);
    for (const pc of pcs) {
      const sender = pc.getSenders().find((item) => item.track?.kind === 'video' || item.__skychatVideo);
      if (sender) {
        try { await sender.replaceTrack(cameraTrack); } catch { /* the peer may be gone */ }
      }
    }
    const audio = localStreamRef.current?.getAudioTracks() || [];
    const next = new MediaStream([...(cameraTrack ? [cameraTrack] : []), ...audio]);
    localStreamRef.current = next;
    if (callRef.current) {
      setCallState({
        ...callRef.current,
        video: Boolean(cameraStreamRef.current?.getVideoTracks().length),
        screenSharing: false,
        localStream: next,
      });
    }
  };

  const toggleScreenShare = async () => {
    const peers = groupPcRef.current.size
      ? [...groupPcRef.current.entries()].map(([remoteId, pc]) => ({ pc, remoteId }))
      : (pcRef.current ? [{ pc: pcRef.current, remoteId: '' }] : []);
    if (!peers.length || !navigator.mediaDevices?.getDisplayMedia) {
      showToast('Screen sharing is not supported in this browser.');
      return;
    }
    if (screenStreamRef.current) {
      await stopScreenShare();
      showToast('Screen sharing stopped.', 1800);
      return;
    }
    try {
      const screen = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 15 }, audio: false });
      const track = screen.getVideoTracks()[0];
      if (!track) throw new Error('No screen was selected.');
      const needsOffer = [];
      for (const { pc } of peers) {
        let sender = pc.getSenders().find((item) => item.track?.kind === 'video' || item.__skychatVideo);
        if (!sender) {
          sender = pc.addTrack(track, screen);
          sender.__skychatVideo = true;
          needsOffer.push(pc);
        } else {
          sender.__skychatVideo = true;
          await sender.replaceTrack(track);
        }
      }
      screenStreamRef.current = screen;
      track.onended = () => { void stopScreenShare(); };
      const audio = localStreamRef.current?.getAudioTracks() || [];
      const next = new MediaStream([track, ...audio]);
      localStreamRef.current = next;
      if (callRef.current) setCallState({ ...callRef.current, video: true, screenSharing: true, localStream: next });
      const conversationId = callRef.current?.conversationId || activeId;
      for (const { pc, remoteId } of peers) {
        if (!needsOffer.includes(pc)) continue;
        void negotiateVideo(pc, conversationId, remoteId)
          .catch((err) => showToast(`Could not send the screen: ${err.message}`));
      }
      showToast('Screen sharing started.', 2200);
    } catch (err) {
      if (err?.name !== 'NotAllowedError') showToast(`Could not share screen: ${err.message}`);
    }
  };

  useEffect(() => {
    if (window.parent === window) return undefined;
    const summary = call ? {
      status: call.status,
      incoming: Boolean(call.incoming),
      video: Boolean(call.video),
      localVideo: Boolean(call.localVideo),
      connectedAt: call.connectedAt || null,
      conversationId: call.conversationId || '',
      videoError: call.videoError || '',
      peer: call.peer ? {
        name: call.peer.name || 'Someone',
        avatarUrl: call.peer.avatarUrl || '',
        accent: call.peer.accent || 'sky',
      } : null,
      muted,
      cameraOff,
      minimized: callMinimized,
    } : null;
    window.parent.postMessage({ type: 'skychat:call-state', call: summary }, '*');
    return undefined;
  }, [
    call?.status,
    call?.incoming,
    call?.video,
    call?.localVideo,
    call?.connectedAt,
    call?.conversationId,
    call?.videoError,
    call?.peer?.name,
    call?.peer?.avatarUrl,
    call?.peer?.accent,
    muted,
    cameraOff,
    callMinimized,
  ]);

  useEffect(() => {
    if (window.parent === window) return undefined;
    const onParentMessage = (event) => {
      if (event.source !== window.parent) return;
      const data = event.data;
      if (!data || typeof data.type !== 'string') return;
      if (data.type === 'skychat:active') {
        setEmbeddedActive(Boolean(data.active));
        return;
      }
      if (data.type === 'skychat:call-answer') {
        void acceptCall(Boolean(data.video));
        return;
      }
      if (data.type === 'skychat:call-decline') {
        cleanupCall(true, 'declined');
        return;
      }
      if (data.type === 'skychat:call-end') {
        cleanupCall(true, 'hangup');
        return;
      }
      if (data.type === 'skychat:call-mute') {
        toggleMute();
        return;
      }
      if (data.type === 'skychat:call-camera') {
        toggleCamera();
        return;
      }
      if (data.type === 'skychat:call-minimize') {
        minimizeCall();
        return;
      }
      if (data.type === 'skychat:call-pip') {
        void openCallPip();
        return;
      }
      if (data.type === 'skychat:call-pip-state') {
        parentPipOpenRef.current = Boolean(data.open);
        return;
      }
      if (data.type === 'skychat:call-pip-close') {
        closeCallPip();
        return;
      }
      if (data.type === 'skychat:call-expand') {
        closeCallPip();
        setCallMinimized(false);
      }
    };
    window.addEventListener('message', onParentMessage);
    return () => window.removeEventListener('message', onParentMessage);
  }, [call?.status, muted, cameraOff]);

  const hideMessageForMe = (message) => {
    if (!message || !activeId) return;
    const next = [...new Set([...hiddenIds, message.id])];
    setHiddenIds(next);
    storage.setItem(`skychat.hidden.${activeId}`, JSON.stringify(next));
    setActionMessage(null);
    showToast('Removed for you.');
  };

  const unsendMessage = async (message) => {
    if (!message || message.senderId !== user.id) return;
    if (!window.confirm('Remove this message for everyone?')) return;
    try {
      const result = await api(`/api/messages/${message.id}`, { method: 'DELETE' });
      const tombstone = result?.message || { ...message, ...unsentPatch(message.id) };
      updateCachedMessage(activeId, tombstone);
      setMessages((current) => current.map((item) => (item.id === message.id ? { ...item, ...tombstone } : item)));
      setActionMessage(null);
      socketRef.current?.emit('message:deleted', { conversationId: activeId, messageId: message.id });
      loadConversations();
      showToast('Message unsent. Everyone can see it was removed.');
    } catch (err) {
      showToast(err.message);
    }
  };

  const deleteChat = async () => {
    const target = deleteTarget || active;
    if (!target) return;
    try {
      await api(`/api/conversations/${target.id}`, { method: 'DELETE' });
      clearCachedMessages(target.id);
      const clearedAt = new Date().toISOString();
      setConversations((current) => current.map((item) => (
        item.id === target.id
          ? { ...item, cleared: true, clearedAt, lastMessage: null }
          : item
      )));
      if (activeId === target.id) setMessages([]);
      setDeleteChatOpen(false);
      setDeleteTarget(null);
      showToast('Your chat is ready for a fresh start.');
    } catch (err) {
      showToast(err.message);
    }
  };

  const saveBackground = async (value) => {
    if (!active) return false;
    let shared = false;
    try {
      await api(`/api/conversations/${active.id}/theme`, { method: 'PUT', body: { theme: value } });
      shared = true;
    } catch (err) {
      showToast(`Saved on this device only: ${err.message}`, 5200);
    }
    try {
      const key = `skychat.chatbg.${active.id}`;
      const raw = JSON.stringify(value);
      storage.setItem(key, raw);
      if (embedded) await parentStorage.setItem(key, raw);
      setChatBg(value);
      if (shared) {
        const label = value?.photo
          ? 'a custom photo'
          : BACKGROUND_PRESETS.find((preset) => preset.id === value?.preset)?.label || 'a new theme';
        void sendSystemNotice(`${user.name || 'Your study buddy'} changed the chat theme to ${label}.`);
        showToast('Chat theme shared with both of you.');
      }
      return true;
    } catch {
      showToast('That photo is too large for this device. Try a smaller image.');
      return false;
    }
  };

  const backgroundStyle = useMemo(() => {
    if (!chatBg) return undefined;
    if (chatBg.photo) {
      const alpha = Math.max(0, Math.min(0.95, (chatBg.transparency ?? 18) / 100));
      return {
        backgroundImage: `linear-gradient(rgba(244,252,255,${alpha}), rgba(244,252,255,${alpha})), url(${chatBg.photo})`,
        backgroundSize: `${chatBg.size ?? 100}% auto`,
        backgroundPosition: 'center',
        backgroundRepeat: 'no-repeat',
      };
    }
    const preset = BACKGROUND_PRESETS.find((item) => item.id === chatBg.preset);
    if (!preset) return undefined;
    const style = { background: preset.css };
    if (preset.animated) {
      style.backgroundSize = '180% 180%';
      style.animation = 'bgDrift 18s ease-in-out infinite alternate';
    }
    return style;
  }, [chatBg]);

  const handleBackgroundPointer = (event) => {
    if (!chatBg || chatBg.photo) return;
    const preset = BACKGROUND_PRESETS.find((item) => item.id === chatBg.preset);
    if (!preset?.interactive) return;
    const rect = event.currentTarget.getBoundingClientRect();
    event.currentTarget.style.setProperty('--bg-x', `${((event.clientX - rect.left) / rect.width) * 100}%`);
    event.currentTarget.style.setProperty('--bg-y', `${((event.clientY - rect.top) / rect.height) * 100}%`);
  };

  const latestBody = (conversation) => {
    const message = conversation.lastMessage;
    if (!message) return 'Say hello';
    if (message.kind === 'unsent' || message.deletedAt) return 'Message unsent';
    if (message.kind === 'voice') return `Voice message · ${formatCallDuration(message.meta?.voice?.duration || 0)}`;
    if (message.kind === 'call') {
      const callLog = message.meta?.call;
      if (callLog?.status === 'completed') return `${callLog.type === 'video' ? 'Video' : 'Voice'} call · ${formatCallDuration(callLog.duration)}`;
      return callLog?.status === 'declined' ? 'Call declined' : 'Missed call';
    }
    if (message.body) return message.body;
    return message.file ? `Attachment: ${message.file.name}` : 'New message';
  };

  const startLongPress = (event, message) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    const control = event.target.closest?.('button, a, input, textarea, video, audio');
    if (control && !control.classList.contains('attachment-image')) return;
    longPressRef.current.fired = false;
    longPressRef.current.x = event.clientX;
    longPressRef.current.y = event.clientY;
    window.clearTimeout(longPressRef.current.timer);
    longPressRef.current.timer = window.setTimeout(() => {
      longPressRef.current.fired = true;
      navigator.vibrate?.(15);
      setActionMessage(message);
    }, 450);
  };

  const moveLongPress = (event) => {
    if (!longPressRef.current.timer) return;
    if (Math.abs(event.clientX - longPressRef.current.x) > 10
      || Math.abs(event.clientY - longPressRef.current.y) > 10) {
      window.clearTimeout(longPressRef.current.timer);
      longPressRef.current.timer = 0;
    }
  };

  const endLongPress = () => {
    window.clearTimeout(longPressRef.current.timer);
    longPressRef.current.timer = 0;
  };

  const list = useMemo(
    () => conversations
      .filter((conversation) => (archivedOpen ? conversation.archived : !conversation.archived))
      .sort(sortConversations),
    [archivedOpen, conversations]
  );
  const archivedCount = useMemo(() => conversations.filter((conversation) => conversation.archived).length, [conversations]);
  const storyBuddies = useMemo(() => {
    const people = new Map();
    for (const conversation of conversations) {
      if (conversation.peer) people.set(conversation.peer.id, conversation.peer);
      for (const member of conversation.members || []) {
        if (member.id && member.id !== user.id) people.set(member.id, member);
      }
    }
    return [...people.values()].sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));
  }, [conversations, user.id]);
  const searchQuery = messageSearch.trim().toLowerCase();
  const shownMessages = dedupeCallLogs(messages.filter((message) => !hiddenIds.includes(message.id)));
  const visibleMessages = searchQuery
    ? shownMessages.filter((message) => [
        message.body,
        message.file?.name,
        message.meta?.devotion?.verse,
        message.meta?.devotion?.text,
      ].filter(Boolean).join(' ').toLowerCase().includes(searchQuery))
    : shownMessages;
  const savedMessages = savedMessagesFor(savedIds, messages);
  const unavailableSavedIds = loadingMessages ? [] : missingSavedIds(savedIds, messages);
  const sharedMedia = messages.filter((message) => message.file && message.kind !== 'voice');

  const callOverlay = call && !callMinimized ? (
    <CallOverlay
      call={call}
      muted={muted}
      cameraOff={cameraOff}
      onAccept={acceptCall}
      onDecline={() => cleanupCall(true, 'declined')}
      onEnd={() => cleanupCall(true, 'hangup')}
      onMute={toggleMute}
      onCamera={toggleCamera}
      onMinimize={minimizeCall}
      onPip={openCallPip}
      cameras={cameras}
      onCameraDevice={switchCamera}
      onScreenShare={toggleScreenShare}
      screenSharing={Boolean(call.screenSharing)}
      remoteVideoRef={remoteVideoRef}
      localVideoRef={localVideoRef}
    />
  ) : null;

  if (locked) {
    return (
      <>
        <PinLock user={user} onUnlock={() => setLocked(false)} onSignOut={signOut} active={embeddedActive} />
        {callOverlay}
        {toast && <div className="toast-note">{toast}</div>}
      </>
    );
  }

  return (
    <div className="chat-app">
      <aside className={`chat-sidebar ${mobileList ? 'mobile-show' : ''}`}>
        <div className="chat-sidebar-head">
          <div className="brand small">
            <span className="brand-mark"><Cloud size={21} /></span>
            <div>
              <div className="brand-name">SkyChat</div>
              <div className="brand-sub">with SkyPrep</div>
            </div>
          </div>
          <button
            type="button"
            className="icon-btn"
            ref={profileButtonRef}
            onClick={() => {
              setProfileOpen((open) => {
                if (!open) {
                  setNickname(user.name || '');
                  setNicknameError('');
                }
                return !open;
              });
            }}
            aria-label="Account menu"
          >
            <MoreVertical size={18} />
          </button>
        </div>

        {profileOpen && (
          <div className="profile-pop card" ref={profileRef}>
            <div className="row gap-10">
              <Avatar user={user} size={38} />
              <div className="min-w-0">
                <strong>{user.name}</strong>
                <div className="tiny muted ellipsis">{user.email}</div>
              </div>
            </div>
            <div className="profile-nickname">
              <label className="label" htmlFor="skychat-nickname">Account nickname</label>
              <div className="tiny muted" style={{ marginBottom: 6 }}>Shown in every chat. Names set inside a chat stay in that chat and can be changed by either person.</div>
              <input
                id="skychat-nickname"
                className="input profile-nickname-input"
                value={nickname}
                onChange={(event) => {
                  setNickname(event.target.value);
                  setNicknameError('');
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault();
                    void saveNickname();
                  }
                }}
                maxLength={40}
                placeholder="What should we call you?"
                autoComplete="nickname"
              />
              {nicknameError && <div className="profile-nickname-error">{nicknameError}</div>}
              <button
                type="button"
                className="profile-action profile-save"
                onClick={() => void saveNickname()}
                disabled={nicknameBusy || !nickname.trim()}
              >
                {nicknameBusy ? <LoaderCircle size={15} className="spin" /> : <Save size={15} />}
                {nicknameBusy ? 'Saving…' : 'Save nickname'}
              </button>
            </div>
            <button
              type="button"
              className="profile-action"
              onClick={() => {
                setProfileOpen(false);
                setBuddyProfileId(user.id);
              }}
            >
              <UserRound size={15} /> Edit profile, photos & verse
            </button>
            <button
              type="button"
              className="profile-action"
              onClick={() => {
                setProfileOpen(false);
                setArchivedOpen(true);
              }}
            >
              <Archive size={15} /> Archived conversations
              {archivedCount > 0 && <small className="profile-action-count">{archivedCount}</small>}
            </button>
            <button
              type="button"
              className="profile-action"
              onClick={() => {
                const next = !soundOn;
                setSoundOn(next);
                storage.setItem('skychat.sound', next ? 'on' : 'off');
              }}
            >
              {soundOn ? <Volume2 size={15} /> : <VolumeX size={15} />}
              Message sound: {soundOn ? 'on' : 'off'}
            </button>
            {!embedded && (
              <div className="profile-themes">
                <span className="label"><Palette size={13} /> App theme</span>
                <div className="profile-theme-grid">
                  {APP_THEMES.map((theme) => (
                    <button
                      type="button"
                      key={theme.id}
                      className={`profile-theme ${appTheme === theme.id ? 'active' : ''}`}
                      onClick={() => {
                        setAppTheme(theme.id);
                        saveAppTheme(theme.id);
                      }}
                      title={theme.note}
                    >
                      <span className={`theme-dot theme-dot-${theme.skin}`} />
                      {theme.label}
                    </button>
                  ))}
                </div>
              </div>
            )}
            <button
              type="button"
              className="profile-action"
              onClick={() => { setProfileOpen(false); setBlockedOpen(true); }}
            >
              <Ban size={15} /> Blocked contacts
            </button>
            <button
              type="button"
              className="profile-action"
              onClick={() => {
                setProfileOpen(false);
                void clearTrustedDevice(user.id);
                setLocked(true);
              }}
            >
              <LockKeyhole size={15} /> Lock chat now
            </button>
            {!embedded && (
              <button
                type="button"
                className="profile-action profile-signout"
                onClick={() => void signOut()}
                disabled={signingOut}
              >
                {signingOut ? <LoaderCircle size={15} className="spin" /> : <LogOut size={15} />}
                {signingOut ? 'Signing out…' : 'Sign out / switch Google account'}
              </button>
            )}
          </div>
        )}

        <StoriesRail
          stories={stories}
          user={user}
          loading={storiesLoading}
          note={user.note}
          noteExpiresAt={user.noteExpiresAt}
          onAdd={() => { setStoryDraft(null); setStoryComposer(true); }}
          onOpen={(items, index) => setStoryView({ stories: items, index })}
          onNote={() => setNoteComposerOpen(true)}
        />

        <div className="sidebar-actions">
          <span className="eyebrow">{archivedOpen ? 'Archived chats' : 'Your conversations'}</span>
          <div className="sidebar-action-buttons">
            {archivedOpen ? (
              <button type="button" className="archive-toggle" onClick={() => setArchivedOpen(false)}>
                <ArrowLeft size={14} /> Back to conversations
              </button>
            ) : (
              <button type="button" className="new-chat-btn" onClick={() => setNewChat(true)}>
                <UserPlus size={15} /> Add study buddy
              </button>
            )}
          </div>
        </div>
        <div className="conversation-list">
          {list.length === 0 && (
            <div className="empty-side">
              {archivedOpen ? <Archive size={28} /> : <MessageSquare size={28} />}
              <strong>{archivedOpen ? 'No archived chats' : 'No chats yet'}</strong>
              <span>{archivedOpen ? 'Conversations you archive will wait here.' : 'Start a private conversation with your person.'}</span>
            </div>
          )}
          {list.map((conversation) => (
            <div
              key={conversation.id}
              className={`conversation-row ${conversation.kind !== 'group' && conversation.peer?.note ? 'has-note' : ''} ${conversation.id === activeId ? 'active' : ''} ${conversation.pinned ? 'pinned' : ''}`}
            >
              <div className="conversation-open">
                <div className="conversation-avatar-wrap">
                  <button
                    type="button"
                    className="conversation-avatar-btn"
                    onClick={() => {
                      if (conversation.kind === 'group') {
                        void openConversation(conversation.id);
                      } else {
                        openBuddyProfile(conversation.peer);
                      }
                    }}
                    aria-label={conversation.kind === 'group' ? `Open ${displayName(conversation)}` : `View ${displayName(conversation)}'s profile`}
                  >
                    <Avatar
                      user={conversation.kind === 'group'
                        ? { name: displayName(conversation), avatarUrl: conversation.photo || '', accent: 'sky' }
                        : conversation.peer && { ...conversation.peer, name: displayName(conversation) }}
                      size={44}
                    />
                  </button>
                  {conversation.kind !== 'group' && conversation.peer?.lastSeenAt && (
                    <span
                      className={`presence-dot${isActiveNow(conversation.peer.lastSeenAt) ? '' : ' offline'}`}
                      title={presenceLabel(conversation.peer.lastSeenAt)}
                      aria-label={presenceLabel(conversation.peer.lastSeenAt)}
                    />
                  )}
                  {conversation.kind !== 'group' && conversation.peer?.note && (
                    <NoteCloud
                      className="conversation-note-cloud"
                      note={conversation.peer.note}
                      label={`${displayName(conversation)}'s note`}
                      onClick={() => setNoteSheetId(conversation.peer.id)}
                    />
                  )}
                </div>
                <button
                  type="button"
                  className="conversation-copy-btn"
                  onClick={() => void openConversation(conversation.id)}
                >
                  <span className="conversation-copy">
                    <span className="conversation-top">
                      <strong>
                        {displayName(conversation)}
                        {conversation.kind === 'group' && <Users size={12} className="conversation-group-mark" />}
                      </strong>
                      {conversation.pinned && <Pin size={11} className="conversation-pin-mark" aria-label="Pinned" title="Pinned chat" />}
                      <small>{conversation.lastMessage ? formatTime(conversation.lastMessage.createdAt) : ''}</small>
                    </span>
                    <span className="conversation-last">{conversation.blocked ? 'Blocked contact' : latestBody(conversation)}</span>
                    {conversation.kind !== 'group' && conversation.peer?.lastSeenAt && !isActiveNow(conversation.peer.lastSeenAt) && (
                      <span className="conversation-presence">{presenceLabel(conversation.peer.lastSeenAt)}</span>
                    )}
                  </span>
                </button>
              </div>
              <div className="conversation-more-wrap">
                <button
                  type="button"
                  className="conversation-more"
                  onClick={() => setRowMenu((current) => current === conversation.id ? '' : conversation.id)}
                  aria-label={`Options for ${displayName(conversation)}`}
                  aria-expanded={rowMenu === conversation.id}
                >
                  <MoreVertical size={16} />
                </button>
                {rowMenu === conversation.id && (
                  <div className="conversation-menu" role="menu">
                    {conversation.kind !== 'group' && conversation.peer && (
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => { setRowMenu(''); openBuddyProfile(conversation.peer); }}
                      >
                        <UserRound size={15} /> View profile
                      </button>
                    )}
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => { setRowMenu(''); toggleMuted(conversation.id); }}
                    >
                      {mutedChats.includes(conversation.id) ? <Bell size={15} /> : <BellOff size={15} />}
                      {mutedChats.includes(conversation.id) ? 'Unmute' : 'Mute'}
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => { setRowMenu(''); void setConversationPinned(conversation); }}
                    >
                      {conversation.pinned ? <PinOff size={15} /> : <Pin size={15} />}
                      {conversation.pinned ? 'Unpin' : 'Pin to top'}
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => { setRowMenu(''); void setConversationArchived(conversation); }}
                    >
                      {conversation.archived ? <MessageSquare size={15} /> : <Archive size={15} />}
                      {conversation.archived ? 'Unarchive' : 'Archive'}
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      className="conversation-menu-danger"
                      onClick={() => {
                        setRowMenu('');
                        setDeleteTarget(conversation);
                        setDeleteChatOpen(true);
                      }}
                    >
                      <Trash2 size={15} /> {conversation.kind === 'group' ? 'Clear group chat' : 'Clear chat'}
                    </button>
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      </aside>

      <section
        className={`chat-thread ${!mobileList ? 'mobile-show' : ''}`}
        data-chat-theme={chatBg?.preset || undefined}
        data-chat-tone={BACKGROUND_PRESETS.find((item) => item.id === chatBg?.preset)?.tone || undefined}
        style={backgroundStyle}
        onPointerMove={handleBackgroundPointer}
        onDragEnter={handleDragEnter}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDragEnd={clearDragOverlay}
        onDrop={handleDrop}
      >
        {draggingFiles && (
          <div className="chat-drop-overlay" aria-hidden="true">
            <Paperclip size={24} />
            <strong>Drop files to attach</strong>
            <span>Photos, videos, PDFs, and notes are supported.</span>
          </div>
        )}
        {!active ? (
          <div className="thread-empty">
            <span className="empty-cloud"><Cloud size={34} /></span>
            <h2>Choose a conversation.</h2>
            <p>Texts, photos, files, videos, voice notes, and calls — all in one quiet place.</p>
          </div>
        ) : (
          <>
            <header className="thread-head">
              <button type="button" className="icon-btn mobile-only" onClick={() => setMobileList(true)} aria-label="Back to chats">
                <ArrowLeft size={19} />
              </button>
              {activeIsGroup ? (
                <Avatar user={activeAvatar} size={40} />
              ) : (
                <div
                  className="thread-avatar-wrap"
                  role="button"
                  tabIndex={0}
                  onClick={() => openBuddyProfile(activePeer)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault();
                      openBuddyProfile(activePeer);
                    }
                  }}
                  aria-label={`View ${activeDisplayName}'s profile`}
                >
                  <Avatar user={activeAvatar} size={40} />
                  {activePeer?.lastSeenAt && (
                    <span
                      className={`presence-dot${isActiveNow(activePeer.lastSeenAt) ? '' : ' offline'}`}
                      title={presenceLabel(activePeer.lastSeenAt)}
                      aria-label={presenceLabel(activePeer.lastSeenAt)}
                    />
                  )}
                </div>
              )}
              <div className="thread-title">
                <strong>{activeDisplayName}</strong>
                <span>{typing || (activeIsGroup ? `${active.members?.length || 1} members` : presenceLabel(activePeer?.lastSeenAt))}</span>
              </div>
              <div className="thread-actions">
                {!embedded && <span className="pin-badge" title="This chat is locked with your 4-digit PIN."><LockKeyhole size={11} /> PIN protected</span>}
                <button
                  type="button"
                  className="icon-btn"
                  onClick={() => void startCall(false)}
                  aria-label={activeIsGroup ? 'Group voice call' : 'Audio call'}
                  title={activeIsGroup ? 'Group voice call' : 'Audio call'}
                >
                  <Phone size={17} />
                </button>
                <button
                  type="button"
                  className="icon-btn"
                  onClick={() => void startCall(true)}
                  aria-label={activeIsGroup ? 'Group video call' : 'Video call'}
                  title={activeIsGroup ? 'Group video call' : 'Video call'}
                >
                  <Video size={18} />
                </button>
                <button
                  type="button"
                  className="icon-btn"
                  onClick={() => setThreadMenuOpen((open) => !open)}
                  aria-label="Conversation options"
                  aria-expanded={threadMenuOpen}
                >
                  <MoreVertical size={19} />
                </button>
                {threadMenuOpen && (
                  <div className="thread-menu" role="menu">
                    {!activeIsGroup && activePeer && (
                      <button type="button" role="menuitem" onClick={() => openBuddyProfile(activePeer)}>
                        <UserRound size={16} /> View profile
                      </button>
                    )}
                    <button type="button" role="menuitem" onClick={() => { setThreadMenuOpen(false); setSearchOpen(true); }}>
                      <Search size={16} /> Search chat
                    </button>
                    <button type="button" role="menuitem" onClick={() => { setThreadMenuOpen(false); setSavedOpen(true); }}>
                      <Bookmark size={16} /> Saved messages {savedIds.length > 0 && <small>{savedIds.length}</small>}
                    </button>
                    <button type="button" role="menuitem" onClick={() => { setThreadMenuOpen(false); setBgOpen(true); }}>
                      <Palette size={16} /> Conversation theme
                    </button>
                    <button type="button" role="menuitem" onClick={() => { setThreadMenuOpen(false); setQuickEmojiDraft(active.quickEmoji || DEFAULT_QUICK_EMOJI); setQuickEmojiOpen(true); }}>
                      <SmilePlus size={16} /> Quick emoji <small>{active.quickEmoji || DEFAULT_QUICK_EMOJI}</small>
                    </button>
                    <button type="button" role="menuitem" onClick={() => void setConversationPinned(active)}>
                      {active.pinned ? <PinOff size={16} /> : <Pin size={16} />}
                      {active.pinned ? 'Unpin chat' : 'Pin chat to top'}
                    </button>
                    <button type="button" role="menuitem" onClick={() => void setConversationArchived(active)}>
                      {active.archived ? <MessageSquare size={16} /> : <Archive size={16} />}
                      {active.archived ? 'Unarchive chat' : 'Archive chat'}
                    </button>
                    <button type="button" role="menuitem" onClick={() => { setThreadMenuOpen(false); setSharedMediaOpen(true); }}>
                      <Images size={16} /> Shared media
                    </button>
                    {activeIsGroup ? (
                      <button type="button" role="menuitem" onClick={openGroupInfo}>
                        <Settings2 size={16} /> Group info & picture
                      </button>
                    ) : (
                      <button type="button" role="menuitem" onClick={() => { setThreadMenuOpen(false); openContactNickname(); }}>
                        <Pencil size={16} /> Nicknames in this chat
                      </button>
                    )}
                    {!activeIsGroup && (
                      active.blocked ? (
                        <button type="button" role="menuitem" onClick={() => { setThreadMenuOpen(false); void unblockPeer(activePeer?.id); }}>
                          <Ban size={16} /> Unblock contact
                        </button>
                      ) : (
                        <button type="button" role="menuitem" onClick={() => void blockPeer()}>
                          <Ban size={16} /> Block contact
                        </button>
                      )
                    )}
                    {activeIsGroup && (
                      <button type="button" role="menuitem" className="thread-menu-danger" onClick={() => void leaveGroup()}>
                        <LogOut size={16} /> Leave group
                      </button>
                    )}
                    <button type="button" role="menuitem" className="thread-menu-danger" onClick={() => { setThreadMenuOpen(false); setDeleteTarget(active); setDeleteChatOpen(true); }}>
                      <Trash2 size={16} /> {activeIsGroup ? 'Clear group chat' : 'Clear chat'}
                    </button>
                  </div>
                )}
              </div>
            </header>

            {searchOpen && (
              <div className="thread-search">
                <Search size={15} />
                <input
                  value={messageSearch}
                  onChange={(event) => setMessageSearch(event.target.value)}
                  placeholder="Search this conversation…"
                  aria-label="Search this conversation"
                  autoFocus
                />
                {searchQuery && <small>{visibleMessages.length} found</small>}
                <button
                  type="button"
                  className="icon-btn"
                  onClick={() => { setSearchOpen(false); setMessageSearch(''); }}
                  aria-label="Close search"
                >
                  <X size={14} />
                </button>
              </div>
            )}

            <div className="thread-messages">
              <div
                className="messages"
                data-bg-tone={BACKGROUND_PRESETS.find((item) => item.id === chatBg?.preset)?.tone || undefined}
                ref={messagesRef}
                onScroll={handleMessagesScroll}
              >
              {loadingMessages ? (
                <div className="center-pad"><LoaderCircle size={22} className="spin" /></div>
              ) : messages.length === 0 ? (
                <div className="thread-empty inline">
                  <span className="empty-cloud"><ShieldCheck size={25} /></span>
                  <h3>This is your private space.</h3>
                  <p>Send the first message, a photo, a reviewer, or a voice note.</p>
                </div>
              ) : visibleMessages.length === 0 ? (
                <div className="thread-empty inline">
                  <span className="empty-cloud"><Search size={25} /></span>
                  <h3>No matches</h3>
                  <p>Try a different word, or clear the search.</p>
                </div>
              ) : (
                visibleMessages.map((message) => {
                  if (message.kind === 'system') {
                    return <div key={message.id} className="system-notice">{message.body}</div>;
                  }
                  const mine = message.senderId === user.id;
                  const delivery = message.readAt ? 'Seen' : message.deliveredAt ? 'Delivered' : 'Sent';
                  if (message.kind === 'unsent' || message.deletedAt) {
                    return (
                      <div key={message.id} id={`message-${message.id}`} className={`bubble-row ${mine ? 'mine' : ''}`}>
                        {!mine && <Avatar user={activeIsGroup ? (message.sender || activePeerDisplay) : activePeerDisplay} size={28} />}
                        <div className={`bubble-wrap ${mine ? 'mine' : ''}`}>
                          <div className="bubble unsent-bubble">
                            <Ban size={13} />
                            <span>{mine ? 'You unsent a message' : 'Message unsent'}</span>
                            <span className="bubble-time">{formatTime(message.createdAt)}</span>
                          </div>
                        </div>
                      </div>
                    );
                  }
                  const devotion = message.kind === 'devotion' ? message.meta?.devotion : null;
                  const contact = message.kind === 'contact' ? message.meta?.contact : null;
                  const storyReply = message.kind === 'story' || message.kind === 'story_reaction' ? message.meta?.story : null;
                  const storyReaction = message.kind === 'story_reaction' ? message.meta?.reaction : '';
                  const callLog = message.kind === 'call' ? message.meta?.call : null;
                  const voiceLoaded = voiceMessageId === message.id;
                  const voiceTotal = Number(message.meta?.voice?.duration)
                    || (voiceLoaded ? voiceDuration : 0);
                  const voiceCurrent = voiceLoaded
                    ? Math.min(voiceProgress, voiceTotal || voiceProgress)
                    : 0;
                  const voicePercent = voiceTotal ? Math.min(100, (voiceCurrent / voiceTotal) * 100) : 0;
                  return (
                    <div key={message.id} id={`message-${message.id}`} className={`bubble-row ${mine ? 'mine' : ''}`}>
                      {!mine && <Avatar user={activeIsGroup ? (message.sender || activePeerDisplay) : activePeerDisplay} size={28} />}
                      <div className={`bubble-wrap ${mine ? 'mine' : ''}`}>
                        <div
                          className={`bubble ${mine ? 'mine' : ''} ${callLog ? 'call-bubble' : ''} ${message.file ? 'has-attachment' : ''}`}
                          onPointerDown={(event) => startLongPress(event, message)}
                          onPointerMove={moveLongPress}
                          onPointerUp={endLongPress}
                          onPointerCancel={endLongPress}
                          onPointerLeave={endLongPress}
                          onClickCapture={(event) => {
                            if (!longPressRef.current.fired) return;
                            longPressRef.current.fired = false;
                            event.preventDefault();
                            event.stopPropagation();
                          }}
                          onContextMenu={(event) => { event.preventDefault(); setActionMessage(message); }}
                        >
                          {!mine && activeIsGroup && message.sender && <span className="bubble-sender">{memberName(message.senderId, message.sender.name)}</span>}
                          {message.forwarded && <span className="forwarded-label"><Forward size={11} /> Forwarded</span>}
                          {message.replyTo && (
                            <button
                              type="button"
                              className="reply-quote"
                              onClick={() => document.getElementById(`message-${message.replyTo.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' })}
                            >
                              <span>{message.replyTo.senderName}</span>
                              <small>{message.replyTo.kind === 'unsent' ? 'Message unsent' : (message.replyTo.body || message.replyTo.fileName || (message.replyTo.kind === 'devotion' ? 'A devotion' : 'A study buddy card'))}</small>
                            </button>
                          )}
                          {devotion && <DevotionCard devotion={devotion} mine={mine} />}
                          {storyReply && <StoryReplyCard story={storyReply} mine={mine} reaction={storyReaction} />}
                          {contact && <ContactCard contact={contact} mine={contact.id === user.id} />}
                          {callLog && <CallLog call={callLog} mine={mine} onCall={() => startCall(callLog.type === 'video')} />}
                          {message.kind === 'voice' && message.file && (
                            <div
                              className={`voice-message ${playingVoiceId === message.id ? 'playing' : ''}`}
                              onPointerDown={(event) => event.stopPropagation()}
                              onClick={(event) => event.stopPropagation()}
                            >
                              <button
                                type="button"
                                className="voice-play"
                                onClick={() => toggleVoicePlayback(message)}
                                aria-label={playingVoiceId === message.id ? 'Pause voice message' : 'Play voice message'}
                              >
                                {playingVoiceId === message.id ? <Pause size={15} /> : <Play size={15} />}
                              </button>
                              <div className="voice-body">
                                <div className="voice-track">
                                  <span className="voice-track-fill" style={{ width: `${voicePercent}%` }} />
                                  <input
                                    type="range"
                                    min="0"
                                    max={Math.max(1, voiceTotal)}
                                    step="0.1"
                                    value={Math.min(voiceCurrent, Math.max(1, voiceTotal))}
                                    onChange={(event) => seekVoicePlayback(message, event.target.value)}
                                    aria-label="Voice message position"
                                  />
                                </div>
                                <div className="voice-foot">
                                  <span className="voice-bars" aria-hidden="true"><i /><i /><i /><i /></span>
                                  <small>
                                    {playingVoiceId === message.id && `${formatCallDuration(voiceCurrent)} / `}
                                    {formatCallDuration(voiceTotal)}
                                  </small>
                                </div>
                              </div>
                            </div>
                          )}
                          {message.file && message.kind !== 'voice' && <Attachment message={message} conversation={active} userId={user.id} onOpenMedia={setMediaViewer} />}
                          {(message.kind === 'text' || message.kind === 'story') && message.body && <p className="bubble-text">{message.body}</p>}
                          <span className="bubble-time">
                            {formatTime(message.createdAt)}
                            {message.editedAt && <span className="edited-label" title={`Edited ${formatTime(message.editedAt)}`}>edited</span>}
                            {mine && (
                              <span className={`delivery-status ${delivery.toLowerCase()}`} title={delivery} aria-label={delivery}>
                                {delivery === 'Sent' ? <Check size={12} /> : <CheckCheck size={12} />}
                              </span>
                            )}
                          </span>
                        </div>
                        <div className="bubble-tools">
                          <button type="button" className="bubble-tool" aria-label="React" onClick={() => setActionMessage(message)}><SmilePlus size={14} /></button>
                          <button type="button" className="bubble-tool" aria-label="Message actions" onClick={() => setActionMessage(message)}><MoreHorizontal size={15} /></button>
                        </div>
                        {message.reactions?.length > 0 && (
                          <div className="reaction-row">
                            {message.reactions.map((reaction) => (
                              <button
                                type="button"
                                key={reaction.emoji}
                                className={`reaction-pill ${reaction.users.some((person) => person.id === user.id) ? 'mine' : ''}`}
                                title={reaction.users.map((person) => person.name).join(', ')}
                                onClick={() => void reactToMessage(message, reaction.emoji)}
                              >
                                {reaction.emoji} {reaction.count > 1 && <small>{reaction.count}</small>}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
              </div>
              {typing && (
                <div className="typing-row pinned">
                  <Avatar user={activeAvatar} size={24} />
                  <div className="typing-bubble" aria-label={typing}>
                    <i /><i /><i />
                  </div>
                  <span className="typing-label">{typing}</span>
                </div>
              )}
              {newMessageCount > 0 && (
                <button type="button" className={`new-message-pill${typing ? ' above-typing' : ''}`} onClick={jumpToLatest}>
                  <ArrowDown size={14} />
                  <span aria-live="polite">{newMessageCount === 1 ? '1 new message' : `${newMessageCount} new messages`}</span>
                </button>
              )}
            </div>

            {error && <div className="thread-error">{error}</div>}
            {attachments.length > 0 && (
              <div className="attachment-tray">
                {attachments.map((file, index) => {
                  const preview = attachmentPreviews[index];
                  const isImage = file.type.startsWith('image/');
                  const isVideo = file.type.startsWith('video/');
                  return (
                    <div className={`attachment-chip ${isImage || isVideo ? 'attachment-chip-media' : ''}`} key={`${file.name}-${file.size}-${file.lastModified}-${index}`}>
                      {isImage && preview ? (
                        <img className="attachment-chip-thumb" src={preview.url} alt="" />
                      ) : isVideo && preview ? (
                        <video className="attachment-chip-thumb" src={preview.url} muted playsInline preload="metadata" />
                      ) : (
                        <FileText size={15} />
                      )}
                      <span className="ellipsis">{file.name}</span>
                      <small>{formatBytes(file.size)}</small>
                      <button type="button" className="icon-btn" onClick={() => removeAttachment(index)} aria-label={`Remove ${file.name}`}>
                        <X size={14} />
                      </button>
                    </div>
                  );
                })}
                <button type="button" className="attachment-clear-all" onClick={clearAttachments}>Clear all</button>
              </div>
            )}
            {replyTo && (
              <div className="reply-preview">
                <div>
                  <span>Replying to {replyTo.senderId === user.id ? 'yourself' : memberName(replyTo.senderId, replyTo.sender?.name || activePeer?.name) || 'study buddy'}</span>
                  <small className="ellipsis">{replyTo.kind === 'unsent' ? 'Message unsent' : (replyTo.body || replyTo.file?.name || (replyTo.kind === 'devotion' ? 'A devotion' : 'A study buddy card'))}</small>
                </div>
                <button type="button" className="icon-btn" onClick={() => setReplyTo(null)} aria-label="Cancel reply"><X size={14} /></button>
              </div>
            )}
            <footer className="composer" onClick={(event) => { if (event.target === event.currentTarget && !recording) composerRef.current?.focus(); }}>
              {recording ? (
                <div className="voice-recording">
                  <span className="voice-recording-dot" />
                  <strong>{formatCallDuration(recordSeconds)}</strong>
                  <span className="tiny muted">Recording voice message…</span>
                  <button type="button" className="icon-btn" onClick={cancelVoiceRecording} aria-label="Cancel voice message"><X size={17} /></button>
                  <button type="button" className="voice-stop-btn" onClick={stopVoiceRecording} aria-label="Send voice message"><Square size={16} /> Send</button>
                </div>
              ) : (
                <>
                  {composerCompact ? (
                    <button
                      type="button"
                      className="composer-expand"
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() => {
                        setComposerActionsOpen(true);
                        composerRef.current?.focus();
                      }}
                      aria-label="Show message tools"
                      title="Show message tools"
                    >
                      <ChevronRight size={20} />
                    </button>
                  ) : (
                    <div className="composer-actions" onMouseDown={(event) => event.preventDefault()}>
                      <div className="composer-menu-wrap">
                        <button
                          type="button"
                          className="composer-action composer-action-primary"
                          onClick={() => {
                            setComposerPlusOpen((open) => !open);
                            setCameraMenuOpen(false);
                          }}
                          aria-label="More message tools"
                          title="More message tools"
                        >
                          <Plus size={20} />
                        </button>
                        {composerPlusOpen && (
                          <div className="composer-menu" role="menu">
                            <button type="button" onClick={() => { setComposerPlusOpen(false); beginFilePick(fileRef); }}>
                              <Paperclip size={15} /> Attach file
                            </button>
                            <button type="button" onClick={() => { setComposerPlusOpen(false); setDevotionOpen(true); }}>
                              <Heart size={15} /> Share a devotion
                            </button>
                          </div>
                        )}
                      </div>
                      <div className="composer-menu-wrap">
                        <button
                          type="button"
                          className="composer-action"
                          onClick={() => {
                            setCameraMenuOpen((open) => !open);
                            setComposerPlusOpen(false);
                          }}
                          aria-label="Take a photo or video"
                          title="Take a photo or video"
                        >
                          <Camera size={20} />
                        </button>
                        {cameraMenuOpen && (
                          <div className="composer-menu camera-menu" role="menu">
                            <button type="button" onClick={() => openCameraAction('photo')}>
                              <Camera size={15} /> Take photo
                            </button>
                            <button type="button" onClick={() => openCameraAction('video')}>
                              <Video size={15} /> Record video
                            </button>
                          </div>
                        )}
                      </div>
                      <button type="button" className="composer-action" onClick={() => beginFilePick(mediaRef)} aria-label="Add photos or videos" title="Photos & videos">
                        <ImageIcon size={20} />
                      </button>
                      <button type="button" className="composer-action" onClick={() => void startVoiceRecording()} aria-label="Record a voice message" title="Voice message">
                        <Mic size={20} />
                      </button>
                    </div>
                  )}
                  <input
                    ref={mediaRef}
                    type="file"
                    accept="image/*,video/*"
                    multiple
                    hidden
                    onChange={chooseAttachments}
                    onCancel={finishFilePick}
                  />
                  <input
                    ref={fileRef}
                    type="file"
                    multiple
                    hidden
                    onChange={chooseAttachments}
                    onCancel={finishFilePick}
                  />
                  <input
                    ref={cameraPhotoRef}
                    type="file"
                    accept="image/*"
                    capture="environment"
                    hidden
                    onChange={chooseAttachments}
                    onCancel={finishFilePick}
                  />
                  <input
                    ref={cameraVideoRef}
                    type="file"
                    accept="video/*"
                    capture="environment"
                    hidden
                    onChange={chooseAttachments}
                    onCancel={finishFilePick}
                  />
                  <div className="composer-field">
                    <textarea
                      ref={composerRef}
                      className="composer-input"
                      rows={1}
                      value={draft}
                      onChange={(event) => onDraft(event.target.value)}
                      onFocus={(event) => {
                        setComposerFocused(true);
                        window.setTimeout(() => event.target.scrollIntoView({ block: 'nearest' }), 220);
                      }}
                      onBlur={() => {
                        setComposerFocused(false);
                        setComposerActionsOpen(false);
                      }}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter' && !event.shiftKey) {
                          event.preventDefault();
                          void sendMessage();
                        }
                      }}
                      onPaste={(event) => {
                        const files = filesFromClipboard(event.clipboardData);
                        if (!files.length) return;
                        event.preventDefault();
                        addAttachments(files);
                      }}
                      placeholder={replyTo ? "Reply…" : "Message"}
                      aria-label="Message"
                      inputMode="text"
                      enterKeyHint="send"
                      autoComplete="off"
                      autoCorrect="on"
                      spellCheck
                    />
                    <button
                      type="button"
                      className="composer-emoji-btn"
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() => setComposerEmojiOpen((open) => !open)}
                      aria-label="Add an emoji"
                      title="Add an emoji"
                    >
                      <Smile size={20} />
                    </button>
                    {composerEmojiOpen && (
                      <div className="composer-emoji-pop" role="menu" onMouseDown={(event) => event.preventDefault()}>
                        {COMPOSER_EMOJIS.map((emoji) => (
                          <button
                            type="button"
                            key={emoji}
                            onClick={() => {
                              onDraft(`${draft}${emoji}`);
                              setComposerEmojiOpen(false);
                              composerRef.current?.focus();
                            }}
                          >
                            {emoji}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                  <button
                    type="button"
                    className={`send-btn ${!draft.trim() && !attachments.length ? 'quick-emoji-send' : ''}`}
                    onClick={() => {
                      if (draft.trim() || attachments.length) void sendMessage();
                      else void sendQuickEmoji();
                    }}
                    disabled={sending}
                    aria-label={draft.trim() || attachments.length ? 'Send' : `Send ${active.quickEmoji || DEFAULT_QUICK_EMOJI}`}
                    title={draft.trim() || attachments.length ? 'Send' : `Quick emoji: ${active.quickEmoji || DEFAULT_QUICK_EMOJI}`}
                  >
                    {sending
                      ? <LoaderCircle size={18} className="spin" />
                      : draft.trim() || attachments.length
                        ? <Send size={18} />
                        : <span className="quick-emoji-glyph">{active.quickEmoji || DEFAULT_QUICK_EMOJI}</span>}
                  </button>
                </>
              )}
            </footer>
            <audio
              ref={voiceAudioRef}
              hidden
              onEnded={() => { setPlayingVoiceId(''); setVoiceMessageId(''); setVoiceProgress(0); }}
              onTimeUpdate={() => {
                const audio = voiceAudioRef.current;
                if (audio) setVoiceProgress(audio.currentTime || 0);
              }}
              onLoadedMetadata={() => {
                const audio = voiceAudioRef.current;
                if (audio && Number.isFinite(audio.duration) && audio.duration > 0) setVoiceDuration(audio.duration);
              }}
            />
          </>
        )}
      </section>

      {newChat && (
        <div className="modal-scrim" onMouseDown={() => setNewChat(false)}>
          <div className="modal new-chat" onMouseDown={(event) => event.stopPropagation()}>
            <div className="modal-head">
              <div>
                <span className="eyebrow">Private study circle</span>
                <h2>Add a study buddy</h2>
              </div>
              <button type="button" className="icon-btn" onClick={() => setNewChat(false)}><X size={18} /></button>
            </div>
            <div className="auth-tabs small-tabs four-tabs">
              <button type="button" className={newChatTab === 'search' ? 'active' : ''} onClick={() => setNewChatTab('search')}><Search size={14} /> Find</button>
              <button type="button" className={newChatTab === 'buddies' ? 'active' : ''} onClick={() => setNewChatTab('buddies')}><Users size={14} /> Buddies</button>
              <button type="button" className={newChatTab === 'group' ? 'active' : ''} onClick={() => setNewChatTab('group')}><Users size={14} /> Group</button>
              <button type="button" className={newChatTab === 'code' ? 'active' : ''} onClick={() => setNewChatTab('code')}><Copy size={14} /> My code</button>
              <button type="button" className={newChatTab === 'qr' ? 'active' : ''} onClick={() => setNewChatTab('qr')}><QrCode size={14} /> QR code</button>
            </div>
            {newChatTab === 'group' ? (
              <div className="group-create">
                <label className="field">
                  <span className="label">Group name</span>
                  <input
                    className="input"
                    value={groupNameDraft}
                    onChange={(event) => setGroupNameDraft(event.target.value)}
                    placeholder="Board review squad"
                    maxLength={60}
                  />
                </label>
                <div className="group-pick-head">
                  <span className="label">Choose study buddies</span>
                  <small>{groupMemberIds.length} selected</small>
                </div>
                <div className="people-list group-people-list">
                  {conversations.filter((conversation) => conversation.peer && conversation.kind !== 'group').map((conversation) => {
                    const person = conversation.peer;
                    const checked = groupMemberIds.includes(person.id);
                    return (
                      <button
                        type="button"
                        key={person.id}
                        className={`person-row group-pick-row ${checked ? 'selected' : ''}`}
                        onClick={() => toggleGroupMember(person.id)}
                      >
                        <Avatar user={person} size={38} />
                        <span>
                          <strong>{person.name}</strong>
                          <small>{person.email}</small>
                        </span>
                        <span className={`group-check ${checked ? 'checked' : ''}`}>{checked ? <Check size={14} /> : <Plus size={14} />}</span>
                      </button>
                    );
                  })}
                  {conversations.filter((conversation) => conversation.peer && conversation.kind !== 'group').length === 0 && (
                    <p className="tiny muted center">Add a study buddy first, then create a group with them.</p>
                  )}
                </div>
                <button type="button" className="btn btn-primary btn-wide" onClick={() => void createGroup()} disabled={groupBusy || !groupMemberIds.length}>
                  {groupBusy ? <LoaderCircle size={15} className="spin" /> : <Users size={15} />}
                  {groupBusy ? 'Creating group…' : 'Create group'}
                </button>
              </div>
            ) : newChatTab === 'buddies' ? (
              <>
                <div className="people-list">
                  {storyBuddies.length === 0 && (
                    <p className="tiny muted center">No study buddies yet. Find someone by email or add them with a buddy code.</p>
                  )}
                  {storyBuddies.map((person) => (
                    <button
                      type="button"
                      key={person.id}
                      className="person-row"
                      onClick={() => void addStudyBuddy(person)}
                    >
                      <Avatar user={person} size={42} />
                      <span>
                        <strong>{person.name}</strong>
                        <small>{person.email || 'Study buddy'}</small>
                      </span>
                      <span className="buddy-add"><MessageSquare size={15} /> Open chat</span>
                    </button>
                  ))}
                </div>
                <p className="tiny muted center">Clearing a chat removes its messages for you, but your buddy stays here.</p>
              </>
            ) : newChatTab === 'search' ? (
              <>
                <label className="search-box">
                  <Search size={16} />
                  <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search by exact email…" type="email" inputMode="email" autoComplete="email" autoFocus />
                </label>
                <div className="people-list">
                  {searching && <div className="center-pad"><LoaderCircle size={19} className="spin" /></div>}
                  {!searching && people.length === 0 && (
                    <p className="tiny muted center">
                      {search.trim()
                        ? 'No account found with that email.'
                        : 'Type the exact email address of your study buddy.'}
                    </p>
                  )}
                  {people.filter((person) => !isTestProfile(person)).map((person) => {
                    const alreadyBuddy = buddyIds.has(person.id);
                    return (
                      <button
                        type="button"
                        key={person.id}
                        className="person-row"
                        onClick={() => void addStudyBuddy(person)}
                      >
                        <Avatar user={person} size={42} />
                        <span>
                          <strong>{person.name}</strong>
                          <small>{person.email}</small>
                        </span>
                        <span className={`buddy-add${alreadyBuddy ? ' added' : ''}`}>
                          {alreadyBuddy ? <><MessageSquare size={15} /> Open chat</> : <><UserPlus size={15} /> Add buddy</>}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </>
            ) : newChatTab === 'qr' ? (
              <BuddyQrPanel
                user={user}
                onScanned={(contact, message) => {
                  if (message) showToast(message);
                  if (contact) void addStudyBuddy(contact);
                }}
              />
            ) : (
              <div className="buddy-code-panel">
                <div className="buddy-code-mine">
                  <span className="eyebrow">Your study buddy code</span>
                  <strong>{user.buddyCode || '—'}</strong>
                  <p className="tiny muted">Share this code with your study buddy. They can add you without searching for your email.</p>
                  <button type="button" className="btn btn-soft btn-sm" onClick={() => void copyMyBuddyCode()} disabled={!user.buddyCode}>
                    <Copy size={14} /> Copy my code
                  </button>
                </div>
                <div className="buddy-code-add">
                  <label className="field">
                    <span className="label">Add a study buddy by code</span>
                    <div className="row gap-6">
                      <input
                        className="input"
                        value={buddyCodeInput}
                        onChange={(event) => setBuddyCodeInput(event.target.value.toUpperCase())}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter') {
                            event.preventDefault();
                            void addByBuddyCode();
                          }
                        }}
                        placeholder="SKY-ABC123"
                        autoComplete="off"
                      />
                      <button type="button" className="btn btn-primary" onClick={() => void addByBuddyCode()} disabled={!buddyCodeInput.trim() || buddyCodeBusy}>
                        {buddyCodeBusy ? <LoaderCircle size={15} className="spin" /> : <UserPlus size={15} />} Add
                      </button>
                    </div>
                  </label>
                  <p className="tiny muted">Ask your study buddy for their code. Codes are private to the two of you.</p>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
      {quickEmojiOpen && active && (
        <div className="modal-scrim" onMouseDown={() => setQuickEmojiOpen(false)}>
          <div className="modal quick-emoji-modal" onMouseDown={(event) => event.stopPropagation()}>
            <div className="modal-head">
              <div>
                <span className="eyebrow">Shared with the conversation</span>
                <h2>Choose a quick emoji</h2>
              </div>
              <button type="button" className="icon-btn" onClick={() => setQuickEmojiOpen(false)} aria-label="Close"><X size={18} /></button>
            </div>
            <div className="modal-body">
              <p className="tiny muted">Either member can change this. It appears in the send button when the message box is empty.</p>
              <input
                className="input custom-reaction-input"
                value={quickEmojiDraft}
                onChange={(event) => setQuickEmojiDraft(event.target.value)}
                onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); void saveQuickEmoji(); } }}
                placeholder="❤️"
                maxLength={16}
                autoFocus
              />
              <div className="quick-emoji-choices">
                {['👍', '❤️', '💙', '😂', '🙏', '🔥', '✨', '😊', '💯'].map((emoji) => (
                  <button type="button" key={emoji} onClick={() => setQuickEmojiDraft(emoji)}>{emoji}</button>
                ))}
              </div>
            </div>
            <div className="modal-foot">
              <button type="button" className="btn btn-ghost" onClick={() => setQuickEmojiOpen(false)}>Cancel</button>
              <button type="button" className="btn btn-primary" onClick={() => void saveQuickEmoji()}><Save size={15} /> Save for both</button>
            </div>
          </div>
        </div>
      )}

      {groupInfoOpen && active && activeIsGroup && (
        <div className="modal-scrim" onMouseDown={() => setGroupInfoOpen(false)}>
          <div className="modal group-info-modal" onMouseDown={(event) => event.stopPropagation()}>
            <div className="modal-head">
              <div>
                <span className="eyebrow">Group conversation</span>
                <h2>Group info</h2>
              </div>
              <button type="button" className="icon-btn" onClick={() => setGroupInfoOpen(false)} aria-label="Close"><X size={18} /></button>
            </div>
            <div className="group-photo-editor">
              <Avatar user={{ name: groupInfoName || activeDisplayName, avatarUrl: groupInfoPhoto, accent: 'sky' }} size={78} />
              <div>
                <button type="button" className="btn btn-soft btn-sm" onClick={() => groupPhotoRef.current?.click()}>
                  <ImagePlus size={14} /> Change picture
                </button>
                {groupInfoPhoto && <button type="button" className="btn btn-ghost btn-sm" onClick={() => { setGroupInfoPhoto(''); setGroupInfoPhotoThumb(''); }}>Remove</button>}
                <input
                  ref={groupPhotoRef}
                  type="file"
                  accept="image/*"
                  hidden
                  onChange={(event) => void uploadGroupPhoto(event.target.files?.[0])}
                />
              </div>
            </div>
            <label className="field">
              <span className="label">Group name</span>
              <input className="input" value={groupInfoName} onChange={(event) => setGroupInfoName(event.target.value)} maxLength={60} />
            </label>
            <div className="group-member-list">
              <span className="label"><Users size={13} /> Members ({active.members?.length || 1})</span>
              {(active.members || []).map((member) => (
                <div className="group-member" key={member.id}>
                  <Avatar user={member} size={32} />
                  <span><strong>{member.id === user.id ? 'You' : member.name}</strong><small>{member.email}</small></span>
                  {member.id === active.createdBy && <small className="group-owner">Owner</small>}
                </div>
              ))}
            </div>
            <div className="modal-foot group-info-foot">
              <button type="button" className="btn btn-ghost group-leave-btn" onClick={() => void leaveGroup()}><LogOut size={15} /> Leave group</button>
              <button type="button" className="btn btn-primary" onClick={() => void saveGroupInfo()} disabled={groupInfoBusy}>
                {groupInfoBusy ? <LoaderCircle size={15} className="spin" /> : <Save size={15} />} Save changes
              </button>
            </div>
          </div>
        </div>
      )}

      {sharedMediaOpen && active && (
        <div className="modal-scrim" onMouseDown={() => setSharedMediaOpen(false)}>
          <div className="modal shared-media-modal" onMouseDown={(event) => event.stopPropagation()}>
            <div className="modal-head">
              <div>
                <span className="eyebrow">Everything shared here</span>
                <h2>Shared media</h2>
              </div>
              <button type="button" className="icon-btn" onClick={() => setSharedMediaOpen(false)} aria-label="Close"><X size={18} /></button>
            </div>
            <div className="shared-media-grid">
              {sharedMedia.length === 0 && <p className="tiny muted center">No photos or files have been shared in this conversation yet.</p>}
              {sharedMedia.map((message) => {
                const image = String(message.file?.mime || '').startsWith('image/');
                const video = String(message.file?.mime || '').startsWith('video/');
                return (
                  <button
                    type="button"
                    key={message.id}
                    className="shared-media-item"
                    onClick={() => {
                      if (image || video) {
                        setMediaViewer({ src: message.file.url || fileUrl(message.file), name: message.file.name, type: video ? 'video' : 'image' });
                      } else {
                        void downloadAttachmentFile(message.file.url || fileUrl(message.file), message.file.name);
                      }
                    }}
                  >
                    {image ? <img src={message.file.url || fileUrl(message.file)} alt={message.file.name} /> : <FileText size={24} />}
                    <span className="ellipsis">{message.file?.name}</span>
                    <small>{message.sender?.name || 'Someone'}</small>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {blockedOpen && (
        <div className="modal-scrim" onMouseDown={() => setBlockedOpen(false)}>
          <div className="modal blocked-modal" onMouseDown={(event) => event.stopPropagation()}>
            <div className="modal-head">
              <div>
                <span className="eyebrow">Privacy</span>
                <h2>Blocked contacts</h2>
              </div>
              <button type="button" className="icon-btn" onClick={() => setBlockedOpen(false)} aria-label="Close"><X size={18} /></button>
            </div>
            <div className="blocked-list">
              {blockedIds.length === 0 && <p className="tiny muted center">You have not blocked anyone.</p>}
              {blockedIds.map((id) => {
                const conversation = conversations.find((item) => item.peer?.id === id);
                const person = conversation?.peer || { id, name: 'Blocked contact', email: '' };
                return (
                  <div className="blocked-row" key={id}>
                    <Avatar user={person} size={34} />
                    <span><strong>{person.name}</strong><small>{person.email}</small></span>
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => void unblockPeer(id)}>Unblock</button>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {customReactionOpen && actionMessage && (
        <div className="modal-scrim" onMouseDown={() => setCustomReactionOpen(false)}>
          <div className="modal custom-reaction-modal" onMouseDown={(event) => event.stopPropagation()}>
            <div className="modal-head">
              <div>
                <span className="eyebrow">Your reaction</span>
                <h2>Add a custom emoji</h2>
              </div>
              <button type="button" className="icon-btn" onClick={() => setCustomReactionOpen(false)} aria-label="Close">
                <X size={18} />
              </button>
            </div>
            <div className="modal-body">
              <p className="tiny muted">Type or paste any emoji, then tap React.</p>
              <input
                className="input custom-reaction-input"
                value={customReactionValue}
                onChange={(event) => setCustomReactionValue(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault();
                    void reactToMessage(actionMessage, customReactionValue);
                  }
                }}
                placeholder="😊"
                maxLength={16}
                autoFocus
              />
            </div>
            <div className="modal-foot">
              <button type="button" className="btn btn-ghost" onClick={() => setCustomReactionOpen(false)}>Cancel</button>
              <button type="button" className="btn btn-primary" onClick={() => void reactToMessage(actionMessage, customReactionValue)}>
                <SmilePlus size={15} /> React
              </button>
            </div>
          </div>
        </div>
      )}
      {mediaViewer && <MediaViewer media={mediaViewer} onClose={() => setMediaViewer(null)} />}
      {nicknameOpen && (
        <div className="modal-scrim" onMouseDown={() => setNicknameOpen(false)}>
          <div className="modal nickname-modal" onMouseDown={(event) => event.stopPropagation()}>
            <div className="modal-head">
              <div>
                <span className="eyebrow">This conversation only</span>
                <h2>Nicknames in this chat</h2>
              </div>
              <button type="button" className="icon-btn" onClick={() => setNicknameOpen(false)} aria-label="Close">
                <X size={17} />
              </button>
            </div>
            <div className="modal-body">
              <p className="muted nickname-help">
                These names are shared with everyone in this conversation. Anyone here can change either name. Nothing changes in your other chats.
              </p>
              <label className="field">
                <span className="label"><UserRound size={13} /> Your name in this chat</span>
                <input
                  className="input"
                  value={selfNicknameDraft}
                  onChange={(event) => setSelfNicknameDraft(event.target.value)}
                  onKeyDown={(event) => { if (event.key === 'Enter') void saveContactNickname(); }}
                  maxLength={40}
                  placeholder={user.name || 'Your name'}
                  autoFocus
                />
              </label>
              {!activeIsGroup && (
                <label className="field">
                  <span className="label"><Pencil size={13} /> Their name in this chat</span>
                  <input
                    className="input"
                    value={nicknameDraft}
                    onChange={(event) => setNicknameDraft(event.target.value)}
                    onKeyDown={(event) => { if (event.key === 'Enter') void saveContactNickname(); }}
                    maxLength={40}
                    placeholder={activePeer?.name || 'Study buddy'}
                  />
                </label>
              )}
              {nicknameSaveError && <div className="error-text">{nicknameSaveError}</div>}
            </div>
            <div className="modal-foot">
              <button type="button" className="btn btn-ghost" onClick={() => void saveContactNickname('', '')} disabled={nicknameSaving}>Clear both</button>
              <button type="button" className="btn btn-primary" onClick={() => void saveContactNickname()} disabled={nicknameSaving}>
                {nicknameSaving ? <LoaderCircle size={15} className="spin" /> : <Save size={15} />}
                {nicknameSaving ? 'Saving…' : 'Save names'}
              </button>
            </div>
          </div>
        </div>
      )}
      {callOverlay}
      {call && callMinimized && (
        <CallMini
          call={call}
          muted={muted}
          cameraOff={cameraOff}
          onExpand={() => setCallMinimized(false)}
          onMute={toggleMute}
          onCamera={toggleCamera}
          onPip={openCallPip}
          onEnd={() => cleanupCall(true, 'hangup')}
          remoteVideoRef={remoteVideoRef}
          localVideoRef={localVideoRef}
        />
      )}
      {actionMessage && !customReactionOpen && (
        <div className="sheet-scrim" onMouseDown={() => setActionMessage(null)}>
          <div className="message-sheet" onMouseDown={(event) => event.stopPropagation()}>
            <div className="sheet-grip" />
            <div className="sheet-preview">
              <span>{actionMessage.senderId === user.id ? 'You' : memberName(actionMessage.senderId, actionMessage.sender?.name) || 'Study buddy'}</span>
              <p>{actionMessage.body || actionMessage.file?.name || (actionMessage.kind === 'devotion' ? 'A shared devotion' : actionMessage.kind === 'call' ? 'A call' : 'A study buddy card')}</p>
            </div>
            <div className="quick-reactions">
              {REACTIONS.map((emoji) => (
                <button
                  key={emoji}
                  type="button"
                  className={actionMessage.reactions?.some((reaction) => reaction.emoji === emoji && reaction.users.some((person) => person.id === user.id)) ? 'active' : ''}
                  onClick={() => void reactToMessage(actionMessage, emoji)}
                >
                  {emoji}
                </button>
              ))}
              <button
                type="button"
                className="reaction-add"
                aria-label="Add a custom reaction"
                onClick={() => { setCustomReactionValue(''); setCustomReactionOpen(true); }}
              >
                <SmilePlus size={20} />
              </button>
            </div>
            {recentReactions.length > 0 && (
              <div className="recent-reactions" aria-label="Recent reactions">
                {recentReactions.map((emoji) => (
                  <button
                    key={emoji}
                    type="button"
                    onClick={() => void reactToMessage(actionMessage, emoji)}
                    title={`React ${emoji}`}
                  >
                    {emoji}
                  </button>
                ))}
              </div>
            )}
            <div className="sheet-actions">
              <button type="button" onClick={() => { setReplyTo(actionMessage); setActionMessage(null); composerRef.current?.focus(); }}><Reply size={17} /> Reply</button>
              {canEditMessage(actionMessage, user.id) && (
                <button type="button" onClick={() => startEditing(actionMessage)} title={`Edit within ${Math.max(1, Math.ceil(messageEditRemaining(actionMessage, user.id) / 60000))} min`}><Pencil size={17} /> Edit</button>
              )}
              <button type="button" onClick={() => toggleSaved(actionMessage)}><Bookmark size={17} /> {savedIds.includes(actionMessage.id) ? 'Saved' : 'Save'}</button>
              <button type="button" onClick={() => void copyMessage(actionMessage)}><Copy size={17} /> Copy</button>
              <button type="button" onClick={() => { setForwarding(actionMessage); setActionMessage(null); }}><Forward size={17} /> Forward</button>
              <button type="button" onClick={() => hideMessageForMe(actionMessage)}><EyeOff size={17} /> Remove for me</button>
              {actionMessage.senderId === user.id && (
                <button type="button" className="danger-action" onClick={() => void unsendMessage(actionMessage)}><Trash2 size={17} /> Remove for everyone</button>
              )}
            </div>
          </div>
        </div>
      )}

      {editingMessage && (
        <div className="modal-scrim" onMouseDown={cancelEditing}>
          <div className="modal edit-message-modal" onMouseDown={(event) => event.stopPropagation()}>
            <div className="modal-head">
              <h2>Edit message</h2>
              <button type="button" className="icon-btn" aria-label="Close" onClick={cancelEditing} disabled={editBusy}><X size={18} /></button>
            </div>
            <form onSubmit={(event) => { event.preventDefault(); void saveEditedMessage(); }}>
              <label className="field">
                <span className="label">Message</span>
                <textarea
                  autoFocus
                  className="input edit-message-textarea"
                  value={editBody}
                  onChange={(event) => setEditBody(event.target.value)}
                  maxLength={20000}
                  rows={4}
                  disabled={editBusy}
                />
              </label>
              <p className="edit-message-hint"><Pencil size={13} /> You can fix a typo for 10 minutes after sending.</p>
              {editError && <p className="error-text">{editError}</p>}
              <div className="edit-message-actions">
                <button type="button" className="btn btn-ghost" onClick={cancelEditing} disabled={editBusy}>Cancel</button>
                <button type="submit" className="btn btn-primary" disabled={editBusy || !editBody.trim() || editBody.trim() === editingMessage.body}>
                  {editBusy ? <LoaderCircle size={16} className="spin" /> : <Save size={16} />}
                  {editBusy ? 'Saving…' : 'Save changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {webcamMode && (
        <div className="modal-scrim camera-capture-scrim" onMouseDown={closeWebcam}>
          <div className="modal camera-capture-modal" onMouseDown={(event) => event.stopPropagation()}>
            <div className="modal-head">
              <div>
                <span className="eyebrow">Live camera</span>
                <h2>{webcamMode === 'photo' ? 'Take a photo' : 'Record a video'}</h2>
              </div>
              <button type="button" className="icon-btn" onClick={closeWebcam} aria-label="Close camera"><X size={18} /></button>
            </div>
            <div className="camera-capture-stage">
              <video ref={webcamVideoRef} autoPlay playsInline muted onLoadedMetadata={() => setWebcamReady(true)} />
              {webcamSaving ? (
                <span className="camera-capture-status"><LoaderCircle size={18} className="spin" /> Saving video…</span>
              ) : (webcamBusy || (!webcamReady && !webcamError)) ? (
                <span className="camera-capture-status"><LoaderCircle size={18} className="spin" /> Opening camera…</span>
              ) : null}
              {webcamRecording && (
                <span className="camera-capture-rec"><span /> {formatCallDuration(webcamSeconds)}</span>
              )}
            </div>
            {webcamError && <p className="error-text">{webcamError}</p>}
            <div className="camera-capture-actions">
              {webcamMode === 'photo' ? (
                <button type="button" className="btn btn-primary" onClick={captureWebcamPhoto} disabled={!webcamReady || webcamBusy || webcamSaving}>
                  <Camera size={16} /> Take photo
                </button>
              ) : webcamRecording ? (
                <button type="button" className="btn btn-primary" onClick={stopWebcamVideo} disabled={webcamSaving}>
                  <Square size={16} /> Stop & send
                </button>
              ) : webcamSaving ? (
                <button type="button" className="btn btn-primary" disabled>
                  <LoaderCircle size={16} className="spin" /> Saving…
                </button>
              ) : (
                <button type="button" className="btn btn-primary" onClick={startWebcamVideo} disabled={!webcamReady || webcamBusy}>
                  <Video size={16} /> Start recording
                </button>
              )}
              <button type="button" className="btn btn-ghost" onClick={closeWebcam}>Cancel</button>
            </div>
            {webcamError && !webcamReady && (
              <button
                type="button"
                className="camera-capture-file"
                onClick={() => {
                  const mode = webcamMode;
                  closeWebcam();
                  beginFilePick(mode === 'photo' ? cameraPhotoRef : cameraVideoRef);
                }}
              >
                Use the file picker instead
              </button>
            )}
          </div>
        </div>
      )}

      {devotionOpen && <DevotionModal onClose={() => setDevotionOpen(false)} onSend={shareDevotion} onStory={shareDevotionToStory} />}
      {forwarding && <ForwardModal message={forwarding} conversations={conversations} onClose={() => setForwarding(null)} onForward={forwardMessage} />}

      {contactOpen && (
        <div className="modal-scrim" onMouseDown={() => setContactOpen(false)}>
          <div className="modal contact-share-modal" onMouseDown={(event) => event.stopPropagation()}>
            <div className="modal-head">
              <div>
                <span className="eyebrow">Study buddy card</span>
                <h2>Share your contact</h2>
              </div>
              <button type="button" className="icon-btn" onClick={() => setContactOpen(false)}><X size={18} /></button>
            </div>
            <div className="qr-card">
              <QrImage value={encodeBuddy(user)} />
              <strong>{user.name}</strong>
              <span className="tiny muted">{user.email}</span>
              <div className="buddy-code-chip">
                <span>Buddy code</span>
                <code>{user.buddyCode || '—'}</code>
                <button type="button" className="icon-btn" onClick={() => void copyMyBuddyCode()} aria-label="Copy buddy code">
                  <Copy size={14} />
                </button>
              </div>
              <p className="tiny muted center">Share your code or let your study buddy scan this QR. You can also send the card into this chat.</p>
            </div>
            <button type="button" className="btn btn-primary btn-wide mt-3" onClick={() => void sendContact()} disabled={sending}>
              {sending ? <LoaderCircle size={15} className="spin" /> : <Send size={15} />} Send my card
            </button>
          </div>
        </div>
      )}

      {storyComposer && (
        <StoryComposer
          key={storyDraft ? 'story-draft' : 'story-composer'}
          user={user}
          buddies={storyBuddies}
          initial={storyDraft}
          onClose={() => { setStoryComposer(false); setStoryDraft(null); }}
          onCreated={(story) => {
            setStories((current) => [...current, story]);
            setStoryDraft(null);
          }}
        />
      )}
      {storyView && (
        <StoryErrorBoundary>
          <StoryViewer
            stories={storyView.stories}
            user={user}
            startIndex={storyView.index}
            onClose={() => setStoryView(null)}
            onReply={replyToStory}
            onStartChat={startStoryChat}
            onReactionsChange={updateStoryReactions}
            onViewed={markStoryViewed}
            onDelete={async (story) => {
              try {
                await api(`/api/stories/${story.id}`, { method: 'DELETE' });
                setStories((current) => current.filter((item) => item.id !== story.id));
                setStoryView(null);
                showToast('Story deleted.');
              } catch (err) {
                showToast(err.message);
              }
            }}
          />
        </StoryErrorBoundary>
      )}
      {bgOpen && active && (
        <ChatBackground
          conversation={active}
          value={chatBg}
          onSave={saveBackground}
          onClose={() => setBgOpen(false)}
        />
      )}
      {deleteChatOpen && (deleteTarget || active) && (
        <div className="modal-scrim" onMouseDown={() => { setDeleteChatOpen(false); setDeleteTarget(null); }}>
          <div className="modal delete-chat-modal" onMouseDown={(event) => event.stopPropagation()}>
            <div className="modal-head">
              <div>
                <span className="eyebrow">Clear conversation</span>
                <h2>Clear chat with {displayName(deleteTarget || active)}?</h2>
              </div>
              <button type="button" className="icon-btn" onClick={() => { setDeleteChatOpen(false); setDeleteTarget(null); }}><X size={18} /></button>
            </div>
            <p className="tiny muted">
              This clears the existing messages from your side only. The chat stays in your list, and {(deleteTarget || active)?.kind === 'group'
                ? 'the other members keep their full copy.'
                : `${displayName(deleteTarget || active)} keeps their full copy.`} New messages will appear here again.
            </p>
            <div className="chat-bg-foot">
              <button type="button" className="btn btn-ghost" onClick={() => { setDeleteChatOpen(false); setDeleteTarget(null); }}>Keep chat</button>
              <button type="button" className="btn btn-danger" onClick={() => void deleteChat()}><Trash2 size={15} /> Clear chat</button>
            </div>
          </div>
        </div>
      )}
      {savedOpen && active && (
        <div className="modal-scrim" onMouseDown={() => setSavedOpen(false)}>
          <div className="modal saved-modal" onMouseDown={(event) => event.stopPropagation()}>
            <div className="modal-head">
              <div>
                <span className="eyebrow">Saved messages</span>
                <h2>Your bookmarks</h2>
              </div>
              <div className="saved-head-actions">
                {savedIds.length > 0 && (
                  <button type="button" className="saved-clear" onClick={clearSavedMessages}>Clear all</button>
                )}
                <button type="button" className="icon-btn" onClick={() => setSavedOpen(false)}><X size={18} /></button>
              </div>
            </div>
            {savedIds.length === 0 ? (
              <p className="tiny muted">Tap the bookmark on any message to keep it here.</p>
            ) : (
              <div className="saved-list">
                {loadingMessages && savedMessages.length === 0 && (
                  <p className="tiny muted">Loading saved messages…</p>
                )}
                {savedMessages.map((message) => (
                  <div key={message.id} className="saved-item">
                    <button
                      type="button"
                      className="saved-item-open"
                      onClick={() => {
                        const node = document.getElementById(`message-${message.id}`);
                        if (!node) {
                          showToast('That message is not loaded. Unsave it with the bookmark button.');
                          return;
                        }
                        setSavedOpen(false);
                        node.scrollIntoView({ behavior: 'smooth', block: 'center' });
                      }}
                    >
                      <strong>{message.senderId === user.id ? 'You' : message.sender?.name || 'Study buddy'}</strong>
                      <span>{message.body || message.file?.name || (message.kind === 'devotion' ? 'A shared devotion' : 'A study buddy card')}</span>
                    </button>
                    <button
                      type="button"
                      className="saved-item-remove"
                      onClick={() => unsaveMessage(message.id)}
                      aria-label="Unsave message"
                      title="Unsave"
                    >
                      <BookmarkMinus size={15} />
                    </button>
                  </div>
                ))}
                {unavailableSavedIds.map((id) => (
                  <div key={id} className="saved-item saved-item-missing">
                    <div className="saved-item-open">
                      <strong>Saved message</strong>
                      <span>This message is no longer available.</span>
                    </div>
                    <button
                      type="button"
                      className="saved-item-remove"
                      onClick={() => unsaveMessage(id)}
                      aria-label="Remove unavailable saved message"
                      title="Unsave"
                    >
                      <BookmarkMinus size={15} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
      {buddyProfileId && (
        <ProfilePanel
          userId={buddyProfileId}
          me={user}
          onClose={() => setBuddyProfileId('')}
          onOpenChat={(personId) => void openProfileChat(personId)}
          onOpenNote={() => {
            setBuddyProfileId('');
            setNoteComposerOpen(true);
          }}
          onOpenNoteDetail={(personId) => {
            setBuddyProfileId('');
            setNoteSheetId(personId);
          }}
          onUserChange={onUserChange}
          onToast={showToast}
        />
      )}
      {noteSheetId && (
        <NoteSheet
          userId={noteSheetId}
          onClose={() => setNoteSheetId('')}
          onReact={(emoji) => redirectNoteInteraction(noteSheetId, `Reacted ${emoji} to your note`)}
          onReply={(text) => redirectNoteInteraction(noteSheetId, `Replied to your note: ${text}`)}
        />
      )}
      {noteComposerOpen && (
        <ProfileNoteComposer
          user={user}
          onClose={() => setNoteComposerOpen(false)}
          onSaved={onUserChange}
          onToast={showToast}
        />
      )}
      {toast && <div className="toast-note">{toast}</div>}
    </div>
  );
}

class StoryErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { error: '' };
  }

  static getDerivedStateFromError(error) {
    return { error: error.message };
  }

  render() {
    if (this.state.error) {
      return <div className="story-viewer" style={{ padding: 24 }}><h2>Story could not open</h2><p>{this.state.error}</p></div>;
    }
    return this.props.children;
  }
}

function GroupCallStage({ call, cameraOff, localVideoRef }) {
  const remoteEntries = Object.entries(call.remoteStreams || {});
  const members = call.members || [];
  return (
    <div className={`group-call-stage ${call.video ? 'video' : 'audio'}`}>
      <div className="group-call-tile local">
        {call.video && call.localVideo && !cameraOff ? (
          <video ref={localVideoRef} autoPlay playsInline muted className="group-call-video mirrored" />
        ) : (
          <div className="group-call-avatar">{(call.peer?.name || 'You').slice(0, 1).toUpperCase()}</div>
        )}
        <span className="group-call-name">You</span>
      </div>
      {remoteEntries.map(([id, stream]) => {
        const member = members.find((person) => person.id === id);
        return <RemoteCallTile key={id} stream={stream} name={member?.name || 'Study buddy'} video={call.video} />;
      })}
      {remoteEntries.length === 0 && (
        <div className="group-call-waiting">
          <LoaderCircle size={22} className="spin" />
          <span>Waiting for the group…</span>
        </div>
      )}
    </div>
  );
}

function RemoteCallTile({ stream, name, video }) {
  const videoRef = useRef(null);
  const audioRef = useRef(null);
  useEffect(() => {
    if (videoRef.current) videoRef.current.srcObject = stream;
    if (audioRef.current) audioRef.current.srcObject = stream;
  }, [stream]);
  return (
    <div className="group-call-tile">
      {video ? (
        <video ref={videoRef} autoPlay playsInline muted className="group-call-video" />
      ) : (
        <div className="group-call-avatar">{name.slice(0, 1).toUpperCase()}</div>
      )}
      <audio ref={audioRef} autoPlay playsInline />
      <span className="group-call-name">{name}</span>
    </div>
  );
}

function CallLog({ call, mine, onCall }) {
  const video = call.type === 'video';
  const completed = call.status === 'completed';
  const declined = call.status === 'declined';
  const label = completed
    ? `${mine ? 'Outgoing' : 'Incoming'} ${video ? 'video' : 'voice'} call`
    : declined
      ? 'Call declined'
      : mine ? 'No answer' : 'Missed call';
  const Icon = completed ? (video ? Video : Phone) : call.status === 'missed' ? PhoneMissed : PhoneIncoming;
  return (
    <div className={`call-log ${completed ? 'completed' : 'missed'}`}>
      <span className="call-log-icon"><Icon size={17} /></span>
      <span className="call-log-copy">
        <strong>{label}</strong>
        <small>{completed ? formatCallDuration(call.duration) : 'Tap to call back'}</small>
      </span>
      <button type="button" className="call-log-action" onClick={onCall} aria-label="Call back">
        <Phone size={15} />
      </button>
    </div>
  );
}

async function downloadAttachmentFile(src, name) {
  const filename = name || 'attachment';
  try {
    const response = await fetch(src);
    if (!response.ok) throw new Error(`Download failed (${response.status}).`);
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
  } catch {
    // Signed storage URLs can be cross-origin; opening them still lets the
    // browser save the file if a programmatic blob download is blocked.
    const anchor = document.createElement('a');
    anchor.href = src;
    anchor.download = filename;
    anchor.target = '_blank';
    anchor.rel = 'noreferrer';
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
  }
}

function MediaViewer({ media, onClose }) {
  useEffect(() => {
    const onKey = (event) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="media-viewer" role="dialog" aria-modal="true" aria-label={media.name || 'Media viewer'} onMouseDown={onClose}>
      <div className="media-viewer-head" onMouseDown={(event) => event.stopPropagation()}>
        <strong className="ellipsis">{media.name || 'Attachment'}</strong>
        <div className="media-viewer-actions">
          <button type="button" className="icon-btn" onClick={() => void downloadAttachmentFile(media.src, media.name)} aria-label="Download"><Download size={17} /></button>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close viewer"><X size={19} /></button>
        </div>
      </div>
      <div className="media-viewer-stage" onMouseDown={(event) => event.stopPropagation()}>
        {media.type === 'video' ? (
          <video src={media.src} controls autoPlay playsInline className="media-viewer-video" />
        ) : (
          <img src={media.src} alt={media.name || 'Attachment'} className="media-viewer-image" />
        )}
      </div>
    </div>
  );
}

function Attachment({ message, conversation, userId, onOpenMedia }) {
  const { file } = message;
  const sealed = message.meta?.file?.encrypted ? message.meta.file : null;
  const [src, setSrc] = useState(sealed ? '' : fileUrl(file));
  const [problem, setProblem] = useState('');
  const [refreshAttempted, setRefreshAttempted] = useState(false);

  const refreshFileUrl = async () => {
    if (sealed || refreshAttempted || !file?.id) return;
    setRefreshAttempted(true);
    try {
      const result = await api(`/api/files/${file.id}`);
      if (!result?.url) throw new Error('This attachment link expired.');
      setSrc((current) => result.url === current ? `${result.url}#retry=${Date.now()}` : result.url);
      setProblem('');
    } catch (error) {
      setProblem(error.message || 'This attachment could not be loaded. Ask your buddy to send it again.');
    }
  };

  const handleMediaError = () => {
    if (refreshAttempted) {
      setProblem('This attachment could not be loaded. Ask your buddy to send it again.');
      return;
    }
    void refreshFileUrl();
  };

  useEffect(() => {
    if (!sealed) return undefined;
    let url = '';
    let live = true;
    decryptFile(file, conversation, userId, sealed.iv)
      .then((blob) => {
        if (!live) return;
        url = URL.createObjectURL(blob);
        setSrc(url);
      })
      .catch((error) => {
        if (live) setProblem(error.message);
      });
    return () => {
      live = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [file.id, sealed, conversation, userId]);
  if (problem) return <div className="attachment-file"><span className="attachment-file-icon"><FileText size={19} /></span><span><strong>{file.name}</strong><small>{problem}</small></span></div>;
  if (!src) return <div className="attachment-file"><span className="attachment-file-icon"><LoaderCircle size={18} className="spin" /></span><span><strong>{file.name}</strong><small>Decrypting…</small></span></div>;
  const mime = sealed?.mime || file.mime;
  if (mime.startsWith('image/')) {
    return (
      <div className="attachment-image-wrap">
        <button
          type="button"
          className="attachment-image"
          onClick={() => onOpenMedia?.({ type: 'image', src, name: file.name })}
          aria-label={`Open ${file.name}`}
        >
          <img src={src} alt={file.name} loading="lazy" onError={handleMediaError} />
        </button>
        <button
          type="button"
          className="media-open"
          onClick={() => void downloadAttachmentFile(src, file.name)}
          aria-label={`Download ${file.name}`}
        >
          <Download size={15} />
        </button>
      </div>
    );
  }
  if (mime.startsWith('video/')) {
    return (
      <div className="attachment-video-wrap">
        <video className="attachment-video" src={src} controls playsInline preload="metadata" onError={handleMediaError} />
        <button
          type="button"
          className="media-open"
          onClick={() => onOpenMedia?.({ type: 'video', src, name: file.name })}
          aria-label={`Open ${file.name} in viewer`}
        >
          <Maximize2 size={15} />
        </button>
      </div>
    );
  }
  if (mime.startsWith('audio/')) {
    return <audio className="attachment-audio" src={src} controls preload="metadata" onError={handleMediaError} />;
  }
  return (
    <a
      className="attachment-file"
      href={src}
      target="_blank"
      rel="noreferrer"
      download={file.name}
      onClick={(event) => {
        event.preventDefault();
        void downloadAttachmentFile(src, file.name);
      }}
    >
      <span className="attachment-file-icon"><FileText size={19} /></span>
      <span><strong>{file.name}</strong><small>{formatBytes(file.size)}</small></span>
      <Download size={16} />
    </a>
  );
}

function CallMini({ call, muted, cameraOff, onExpand, onMute, onCamera, onPip, onEnd, remoteVideoRef, localVideoRef }) {
  const rootRef = useRef(null);
  const dragRef = useRef(null);
  const remoteAudioRef = useRef(null);
  const [dragging, setDragging] = useState(false);
  const [position, setPosition] = useState(() => {
    try {
      const saved = JSON.parse(storage.getItem('skychat.callMiniPos') || 'null');
      if (Number.isFinite(saved?.x) && Number.isFinite(saved?.y)) return saved;
    } catch { /* use the default position */ }
    return {
      x: Math.max(12, window.innerWidth - 230),
      y: Math.max(12, window.innerHeight - 190),
    };
  });
  const [elapsed, setElapsed] = useState(0);

  useEffect(() => {
    if (call.status !== 'active' || !call.connectedAt) {
      setElapsed(0);
      return undefined;
    }
    const tick = () => setElapsed(Math.max(0, Math.round((Date.now() - call.connectedAt) / 1000)));
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [call.status, call.connectedAt]);

  useEffect(() => {
    const element = remoteAudioRef.current;
    if (!element) return;
    if (call.remoteStream) {
      element.srcObject = call.remoteStream;
      element.play()?.catch(() => {});
    } else {
      element.srcObject = null;
    }
  }, [call.remoteStream]);

  useEffect(() => {
    const element = remoteVideoRef.current;
    if (!element) return;
    if (call.video && call.remoteStream) {
      element.srcObject = call.remoteStream;
      element.play()?.catch(() => {});
    } else {
      element.srcObject = null;
    }
  }, [call.remoteStream, call.video, remoteVideoRef]);

  useEffect(() => {
    const element = localVideoRef.current;
    if (!element) return;
    if (call.video && call.localStream) {
      element.srcObject = call.localStream;
      element.play()?.catch(() => {});
    } else {
      element.srcObject = null;
    }
  }, [call.localStream, call.video, localVideoRef]);

  useEffect(() => {
    const onResize = () => {
      setPosition((current) => ({
        x: Math.min(current.x, Math.max(8, window.innerWidth - 220)),
        y: Math.min(current.y, Math.max(8, window.innerHeight - 170)),
      }));
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const startDrag = (event) => {
    if (event.target.closest('button')) return;
    const rect = rootRef.current?.getBoundingClientRect();
    if (!rect) return;
    event.preventDefault();
    dragRef.current = {
      startX: event.clientX,
      startY: event.clientY,
      startLeft: position.x,
      startTop: position.y,
      width: rect.width,
      height: rect.height,
    };
    event.currentTarget.setPointerCapture?.(event.pointerId);
    setDragging(true);
  };

  const moveDrag = (event) => {
    if (!dragRef.current) return;
    const { startX, startY, startLeft, startTop, width, height } = dragRef.current;
    setPosition({
      x: Math.min(Math.max(8, window.innerWidth - width - 8), Math.max(8, startLeft + event.clientX - startX)),
      y: Math.min(Math.max(8, window.innerHeight - height - 8), Math.max(8, startTop + event.clientY - startY)),
    });
  };

  const endDrag = (event) => {
    if (!dragRef.current) return;
    dragRef.current = null;
    setDragging(false);
    storage.setItem('skychat.callMiniPos', JSON.stringify(position));
    try { event.currentTarget.releasePointerCapture?.(event.pointerId); } catch { /* pointer capture may already be released */ }
  };

  const status = call.status === 'active'
    ? `On call · ${formatCallDuration(elapsed)}`
    : call.status === 'outgoing'
      ? 'Calling…'
      : call.status === 'connecting'
        ? 'Connecting…'
        : call.status === 'reconnecting'
          ? 'Reconnecting…'
          : call.status === 'failed'
            ? 'Could not connect'
            : 'Incoming call';

  return (
    <div
      ref={rootRef}
      className={`call-mini ${call.video ? 'call-mini-video' : 'call-mini-audio'} ${dragging ? 'dragging' : ''}`}
      style={{ left: position.x, top: position.y }}
      onPointerDown={startDrag}
      onPointerMove={moveDrag}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
    >
      <audio ref={remoteAudioRef} className="call-mini-audio-stream" autoPlay playsInline />
      {call.video && <video ref={remoteVideoRef} className="call-mini-remote" autoPlay playsInline muted disablePictureInPicture />}
      {call.video && call.localVideo && <video ref={localVideoRef} className={`call-mini-local ${cameraOff ? 'hidden-video' : ''}`} autoPlay playsInline muted />}
      {!call.video && <div className="call-mini-avatar"><Avatar user={call.peer} size={44} /></div>}
      <div className="call-mini-shade" />
      <div className="call-mini-info">
        <strong>{call.peer?.name || 'Someone'}</strong>
        <small>{status}</small>
      </div>
      <div className="call-mini-actions">
        {call.video && (
          <button type="button" className="call-mini-btn" onClick={onPip} aria-label="Pop out video">
            <PictureInPicture2 size={20} />
          </button>
        )}
        <button type="button" className="call-mini-btn" onClick={onExpand} aria-label="Expand call"><Maximize2 size={20} /></button>
        <button type="button" className={`call-mini-btn ${muted ? 'off' : ''}`} onClick={onMute} aria-label={muted ? 'Unmute' : 'Mute'}>
          {muted ? <MicOff size={20} /> : <Mic size={20} />}
        </button>
        {call.video && (
          <button type="button" className={`call-mini-btn ${cameraOff ? 'off' : ''}`} onClick={onCamera} aria-label={cameraOff ? 'Turn camera on' : 'Turn camera off'}>
            {cameraOff ? <VideoOff size={20} /> : <Video size={20} />}
          </button>
        )}
        <button type="button" className="call-mini-btn end" onClick={onEnd} aria-label="End call"><PhoneOff size={20} /></button>
      </div>
    </div>
  );
}

function CallOverlay({ call, muted, cameraOff, onAccept, onDecline, onEnd, onMute, onCamera, onMinimize, onPip, cameras, onCameraDevice, onScreenShare, screenSharing, remoteVideoRef, localVideoRef }) {
  const incoming = call.status === 'incoming';
  const video = call.video;
  const localVideo = call.localVideo ?? video;
  const active = call.status === 'active';
  const [elapsed, setElapsed] = useState(0);
  const [audioBlocked, setAudioBlocked] = useState(false);
  const [videoBlocked, setVideoBlocked] = useState(false);
  const remoteAudioRef = useRef(null);

  useEffect(() => {
    if (!active || !call.connectedAt) {
      setElapsed(0);
      return undefined;
    }
    const tick = () => setElapsed(Math.max(0, Math.round((Date.now() - call.connectedAt) / 1000)));
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [active, call.connectedAt]);

  useEffect(() => {
    const element = remoteAudioRef.current;
    if (!element) return;
    if (!call.remoteStream) {
      element.srcObject = null;
      setAudioBlocked(false);
      return;
    }
    element.srcObject = call.remoteStream;
    const result = element.play();
    if (result?.catch) result.catch(() => setAudioBlocked(true));
  }, [call.remoteStream]);

  useEffect(() => {
    const element = remoteVideoRef.current;
    if (!element) return;
    if (!video || !call.remoteStream) {
      setVideoBlocked(false);
      if (!video) element.srcObject = null;
      return;
    }
    element.srcObject = call.remoteStream;
    const result = element.play();
    if (result?.catch) result.catch(() => setVideoBlocked(true));
  }, [call.remoteStream, video, remoteVideoRef]);

  const retryAudio = () => {
    const element = remoteAudioRef.current;
    if (!element) return;
    void element.play().then(() => setAudioBlocked(false)).catch(() => setAudioBlocked(true));
  };

  const retryVideo = () => {
    const element = remoteVideoRef.current;
    if (!element) return;
    void element.play().then(() => setVideoBlocked(false)).catch(() => setVideoBlocked(true));
  };

  const status = incoming
    ? `Incoming ${video ? 'video' : 'voice'} call`
    : call.status === 'outgoing'
      ? 'Calling…'
      : call.status === 'connecting'
        ? 'Connecting…'
        : call.status === 'reconnecting'
          ? 'Reconnecting…'
          : call.status === 'failed'
            ? 'Could not connect'
            : `Connected · ${formatCallDuration(elapsed)}`;

  return (
    <div className="call-scrim">
      <div className={`call-card ${video ? 'video-call' : ''} ${call.group ? 'group-call' : ''} call-${call.status}`}>
        <audio ref={remoteAudioRef} className="call-remote-audio" autoPlay playsInline />
        {call.group ? (
          <GroupCallStage call={call} cameraOff={cameraOff} localVideoRef={localVideoRef} />
        ) : video && (
          <>
            <video ref={remoteVideoRef} className="call-remote" autoPlay playsInline muted disablePictureInPicture />
            {localVideo || screenSharing ? (
              <video ref={localVideoRef} className={`call-local ${cameraOff && !screenSharing ? 'hidden-video' : ''}`} autoPlay playsInline muted />
            ) : (
              <div className="call-local call-local-off">
                <VideoOff size={18} />
                <span>No camera</span>
              </div>
            )}
          </>
        )}
        <div className="call-info">
          <div className="call-avatar-stage">
            <span className="call-ring ring-one" />
            <span className="call-ring ring-two" />
            <Avatar user={call.peer} size={video ? 62 : 84} />
          </div>
          <h2>{call.peer?.name || 'Someone'}</h2>
          <p className="call-status"><span className="call-status-dot" /> {status}</p>
          {!active && call.relayReady === false && (
            <p className="call-hint call-relay-hint">Relay unavailable — trying a direct connection.</p>
          )}
          {!active && (
            <details className="call-debug">
              <summary>Connection details</summary>
              <p>Relay: {call.relayReady === false ? 'unavailable' : call.relayReady === true ? 'ready' : 'unknown'}</p>
              <p>ICE: {Object.entries(call.ice || {}).map(([type, count]) => `${type} ${count}`).join(' · ') || 'gathering…'}</p>
            </details>
          )}
          {!video && active && <div className="call-wave"><i /><i /><i /><i /><i /></div>}
          {active && audioBlocked && (
            <button type="button" className="call-audio-retry" onClick={retryAudio}>
              <Volume2 size={15} /> Tap for sound
            </button>
          )}
          {video && active && videoBlocked && (
            <button type="button" className="call-audio-retry" onClick={retryVideo}>
              <Video size={15} /> Tap to show video
            </button>
          )}
          {!video && !active && <p className="call-hint">{incoming ? 'Answer to start talking' : 'Keep the app open while we connect'}</p>}
          {video && active && !localVideo && !screenSharing && (
            <p className="call-hint call-camera-hint">
              {call.videoError || 'Camera is off on this device — the other person can’t see you.'}
            </p>
          )}
          {video && localVideo && !incoming && cameras?.length > 0 && (
            <label className="call-camera-picker">
              <Video size={13} />
              <select
                value={call.cameraId || ''}
                onChange={(event) => onCameraDevice?.(event.target.value)}
                aria-label="Camera device"
              >
                {!call.cameraId && <option value="">Default camera</option>}
                {call.cameraId && !cameras.some((camera) => camera.deviceId === call.cameraId) && (
                  <option value={call.cameraId}>Current camera</option>
                )}
                {cameras.map((camera, index) => (
                  <option key={camera.deviceId || index} value={camera.deviceId}>
                    {camera.label || `Camera ${index + 1}`}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
        <div className="call-actions">
          {incoming ? (
            <>
              {video ? (
                <>
                  <div className="call-answer-option">
                    <button type="button" className="call-btn accept video-accept" onClick={() => onAccept(true)} aria-label="Answer with video"><Video size={22} /></button>
                    <span>Video</span>
                  </div>
                  <div className="call-answer-option">
                    <button type="button" className="call-btn audio-only" onClick={() => onAccept(false)} aria-label="Answer audio only"><Phone size={22} /></button>
                    <span>Audio only</span>
                  </div>
                </>
              ) : (
                <div className="call-answer-option">
                  <button type="button" className="call-btn accept" onClick={() => onAccept(false)} aria-label="Answer voice call"><Phone size={22} /></button>
                  <span>Answer</span>
                </div>
              )}
              <div className="call-answer-option">
                <button type="button" className="call-btn end" onClick={onDecline} aria-label="Decline"><PhoneOff size={22} /></button>
                <span>Decline</span>
              </div>
            </>
          ) : call.status === 'failed' ? (
            <button type="button" className="call-btn end" onClick={onEnd} aria-label="Close call"><PhoneOff size={22} /></button>
          ) : (
            <>
              <button type="button" className={`call-btn ${muted ? 'off' : ''}`} onClick={onMute} aria-label="Mute">{muted ? <MicOff size={21} /> : <Mic size={21} />}</button>
              {video && <button type="button" className={`call-btn ${cameraOff ? 'off' : ''}`} onClick={onCamera} aria-label="Camera">{cameraOff ? <VideoOff size={21} /> : <Video size={21} />}</button>}
              <button type="button" className={`call-btn ${screenSharing ? 'off' : ''}`} onClick={onScreenShare} aria-label="Share screen">{screenSharing ? <MonitorOff size={21} /> : <Monitor size={21} />}</button>
              {video && <button type="button" className="call-btn" onClick={onPip} aria-label="Pop out video"><PictureInPicture2 size={21} /></button>}
              <button type="button" className="call-btn" onClick={onMinimize} aria-label="Minimize call"><Minimize2 size={21} /></button>
              <button type="button" className="call-btn end" onClick={onEnd} aria-label="End call"><PhoneOff size={22} /></button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
