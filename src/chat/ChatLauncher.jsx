import { useEffect, useState } from 'react';
import { LoaderCircle, MessageCircleMore, X } from 'lucide-react';

const greetingKey = 'zajkologia.chat.greeted';

export default function ChatLauncher({ ref, busy, unread, welcome, onOpen }) {
  const [greeting, setGreeting] = useState(false);
  const showGreeting = welcome && greeting;

  useEffect(() => {
    if (!welcome) return;
    try {
      if (sessionStorage.getItem(greetingKey)) return;
    } catch { /* Storage is optional in private windows. */ }
    const timer = setTimeout(() => {
      if (document.hidden || document.querySelector('dialog[open], input:focus, textarea:focus')) return;
      setGreeting(true);
      try { sessionStorage.setItem(greetingKey, '1'); } catch { /* Private window. */ }
    }, 2200);
    return () => clearTimeout(timer);
  }, [welcome]);

  return (
    <div className="zc-corner">
      {showGreeting && (
        <div className="zc-greeting" onAnimationEnd={event => {
          if (event.animationName === 'zc-return') setGreeting(false);
        }}>
          <button type="button" className="zc-greeting-message" aria-haspopup="dialog" onClick={onOpen}>
            <span className="zc-greeting-avatar" aria-hidden="true" />
            Potrebuješ poradiť so starostlivosťou?
          </button>
          <button type="button" className="zc-greeting-close" aria-label="Zavrieť pozdrav" onClick={() => {
            setGreeting(false);
            ref.current?.focus({ preventScroll: true });
          }}>
            <X size={16} aria-hidden="true" />
          </button>
        </div>
      )}
      <button
        ref={ref}
        type="button"
        className="zc-launcher"
        aria-label={busy ? 'Načítavam chat' : `Otvoriť chat so Zajkológiou${unread ? `, neprečítané správy ${unread}` : ''}`}
        aria-haspopup="dialog"
        aria-expanded={busy}
        aria-busy={busy}
        disabled={busy}
        onClick={onOpen}
      >
        {busy ? <LoaderCircle aria-hidden="true" size={25} /> : <MessageCircleMore aria-hidden="true" size={25} />}
        <span>Napíš nám</span>
        {unread > 0 && <strong aria-hidden="true">{unread > 99 ? '99+' : unread}</strong>}
      </button>
    </div>
  );
}
