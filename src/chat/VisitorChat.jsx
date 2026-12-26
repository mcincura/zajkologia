import { Component, lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { LoaderCircle, MessageCircleMore } from 'lucide-react';
import { createVisitorSession, readVisitorSession, startVisitorSession } from './visitorHistory';
import './visitorChat.css';

const VisitorChatPanel = lazy(() => import('./VisitorChatPanel'));

// A stale or offline lazy chunk must never take down the shop.
class ChatBoundary extends Component {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (!this.state.failed) return this.props.children;
    if (!this.props.open) return null;
    return (
      <div className="zc-launcher-error" role="alert">
        Chat sa nepodarilo načítať. Obnov stránku alebo nám napíš na{' '}
        <a href="mailto:kontakt@zajkologia.com">kontakt@zajkologia.com</a>.
        <button type="button" onClick={this.props.onMinimize}>Zavrieť</button>
      </div>
    );
  }
}

export default function VisitorChat() {
  const [session, setSession] = useState(null);
  const [open, setOpen] = useState(false);
  const [unread, setUnread] = useState(0);
  const [failed, setFailed] = useState(false);
  const launcher = useRef(null);
  const channel = useRef(null);
  const revision = useRef(0);

  const refresh = useCallback(async (start = false) => {
    const request = ++revision.current;
    try {
      const saved = start ? await startVisitorSession() : await readVisitorSession();
      if (request !== revision.current) return;
      if (saved?.thread || start) {
        setSession(saved);
        setUnread(saved.thread?.unreadCount ?? 0);
      } else {
        setSession(null);
        setUnread(0);
        setOpen(false);
      }
    } catch {
      if (!start || request !== revision.current) return;
      // Private browsing or a full disk may prevent IndexedDB writes.
      try {
        setSession({ ...createVisitorSession(), temporary: true });
      } catch {
        setFailed(true);
        setOpen(false);
      }
    }
  }, []);

  useEffect(() => {
    refresh();
    try {
      if (typeof BroadcastChannel === 'function') {
        channel.current = new BroadcastChannel('zajkologia-chat-history');
        channel.current.onmessage = () => refresh();
      }
    } catch {
      // Some private browsing modes restrict cross-tab communication.
    }
    return () => {
      revision.current += 1;
      channel.current?.close();
      channel.current = null;
    };
  }, [refresh]);

  const broadcast = useCallback(() => channel.current?.postMessage('refresh'), []);
  const stale = useCallback(() => {
    setOpen(false);
    setSession(null);
    setUnread(0);
    refresh();
  }, [refresh]);

  useEffect(() => {
    if (!session || session.temporary) return;
    let active = true;
    async function reconcile() {
      if (document.hidden) return;
      try {
        const saved = await readVisitorSession();
        if (active && saved?.token !== session.token) stale();
      } catch {
        // A temporary storage outage is handled by the history warning.
      }
    }
    window.addEventListener('pageshow', reconcile);
    document.addEventListener('visibilitychange', reconcile);
    return () => {
      active = false;
      window.removeEventListener('pageshow', reconcile);
      document.removeEventListener('visibilitychange', reconcile);
    };
  }, [session, stale]);

  function reset(nextSession) {
    revision.current += 1;
    setSession(nextSession);
    setUnread(nextSession.thread?.unreadCount ?? 0);
    if (!nextSession.temporary) broadcast();
  }

  function expand() {
    setFailed(false);
    setOpen(true);
    if (!session) refresh(true);
  }

  function minimize() {
    setOpen(false);
    requestAnimationFrame(() => launcher.current?.focus({ preventScroll: true }));
  }

  const button = (busy) => (
    <button
      ref={launcher}
      type="button"
      className="zc-launcher"
      aria-label={busy ? 'Načítavam chat' : `Otvoriť chat so Zajkológiou${unread ? `, neprečítané správy ${unread}` : ''}`}
      aria-haspopup="dialog"
      aria-expanded={open}
      aria-busy={busy}
      disabled={busy}
      onClick={expand}
    >
      {busy ? <LoaderCircle aria-hidden="true" size={25} /> : <MessageCircleMore aria-hidden="true" size={25} />}
      <span>Napíš nám</span>
      {unread > 0 && <strong aria-hidden="true">{unread > 99 ? '99+' : unread}</strong>}
    </button>
  );

  return (
    <>
      {!open && button(false)}
      {open && !session && button(true)}
      {failed && <p className="zc-launcher-error" role="alert">Chat sa nepodarilo otvoriť. Skús to znova.</p>}
      {session && (
        <ChatBoundary open={open} onMinimize={minimize}>
          <Suspense fallback={open ? button(true) : null}>
            <VisitorChatPanel
              key={session.token}
              session={session}
              open={open}
              onMinimize={minimize}
              onUnread={setUnread}
              onReset={reset}
              onStarted={broadcast}
              onStale={stale}
            />
          </Suspense>
        </ChatBoundary>
      )}
    </>
  );
}
