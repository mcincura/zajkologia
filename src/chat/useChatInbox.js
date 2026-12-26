import { useCallback, useEffect, useRef, useState } from 'react';
import { chatRequest, listenToChat } from './chatApi';

function ring(context) {
  if (!context || context.state !== 'running') return;
  const tone = context.createOscillator();
  const volume = context.createGain();
  const now = context.currentTime;
  tone.frequency.value = 680;
  volume.gain.setValueAtTime(0.001, now);
  volume.gain.exponentialRampToValueAtTime(0.065, now + 0.012);
  volume.gain.exponentialRampToValueAtTime(0.001, now + 0.32);
  tone.connect(volume).connect(context.destination);
  tone.start(now);
  tone.stop(now + 0.33);
}

// Outside the chat section we only request the count, never private messages.
export function useChatInbox(enabled, viewingInbox) {
  const [unreadCount, setUnread] = useState(0);
  const [version, setVersion] = useState(0);
  const [sound, setSound] = useState(false);
  const context = useRef(null);
  const lastUnread = useRef(null);
  const notify = useCallback((count) => {
    if (lastUnread.current !== null && count > lastUnread.current) ring(context.current);
    lastUnread.current = count;
    setUnread(count);
  }, []);

  useEffect(() => {
    if (!enabled) return;
    let active = true;
    let connected = false;
    let timer;
    let inflight;
    let scheduled;
    const refresh = async () => {
      clearTimeout(timer);
      if (viewingInbox) {
        setVersion(value => value + 1);
      } else {
        inflight?.abort();
        inflight = new AbortController();
        try {
          const data = await chatRequest('/admin/unread', { signal: inflight.signal });
          if (active) notify(data.unreadCount);
        } catch { /* A chat outage must not interrupt store operations. */ }
      }
      if (active) timer = setTimeout(refresh, document.hidden ? 60000 : connected ? 30000 : viewingInbox ? 4000 : 15000);
    };
    const requestRefresh = () => {
      clearTimeout(scheduled);
      scheduled = setTimeout(refresh, 90);
    };
    const stop = listenToChat('/admin', null, (event) => {
      if (event.type === 'refresh') requestRefresh();
    }, (streaming) => {
      connected = streaming;
      requestRefresh();
    });
    requestRefresh();
    document.addEventListener('visibilitychange', requestRefresh);
    return () => {
      active = false;
      stop();
      inflight?.abort();
      clearTimeout(timer);
      clearTimeout(scheduled);
      document.removeEventListener('visibilitychange', requestRefresh);
    };
  }, [enabled, viewingInbox, notify]);

  useEffect(() => () => {
    context.current?.close();
    context.current = null;
    lastUnread.current = null;
  }, [enabled]);

  const toggleSound = async () => {
    if (context.current) {
      context.current.close();
      context.current = null;
      setSound(false);
      return;
    }
    const Audio = window.AudioContext || window.webkitAudioContext;
    try {
      context.current = new Audio();
      await context.current.resume();
      ring(context.current);
      setSound(true);
    } catch {
      context.current?.close();
      context.current = null;
      setSound(false);
    }
  };

  return { version, unreadCount, notify, toggleSound, sound };
}
