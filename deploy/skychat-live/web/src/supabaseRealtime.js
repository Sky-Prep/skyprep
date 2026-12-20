import { decodeJwt, getRequestClient } from './supabase.js';
import {
  fetchMessageById,
  fetchReactions,
  fetchStoryById,
  markConversationRead,
} from './supabaseBackend.js';

function topicFor(conversationId) {
  return `skychat:${conversationId}`;
}

export function connectRealtime({ token = '', user = null } = {}) {
  const handlers = new Map();
  const channels = new Map();
  const channelReady = new Map();
  const resubscribeTimers = new Map();
  const retryAttempts = new Map();
  let client = null;
  let dbChannel = null;
  let me = user?.id || decodeJwt(token)?.sub || '';
  let closed = false;
  let ready = null;
  const pending = [];

  const emit = (event, payload) => {
    const list = handlers.get(event);
    if (!list) return;
    for (const handler of list) {
      try {
        handler(payload);
      } catch (error) {
        console.error(`SkyChat realtime handler failed: ${event}`, error);
      }
    }
  };

  const on = (event, handler) => {
    if (!handlers.has(event)) handlers.set(event, new Set());
    handlers.get(event).add(handler);
  };

  const dropTopic = (conversationId, status = 'CHANNEL_ERROR') => {
    const channel = channels.get(conversationId);
    channels.delete(conversationId);
    channelReady.delete(conversationId);
    if (channel) {
      try {
        client?.removeChannel(channel);
      } catch {
        // The channel may already be gone.
      }
    }
    scheduleResubscribe(conversationId, status);
  };

  const scheduleResubscribe = (conversationId, status = 'CHANNEL_ERROR') => {
    if (closed || resubscribeTimers.has(conversationId)) return;
    const attempt = (retryAttempts.get(conversationId) || 0) + 1;
    retryAttempts.set(conversationId, attempt);
    const base = status === 'TIMED_OUT' ? 1500 : 3000;
    const delay = Math.min(30000, base * 2 ** Math.min(attempt - 1, 4));
    const timer = setTimeout(() => {
      resubscribeTimers.delete(conversationId);
      if (closed) return;
      void subscribeTopic(conversationId).catch(() => {});
    }, delay);
    resubscribeTimers.set(conversationId, timer);
  };

  const subscribeTopic = (conversationId) => {
    if (!client || !conversationId || closed) return Promise.resolve('CLOSED');
    if (channelReady.has(conversationId)) return channelReady.get(conversationId);
    const channel = client.channel(topicFor(conversationId), {
      config: { private: true, broadcast: { self: false } },
    });
    for (const event of ['typing', 'message:deleted', 'call:offer', 'call:answer', 'call:ice', 'call:end', 'call:joined']) {
      channel.on('broadcast', { event }, ({ payload }) => emit(event, payload));
    }
    let resolveReady;
    const readyPromise = new Promise((resolve) => { resolveReady = resolve; });
    const finish = (status) => {
      if (channels.get(conversationId) !== channel) return;
      clearTimeout(timer);
      resolveReady(status);
      if (status === 'SUBSCRIBED') {
        retryAttempts.delete(conversationId);
        const pending = resubscribeTimers.get(conversationId);
        if (pending) {
          clearTimeout(pending);
          resubscribeTimers.delete(conversationId);
        }
        return;
      }
      dropTopic(conversationId, status);
    };
    channels.set(conversationId, channel);
    channelReady.set(conversationId, readyPromise);
    const timer = setTimeout(() => finish('TIMED_OUT'), 8000);
    try {
      channel.subscribe((status) => {
        if (['SUBSCRIBED', 'CHANNEL_ERROR', 'TIMED_OUT', 'CLOSED'].includes(status)) finish(status);
      });
    } catch {
      finish('CHANNEL_ERROR');
    }
    return readyPromise;
  };

  const sendBroadcast = async (conversationId, event, payload) => {
    if (!conversationId || closed) return false;
    const body = { type: 'broadcast', event, payload: { ...payload, from: user, user } };
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        await ready;
        const status = await subscribeTopic(conversationId);
        if (status !== 'SUBSCRIBED') {
          dropTopic(conversationId);
          continue;
        }
        const channel = channels.get(conversationId);
        if (!channel) continue;
        const result = await channel.send(body);
        if (result === 'ok' || result === undefined) return true;
        dropTopic(conversationId);
      } catch {
        dropTopic(conversationId);
      }
    }
    return false;
  };

  const emitLater = (fn) => {
    Promise.resolve()
      .then(fn)
      .catch(() => {});
  };

  const init = async () => {
    client = await getRequestClient();
    if (!client || closed) return;
    const { data: memberships } = await client
      .from('conversation_members')
      .select('conversation_id')
      .eq('user_id', me);
    for (const row of memberships || []) subscribeTopic(row.conversation_id);

    dbChannel = client
      .channel('skychat-db')
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages' }, (payload) => {
        emitLater(async () => {
          const message = await fetchMessageById(payload.new.id);
          if (message) emit('message:new', message);
        });
      })
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'messages' }, (payload) => {
        const changed = ['body', 'edited_at', 'kind', 'deleted_at', 'file_id', 'meta']
          .some((key) => payload.new[key] !== payload.old[key]);
        if (changed) {
          emitLater(async () => {
            const message = await fetchMessageById(payload.new.id);
            if (message) emit('message:updated', message);
          });
        }
        emit('message:status', {
          conversationId: payload.new.conversation_id,
          deliveredAt: payload.new.delivered_at || null,
          readAt: payload.new.read_at || null,
        });
      })
      .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'messages' }, (payload) => {
        emit('message:deleted', {
          conversationId: payload.old.conversation_id,
          messageId: payload.old.id,
        });
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'message_reactions' }, (payload) => {
        const messageId = payload.new?.message_id || payload.old?.message_id;
        if (!messageId) return;
        emitLater(async () => {
          const reactions = await fetchReactions(messageId);
          const message = await fetchMessageById(messageId);
          emit('message:reaction', {
            conversationId: message?.conversationId,
            messageId,
            reactions,
          });
        });
      })
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'conversations' }, (payload) => {
        if (JSON.stringify(payload.new.theme || null) !== JSON.stringify(payload.old.theme || null)) {
          emit('conversation:theme', {
            conversationId: payload.new.id,
            theme: payload.new.theme || null,
          });
        }
        emit('conversation:changed');
      })
      .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'conversations' }, (payload) => {
        emit('conversation:deleted', { conversationId: payload.old.id });
      })
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'profiles' }, (payload) => {
        emit('user:updated', { userId: payload.new.id, profile: { name: payload.new.name || '' } });
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'conversation_members' }, (payload) => {
        if (payload.new?.user_id === me && payload.new?.conversation_id) {
          subscribeTopic(payload.new.conversation_id);
        }
        if (payload.new && payload.old && payload.new.typing_at !== payload.old.typing_at) {
          emit('typing', {
            conversationId: payload.new.conversation_id,
            userId: payload.new.user_id,
            typing: Boolean(payload.new.typing_at),
          });
        }
        const membershipChanged = payload.eventType === 'DELETE' || !payload.old || Object.keys(payload.new || {})
          .some((key) => key !== 'typing_at' && payload.new[key] !== payload.old[key]);
        if (membershipChanged) emit('conversation:changed');
      })
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'stories' }, (payload) => {
        emitLater(async () => {
          const story = await fetchStoryById(payload.new.id);
          if (story) emit('story:new', { story });
        });
      })
      .subscribe();
  };

  ready = init();
  ready.then(() => {
    while (pending.length) {
      const item = pending.shift();
      void sendBroadcast(item.conversationId, item.event, item.payload);
    }
  }).catch(() => {});

  const socket = {
    on,
    emit(event, payload = {}) {
      if (closed) return;
      if (event === 'conversation:join') {
        subscribeTopic(payload.conversationId);
        return;
      }
      if (event === 'conversation:read') {
        emitLater(() => markConversationRead(payload.conversationId));
        return;
      }
      if (event === 'typing' || event === 'message:deleted' || event.startsWith('call:')) {
        if (!ready) {
          pending.push({ event, conversationId: payload.conversationId, payload });
          return;
        }
        return sendBroadcast(payload.conversationId, event, payload);
      }
    },
    disconnect() {
      closed = true;
      for (const timer of resubscribeTimers.values()) clearTimeout(timer);
      resubscribeTimers.clear();
      retryAttempts.clear();
      for (const channel of channels.values()) {
        try {
          client?.removeChannel(channel);
        } catch {
          // The socket may already be gone.
        }
      }
      channels.clear();
      channelReady.clear();
      if (dbChannel) {
        try {
          client?.removeChannel(dbChannel);
        } catch {
          // The socket may already be gone.
        }
        dbChannel = null;
      }
    },
  };
  return socket;
}
