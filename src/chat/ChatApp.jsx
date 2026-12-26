import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowRight, Eye, EyeOff, LogOut, Volume2, VolumeX } from 'lucide-react';
import { chatSessionExpired } from './chatApi';
import { chatAppSession, loginChatApp, logoutChatApp, isStandalone } from './chatAppSession';
import { useChatInbox } from './useChatInbox';
import ChatInbox from './ChatInbox';
import ChatInstall from './ChatInstall';
import './chatApp.css';

function notificationThread(value) {
  if (!['string', 'number'].includes(typeof value) || !/^[1-9]\d*$/.test(value)) return null;
  const id = Number(value);
  return Number.isSafeInteger(id) ? { id, pending: true } : null;
}

function clearThreadLink() {
  const url = new URL(location.href);
  if (!url.searchParams.has('thread')) return;
  url.searchParams.delete('thread');
  history.replaceState(history.state, '', url);
}

async function updateBadge(count) {
  try {
    if (count > 0) await navigator.setAppBadge?.(count);
    else await navigator.clearAppBadge?.();
  } catch { /* iOS may deny badges until notifications are enabled. */ }
}

function useAppViewport(shell) {
  useLayoutEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    // The iOS keyboard shrinks and pans the visual viewport, even with 100dvh.
    function fit() {
      if (viewport.scale !== 1) return;
      shell.current.style.setProperty('--app-top', viewport.offsetTop + 'px');
      shell.current.style.setProperty('--app-height', viewport.height + 'px');
    }
    fit();
    viewport.addEventListener('resize', fit);
    viewport.addEventListener('scroll', fit);
    return () => {
      viewport.removeEventListener('resize', fit);
      viewport.removeEventListener('scroll', fit);
    };
  }, [shell]);
}

function Brand() {
  return <div className="zapp-brand"><span aria-hidden="true" />Zajkológia</div>;
}

function Login({ onLogin, notice }) {
  const [busy, setBusy] = useState(false);
  const [visible, setVisible] = useState(false);
  const [error, setError] = useState(notice);

  async function submit(event) {
    event.preventDefault();
    if (busy) return;
    const fields = new FormData(event.currentTarget);
    setBusy(true);
    setError('');
    try {
      const session = await loginChatApp(fields.get('username').trim(), fields.get('password'));
      if (session.isAuthenticated) onLogin();
      else setError('Skontrolujte prihlasovacie meno a heslo.');
    } catch (issue) {
      setError(issue.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="zapp-entry">
      <div className="zapp-card">
        <Brand />
        <h1>Správy</h1>
        <form onSubmit={submit} method="post">
          <label htmlFor="chat-username">Prihlasovacie meno</label>
          <input id="chat-username" name="username" type="text" defaultValue="admin" required
            autoComplete="username" autoCapitalize="none" spellCheck={false} enterKeyHint="next" />
          <label htmlFor="chat-password">Heslo</label>
          <div className="zapp-password">
            <input id="chat-password" name="password" type={visible ? 'text' : 'password'}
              autoComplete="current-password" enterKeyHint="go" required />
            <button type="button" className="zi-action" aria-label={visible ? 'Skryť heslo' : 'Zobraziť heslo'}
              onClick={() => setVisible(value => !value)}>
              {visible ? <EyeOff size={20} /> : <Eye size={20} />}
            </button>
          </div>
          {error && <p role="alert">{error}</p>}
          <button type="submit" className="zapp-primary" disabled={busy}>
            {busy ? 'Prihlasujem…' : <>Prihlásiť sa <ArrowRight size={18} aria-hidden="true" /></>}
          </button>
        </form>
        <ChatInstall installed={isStandalone} authenticated={false} />
      </div>
    </div>
  );
}

function AppInbox({ selection, onSelect, onLogout }) {
  const inbox = useChatInbox(true, true);
  const { notify, sound, toggleSound } = inbox;
  const notifyAndBadge = useCallback(count => {
    notify(count);
    if (!document.hidden) updateBadge(count);
  }, [notify]);
  const soundLabel = sound ? 'Vypnúť zvuk v aplikácii' : 'Zapnúť zvuk v aplikácii';
  return (
    <ChatInbox inbox={{ ...inbox, notify: notifyAndBadge }} selection={selection} onSelect={onSelect}>
      <header className="zapp-header">
        <Brand />
        <button type="button" title={soundLabel} aria-label={soundLabel} aria-pressed={sound}
          className="zi-action" onClick={toggleSound}>
          {sound ? <Volume2 size={20} /> : <VolumeX size={20} />}
        </button>
        <button type="button" title="Odhlásiť sa" aria-label="Odhlásiť sa" className="zi-action" onClick={onLogout}>
          <LogOut size={20} />
        </button>
      </header>
      <div className="zi-head">
        <h1>Správy</h1>
        <ChatInstall installed={isStandalone} authenticated />
      </div>
    </ChatInbox>
  );
}

export default function ChatApp() {
  const [status, setStatus] = useState('checking');
  const [notice, setNotice] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [selection, setSelection] = useState(() => notificationThread(new URLSearchParams(location.search).get('thread')));
  const channel = useRef(null);
  const shell = useRef(null);
  useAppViewport(shell);

  const select = useCallback(thread => {
    clearThreadLink();
    setSelection(thread);
  }, []);

  useEffect(() => {
    let checking = true;
    const expire = () => {
      checking = false;
      setSelection(current => current?.pending ? current : null);
      setStatus('login');
      setNotice('Prihlásenie vypršalo. Prihláste sa znova.');
      updateBadge(0);
    };
    const open = event => {
      if (event.data?.type !== 'open-chat') return;
      const target = notificationThread(event.data.threadId);
      if (target) setSelection(current => current?.id === target.id ? current : target);
      event.ports?.[0]?.postMessage('received');
    };
    window.addEventListener(chatSessionExpired, expire);
    navigator.serviceWorker?.addEventListener('message', open);
    try {
      if (typeof BroadcastChannel === 'function') {
        channel.current = new BroadcastChannel('zajkologia-chat-app');
        channel.current.onmessage = event => {
          if (event.data === 'logout') expire();
        };
      }
    } catch { /* A rejected API request also expires the session. */ }

    chatAppSession().then(session => {
      if (checking) setStatus(session.isAuthenticated ? 'ready' : 'login');
    }).catch(error => {
      if (!checking) return;
      setNotice(error.message);
      setStatus('offline');
    });
    return () => {
      checking = false;
      window.removeEventListener(chatSessionExpired, expire);
      navigator.serviceWorker?.removeEventListener('message', open);
      channel.current?.close();
      channel.current = null;
    };
  }, [attempt]);

  async function logout() {
    setStatus('signing-out');
    setNotice('');
    select(null);
    try {
      await logoutChatApp();
    } catch (error) {
      setNotice(error.message);
    } finally {
      channel.current?.postMessage('logout');
      setStatus('login');
    }
  }

  return (
    <main className="zapp" ref={shell} aria-label="Správy Zajkológia">
      {status === 'ready' && <AppInbox selection={selection} onSelect={select} onLogout={logout} />}
      {status === 'login' && <Login notice={notice} onLogin={() => setStatus('ready')} />}
      {status === 'offline' && (
        <div className="zapp-entry">
          <div className="zapp-card">
            <Brand />
            <p role="alert">{notice}</p>
            <button type="button" className="zapp-primary" onClick={() => {
              setStatus('checking');
              setNotice('');
              setAttempt(value => value + 1);
            }}>Skúsiť znova</button>
          </div>
        </div>
      )}
      {(status === 'checking' || status === 'signing-out') && (
        <p className="zi-hint" role="status">{status === 'checking' ? 'Načítavam správy…' : 'Odhlasujem…'}</p>
      )}
    </main>
  );
}
