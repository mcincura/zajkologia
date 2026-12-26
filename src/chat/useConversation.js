import { useEffect, useState, useSyncExternalStore } from 'react';
import { chatRequest, listenToChat } from './chatApi';

function mergeMessages(existing, additions) {
  if (!additions.length) return existing;
  const unique = new Map(existing.map(message => [message.id, message]));
  for (const message of additions) unique.set(message.id, message);
  return [...unique.values()].sort((a, b) => a.id - b.id);
}

// One controller per visitor identity or selected admin thread. The sync cursor
// advances only on a server read so simultaneous incoming messages cannot be
// skipped if our own POST finishes before the corresponding refresh.
function createConversation({ role, token, threadId, initialThread = null, initialMessages = [] }) {
  const visitor = role === 'visitor';
  const base = visitor ? '/visitor' : '/admin/threads/' + encodeURIComponent(threadId);
  const subscribers = new Set();
  const api = (path, data, options) => chatRequest(base + path, { token, data, ...options });
  let state = {
    thread: initialThread,
    messages: initialMessages,
    loading: !initialMessages.length,
    hasMore: false,
    error: '',
    typing: false,
  };
  let actions = {};
  let live;
  let cursor;
  let typingTimer;
  let lastTyping = 0;
  let olderPending = false;
  let revision = 0;
  let notifiedId = initialMessages.at(-1)?.id || 0;
  let atBottom = true;

  function update(patch) {
    state = { ...state, ...patch };
    for (const listener of subscribers) listener();
    if (patch.thread || patch.messages) actions.onUpdate?.(state.thread, state.messages);
  }

  function start(active) {
    const controller = new AbortController();
    const { signal } = controller;
    let pending = false;
    let rerun = false;
    let failures = 0;
    let polling;
    let stopStream;
    let streaming = false;
    const viewing = () => active && !document.hidden;
    function clearExpired() {
      stopStream?.();
      stopStream = null;
      streaming = false;
      notifiedId = 0;
      cursor = undefined;
      update({ thread: null, messages: [], loading: false, error: '', hasMore: false, typing: false });
    }

    function startStream() {
      if (!viewing() || !state.thread || stopStream || signal.aborted) return;
      stopStream = listenToChat(base, token, (event) => {
        if (event.type === 'refresh') refresh();
        if (event.type === 'typing' && viewing()) {
          clearTimeout(typingTimer);
          update({ typing: true });
          typingTimer = setTimeout(() => update({ typing: false }), 4500);
        }
      }, connected => {
        streaming = connected;
        refresh(); // Also switch to short polling immediately if a stream goes away.
      });
    }

    async function refresh() {
      if (signal.aborted) return;
      clearTimeout(polling);
      if (pending) {
        rerun = true;
        return;
      }
      pending = true;
      const before = revision;
      try {
        // A minimized launcher should receive unread badges without marking
        // the visitor present in the conversation or downloading its history.
        if (visitor && !viewing() && state.thread) {
          const { thread } = await api('', undefined, { signal });
          if (signal.aborted || before !== revision) return;
          if (!thread) return clearExpired();
          failures = 0;
          update({ thread, loading: false, error: '' });
          if (thread.lastMessage?.sender === 'admin' && thread.lastMessage.id > notifiedId) {
            notifiedId = thread.lastMessage.id;
            if (thread.unreadCount) actions.onIncoming?.(thread.lastMessage);
          }
          return;
        }
        const first = cursor === undefined;
        const result = await api('/messages' + (first ? '' : '?after=' + cursor), undefined, { signal });
        if (signal.aborted) return;
        failures = 0;
        if (before !== revision) {
          rerun = true;
          return;
        }
        const { thread, messages = [], hasMore } = result;
        if (!thread) {
          // A new visitor can open and close chat without creating an empty conversation.
          clearExpired();
          return;
        }
        const incoming = messages.findLast(message => message.sender !== role && message.id > notifiedId);
        cursor = messages.at(-1)?.id ?? cursor ?? 0;
        const merged = first ? messages : mergeMessages(state.messages, messages);
        update({
          thread, messages: merged, loading: false, error: '',
          ...(first ? { hasMore: Boolean(hasMore) } : {}),
          ...(incoming ? { typing: false } : {}),
        });
        if (incoming) {
          if (!first || notifiedId) actions.onIncoming?.(incoming);
          notifiedId = incoming.id;
        }
        startStream();
        if (!first && hasMore && messages.length) rerun = true;
        if (viewing() && atBottom && thread.unreadCount && cursor && !rerun) {
          const receipt = await api('/read', { messageId: cursor }, { signal });
          if (!signal.aborted && before === revision) update({ thread: receipt.thread });
        }
      } catch (error) {
        if (!signal.aborted) {
          if (visitor && error.code === 'thread_not_found' && before === revision) return clearExpired();
          failures++;
          update({ loading: false, error: error.message });
        }
      } finally {
        pending = false;
        if (!signal.aborted) {
          const interval = failures ? Math.min(3000 * 2 ** failures, 60000)
            : document.hidden ? 60000 : !active ? 12000 : streaming ? 30000 : 3000;
          if (rerun || failures || state.thread) polling = setTimeout(refresh, rerun ? 30 : interval);
          rerun = false;
        }
      }
    }

    function visibility() {
      if (document.hidden) {
        stopStream?.();
        stopStream = null;
        streaming = false;
      } else {
        refresh();
      }
    }

    live = { refresh, active };
    document.addEventListener('visibilitychange', visibility);
    window.addEventListener('online', refresh);
    refresh();
    return () => {
      controller.abort();
      stopStream?.();
      clearTimeout(typingTimer);
      clearTimeout(polling);
      live = null;
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('online', refresh);
    };
  }

  async function onSend({ text = '', file, clientId }) {
    if (!live || (visitor && !token)) throw new Error('Najprv otvorte konverzáciu.');
    if (visitor && !state.thread) {
      const { thread } = await api('', {});
      update({ thread });
    }
    let body = { text, clientId };
    if (file) {
      body = new FormData();
      body.append('clientId', clientId);
      body.append('text', text);
      body.append('file', file, file.name || 'sprava');
    }
    const { message, thread } = await api('/messages', body);
    revision++;
    update({ thread, messages: mergeMessages(state.messages, [message]), error: '', loading: false });
    live?.refresh();
  }

  async function onLoadMore() {
    if (!state.hasMore || olderPending || !state.messages.length) return;
    olderPending = true;
    try {
      const { messages, hasMore } = await api('/messages?before=' + state.messages[0].id);
      update({ messages: mergeMessages(state.messages, messages), hasMore, error: '' });
    } finally {
      olderPending = false;
    }
  }

  function onTyping() {
    if (!state.thread || !live?.active || Date.now() - lastTyping < 2200) return;
    lastTyping = Date.now();
    api('/typing', {}).catch(() => {});
  }

  return {
    subscribe(callback) {
      subscribers.add(callback);
      return () => subscribers.delete(callback);
    },
    snapshot: () => state,
    setActions: (callbacks) => { actions = callbacks; },
    start,
    api: {
      onSend, onLoadMore, onTyping,
      onAtBottomChange(value) {
        if (value && !atBottom && state.thread?.unreadCount) live?.refresh();
        atBottom = value;
      },
      onRetry: () => live?.refresh(),
      loadFile: (message) => api('/messages/' + message.id + '/file', undefined, { blob: true }),
    },
  };
}

export function useConversation(options) {
  const { active, enabled, token, role, onUpdate, onIncoming } = options;
  const [conversation] = useState(() => createConversation(options));
  const state = useSyncExternalStore(conversation.subscribe, conversation.snapshot);
  const valid = role === 'admin' || Boolean(token);
  useEffect(() => {
    conversation.setActions({ onUpdate, onIncoming });
    return () => conversation.setActions({});
  }, [conversation, onUpdate, onIncoming]);
  useEffect(() => {
    if (enabled && valid) return conversation.start(active);
  }, [conversation, enabled, valid, active]);
  return { ...state, ...conversation.api, disabled: !valid || !enabled || Boolean(state.thread?.blocked) };
}
