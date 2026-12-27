import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { LoaderCircle, MessageCircleMore, X } from 'lucide-react';

const greetingKey = 'zajkologia.chat.greeted';
const controls = ':is(main, footer) :is(button, a[href], input, select, textarea, summary, [role="button"])';

// Measure the unmoving corner anchor, never the translated button. This keeps
// the result stable even when several controls are stacked above one another.
function useClearCorner(greeting) {
  const anchor = useRef(null);
  useLayoutEffect(() => {
    const corner = anchor.current;
    const dock = corner.firstElementChild;
    const card = dock.querySelector('.zc-greeting');
    let frame;
    function place() {
      frame = null;
      const box = corner.getBoundingClientRect();
      const left = box.right - Math.max(box.width, card?.offsetWidth || 0);
      const nearby = [];
      for (const control of document.querySelectorAll(controls)) {
        const rect = control.getBoundingClientRect();
        // Full product/article cards can be links too. Protect their individual actions.
        if (rect.height && rect.height <= 160 && rect.right > left - 10 && rect.top < box.bottom + 10 && rect.bottom > 0) {
          nearby.push(rect);
        }
      }
      let bottom = box.bottom;
      for (const rect of nearby.sort((a, b) => b.top - a.top)) {
        if (rect.right > box.left - 10 && rect.bottom > bottom - box.height - 10) {
          bottom = Math.min(bottom, rect.top - 10);
        }
      }
      const top = bottom - box.height;
      dock.style.translate = `0 ${top >= 84 ? bottom - box.bottom : 0}px`;
      if (card) {
        const start = top - 12 - card.offsetHeight;
        card.toggleAttribute('data-obstructed', start < 80 || nearby.some(rect => rect.bottom > start - 8 && rect.top < top));
      }
    }
    function schedule() {
      if (frame == null) frame = requestAnimationFrame(place);
    }
    place();
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(schedule) : null;
    observer?.observe(document.body);
    observer?.observe(corner);
    window.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule);
    return () => {
      observer?.disconnect();
      window.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
      if (frame != null) cancelAnimationFrame(frame);
    };
  }, [greeting]);
  return anchor;
}

export default function ChatLauncher({ ref, busy, unread, welcome, onOpen }) {
  const [greeting, setGreeting] = useState(false);
  const showGreeting = welcome && greeting;
  const corner = useClearCorner(showGreeting);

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
    <div className="zc-corner" ref={corner}>
      <div className="zc-dock">
        {showGreeting && (
          <div className="zc-greeting" onAnimationEnd={event => {
            if (event.animationName === 'zc-return') setGreeting(false);
          }}>
            <button type="button" className="zc-greeting-message" aria-haspopup="dialog" onClick={onOpen}>
              <span className="zc-greeting-avatar" aria-hidden="true" />
              Sme tu pre teba!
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
    </div>
  );
}
