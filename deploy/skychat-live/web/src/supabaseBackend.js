import { currentUser, getRequestClient } from './supabase.js';
import { deleteR2, signR2, uploadR2 } from './r2.js';

const URL_CACHE = new Map();
const DEFAULT_QUICK_EMOJI = '👍';
const PROFILE_CARD_COLUMNS = [
  'id',
  'name',
  'avatar_url:avatar_card',
  'avatar_thumb',
  'accent',
  'buddy_code',
  'public_jwk',
  'created_at',
  'cover_url:cover_card',
  'cover_thumb',
  'bio',
  'show_bio',
  'memory_verse',
  'show_verse',
  'school',
  'show_school',
  'course',
  'show_course',
  'note',
  'note_expires_at',
  'note_privacy',
  'last_seen_at',
  'show_email',
].join(',');

function fail(message, status = 400) {
  const error = new Error(message);
  error.status = status;
  throw error;
}

function asJson(value, fallback = {}) {
  if (value && typeof value === 'object') return value;
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value);
      return parsed && typeof parsed === 'object' ? parsed : fallback;
    } catch {
      return fallback;
    }
  }
  return fallback;
}

function safeName(name = 'file') {
  return String(name).replace(/[^a-zA-Z0-9._-]/g, '_').slice(-100) || 'file';
}

function normalizeCode(value) {
  const raw = String(value || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  return raw ? (raw.startsWith('SKY') ? raw : `SKY${raw}`) : '';
}

function noteIsLive(row) {
  if (!row?.note) return false;
  if (!row.note_expires_at) return true;
  return new Date(row.note_expires_at).getTime() > Date.now();
}

function profile(row, viewerId = '') {
  if (!row) return null;
  const own = Boolean(viewerId && String(viewerId) === String(row.id));
  const visible = (flag) => own || flag !== false;
  const noteVisible = (own || row.note_privacy !== 'private') && noteIsLive(row);
  return {
    id: row.id,
    name: row.name || '',
    email: own ? row.email || '' : '',
    avatarUrl: row.avatar_url || '',
    avatarThumb: row.avatar_thumb || '',
    accent: row.accent || 'sky',
    buddyCode: row.buddy_code || '',
    hasE2eKey: Boolean(row.public_jwk),
    createdAt: row.created_at,
    coverUrl: row.cover_url || '',
    coverThumb: row.cover_thumb || '',
    bio: visible(row.show_bio) ? row.bio || '' : '',
    memoryVerse: visible(row.show_verse) ? row.memory_verse || '' : '',
    school: visible(row.show_school) ? row.school || '' : '',
    course: visible(row.show_course) ? row.course || '' : '',
    note: noteVisible ? row.note || '' : '',
    noteExpiresAt: noteVisible ? row.note_expires_at || null : null,
    notePrivacy: row.note_privacy === 'private' ? 'private' : 'buddies',
    lastSeenAt: row.last_seen_at || null,
    showEmail: own && row.show_email !== false,
    showBio: row.show_bio !== false,
    showVerse: row.show_verse !== false,
    showSchool: row.show_school !== false,
    showCourse: row.show_course !== false,
  };
}

async function clientOrThrow() {
  const client = await getRequestClient();
  if (!client) fail('Sign in to continue.', 401);
  return client;
}

async function uidOrThrow() {
  const user = await currentUser();
  if (!user?.id) fail('Sign in to continue.', 401);
  return user.id;
}

async function signedUrl(client, file) {
  if (!file?.bucket || !file?.path) return '';
  const key = `${file.bucket}/${file.path}`;
  const cached = URL_CACHE.get(key);
  if (cached && cached.expires > Date.now() + 60_000) return cached.url;
  const r2 = await signR2(file.bucket, file.path);
  if (r2) {
    URL_CACHE.set(key, { url: r2, expires: Date.now() + 55 * 60 * 1000 });
    return r2;
  }
  const { data, error } = await client.storage.from(file.bucket).createSignedUrl(file.path, 60 * 60);
  if (error || !data?.signedUrl) return '';
  URL_CACHE.set(key, { url: data.signedUrl, expires: Date.now() + 55 * 60 * 1000 });
  return data.signedUrl;
}

async function filePayload(client, row) {
  if (!row) return null;
  return {
    id: row.id,
    name: row.original_name,
    mime: row.mime,
    size: Number(row.size || 0),
    url: await signedUrl(client, row),
  };
}

async function profilesByIds(client, ids) {
  const unique = [...new Set((ids || []).filter(Boolean))];
  if (!unique.length) return new Map();
  const { data, error } = await client.from('profiles').select(PROFILE_CARD_COLUMNS).in('id', unique);
  if (error) throw new Error(error.message);
  return new Map((data || []).map((row) => [row.id, row]));
}

async function filesByIds(client, ids) {
  const unique = [...new Set((ids || []).filter(Boolean))];
  if (!unique.length) return new Map();
  const { data, error } = await client.from('files').select('*').in('id', unique);
  if (error) throw new Error(error.message);
  return new Map((data || []).map((row) => [row.id, row]));
}

async function reactionsByMessageIds(client, ids) {
  const unique = [...new Set((ids || []).filter(Boolean))];
  if (!unique.length) return new Map();
  const { data, error } = await client.from('message_reactions').select('*').in('message_id', unique);
  if (error) throw new Error(error.message);
  const grouped = new Map();
  for (const row of data || []) {
    if (!grouped.has(row.message_id)) grouped.set(row.message_id, []);
    grouped.get(row.message_id).push(row);
  }
  return grouped;
}

function groupReactions(rows = [], profiles = new Map()) {
  const grouped = new Map();
  for (const row of rows) {
    const current = grouped.get(row.emoji) || { emoji: row.emoji, count: 0, users: [] };
    current.count += 1;
    current.users.push({
      id: row.user_id,
      name: profiles.get(row.user_id)?.name || 'Someone',
    });
    grouped.set(row.emoji, current);
  }
  return [...grouped.values()];
}

function normalizeStoryOverlays(value) {
  const list = Array.isArray(value) ? value : asJson(value, []);
  if (!Array.isArray(list)) return [];
  return list.slice(0, 20).map((item, index) => ({
    id: String(item?.id || `overlay-${index}`).slice(0, 60),
    type: ['text', 'link', 'emoji'].includes(item?.type) ? item.type : 'text',
    text: String(item?.text || '').slice(0, 300),
    x: Math.min(96, Math.max(4, Number(item?.x) || 50)),
    y: Math.min(94, Math.max(6, Number(item?.y) || 50)),
  })).filter((item) => item.text.trim());
}

function storyReactionSummary(rows = [], me = '') {
  const grouped = new Map();
  for (const row of rows) {
    const current = grouped.get(row.emoji) || { emoji: row.emoji, count: 0, mine: false };
    current.count += 1;
    if (row.user_id === me) current.mine = true;
    grouped.set(row.emoji, current);
  }
  return [...grouped.values()].sort((a, b) => b.count - a.count);
}

async function storyReactionsByStoryIds(client, ids) {
  const unique = [...new Set((ids || []).filter(Boolean))];
  if (!unique.length) return new Map();
  const { data, error } = await client.from('story_reactions').select('*').in('story_id', unique);
  if (error) throw new Error(error.message);
  const grouped = new Map();
  for (const row of data || []) {
    if (!grouped.has(row.story_id)) grouped.set(row.story_id, []);
    grouped.get(row.story_id).push(row);
  }
  return grouped;
}

async function storyViewsByStoryIds(client, ids, userId) {
  const unique = [...new Set((ids || []).filter(Boolean))];
  if (!unique.length) return new Map();
  const { data, error } = await client
    .from('story_views')
    .select('story_id, viewed_at')
    .in('story_id', unique)
    .eq('user_id', userId);
  if (error) return new Map();
  return new Map((data || []).map((row) => [row.story_id, row.viewed_at]));
}


async function conversationNicknameMaps(client, conversationIds) {
  const ids = [...new Set((conversationIds || []).filter(Boolean))];
  const names = new Map();
  if (!ids.length) return names;
  const { data: memberRows, error } = await client
    .from('conversation_members')
    .select('conversation_id, user_id, nickname')
    .in('conversation_id', ids);
  if (!error) {
    for (const row of memberRows || []) {
      const nickname = String(row.nickname || '').trim();
      if (nickname) names.set(`${row.conversation_id}:${row.user_id}`, nickname);
    }
  }
  return names;
}

async function hydrateMessages(client, rows, knownNicknames = null) {
  const list = rows || [];
  if (!list.length) return [];
  const me = await uidOrThrow();
  const senderIds = list.map((row) => row.sender_id);
  const fileIds = list.map((row) => row.file_id);
  const messageIds = list.map((row) => row.id);
  const replyIds = list.map((row) => row.reply_to_id);
  const [profiles, files, reactions] = await Promise.all([
    profilesByIds(client, senderIds),
    filesByIds(client, fileIds),
    reactionsByMessageIds(client, messageIds),
  ]);
  const replies = new Map(list.map((row) => [row.id, row]));
  const missingReplies = [...new Set(replyIds.filter((id) => id && !replies.has(id)))];
  if (missingReplies.length) {
    const { data, error } = await client.from('messages').select('*').in('id', missingReplies);
    if (error) throw new Error(error.message);
    for (const row of data || []) replies.set(row.id, row);
  }
  const replyProfiles = await profilesByIds(client, [...replies.values()].map((row) => row.sender_id));
  const replyFiles = await filesByIds(client, [...replies.values()].map((row) => row.file_id));
  const nicknameMaps = knownNicknames || await conversationNicknameMaps(client, list.map((row) => row.conversation_id));
  const result = [];
  for (const row of list) {
    const sender = profile(profiles.get(row.sender_id), me);
    const senderKey = `${row.conversation_id}:${row.sender_id}`;
    if (sender) {
      sender.name = nicknameMaps.get(senderKey) || sender.name;
    }
    const unsent = Boolean(row.deleted_at) || row.kind === 'unsent';
    const file = unsent ? null : await filePayload(client, files.get(row.file_id));
    const replyRow = row.reply_to_id ? replies.get(row.reply_to_id) : null;
    const replyFile = replyRow?.file_id ? replyFiles.get(replyRow.file_id) : null;
    const meta = asJson(row.meta);
    const replyUnsent = Boolean(replyRow?.deleted_at) || replyRow?.kind === 'unsent';
    result.push({
      id: row.id,
      conversationId: row.conversation_id,
      senderId: row.sender_id,
      sender,
      body: unsent ? '' : row.body || '',
      kind: unsent ? 'unsent' : row.kind || 'text',
      meta: unsent ? {} : meta,
      encrypted: unsent ? false : Boolean(meta.encrypted),
      forwarded: Boolean(row.forwarded),
      replyTo: replyRow
        ? {
            id: replyRow.id,
            senderName: (() => {
              const replyKey = `${replyRow.conversation_id}:${replyRow.sender_id}`;
              return nicknameMaps.get(replyKey)
                || profile(replyProfiles.get(replyRow.sender_id), me)?.name
                || 'Someone';
            })(),
            body: replyUnsent ? '' : replyRow.body || '',
            kind: replyUnsent ? 'unsent' : replyRow.kind || 'text',
            meta: replyUnsent ? {} : asJson(replyRow.meta),
            encrypted: replyUnsent ? false : Boolean(asJson(replyRow.meta).encrypted),
            fileName: replyUnsent ? '' : replyFile?.original_name || '',
          }
        : null,
      reactions: groupReactions(reactions.get(row.id) || [], profiles),
      createdAt: row.created_at,
      editedAt: row.edited_at || null,
      deliveredAt: row.delivered_at || null,
      readAt: row.read_at || null,
      deletedAt: row.deleted_at || null,
      deletedBy: row.deleted_by || null,
      file,
    });
  }
  return result;
}

export async function fetchMessageById(id) {
  const client = await clientOrThrow();
  const { data, error } = await client.from('messages').select('*').eq('id', id).maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return null;
  const [message] = await hydrateMessages(client, [data]);
  return message || null;
}

async function hydrateStories(client, rows) {
  const list = rows || [];
  if (!list.length) return [];
  const me = await uidOrThrow();
  const owners = await profilesByIds(client, list.map((row) => row.owner_id));
  const files = await filesByIds(client, list.map((row) => row.file_id));
  const reactions = await storyReactionsByStoryIds(client, list.map((row) => row.id));
  const views = await storyViewsByStoryIds(client, list.map((row) => row.id), me);
  return Promise.all(list.map(async (row) => {
    const storyReactions = reactions.get(row.id) || [];
    const visibleReactions = row.owner_id === me
      ? storyReactions
      : storyReactions.filter((reaction) => reaction.user_id === me);
    return {
      id: row.id,
      owner: profile(owners.get(row.owner_id), me),
      kind: row.kind || 'text',
      text: row.text || '',
      caption: row.caption || '',
      gifUrl: row.gif_url || '',
      musicUrl: row.music_url || '',
      musicTitle: row.music_title || '',
      background: row.background || 'sky',
      overlays: normalizeStoryOverlays(row.overlays),
      audience: row.audience === 'selected' ? 'selected' : 'buddies',
      audienceIds: Array.isArray(row.audience_ids) ? row.audience_ids : [],
      reactions: storyReactionSummary(visibleReactions, me),
      viewed: views.has(row.id),
      viewedAt: views.get(row.id) || null,
      file: await filePayload(client, files.get(row.file_id)),
      createdAt: row.created_at,
      expiresAt: new Date(new Date(row.created_at).getTime() + 24 * 60 * 60 * 1000).toISOString(),
    };
  }));
}

export async function fetchReactions(messageId) {
  const client = await clientOrThrow();
  const rows = await reactionsByMessageIds(client, [messageId]);
  const users = await profilesByIds(client, (rows.get(messageId) || []).map((row) => row.user_id));
  return groupReactions(rows.get(messageId) || [], users);
}

export async function markConversationRead(conversationId) {
  const client = await clientOrThrow();
  const { error } = await client.rpc('mark_conversation_read', { cid: conversationId });
  if (error) throw new Error(error.message);
}

export async function fetchStoryById(id) {
  const client = await clientOrThrow();
  const { data, error } = await client.from('stories').select('*').eq('id', id).maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return null;
  const [story] = await hydrateStories(client, [data]);
  return story || null;
}

async function conversationSummaries(client, onlyId = '') {
  const me = await uidOrThrow();
  const memberVariants = [
    'conversation_members(user_id, last_read_at, archived_at, pinned_at, nickname, deleted_at)',
    'conversation_members(user_id, last_read_at, archived_at, pinned_at, nickname)',
    'conversation_members(user_id, last_read_at)',
  ];
  const memberSelects = memberVariants.map((members) => onlyId
    ? `id, created_by, kind, name, photo, photo_thumb, quick_emoji, created_at, updated_at, theme, ${members}`
    : `id, created_by, kind, name, photo:photo_card, photo_thumb, quick_emoji, created_at, updated_at, theme:theme_public, ${members}`);
  let data = [];
  let error = null;
  for (const select of memberSelects) {
    let query = client
      .from('conversations')
      .select(select)
      .order('updated_at', { ascending: false });
    if (onlyId) query = query.eq('id', onlyId);
    ({ data, error } = await query);
    if (!error) break;
  }
  if (error) throw new Error(error.message);
  const memberIds = [...new Set((data || []).flatMap((row) => (row.conversation_members || []).map((m) => m.user_id)))];
  const profiles = await profilesByIds(client, memberIds);
  const nicknameMaps = await conversationNicknameMaps(client, (data || []).map((row) => row.id));
  const nicknameFor = (member, base) => (
    String(member?.nickname || '').trim()
    || base?.name
    || ''
  );
  const { data: myBlocks } = await client.from('blocked_users').select('blocked_id').eq('blocker_id', me);
  const { data: theirBlocks } = await client.from('blocked_users').select('blocker_id').eq('blocked_id', me);
  const blockedByMe = new Set((myBlocks || []).map((row) => row.blocked_id));
  const blockedMe = new Set((theirBlocks || []).map((row) => row.blocker_id));
  const result = [];
  for (const row of data || []) {
    const members = row.conversation_members || [];
    const meMember = members.find((member) => member.user_id === me) || null;
    const clearedAt = meMember?.deleted_at || null;
    const isGroup = row.kind === 'group' || members.length > 2;
    const peerMember = !isGroup ? members.find((member) => member.user_id !== me) || members[0] || null : null;
    let lastQuery = client
      .from('messages')
      .select('*')
      .eq('conversation_id', row.id);
    if (clearedAt) lastQuery = lastQuery.gt('created_at', clearedAt);
    const { data: lastRows, error: lastError } = await lastQuery
      .order('created_at', { ascending: false })
      .limit(1);
    if (lastError) throw new Error(lastError.message);
    const last = lastRows?.[0] ? (await hydrateMessages(client, [lastRows[0]], nicknameMaps))[0] : null;
    const peerProfile = peerMember ? profile(profiles.get(peerMember.user_id), me) : null;
    result.push({
      id: row.id,
      kind: isGroup ? 'group' : 'direct',
      cleared: Boolean(clearedAt),
      clearedAt,
      name: row.name || '',
      photo: row.photo || '',
      photoThumb: row.photo_thumb || '',
      quickEmoji: row.quick_emoji || DEFAULT_QUICK_EMOJI,
      createdBy: row.created_by || null,
      updatedAt: row.updated_at,
      myNickname: String(meMember?.nickname || '').trim(),
      peer: peerProfile ? {
        ...peerProfile,
        name: nicknameFor(peerMember, peerProfile),
        nickname: String(peerMember?.nickname || '').trim(),
      } : null,
      members: members.map((member) => {
        const base = profile(profiles.get(member.user_id), me) || {};
        const nickname = String(member.nickname || '').trim();
        return {
          ...base,
          name: nickname || base.name || 'Study buddy',
          nickname,
          lastReadAt: member.last_read_at || null,
        };
      }).filter((member) => member.id),
      blocked: peerMember ? blockedByMe.has(peerMember.user_id) : false,
      blockedMe: peerMember ? blockedMe.has(peerMember.user_id) : false,
      archived: Boolean(meMember?.archived_at),
      archivedAt: meMember?.archived_at || null,
      pinned: Boolean(meMember?.pinned_at),
      pinnedAt: meMember?.pinned_at || null,
      theme: row.theme || null,
      lastMessage: last,
    });
  }
  return result;
}

async function removeStoredFile(client, file) {
  if (!file?.bucket || !file?.path) return;
  await deleteR2(file.bucket, file.path);
  try {
    await client.storage.from(file.bucket).remove([file.path]);
  } catch {
    // R2 deletion is already attempted; Supabase is only a legacy fallback.
  }
}

async function uploadFile(client, ownerId, bucket, path, file) {
  if (!file || typeof file === 'string') return null;
  let storedInR2 = false;
  try {
    await uploadR2(file, bucket, path);
    storedInR2 = true;
  } catch {
    const { error } = await client.storage.from(bucket).upload(path, file, {
      contentType: file.type || 'application/octet-stream',
      upsert: false,
    });
    if (error) throw new Error(error.message);
  }
  const row = {
    owner_id: ownerId,
    bucket,
    path,
    original_name: String(file.name || 'file').slice(0, 180),
    mime: file.type || 'application/octet-stream',
    size: Number(file.size || 0),
  };
  const { data, error: insertError } = await client.from('files').insert(row).select('*').single();
  if (insertError) {
    if (storedInR2) await deleteR2(bucket, path);
    else {
      try { await client.storage.from(bucket).remove([path]); } catch { /* best effort */ }
    }
    throw new Error(insertError.message);
  }
  return data;
}

function storyValues(form) {
  const kind = ['text', 'photo', 'gif', 'music', 'emoji'].includes(String(form.get('kind') || ''))
    ? String(form.get('kind'))
    : 'text';
  const safeUrl = (value) => {
    const text = String(value || '').slice(0, 1200);
    return /^https?:\/\//i.test(text) ? text : '';
  };
  const audience = form.get('audience') === 'selected' ? 'selected' : 'buddies';
  let overlays = [];
  let audienceIds = [];
  try {
    overlays = normalizeStoryOverlays(JSON.parse(String(form.get('overlays') || '[]')));
  } catch {
    overlays = [];
  }
  try {
    const parsed = JSON.parse(String(form.get('audienceIds') || '[]'));
    audienceIds = Array.isArray(parsed)
      ? [...new Set(parsed.map((id) => String(id || '')).filter(Boolean))].slice(0, 50)
      : [];
  } catch {
    audienceIds = [];
  }
  return {
    kind,
    text: String(form.get('text') || '').slice(0, 600),
    caption: String(form.get('caption') || '').slice(0, 300),
    gif_url: safeUrl(form.get('gifUrl')),
    music_url: safeUrl(form.get('musicUrl')),
    music_title: String(form.get('musicTitle') || '').slice(0, 120),
    background: String(form.get('background') || 'sky').slice(0, 24),
    overlays,
    audience,
    audience_ids: audience === 'selected' ? audienceIds : [],
  };
}

async function apiMe(method, body, query = new URLSearchParams()) {
  const client = await clientOrThrow();
  const me = await uidOrThrow();
  if (method === 'PATCH') {
    const patch = {};
    const rawName = body?.nickname ?? body?.name;
    if (rawName !== undefined) {
      const name = String(rawName || '').trim().replace(/\s+/g, ' ');
      if (!name) fail('Add a nickname first.');
      if (name.length > 40) fail('Keep the nickname to 40 characters or fewer.');
      patch.name = name;
    }
    if (body?.coverUrl !== undefined) {
      const cover = String(body.coverUrl || '');
      if (cover && !/^data:image\/(png|jpe?g|webp|gif);base64,/i.test(cover) && !/^https?:\/\//i.test(cover)) {
        fail('That cover photo could not be saved.');
      }
      if (cover.length > 2_500_000) fail('That cover photo is too large.', 413);
      patch.cover_url = cover;
    }
    if (body?.coverThumb !== undefined) {
      const cover = String(body.coverThumb || '');
      if (cover && !/^data:image\/(png|jpe?g|webp|gif);base64,/i.test(cover) && !/^https?:\/\//i.test(cover)) {
        fail('That cover thumbnail could not be saved.');
      }
      if (cover.length > 600_000) fail('That cover thumbnail is too large.', 413);
      patch.cover_thumb = cover;
    }
    if (body?.avatarUrl !== undefined) {
      const avatar = String(body.avatarUrl || '');
      if (avatar && !/^data:image\/(png|jpe?g|webp|gif);base64,/i.test(avatar) && !/^https?:\/\//i.test(avatar)) {
        fail('That profile photo could not be saved.');
      }
      if (avatar.length > 2_500_000) fail('That profile photo is too large.', 413);
      patch.avatar_url = avatar;
    }
    if (body?.avatarThumb !== undefined) {
      const avatar = String(body.avatarThumb || '');
      if (avatar && !/^data:image\/(png|jpe?g|webp|gif);base64,/i.test(avatar) && !/^https?:\/\//i.test(avatar)) {
        fail('That profile thumbnail could not be saved.');
      }
      if (avatar.length > 200_000) fail('That profile thumbnail is too large.', 413);
      patch.avatar_thumb = avatar;
    }
    if (body?.bio !== undefined) patch.bio = String(body.bio || '').trim().slice(0, 400);
    if (body?.memoryVerse !== undefined) patch.memory_verse = String(body.memoryVerse || '').trim().slice(0, 240);
    if (body?.school !== undefined) patch.school = String(body.school || '').trim().slice(0, 80);
    if (body?.course !== undefined) patch.course = String(body.course || '').trim().slice(0, 80);
    if (body?.note !== undefined) {
      patch.note = String(body.note || '').trim().slice(0, 160);
      patch.note_expires_at = patch.note ? new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString() : null;
    }
    if (body?.notePrivacy !== undefined) {
      if (!['buddies', 'private'].includes(body.notePrivacy)) fail('Choose a valid note privacy.');
      patch.note_privacy = body.notePrivacy;
    }
    for (const [key, column] of [
      ['showEmail', 'show_email'],
      ['showBio', 'show_bio'],
      ['showVerse', 'show_verse'],
      ['showSchool', 'show_school'],
      ['showCourse', 'show_course'],
    ]) {
      if (body?.[key] !== undefined) patch[column] = body[key] === true || body[key] === 'true';
    }
    if (!Object.keys(patch).length) fail('Nothing to update.');
    const { data, error } = await client.from('profiles').update(patch).eq('id', me).select(PROFILE_CARD_COLUMNS).single();
    if (error) throw new Error(error.message);
    const authUser = await currentUser();
    return { user: { ...profile(data, me), email: authUser?.email || '' } };
  }
  const fullMedia = query.get('media') === 'full';
  const { data, error } = await client.from('profiles').select(fullMedia ? '*' : PROFILE_CARD_COLUMNS).eq('id', me).maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) fail('Profile not found. Sign in again.', 401);
  const authUser = await currentUser();
  return { user: { ...profile(data, me), email: authUser?.email || '' } };
}

async function profileNoteReactions(client, ownerId, me) {
  const { data, error } = await client
    .from('profile_note_reactions')
    .select('user_id, emoji')
    .eq('owner_id', ownerId);
  if (error) throw new Error(error.message);
  const summary = new Map();
  for (const row of data || []) {
    const item = summary.get(row.emoji) || { emoji: row.emoji, count: 0, mine: false };
    item.count += 1;
    if (row.user_id === me) item.mine = true;
    summary.set(row.emoji, item);
  }
  return [...summary.values()].sort((a, b) => b.count - a.count);
}

async function profileNoteReplies(client, ownerId, me) {
  let query = client
    .from('profile_note_replies')
    .select('*')
    .eq('owner_id', ownerId)
    .order('created_at', { ascending: true })
    .limit(50);
  if (me !== ownerId) query = query.eq('author_id', me);
  const { data, error } = await query;
  if (error) throw new Error(error.message);
  const authors = await profilesByIds(client, (data || []).map((row) => row.author_id));
  return (data || []).map((row) => ({
    id: row.id,
    body: row.body || '',
    createdAt: row.created_at,
    author: profile(authors.get(row.author_id), me),
    mine: row.author_id === me,
  }));
}

async function apiUserProfile(id) {
  const client = await clientOrThrow();
  const me = await uidOrThrow();
  const isMe = String(id) === String(me);
  const { data, error } = await client.from('profiles').select(isMe ? '*' : PROFILE_CARD_COLUMNS).eq('id', id).maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) fail('This study buddy was not found.', 404);
  if (data.id !== me) {
    const { data: shared, error: shareError } = await client.rpc('shares_conversation_with', { other_id: data.id });
    if (shareError) throw new Error(shareError.message);
    if (!shared) fail('You can only view profiles of your study buddies.', 403);
  }
  const result = profile(data, me);
  if (data.id === me) {
    const authUser = await currentUser();
    result.email = authUser?.email || '';
  }
  const canSeeNote = Boolean(result.note);
  if (canSeeNote) {
    const [reactions, replies] = await Promise.all([
      profileNoteReactions(client, data.id, me),
      profileNoteReplies(client, data.id, me),
    ]);
    result.noteReactions = reactions;
    result.noteReplies = replies;
  } else {
    result.noteReactions = [];
    result.noteReplies = [];
  }
  result.isMe = data.id === me;
  return { profile: result };
}

async function apiProfileNoteReaction(id, body) {
  const client = await clientOrThrow();
  const me = await uidOrThrow();
  const emoji = String(body?.emoji || '').trim().slice(0, 16);
  if (!emoji) fail('Choose a reaction.');
  const { data: target, error } = await client.from('profiles').select('id,note,note_expires_at,note_privacy').eq('id', id).maybeSingle();
  if (error) throw new Error(error.message);
  if (!target) fail('This study buddy was not found.', 404);
  if (target.id !== me) {
    const { data: shared } = await client.rpc('shares_conversation_with', { other_id: target.id });
    if (!shared) fail('You can only react to your study buddies.', 403);
    if (!noteIsLive(target) || target.note_privacy === 'private') fail('That note is private or has expired.', 403);
  }
  const { data: existing, error: readError } = await client
    .from('profile_note_reactions')
    .select('*')
    .eq('owner_id', target.id)
    .eq('user_id', me)
    .maybeSingle();
  if (readError) throw new Error(readError.message);
  if (existing?.emoji === emoji) {
    const { error: deleteError } = await client
      .from('profile_note_reactions')
      .delete()
      .eq('owner_id', target.id)
      .eq('user_id', me);
    if (deleteError) throw new Error(deleteError.message);
  } else {
    const { error: writeError } = await client
      .from('profile_note_reactions')
      .upsert({ owner_id: target.id, user_id: me, emoji }, { onConflict: 'owner_id,user_id' });
    if (writeError) throw new Error(writeError.message);
  }
  return { reactions: await profileNoteReactions(client, target.id, me) };
}

async function apiProfileNoteReply(id, body) {
  const client = await clientOrThrow();
  const me = await uidOrThrow();
  const text = String(body?.body || '').trim().slice(0, 400);
  if (!text) fail('Write a reply first.');
  const { data: target, error } = await client.from('profiles').select('id,note,note_expires_at,note_privacy').eq('id', id).maybeSingle();
  if (error) throw new Error(error.message);
  if (!target) fail('This study buddy was not found.', 404);
  if (target.id !== me) {
    const { data: shared } = await client.rpc('shares_conversation_with', { other_id: target.id });
    if (!shared) fail('You can only reply to your study buddies.', 403);
    if (!noteIsLive(target) || target.note_privacy === 'private') fail('That note is private or has expired.', 403);
  }
  const { data, error: writeError } = await client
    .from('profile_note_replies')
    .insert({ owner_id: target.id, author_id: me, body: text })
    .select('*')
    .single();
  if (writeError) throw new Error(writeError.message);
  const authors = await profilesByIds(client, [me]);
  return {
    reply: {
      id: data.id,
      body: data.body || '',
      createdAt: data.created_at,
      author: profile(authors.get(me), me),
      mine: true,
    },
  };
}

function isTestProfile(row) {
  return String(row?.name || '').toLowerCase().includes('skyprep test');
}

async function apiUsers(query) {
  const client = await clientOrThrow();
  const me = await uidOrThrow();
  const q = String(query.get('q') || '').trim().toLowerCase().slice(0, 254);
  if (!q || !q.includes('@')) return { users: [] };
  const { data, error } = await client.rpc('find_buddy_by_email', { search_email: q });
  if (error) {
    if (/could not find the function|schema cache|does not exist/i.test(error.message)) return { users: [] };
    throw new Error(error.message);
  }
  return { users: (data || []).filter((row) => !isTestProfile(row)).map((row) => profile(row, me)) };
}

async function apiStories(method, id, form) {
  const client = await clientOrThrow();
  const me = await uidOrThrow();
  if (method === 'GET') {
    const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const { data, error } = await client.from('stories').select('*').gte('created_at', cutoff).order('created_at', { ascending: false }).limit(80);
    if (error) throw new Error(error.message);
    return { stories: await hydrateStories(client, [...(data || [])].reverse()) };
  }
  if (method === 'DELETE') {
    const { data: story, error } = await client.from('stories').select('*').eq('id', id).maybeSingle();
    if (error) throw new Error(error.message);
    if (!story) fail('That story was not found.', 404);
    const { error: deleteError } = await client.from('stories').delete().eq('id', id);
    if (deleteError) throw new Error(deleteError.message);
    if (story.file_id) {
      const { data: file } = await client.from('files').select('*').eq('id', story.file_id).maybeSingle();
      if (file) {
        await removeStoredFile(client, file);
        try { await client.from('files').delete().eq('id', file.id); } catch { /* best effort */ }
      }
    }
    return { ok: true };
  }
  const values = storyValues(form);
  if (values.kind === 'photo' && !form.get('file')) fail('Choose a photo for your story.');
  if (values.kind === 'text' && !values.text.trim()) fail('Write something for your story.');
  if (values.audience === 'selected' && !values.audience_ids.length) {
    fail('Choose at least one person who can see this story.');
  }
  const storyId = crypto.randomUUID();
  const file = form.get('file');
  let fileRow = null;
  if (file && typeof file !== 'string') {
    fileRow = await uploadFile(client, me, 'story-media', `${me}/${storyId}/${safeName(file.name)}`, file);
  }
  const { data, error } = await client
    .from('stories')
    .insert({ id: storyId, owner_id: me, ...values, file_id: fileRow?.id || null })
    .select('*')
    .single();
  if (error) {
    if (fileRow) {
      await removeStoredFile(client, fileRow);
      try { await client.from('files').delete().eq('id', fileRow.id); } catch { /* best effort */ }
    }
    throw new Error(error.message);
  }
  const [story] = await hydrateStories(client, [data]);
  return { story };
}

async function apiStoryInsights(id) {
  const client = await clientOrThrow();
  const me = await uidOrThrow();
  const { data: story, error } = await client.from('stories').select('*').eq('id', id).maybeSingle();
  if (error) throw new Error(error.message);
  if (!story) fail('That story was not found.', 404);
  if (story.owner_id !== me) fail('Only the person who shared this story can see its insights.', 403);
  const [{ data: views, error: viewError }, { data: reactions, error: reactionError }] = await Promise.all([
    client.from('story_views').select('*').eq('story_id', id).order('viewed_at', { ascending: false }),
    client.from('story_reactions').select('*').eq('story_id', id).order('created_at', { ascending: false }),
  ]);
  if (viewError) throw new Error(viewError.message);
  if (reactionError) throw new Error(reactionError.message);
  const people = await profilesByIds(client, [
    ...(views || []).map((row) => row.user_id),
    ...(reactions || []).map((row) => row.user_id),
  ]);
  return {
    viewers: (views || []).map((row) => ({ user: profile(people.get(row.user_id), me), viewedAt: row.viewed_at })).filter((row) => row.user),
    reactions: (reactions || []).map((row) => ({ emoji: row.emoji, user: profile(people.get(row.user_id), me), createdAt: row.created_at })).filter((row) => row.user),
  };
}

async function apiStoryView(id) {
  const client = await clientOrThrow();
  const me = await uidOrThrow();
  const { error } = await client.from('story_views').upsert({
    story_id: id,
    user_id: me,
    viewed_at: new Date().toISOString(),
  }, { onConflict: 'story_id,user_id' });
  if (error) throw new Error(error.message);
  return { ok: true };
}

async function apiStoryReaction(id, body) {
  const client = await clientOrThrow();
  const me = await uidOrThrow();
  const emoji = String(body?.emoji || '').trim().slice(0, 12);
  if (!emoji) fail('Choose a reaction.');
  const { data: story, error: storyError } = await client
    .from('stories')
    .select('id, owner_id, kind, text, caption, created_at')
    .eq('id', id)
    .maybeSingle();
  if (storyError) throw new Error(storyError.message);
  if (!story) fail('That story was not found.', 404);
  const { data: existing, error: readError } = await client
    .from('story_reactions')
    .select('*')
    .eq('story_id', id)
    .eq('user_id', me)
    .maybeSingle();
  if (readError) throw new Error(readError.message);
  if (existing?.emoji === emoji) {
    const { error } = await client.from('story_reactions').delete().eq('story_id', id).eq('user_id', me);
    if (error) throw new Error(error.message);
  } else {
    const { error } = await client.from('story_reactions').upsert({
      story_id: id,
      user_id: me,
      emoji,
      created_at: new Date().toISOString(),
    }, { onConflict: 'story_id,user_id' });
    if (error) throw new Error(error.message);
  }
  const { data: rows, error } = await client.from('story_reactions').select('*').eq('story_id', id);
  if (error) throw new Error(error.message);
  const myReaction = (rows || []).find((row) => row.user_id === me)?.emoji || '';

  if (story.owner_id !== me) {
    try {
      const { data: conversationId, error: conversationError } = await client.rpc('create_direct_conversation', {
        peer_id: story.owner_id,
      });
      if (conversationError) throw new Error(conversationError.message);
      const cid = Array.isArray(conversationId) ? conversationId[0] : conversationId;
      if (cid) {
        const { data: notices } = await client
          .from('messages')
          .select('id, meta')
          .eq('conversation_id', cid)
          .eq('sender_id', me)
          .eq('kind', 'story_reaction');
        for (const notice of notices || []) {
          if (notice.meta?.story?.id !== id) continue;
          await client.from('messages').delete().eq('id', notice.id);
        }
        if (myReaction) {
          const owners = await profilesByIds(client, [story.owner_id]);
          const owner = profile(owners.get(story.owner_id), me);
          const storyMeta = {
            id: story.id,
            kind: story.kind || 'text',
            text: story.text || '',
            caption: story.caption || '',
            owner: { id: story.owner_id, name: owner?.name || 'A study buddy' },
            createdAt: story.created_at,
          };
          const { error: noticeError } = await client.from('messages').insert({
            id: crypto.randomUUID(),
            conversation_id: cid,
            sender_id: me,
            body: `Reacted ${myReaction} to your story`,
            kind: 'story_reaction',
            meta: { story: storyMeta, reaction: myReaction },
            forwarded: false,
          });
          if (noticeError) throw new Error(noticeError.message);
        }
      }
    } catch {
      // The reaction itself is still saved if the conversation notice cannot be written.
    }
  }

  return { reactions: storyReactionSummary((rows || []).filter((row) => row.user_id === me), me) };
}

async function apiConversations(method, body) {
  const client = await clientOrThrow();
  if (method === 'GET') return { conversations: await conversationSummaries(client) };
  const groupMembers = Array.isArray(body?.memberIds)
    ? [...new Set(body.memberIds.map((id) => String(id || '')).filter(Boolean))]
    : [];
  if (body?.kind === 'group' || groupMembers.length) {
    const { data, error } = await client.rpc('create_group_conversation', {
      group_name: String(body?.name || '').trim().slice(0, 60) || 'Study group',
      member_ids: groupMembers,
    });
    if (error) throw new Error(error.message);
    const createdId = Array.isArray(data) ? data[0] : data;
    if (!createdId) fail('Could not create that group.');
    const conversations = await conversationSummaries(client, createdId);
    return { conversation: conversations[0] || null };
  }
  let peerId = String(body?.peerId || '');
  const code = normalizeCode(body?.code);
  if (!peerId && code) {
    const { data, error } = await client.from('profiles').select('id').eq('buddy_code', code).maybeSingle();
    if (error) throw new Error(error.message);
    if (!data) fail('That study buddy code was not found.', 404);
    peerId = data.id;
  }
  if (!peerId) fail('Choose a study buddy or enter their code.');
  const { data, error } = await client.rpc('create_direct_conversation', { peer_id: peerId });
  if (error) throw new Error(error.message);
  const createdId = Array.isArray(data) ? data[0] : data;
  if (!createdId) fail('Could not open that chat.');
  const conversations = await conversationSummaries(client, createdId);
  return { conversation: conversations[0] || null };
}

async function apiConversation(id) {
  const client = await clientOrThrow();
  const conversations = await conversationSummaries(client, id);
  if (!conversations[0]) fail('That conversation was not found.', 404);
  return { conversation: conversations[0] };
}

async function apiConversationNicknames(id, body) {
  const client = await clientOrThrow();
  const me = await uidOrThrow();
  const hasSelf = Object.prototype.hasOwnProperty.call(body || {}, 'selfNickname');
  const hasPeer = Object.prototype.hasOwnProperty.call(body || {}, 'peerNickname');
  if (!hasSelf && !hasPeer) fail('Nothing to update.');
  const { data: members, error } = await client
    .from('conversation_members')
    .select('user_id')
    .eq('conversation_id', id);
  if (error) throw new Error(error.message);
  if (!(members || []).some((member) => member.user_id === me)) fail('Not your conversation.', 403);
  if (hasPeer && (members || []).length > 2) fail('Open a direct chat to change that name.');
  if (hasSelf) {
    const { error: selfError } = await client.rpc('set_conversation_nickname', {
      cid: id,
      target_id: me,
      nickname: String(body.selfNickname || ''),
    });
    if (selfError) throw new Error(selfError.message);
  }
  if (hasPeer) {
    const peer = (members || []).find((member) => member.user_id !== me);
    if (!peer) fail('Choose a direct conversation first.');
    const { error: peerError } = await client.rpc('set_conversation_nickname', {
      cid: id,
      target_id: peer.user_id,
      nickname: String(body.peerNickname || ''),
    });
    if (peerError) throw new Error(peerError.message);
  }
  const conversations = await conversationSummaries(client, id);
  if (!conversations[0]) fail('That conversation was not found.', 404);
  return { conversation: conversations[0] };
}

async function apiConversationUpdate(id, body) {
  const client = await clientOrThrow();
  const patch = {};
  if (Object.prototype.hasOwnProperty.call(body || {}, 'name')) {
    const name = String(body.name || '').trim().replace(/\s+/g, ' ');
    if (!name) fail('Give the group a name.');
    if (name.length > 60) fail('Keep the group name to 60 characters or fewer.');
    patch.name = name;
  }
  if (Object.prototype.hasOwnProperty.call(body || {}, 'photo')) {
    const photo = String(body.photo || '');
    if (photo && !/^data:image\/(png|jpe?g|webp|gif);base64,/i.test(photo)) {
      fail('That group photo could not be saved.');
    }
    if (photo.length > 3_500_000) fail('That group photo is too large.', 413);
    patch.photo = photo;
  }
  if (Object.prototype.hasOwnProperty.call(body || {}, 'photoThumb')) {
    const thumb = String(body.photoThumb || '');
    if (thumb && !/^data:image\/(png|jpe?g|webp|gif);base64,/i.test(thumb) && !/^https?:\/\//i.test(thumb)) {
      fail('That group photo thumbnail could not be saved.');
    }
    if (thumb.length > 600_000) fail('That group photo thumbnail is too large.', 413);
    patch.photo_thumb = thumb;
  }
  if (Object.prototype.hasOwnProperty.call(body || {}, 'quickEmoji')) {
    const emoji = String(body.quickEmoji || '').trim().slice(0, 16);
    if (!emoji) fail('Choose a quick emoji.');
    patch.quick_emoji = emoji;
  }
  if (!Object.keys(patch).length) fail('Nothing to update.');
  const { error } = await client.from('conversations').update(patch).eq('id', id);
  if (error) throw new Error(error.message);
  const conversations = await conversationSummaries(client, id);
  if (!conversations[0]) fail('That conversation was not found.', 404);
  return { conversation: conversations[0] };
}

async function apiConversationLeave(id) {
  const client = await clientOrThrow();
  const { error } = await client.rpc('leave_conversation', { cid: id });
  if (error) throw new Error(error.message);
  return { ok: true };
}

async function apiConversationArchive(id, body) {
  const client = await clientOrThrow();
  const me = await uidOrThrow();
  const archived = body?.archived !== false;
  const { error } = await client
    .from('conversation_members')
    .update({ archived_at: archived ? new Date().toISOString() : null })
    .eq('conversation_id', id)
    .eq('user_id', me);
  if (error) throw new Error(error.message);
  const conversations = await conversationSummaries(client, id);
  if (!conversations[0]) fail('That conversation was not found.', 404);
  return { conversation: conversations[0] };
}

async function apiConversationPin(id, body) {
  const client = await clientOrThrow();
  const me = await uidOrThrow();
  const pinned = body?.pinned !== false;
  const { error } = await client
    .from('conversation_members')
    .update({ pinned_at: pinned ? new Date().toISOString() : null })
    .eq('conversation_id', id)
    .eq('user_id', me);
  if (error) throw new Error(error.message);
  const conversations = await conversationSummaries(client, id);
  if (!conversations[0]) fail('That conversation was not found.', 404);
  return { conversation: conversations[0] };
}

async function apiBlocks(method, userId) {
  const client = await clientOrThrow();
  const me = await uidOrThrow();
  if (method === 'GET') {
    const { data, error } = await client.from('blocked_users').select('blocked_id').eq('blocker_id', me);
    if (error) throw new Error(error.message);
    const ids = (data || []).map((row) => row.blocked_id);
    const profiles = await profilesByIds(client, ids);
    return {
      blockedIds: ids,
      blocked: ids.map((id) => profile(profiles.get(id), me)).filter(Boolean),
    };
  }
  if (!userId) fail('Choose a person to block.');
  if (method === 'POST') {
    const { error } = await client.from('blocked_users').insert({ blocker_id: me, blocked_id: userId });
    if (error && !/duplicate key/i.test(error.message)) throw new Error(error.message);
    return { ok: true };
  }
  if (method === 'DELETE') {
    const { error } = await client.from('blocked_users').delete().eq('blocker_id', me).eq('blocked_id', userId);
    if (error) throw new Error(error.message);
    return { ok: true };
  }
  fail('Unknown block action.');
}

async function apiConversationTyping(id, body) {
  const client = await clientOrThrow();
  const me = await uidOrThrow();
  const typing = body?.typing !== false;
  const { data, error } = await client
    .from('conversation_members')
    .update({ typing_at: typing ? new Date().toISOString() : null })
    .eq('conversation_id', id)
    .eq('user_id', me)
    .select('user_id')
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) fail('That conversation was not found.', 404);
  return { ok: true };
}

async function apiConversationTheme(id, body) {
  const client = await clientOrThrow();
  const raw = body?.theme || {};
  const theme = {
    preset: String(raw.preset || 'sky').slice(0, 40),
    photo: typeof raw.photo === 'string' ? raw.photo : '',
    photoThumb: typeof raw.photoThumb === 'string' ? raw.photoThumb : '',
    transparency: Math.min(95, Math.max(0, Number(raw.transparency) || 18)),
    size: Math.min(180, Math.max(40, Number(raw.size) || 100)),
  };
  if (theme.photo && !/^data:image\/(png|jpe?g|webp|gif);base64,/i.test(theme.photo)) {
    fail('That photo could not be saved.');
  }
  if (theme.photo.length > 3_500_000) fail('That photo is too large to share.', 413);
  if (theme.photoThumb && !/^data:image\/(png|jpe?g|webp|gif);base64,/i.test(theme.photoThumb) && !/^https?:\/\//i.test(theme.photoThumb)) {
    fail('That photo thumbnail could not be saved.');
  }
  if (theme.photoThumb.length > 600_000) fail('That photo thumbnail is too large to share.', 413);
  const { error } = await client.from('conversations').update({ theme }).eq('id', id);
  if (error) throw new Error(error.message);
  return { theme };
}

async function assertCanMessage(client, conversationId, me) {
  const { data: members, error } = await client
    .from('conversation_members')
    .select('user_id')
    .eq('conversation_id', conversationId);
  if (error) throw new Error(error.message);
  const others = (members || []).map((row) => row.user_id).filter((id) => id && id !== me);
  if (others.length !== 1) return;
  const [{ data: mine }, { data: theirs }] = await Promise.all([
    client.from('blocked_users').select('blocked_id').eq('blocker_id', me).in('blocked_id', others),
    client.from('blocked_users').select('blocker_id').eq('blocked_id', me).in('blocker_id', others),
  ]);
  if ((mine || []).length || (theirs || []).length) {
    fail('You cannot message this person while one of you has blocked the other.');
  }
}

async function apiMessages(method, conversationId, form) {
  const client = await clientOrThrow();
  const me = await uidOrThrow();
  if (method === 'GET') {
    try { await client.rpc('mark_conversation_read', { cid: conversationId }); } catch { /* read receipts are best effort */ }
    let clearedAt = null;
    try {
      const { data: membership } = await client
        .from('conversation_members')
        .select('deleted_at')
        .eq('conversation_id', conversationId)
        .eq('user_id', me)
        .maybeSingle();
      clearedAt = membership?.deleted_at || null;
    } catch {
      // Older schema: no per-user cutoff yet.
    }
    let query = client
      .from('messages')
      .select('*')
      .eq('conversation_id', conversationId);
    if (clearedAt) query = query.gt('created_at', clearedAt);
    const { data, error } = await query
      .order('created_at', { ascending: false })
      .limit(500);
    if (error) throw new Error(error.message);
    return { messages: await hydrateMessages(client, (data || []).slice().reverse()) };
  }
  await assertCanMessage(client, conversationId, me);
  const body = String(form.get('body') || '').slice(0, 20000);
  const kind = ['text', 'devotion', 'contact', 'encrypted', 'call', 'voice', 'system', 'story', 'story_reaction'].includes(String(form.get('kind') || ''))
    ? String(form.get('kind'))
    : 'text';
  const replyToId = String(form.get('replyToId') || '') || null;
  let meta = {};
  try {
    meta = asJson(String(form.get('meta') || '{}'));
  } catch {
    fail('The message attachment is not valid.');
  }
  const messageId = crypto.randomUUID();
  const file = form.get('file');
  let fileRow = null;
  if (file && typeof file !== 'string') {
    fileRow = await uploadFile(client, me, 'chat-files', `${conversationId}/${messageId}/${safeName(file.name)}`, file);
  }
  if (!body && !fileRow && kind === 'text') fail('Write a message or attach something.');
  const { data, error } = await client
    .from('messages')
    .insert({
      id: messageId,
      conversation_id: conversationId,
      sender_id: me,
      body,
      kind,
      meta,
      reply_to_id: replyToId,
      forwarded: false,
      file_id: fileRow?.id || null,
    })
    .select('*')
    .single();
  if (error) {
    if (fileRow) {
      await removeStoredFile(client, fileRow);
      try { await client.from('files').delete().eq('id', fileRow.id); } catch { /* best effort */ }
    }
    throw new Error(error.message);
  }
  const [message] = await hydrateMessages(client, [data]);
  return { message };
}

async function apiMessageEdit(id, body) {
  const client = await clientOrThrow();
  const nextBody = String(body?.body || '').trim();
  if (!nextBody) fail('Write a message before saving.');
  if (nextBody.length > 20000) fail('Keep the message under 20,000 characters.');
  const { error } = await client.rpc('edit_message', { msg_id: id, new_body: nextBody });
  if (error) throw new Error(error.message);
  const message = await fetchMessageById(id);
  if (!message) fail('That message was not found.', 404);
  return { message };
}

async function apiMessageDelete(id) {
  const client = await clientOrThrow();
  const { data: message, error } = await client.from('messages').select('*').eq('id', id).maybeSingle();
  if (error) throw new Error(error.message);
  if (!message) fail('That message was not found.', 404);
  const { error: unsendError } = await client.rpc('unsend_message', { msg_id: id });
  if (unsendError) {
    const missingFunction = /does not exist|could not find the function|schema cache/i.test(unsendError.message || '');
    if (!missingFunction) throw new Error(unsendError.message);
    const { error: deleteError } = await client.from('messages').delete().eq('id', id);
    if (deleteError) throw new Error(deleteError.message);
    return { ok: true, message: null };
  }
  if (message.file_id) {
    try {
      const { data: file } = await client.from('files').select('*').eq('id', message.file_id).maybeSingle();
      if (file) {
        const { count } = await client.from('messages').select('id', { count: 'exact', head: true }).eq('file_id', file.id);
        if (!count) {
          await removeStoredFile(client, file);
          try { await client.from('files').delete().eq('id', file.id); } catch { /* best effort */ }
        }
      }
    } catch {
      // The tombstone is already saved; an orphaned upload is harmless.
    }
  }
  const updated = await fetchMessageById(id);
  return { ok: true, message: updated };
}

async function apiReaction(messageId, body) {
  const client = await clientOrThrow();
  const emoji = String(body?.emoji || '').trim().slice(0, 16);
  if (!emoji) fail('Choose a reaction.');
  const { error } = await client.rpc('toggle_reaction', { msg_id: messageId, emoji });
  if (error) throw new Error(error.message);
  const rows = await reactionsByMessageIds(client, [messageId]);
  const users = await profilesByIds(client, (rows.get(messageId) || []).map((row) => row.user_id));
  return { reactions: groupReactions(rows.get(messageId) || [], users) };
}

async function copyFileToConversation(client, ownerId, fileId, conversationId, messageId) {
  const { data: file } = await client.from('files').select('*').eq('id', fileId).maybeSingle();
  if (!file) return null;
  const url = await signedUrl(client, file);
  if (!url) return null;
  const response = await fetch(url);
  if (!response.ok) return null;
  const blob = await response.blob();
  const name = safeName(file.original_name || 'file');
  const copy = new File([blob], name, { type: file.mime || blob.type || 'application/octet-stream' });
  return uploadFile(client, ownerId, 'chat-files', `${conversationId}/${messageId}/${name}`, copy);
}

async function apiForward(messageId, body) {
  const client = await clientOrThrow();
  const me = await uidOrThrow();
  const targets = Array.isArray(body?.conversationIds) ? body.conversationIds.slice(0, 20) : [];
  if (!targets.length) fail('Choose where to forward this message.');
  const { data: source, error } = await client.from('messages').select('*').eq('id', messageId).maybeSingle();
  if (error) throw new Error(error.message);
  if (!source) fail('That message was not found.', 404);
  const inserted = [];
  for (const conversationId of targets) {
    const nextId = crypto.randomUUID();
    let fileRow = null;
    if (source.file_id) {
      try {
        fileRow = await copyFileToConversation(client, me, source.file_id, conversationId, nextId);
      } catch {
        // Forward the text if the attachment cannot be copied.
      }
    }
    if (!source.body && !fileRow) continue;
    const { data, error: insertError } = await client
      .from('messages')
      .insert({
        id: nextId,
        conversation_id: conversationId,
        sender_id: me,
        body: source.body,
        kind: source.kind,
        meta: source.meta,
        file_id: fileRow?.id || null,
        forwarded: true,
      })
      .select('*')
      .single();
    if (insertError) {
      if (fileRow) {
        await removeStoredFile(client, fileRow);
        try { await client.from('files').delete().eq('id', fileRow.id); } catch { /* best effort */ }
      }
      continue;
    }
    inserted.push(data);
  }
  if (!inserted.length) fail('You are not a member of those chats.');
  return { messages: await hydrateMessages(client, inserted) };
}

async function apiFile(id) {
  const client = await clientOrThrow();
  const { data, error } = await client.from('files').select('*').eq('id', id).maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) fail('File not found.', 404);
  return { url: await signedUrl(client, data) };
}

export async function supabaseApi(path, options = {}) {
  const parsed = new URL(path, 'http://local');
  const pathname = parsed.pathname;
  const method = String(options.method || (options.form || options.body !== undefined ? 'POST' : 'GET')).toUpperCase();
  const body = options.body;
  const form = options.form;

  if (pathname === '/api/config') {
    return {
      supabaseUrl: import.meta.env.VITE_SUPABASE_URL || '',
      supabaseKey: import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || '',
      googleClientId: '',
      skyprepUrl: import.meta.env.VITE_SKYPREP_URL || '',
    };
  }
  if (pathname === '/api/me') return apiMe(method, body, parsed.searchParams);
  if (pathname === '/api/presence' && method === 'POST') {
    const client = await clientOrThrow();
    const me = await uidOrThrow();
    const { error } = await client
      .from('profiles')
      .update({ last_seen_at: new Date().toISOString() })
      .eq('id', me);
    if (error) throw new Error(error.message);
    return { ok: true };
  }
  if (pathname === '/api/users') return apiUsers(parsed.searchParams);
  if (pathname === '/api/keys' && method === 'PUT') {
    const client = await clientOrThrow();
    const me = await uidOrThrow();
    const key = body?.publicKey;
    if (!key || key.kty !== 'EC' || key.crv !== 'P-256' || !key.x || !key.y) fail('That public key is not valid.');
    const { error } = await client.from('profiles').update({ public_jwk: key }).eq('id', me);
    if (error) throw new Error(error.message);
    return { ok: true };
  }
  let match = pathname.match(/^\/api\/users\/([^/]+)\/profile$/);
  if (match && method === 'GET') return apiUserProfile(match[1]);
  match = pathname.match(/^\/api\/users\/([^/]+)\/note\/reactions$/);
  if (match && method === 'POST') return apiProfileNoteReaction(match[1], body);
  match = pathname.match(/^\/api\/users\/([^/]+)\/note\/replies$/);
  if (match && method === 'POST') return apiProfileNoteReply(match[1], body);
  match = pathname.match(/^\/api\/users\/([^/]+)\/key$/);
  if (match) {
    const client = await clientOrThrow();
    const me = await uidOrThrow();
    const { data, error } = await client.from('profiles').select('*').eq('id', match[1]).maybeSingle();
    if (error) throw new Error(error.message);
    if (!data) fail('This study buddy was not found.', 404);
    if (data.id !== me) {
      const { data: shared } = await client.rpc('shares_conversation_with', { other_id: data.id });
      if (!shared) fail('You can only read keys from your study buddies.', 403);
    }
    if (!data.public_jwk) fail('This study buddy has not set up encryption yet.', 404);
    return { publicKey: data.public_jwk };
  }
  if (pathname === '/api/stories') return apiStories(method, '', form);
  match = pathname.match(/^\/api\/stories\/([^/]+)\/insights$/);
  if (match && method === 'GET') return apiStoryInsights(match[1]);
  match = pathname.match(/^\/api\/stories\/([^/]+)\/view$/);
  if (match && method === 'POST') return apiStoryView(match[1]);
  match = pathname.match(/^\/api\/stories\/([^/]+)\/reactions$/);
  if (match && method === 'POST') return apiStoryReaction(match[1], body);
  match = pathname.match(/^\/api\/stories\/([^/]+)$/);
  if (match && method === 'DELETE') return apiStories('DELETE', match[1]);
  if (pathname === '/api/conversations') return apiConversations(method, body);
  match = pathname.match(/^\/api\/conversations\/([^/]+)$/);
  if (match && method === 'GET') return apiConversation(match[1]);
  if (pathname === '/api/blocks') return apiBlocks(method, '');
  match = pathname.match(/^\/api\/blocks\/([^/]+)$/);
  if (match) return apiBlocks(method, match[1]);
  match = pathname.match(/^\/api\/conversations\/([^/]+)\/typing$/);
  if (match && method === 'POST') return apiConversationTyping(match[1], body);
  match = pathname.match(/^\/api\/conversations\/([^/]+)\/theme$/);
  if (match && method === 'PUT') return apiConversationTheme(match[1], body);
  match = pathname.match(/^\/api\/conversations\/([^/]+)\/leave$/);
  if (match && method === 'POST') return apiConversationLeave(match[1]);
  match = pathname.match(/^\/api\/conversations\/([^/]+)\/archive$/);
  if (match && method === 'PATCH') return apiConversationArchive(match[1], body);
  match = pathname.match(/^\/api\/conversations\/([^/]+)\/pin$/);
  if (match && method === 'PATCH') return apiConversationPin(match[1], body);
  match = pathname.match(/^\/api\/conversations\/([^/]+)\/nicknames$/);
  if (match && method === 'PUT') return apiConversationNicknames(match[1], body);
  match = pathname.match(/^\/api\/conversations\/([^/]+)\/messages$/);
  if (match) return apiMessages(method, match[1], form || new FormData());
  match = pathname.match(/^\/api\/conversations\/([^/]+)$/);
  if (match && method === 'PATCH') return apiConversationUpdate(match[1], body);
  if (match && method === 'DELETE') {
    const client = await clientOrThrow();
    const me = await uidOrThrow();
    const { error: clearError } = await client.rpc('clear_conversation', { cid: match[1] });
    if (clearError && !/could not find the function|schema cache|does not exist/i.test(clearError.message)) {
      throw new Error(clearError.message);
    }
    if (clearError) {
      const { data, error } = await client
        .from('conversation_members')
        .update({ deleted_at: new Date().toISOString() })
        .eq('conversation_id', match[1])
        .eq('user_id', me)
        .select('user_id')
        .maybeSingle();
      if (error) throw new Error(error.message);
      if (!data) fail('That conversation was not found.', 404);
    }
    return { ok: true };
  }
  match = pathname.match(/^\/api\/messages\/([^/]+)\/reactions$/);
  if (match) return apiReaction(match[1], body);
  match = pathname.match(/^\/api\/messages\/([^/]+)\/forward$/);
  if (match) return apiForward(match[1], body);
  match = pathname.match(/^\/api\/messages\/([^/]+)\/edit$/);
  if (match && method === 'PATCH') return apiMessageEdit(match[1], body);
  match = pathname.match(/^\/api\/messages\/([^/]+)$/);
  if (match && method === 'DELETE') return apiMessageDelete(match[1]);
  match = pathname.match(/^\/api\/files\/([^/]+)$/);
  if (match) return apiFile(match[1]);

  if (pathname.startsWith('/api/auth/')) {
    fail('Use the Supabase sign-in screen for this build.', 410);
  }
  fail(`Unknown SkyChat endpoint: ${pathname}`, 404);
}
