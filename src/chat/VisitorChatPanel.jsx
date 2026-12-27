import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowLeft, Bell, BellOff, ChevronDown, Ellipsis, LockKeyhole, Trash2 } from 'lucide-react';
import ChatConversation from './ChatConversation';
import { useConversation } from './useConversation';
import { createVisitorSession, readVisitorSession, resetVisitorSession, saveVisitorHistory } from './visitorHistory';
import './visitorChatPanel.css';

function useChatDialog(open) {
  const dialog = useRef(null);
  useLayoutEffect(() => {
    if (!open) return;
    const element = dialog.current;
    const compact = window.matchMedia?.('(max-width: 560px), (max-height: 430px)');
    const viewport = window.visualViewport;
    let pageTop;
    function restorePage() {
      // iOS may scroll the shop to reveal the textarea even with overflow locked.
      if (pageTop !== undefined && window.scrollY !== pageTop) {
        window.scrollTo({ top: pageTop, behavior: 'instant' });
      }
      pageTop = undefined;
    }
    function fitKeyboard() {
      if (!viewport || viewport.scale !== 1) return;
      element.style.setProperty('--chat-height', `${viewport.height}px`);
      element.style.setProperty('--chat-top', `${viewport.offsetTop}px`);
    }
    function show() {
      if (element.open) element.close?.();
      if (compact?.matches) pageTop = window.scrollY;
      else restorePage();
      if (compact?.matches && element.showModal) element.showModal();
      else if (element.show) element.show();
      else element.setAttribute('open', '');
      fitKeyboard();
    }
    show();
    compact?.addEventListener('change', show);
    viewport?.addEventListener('resize', fitKeyboard);
    viewport?.addEventListener('scroll', fitKeyboard);
    return () => {
      compact?.removeEventListener('change', show);
      viewport?.removeEventListener('resize', fitKeyboard);
      viewport?.removeEventListener('scroll', fitKeyboard);
      if (element.close) element.close();
      else element.removeAttribute('open');
      restorePage();
    };
  }, [open]);
  return dialog;
}

// A short, opt-in notification tone. The audio context is created by a user
// gesture and lives only for this tab's current conversation.
function useReplySound() {
  const context = useRef(null);
  const [enabled, setEnabled] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => () => { context.current?.close(); }, []);

  const ping = useCallback(() => {
    const audio = context.current;
    if (!audio || audio.state !== 'running') return;
    const tone = audio.createOscillator();
    const volume = audio.createGain();
    const now = audio.currentTime;
    tone.frequency.value = 720;
    volume.gain.setValueAtTime(0, now);
    volume.gain.linearRampToValueAtTime(0.06, now + 0.012);
    volume.gain.exponentialRampToValueAtTime(0.0001, now + 0.3);
    tone.connect(volume).connect(audio.destination);
    tone.start(now);
    tone.stop(now + 0.31);
  }, []);

  async function toggle() {
    if (context.current) {
      context.current.close();
      context.current = null;
      setEnabled(false);
      return;
    }
    try {
      const Context = window.AudioContext || window.webkitAudioContext;
      const audio = new Context();
      context.current = audio;
      await audio.resume();
      if (audio !== context.current) return;
      setEnabled(true);
      setFailed(false);
      ping();
    } catch {
      context.current?.close();
      context.current = null;
      setFailed(true);
    }
  }

  return { enabled, failed, toggle, ping };
}

function ChatWelcome({ temporary }) {
  return (
    <div className="zc-visitor__welcome">
      <h3>Sme tu pre teba!</h3>
      <p>Máš otázku ohľadom svojho králika, potrebuješ poradiť alebo máš otázku ohľadom objednávky? Neváhaj nám napísať.</p>
      <small>
        <LockKeyhole aria-hidden="true" size={15} />
        {temporary
          ? 'Správy sa ukladajú na serveri Zajkológie.'
          : 'Správy sa ukladajú v tomto prehliadači aj na serveri Zajkológie.'}
      </small>
    </div>
  );
}

export default function VisitorChatPanel({
  session, open, onMinimize, onUnread, onReset, onStarted, onStale,
}) {
  const dialog = useChatDialog(open);
  const sound = useReplySound();
  const [page, setPage] = useState('chat');
  const [known, setKnown] = useState(Boolean(session.thread));
  const [saveError, setSaveError] = useState(false);
  const [resetError, setResetError] = useState(false);
  const [resetting, setResetting] = useState(false);
  const title = useRef(null);
  const mounted = useRef(false);
  const { token, temporary } = session;
  const active = open && page === 'chat';

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  useLayoutEffect(() => {
    if (open) title.current.focus({ preventScroll: true });
  }, [open, page]);

  const cache = useCallback(async (thread, messages) => {
    onUnread(thread?.unreadCount ?? 0);
    setKnown(Boolean(thread));
    if (temporary || (!known && !thread)) return;
    try {
      const saved = await saveVisitorHistory(token, thread, messages);
      if (!mounted.current) return;
      if (saved?.token !== token) return onStale();
      if (!known && saved?.token === token && thread) onStarted();
      setSaveError(false);
    } catch {
      setSaveError(true);
    }
  }, [known, onStarted, onStale, onUnread, temporary, token]);

  const conversation = useConversation({
    role: 'visitor',
    token,
    active,
    enabled: open || known,
    initialMessages: session.messages,
    initialThread: session.thread,
    onUpdate: cache,
    onIncoming: sound.ping,
  });

  async function send(draft) {
    if (!temporary) {
      const current = await readVisitorSession().catch(() => undefined);
      if (!mounted.current) return;
      if (current !== undefined && current?.token !== token) {
        onStale();
        throw new Error('Konverzácia bola vymazaná v inej karte.');
      }
    }
    return conversation.onSend(draft);
  }

  async function reset() {
    setResetting(true);
    setResetError(false);
    try {
      const next = temporary
        ? { ...createVisitorSession(), temporary: true }
        : await resetVisitorSession(token);
      onReset(next);
    } catch {
      setResetting(false);
      setResetError(true);
    }
  }

  function goTo(nextPage) {
    setPage(nextPage);
    setResetError(false);
  }

  function minimize() {
    setPage('chat');
    setResetError(false);
    onMinimize();
  }

  function back(event) {
    if (event.defaultPrevented) return;
    event.preventDefault();
    if (page === 'chat') minimize();
    else goTo(page === 'confirm' ? 'settings' : 'chat');
  }

  return (
    <dialog
      className="zc-visitor"
      ref={dialog}
      aria-labelledby="zc-visitor-title"
      onKeyDown={(event) => {
        if (event.key === 'Escape' && !event.nativeEvent.isComposing) back(event);
      }}
      onCancel={back}
    >
      <header className="zc-visitor__header">
        {page === 'chat' ? (
          <img className="zc-visitor__avatar" src="/icon-192.png" width="42" height="42" alt="" />
        ) : (
          <button type="button" onClick={back} aria-label="Späť">
            <ArrowLeft size={21} aria-hidden="true" />
          </button>
        )}
        <h2 id="zc-visitor-title" ref={title} tabIndex={-1}>
          {page === 'chat' ? 'Zajkológia' : page === 'settings' ? 'Nastavenia chatu' : 'Vymazať históriu?'}
        </h2>
        {page === 'chat' && (
          <button type="button" onClick={() => goTo('settings')} title="Nastavenia chatu" aria-label="Nastavenia chatu">
            <Ellipsis size={22} aria-hidden="true" />
          </button>
        )}
        <button type="button" onClick={minimize} title="Minimalizovať chat" aria-label="Minimalizovať chat">
          <ChevronDown size={23} aria-hidden="true" />
        </button>
      </header>

      {page === 'settings' && (
        <div className="zc-visitor__settings">
          <button type="button" className="zc-visitor__sound" onClick={sound.toggle} aria-pressed={sound.enabled}>
            {sound.enabled ? <Bell size={20} aria-hidden="true" /> : <BellOff size={20} aria-hidden="true" />}
            Zvuk odpovedí v tejto karte
            <span aria-hidden="true" />
          </button>
          {sound.failed && <p role="alert">Prehliadač nepovolil zvuk.</p>}
          <h3>Kto vidí správy?</h3>
          <p>
            Správy aj prílohy dostane tím Zajkológie.
            {!temporary && ' K histórii má prístup každý, kto používa tento prehliadač.'}
          </p>
          <p>Keď vymažeš údaje prehliadača, stratíš prístup k správam aj k ďalším odpovediam.</p>
          <button type="button" className="zc-visitor__erase" onClick={() => goTo('confirm')}>
            <Trash2 size={18} aria-hidden="true" />
            Vymazať históriu v prehliadači
          </button>
        </div>
      )}
      {page === 'confirm' && (
        <div className="zc-visitor__settings">
          <p>V tomto prehliadači sa začne nový chat. K doterajším správam ani ďalším odpovediam na ne sa už nevrátiš.</p>
          <p>Kópia správ a príloh zostane na serveri Zajkológie.</p>
          {resetError && <p role="alert">Históriu sa nepodarilo vymazať. Skús to znova.</p>}
          <button type="button" className="zc-visitor__confirm" disabled={resetting} onClick={reset}>
            {resetting ? 'Vymazávam…' : 'Vymazať a začať nový chat'}
          </button>
          <button type="button" className="zc-visitor__cancel" onClick={() => goTo('chat')}>Zrušiť</button>
        </div>
      )}
      <div className="zc-visitor__body" hidden={!active}>
        {(temporary || saveError) && (
          <p className="zc-visitor__warning" role="status">
            Históriu sa nepodarilo uložiť. Po odchode zo stránky môžeš stratiť prístup k chatu.
          </p>
        )}
        <ChatConversation
          {...conversation}
          onSend={send}
          role="visitor"
          active={active}
          emptyState={<ChatWelcome temporary={temporary} />}
        />
      </div>
    </dialog>
  );
}
