import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Archive, ArchiveRestore, ArrowLeft, Ban, Bell, BellOff, Check, CircleCheckBig,
  Image, Inbox, MessageCircleMore, Mic, RefreshCw, Search, X,
} from 'lucide-react';
import { chatRequest } from './chatApi';
import { useConversation } from './useConversation';
import ChatConversation from './ChatConversation';
import './inbox.css';

function formatTime(value) {
  if (!value) return '';
  const date = new Date(value);
  return new Intl.DateTimeFormat('sk-SK', date.toDateString() === new Date().toDateString()
    ? { hour: '2-digit', minute: '2-digit' } : { day: 'numeric', month: 'numeric' }).format(date);
}

const visitorName = (id) => 'Návštevník #' + id;
function isRecent(timestamp) {
  return Date.now() - Date.parse(timestamp) < 60000;
}

function Avatar({ thread }) {
  const recent = isRecent(thread.visitorLastSeenAt);
  return (
    <span className={`zi-avatar zi-tone-${Number(thread.id) % 4}`} aria-hidden="true">
      {String(thread.id).slice(-2).padStart(2, '0')}
      {recent && !thread.blocked && <i />}
    </span>
  );
}

function Preview({ message }) {
  if (!message) return null;
  const kind = message.file?.type;
  return (
    <span className="zi-preview">
      {message.sender === 'admin' && <Check size={14} aria-label="Odoslané" />}
      {kind === 'audio' ? <Mic size={14} /> : kind && <Image size={14} />}
      <span>{message.text || ({ audio: 'Hlasová správa', gif: 'GIF', image: 'Obrázok' })[kind]}</span>
    </span>
  );
}

function ThreadRow({ thread, selected, onSelect }) {
  return (
    <button type="button" className="zi-row" aria-pressed={selected} onClick={onSelect}>
      <Avatar thread={thread} />
      <span className="zi-summary">
        <span className="zi-line">
          <strong>{visitorName(thread.id)}</strong>
          <time dateTime={thread.updatedAt}>{formatTime(thread.lastMessage?.createdAt || thread.updatedAt)}</time>
        </span>
        <span className="zi-line">
          <Preview message={thread.lastMessage} />
          {thread.blocked && <Ban size={15} aria-label="Blokovaný" />}
          {!!thread.unreadCount && <span className="zi-count">{thread.unreadCount}</span>}
        </span>
      </span>
    </button>
  );
}

function Detail({ initial, close, refresh, setThread }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const active = useRef(false);
  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);
  const conversation = useConversation({
    role: 'admin', active: true, enabled: true, threadId: initial.id,
    initialThread: initial.pending ? null : initial, onUpdate: setThread,
  });
  const thread = conversation.thread;
  // Notifications can point outside the current folder or the loaded pages.
  // Let the conversation fetch its own history before enabling any actions.
  if (!thread) return (
    <div className="zi-detail">
      <header className="zi-top">
        <button type="button" className="zi-action" aria-label="Späť na konverzácie" onClick={close}>
          <ArrowLeft size={20} />
        </button>
        <div className="zi-person"><h3>Konverzácia</h3></div>
      </header>
      {conversation.loading ? <p className="zi-hint" role="status">Načítavam konverzáciu…</p> : (
        <div className="zi-error" role="alert">
          {conversation.error || 'Konverzácia už nie je dostupná.'}
          <button type="button" className="zi-action" aria-label="Skúsiť znova" onClick={conversation.onRetry}>
            <RefreshCw size={17} />
          </button>
        </div>
      )}
    </div>
  );
  const seen = thread.visitorLastSeenAt;
  const online = isRecent(seen);
  const archiveLabel = thread.archived ? 'Vrátiť do schránky' : 'Archivovať';
  const blockLabel = thread.blocked ? 'Odblokovať' : 'Blokovať';
  const update = async (data) => {
    setBusy(true);
    setError('');
    try {
      const result = await chatRequest('/admin/threads/' + thread.id + '/state', { data });
      // A notification or a row click may have opened a different thread meanwhile.
      if (!active.current) return;
      setThread(result.thread);
      if (data.archived !== undefined) close();
      else conversation.onRetry();
      refresh();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="zi-detail">
      <header className="zi-top">
        <button className="zi-action zi-back" type="button" aria-label="Späť na konverzácie" onClick={close}>
          <ArrowLeft size={20} />
        </button>
        <Avatar thread={thread} />
        <div className="zi-person">
          <h3>{visitorName(thread.id)}</h3>
          <span>{thread.blocked ? 'Blokovaný' : online ? 'Online' : seen ? 'Naposledy online ' + formatTime(seen) : 'Offline'}</span>
        </div>
        <button className="zi-action" type="button" disabled={busy} title={archiveLabel} aria-label={archiveLabel}
          onClick={() => update({ archived: !thread.archived })}>
          {thread.archived ? <ArchiveRestore size={19} /> : <Archive size={19} />}
        </button>
        <button className={'zi-action' + (thread.blocked ? ' zi-active' : '')} type="button" disabled={busy}
          title={blockLabel} aria-label={blockLabel} onClick={() => update({ blocked: !thread.blocked })}>
          {thread.blocked ? <CircleCheckBig size={19} /> : <Ban size={19} />}
        </button>
      </header>
      {error && <div className="zi-error" role="alert">{error}</div>}
      <ChatConversation {...conversation} role="admin" />
    </div>
  );
}

function ThreadList({ inbox, archived, query, selectedId, onSelect, revision }) {
  const [threads, setThreads] = useState(null);
  const [more, setMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const next = useRef(null);
  const { version, notify } = inbox;

  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams({ archived: archived ? '1' : '0', q: query });
    async function load(before) {
      if (before) setLoadingMore(true);
      try {
        const path = '/admin/threads?' + params + (before ? '&before=' + before : '');
        const result = await chatRequest(path, { signal: controller.signal });
        if (controller.signal.aborted) return;
        notify(result.unreadCount);
        setError('');
        setThreads(previous => {
          // Keep loaded pages during live updates. Drop rows removed from the first page.
          if (!previous || (!before && !result.hasMore)) return result.threads;
          const cutoff = result.threads.at(-1)?.lastMessage?.id;
          const freshIds = new Set(result.threads.map(item => item.id));
          const keep = before ? previous : previous.filter(item => item.lastMessage.id < cutoff && !freshIds.has(item.id));
          const combined = before ? [...keep, ...result.threads] : [...result.threads, ...keep];
          return Array.from(new Map(combined.map(item => [item.id, item])).values());
        });
        setMore(Boolean(result.hasMore));
      } catch (e) {
        if (!controller.signal.aborted) setError(e.message);
      } finally {
        if (!controller.signal.aborted) setLoadingMore(false);
      }
    }
    next.current = load;
    load();
    return () => controller.abort();
  }, [archived, query, version, revision, retry, notify]);

  return (
    <div className="zi-threads">
      {error && <div className="zi-error" role="alert">{error}
        <button className="zi-action" type="button" aria-label="Skúsiť znova" onClick={() => setRetry(i => i + 1)}>
          <RefreshCw size={17} />
        </button>
      </div>}
      {!threads && !error && <p className="zi-hint" role="status">Načítavam správy…</p>}
      {threads?.length === 0 && !error && (
        <div className="zi-hint">
          {query ? 'Nenašli sa žiadne správy.' : archived ? 'Archív je prázdny.' : 'Zatiaľ nemáte žiadne správy.'}
        </div>
      )}
      {threads?.map(item => (
        <ThreadRow key={item.id} thread={item} selected={selectedId === item.id} onSelect={() => onSelect(item)} />
      ))}
      {more && <button className="zi-more" type="button" disabled={loadingMore}
        onClick={() => next.current(threads.at(-1).lastMessage.id)}>Ďalšie konverzácie</button>}
    </div>
  );
}

export default function ChatInbox({ inbox, selection, onSelect, children }) {
  const [archived, setArchived] = useState(false);
  const [localSelection, setLocalSelection] = useState(null);
  const selected = onSelect ? selection : localSelection;
  const setSelected = onSelect || setLocalSelection;
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [revision, setRevision] = useState(0);
  const prev = useRef(null);
  const refresh = useCallback(() => setRevision(counter => counter + 1), []);
  const onUpdate = useCallback(thread => {
    if (!thread) return;
    if (selected?.pending && selected.id === thread.id) {
      setSearch('');
      setQuery('');
      setArchived(Boolean(thread.archived));
      setSelected(thread);
    }
    const value = [thread.id, thread.lastMessage?.id, thread.unreadCount, thread.archived, thread.blocked].join('/');
    if (prev.current !== value) {
      prev.current = value;
      refresh();
    }
  }, [refresh, selected, setSelected]);
  useEffect(() => {
    const timer = setTimeout(() => setQuery(search.trim()), 280);
    return () => clearTimeout(timer);
  }, [search]);
  function changeFolder(value) {
    if (archived !== value) {
      setArchived(value);
      setSelected(null);
    }
  }
  const soundLabel = inbox.sound ? 'Vypnúť zvuk upozornení' : 'Zapnúť zvuk upozornení';
  return (
    <div className={'zi-inbox' + (selected ? ' zi-open' : '')}>
      <div className="zi-list">
        {children || <div className="zi-head">
          <h2>Správy</h2>
          <button type="button" title={soundLabel} aria-label={soundLabel} aria-pressed={inbox.sound}
            className="zi-action" onClick={inbox.toggleSound}>
            {inbox.sound ? <Bell size={19} /> : <BellOff size={19} />}
          </button>
        </div>}
        <div className="zi-search">
          <Search size={17} aria-hidden="true" />
          <input type="text" aria-label="Hľadať správy" placeholder="Hľadať v správach" maxLength={100}
            value={search} onChange={(e) => setSearch(e.target.value)} />
          {search && <button type="button" aria-label="Zrušiť hľadanie" onClick={() => setSearch('')}><X size={15} /></button>}
        </div>
        <div className="zi-folders">
          <button type="button" aria-pressed={!archived} onClick={() => changeFolder(false)}>
            <Inbox size={16} />Prijaté{!!inbox.unreadCount && <span className="zi-count">{inbox.unreadCount}</span>}
          </button>
          <button type="button" aria-pressed={archived} onClick={() => changeFolder(true)}>
            <Archive size={16} />Archív
          </button>
        </div>
        <ThreadList key={archived + ':' + query} {...{ inbox, archived, query, revision }}
          selectedId={selected?.id} onSelect={setSelected} />
      </div>
      {selected ? (
        <Detail key={selected.id} initial={selected} close={() => setSelected(null)} setThread={onUpdate} refresh={refresh} />
      ) : (
        <div className="zi-empty">
          <MessageCircleMore size={44} strokeWidth={1.5} />
          <h3>Vyberte konverzáciu</h3>
          <p>Tu môžete odpovedať na správy návštevníkov.</p>
        </div>
      )}
    </div>
  );
}
