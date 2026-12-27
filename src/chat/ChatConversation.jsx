import { Fragment, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowDown, Check, CheckCheck, LoaderCircle } from 'lucide-react';
import ChatAttachment from './ChatAttachment';
import ChatComposer from './ChatComposer';
import './conversation.css';

const dateFormat = new Intl.DateTimeFormat('sk-SK', { dateStyle: 'long' });
const clockFormat = new Intl.DateTimeFormat('sk-SK', { hour: '2-digit', minute: '2-digit' });

function dayLabel(date) {
  const today = new Date();
  if (date.toDateString() === today.toDateString()) return 'Dnes';
  today.setDate(today.getDate() - 1);
  return date.toDateString() === today.toDateString() ? 'Včera' : dateFormat.format(date);
}

function Message({ message, mine, read, grouped, active, loadFile }) {
  const status = read ? 'Prečítané' : 'Odoslané';
  const Receipt = read ? CheckCheck : Check;
  return (
    <div className={`zc-message${mine ? ' zc-message--mine' : ''}${grouped ? ' zc-message--grouped' : ''}`}>
      <div className={message.file?.type === 'audio' ? 'zc-bubble zc-bubble--voice' : 'zc-bubble'}>
        <span className="zc-sr">{mine ? 'Vy' : message.sender === 'admin' ? 'Zajkológia' : 'Návštevník'}</span>
        {message.file && <ChatAttachment message={message} loadFile={loadFile} active={active} />}
        {message.text && <p dir="auto">{message.text}</p>}
      </div>
      <div className="zc-stamp">
        <time dateTime={message.createdAt}>{clockFormat.format(new Date(message.createdAt))}</time>
        {mine && <span role="img" aria-label={status} title={status}><Receipt size={15} strokeWidth={2} aria-hidden="true" /></span>}
      </div>
    </div>
  );
}

function ConversationContent({
  role, thread, messages = [], loading, error, onRetry, onSend, loadFile, hasMore, onLoadMore,
  emptyState, disabled, onTyping, typing, active = true, onAtBottomChange,
}) {
  const container = useRef(null);
  const history = useRef(null);
  const stream = useRef(null);
  const anchor = useRef(null);
  const [awayAfter, setAwayAfter] = useState(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [olderError, setOlderError] = useState('');
  const firstId = messages[0]?.id;
  const lastId = messages.at(-1)?.id;
  const readId = role === 'admin' ? thread?.visitorReadId : thread?.adminReadId;
  const away = awayAfter !== null;

  useLayoutEffect(() => {
    onAtBottomChange?.(!away);
  }, [away, onAtBottomChange]);

  useEffect(() => {
    if (!active) container.current.querySelectorAll('audio').forEach(audio => {
      if (!audio.paused) audio.pause();
    });
  }, [active]);

  useLayoutEffect(() => {
    if (!active || !lastId) return;
    const scroller = history.current;
    const before = anchor.current;
    if (before && firstId !== before.id) {
      // Preserve the reader's place as older messages are prepended.
      if (before.node.isConnected) scroller.scrollTop += before.node.offsetTop - before.top;
      anchor.current = null;
    }
    if (away) return;
    const follow = () => { scroller.scrollTop = scroller.scrollHeight; };
    follow();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(follow);
    observer.observe(scroller);
    observer.observe(stream.current);
    return () => observer.disconnect();
  }, [firstId, lastId, away, active, typing]);

  async function loadOlder() {
    if (loadingMore) return;
    const node = stream.current.querySelector('.zc-message');
    if (node) anchor.current = { node, top: node.offsetTop, id: firstId };
    setLoadingMore(true);
    setOlderError('');
    try {
      await onLoadMore();
    } catch (issue) {
      setOlderError(issue.message || 'Staršie správy sa nepodarilo načítať.');
    } finally {
      setLoadingMore(false);
    }
  }

  function onScroll() {
    if (!active || !lastId) return;
    const { scrollHeight, scrollTop, clientHeight } = history.current;
    const atBottom = scrollHeight - scrollTop - clientHeight <= 48;
    setAwayAfter(previous => atBottom ? null : previous ?? lastId);
  }

  return (
    <div className="zc-conversation" ref={container} onPlay={event => {
      for (const audio of container.current.querySelectorAll('audio')) {
        if (audio !== event.target && !audio.paused) audio.pause();
      }
    }}>
      <div className="zc-timeline">
        <div className="zc-history" ref={history} tabIndex={0} aria-label="História správ" role="region" onScroll={onScroll}>
          <div className="zc-stream" ref={stream}>
            {hasMore && (
              <button type="button" className="zc-older" disabled={loadingMore} onClick={loadOlder}>
                {loadingMore && <LoaderCircle className="zc-spin" size={14} aria-hidden="true" />}
                Načítať staršie správy
              </button>
            )}
            {olderError && <p className="zc-alert" role="alert">{olderError}</p>}
            {messages.length === 0 && (loading
              ? <div className="zc-loading" role="status"><LoaderCircle className="zc-spin" size={18} aria-hidden="true" />Načítavam správy…</div>
              : emptyState)}
            <div role="log" aria-label="Správy" aria-live="polite" aria-relevant="additions">
              {messages.map((message, index) => {
                const previous = messages[index - 1];
                const currentDate = new Date(message.createdAt);
                const previousDate = previous && new Date(previous.createdAt);
                const newDay = !previousDate || previousDate.toDateString() !== currentDate.toDateString();
                const grouped = !newDay && previous.sender === message.sender && currentDate - previousDate < 300000;
                return (
                  <Fragment key={message.id}>
                    {newDay && <div className="zc-date">{dayLabel(currentDate)}</div>}
                    <Message message={message} mine={message.sender === role} read={message.id <= readId}
                      grouped={grouped} active={active} loadFile={loadFile} />
                  </Fragment>
                );
              })}
            </div>
            {typing && (
              <div className="zc-typing" role="status">
                <i aria-hidden="true" /><i aria-hidden="true" /><i aria-hidden="true" />
                {role === 'admin' ? 'Návštevník píše…' : 'Zajkológia píše…'}
              </div>
            )}
          </div>
        </div>
        {away && (
          <button type="button" className="zc-latest" onClick={() => setAwayAfter(null)}>
            <ArrowDown size={16} aria-hidden="true" /> {lastId !== awayAfter ? 'Nové správy' : 'Na koniec'}
          </button>
        )}
      </div>
      {error && (
        <div className="zc-alert" role="alert">
          <span>{error}</span>
          {onRetry && <button type="button" onClick={onRetry}>Skúsiť znova</button>}
        </div>
      )}
      {thread?.blocked && <div className="zc-alert" role="status">Do tejto konverzácie sa už nedá písať.</div>}
      <ChatComposer role={role} active={active} disabled={disabled || thread?.blocked} onTyping={onTyping}
        onSend={async draft => { await onSend(draft); setAwayAfter(null); }} />
    </div>
  );
}

export default function ChatConversation(props) {
  // A visitor starts with no thread id. Do not lose their first draft when the
  // server creates it. A switch between admin conversations resets all media.
  return <ConversationContent key={props.role === 'admin' ? props.thread?.id : 'visitor'} {...props} />;
}
