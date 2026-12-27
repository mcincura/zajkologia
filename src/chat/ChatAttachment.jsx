import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { Download, LoaderCircle, RotateCw, X } from 'lucide-react';
import VoicePlayer from './VoicePlayer';

function ImageViewer({ url, file, onClose }) {
  const viewer = useRef(null);
  useEffect(() => {
    const el = viewer.current;
    el.showModal();
    return () => el.close();
  }, []);

  return (
    <dialog
      className="zc-viewer"
      ref={viewer}
      aria-label="Náhľad obrázka"
      onKeyDown={event => {
        if (event.key === 'Escape') {
          event.stopPropagation();
          event.preventDefault();
          onClose();
        }
      }}
      onCancel={event => {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }}
      onClick={event => { if (event.target === viewer.current) onClose(); }}
    >
      <div>
        <a href={url} download={file.name} className="zc-tool" aria-label="Stiahnuť obrázok" title="Stiahnuť obrázok">
          <Download size={20} aria-hidden="true" />
        </a>
        <button type="button" className="zc-tool" onClick={onClose} aria-label="Zavrieť náhľad" title="Zavrieť náhľad">
          <X size={21} aria-hidden="true" />
        </button>
      </div>
      <img src={url} alt={file.name} />
    </dialog>
  );
}

export default function ChatAttachment({ message, loadFile, active }) {
  const target = useRef(null);
  const [url, setUrl] = useState('');
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [open, setOpen] = useState(false);
  const fetchBlob = useEffectEvent(() => loadFile(message));
  const { file } = message;
  const audio = file.type === 'audio';

  if (!active && open) setOpen(false);

  useEffect(() => {
    let cancelled = false;
    let objectUrl;
    async function fetchAttachment() {
      if (cancelled) return;
      try {
        const blob = await fetchBlob();
        if (cancelled) return;
        objectUrl = URL.createObjectURL(blob);
        setUrl(objectUrl);
      } catch {
        if (!cancelled) setFailed(true);
      }
    }

    // Only fetch private media near the viewport. Keep the blob URL stable
    // across conversation refreshes, and release it on retry or thread switch.
    let observer;
    if (typeof IntersectionObserver === 'undefined') queueMicrotask(fetchAttachment);
    else {
      observer = new IntersectionObserver(([entry]) => {
        if (!entry.isIntersecting) return;
        observer.disconnect();
        fetchAttachment();
      }, { rootMargin: '240px' });
      observer.observe(target.current);
    }
    return () => {
      cancelled = true;
      observer?.disconnect();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [message.id, attempt]);

  return (
    <div ref={target} className={`zc-media zc-media--${file.type}`}>
      {failed ? (
        <button type="button" className="zc-retry" onClick={() => { setUrl(''); setFailed(false); setAttempt(value => value + 1); }}>
          <RotateCw aria-hidden="true" size={16} /> Načítať prílohu znova
        </button>
      ) : !url ? (
        <LoaderCircle role="status" aria-label="Načítavam prílohu" className="zc-spin" size={21} />
      ) : audio ? (
        <VoicePlayer src={url} onError={() => setFailed(true)} />
      ) : (
        <>
          <button type="button" className="zc-zoom" onClick={() => setOpen(true)} aria-label="Zväčšiť obrázok">
            <img src={url} alt={file.type === 'gif' ? 'Animovaný GIF' : file.name} onError={() => setFailed(true)} />
          </button>
          {open && <ImageViewer url={url} file={file} onClose={() => setOpen(false)} />}
        </>
      )}
      {url && (
        <a className="zc-tool zc-download" href={url} download={file.name} aria-label="Stiahnuť prílohu" title="Stiahnuť prílohu">
          <Download size={audio ? 19 : 16} aria-hidden="true" />
        </a>
      )}
    </div>
  );
}
