import { useEffect, useRef, useState } from 'react';
import { LoaderCircle, Square, Trash2 } from 'lucide-react';

const LIMIT_SECONDS = 90;
const mimeTypes = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus', 'audio/webm'];

function duration(seconds) {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

export default function VoiceRecorder({ onCancel, onComplete, onError }) {
  const recorder = useRef(null);
  const [seconds, setSeconds] = useState(null);

  useEffect(() => {
    let cancelled = false;
    let stream;
    let timer;
    let bytes = 0;
    const chunks = [];

    function stop() {
      if (recorder.current?.state === 'recording') recorder.current.stop();
    }

    function release() {
      clearInterval(timer);
      stream?.getTracks().forEach((track) => track.stop());
      stream = null;
    }

    function fail(error) {
      if (cancelled) return;
      cancelled = true;
      release();
      onError(error?.name === 'NotAllowedError'
        ? 'Povoľte prístup k mikrofónu v nastaveniach prehliadača.'
        : 'Nahrávanie sa nepodarilo. Skontrolujte mikrofón a skúste to znova.');
    }

    function onVisibilityChange() {
      if (!document.hidden || cancelled) return;
      if (recorder.current) stop();
      else {
        // A permission request cannot be withdrawn. Discard its result even
        // if the tab becomes visible again before the browser grants access.
        cancelled = true;
        release();
        onCancel();
      }
    }

    async function record() {
      if (cancelled) return;
      if (document.hidden) return onVisibilityChange();
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        if (cancelled) {
          release();
          return;
        }
        if (document.hidden) return onVisibilityChange();
        const mimeType = mimeTypes.find((type) => MediaRecorder.isTypeSupported?.(type));
        const instance = new MediaRecorder(stream, { ...(mimeType && { mimeType }), audioBitsPerSecond: 64000 });
        recorder.current = instance;
        instance.ondataavailable = ({ data }) => {
          if (cancelled || !data.size) return;
          chunks.push(data);
          bytes += data.size;
          if (bytes >= 1.8 * 1024 * 1024) stop();
        };
        instance.onerror = fail;
        instance.onstop = () => {
          release();
          if (cancelled) return;
          if (!bytes) {
            fail();
            return;
          }
          const type = (instance.mimeType || chunks[0].type).split(';')[0];
          const extension = type === 'audio/mp4' ? 'm4a' : type.split('/')[1];
          onComplete(new File(chunks, `hlasova-sprava.${extension}`, { type }));
        };
        instance.start(500);
        const start = Date.now();
        setSeconds(0);
        timer = setInterval(() => {
          const elapsed = Math.floor((Date.now() - start) / 1000);
          setSeconds(Math.min(LIMIT_SECONDS, elapsed));
          if (elapsed >= LIMIT_SECONDS) stop();
        }, 250);
      } catch (error) {
        fail(error);
      }
    }

    document.addEventListener('visibilitychange', onVisibilityChange);
    // Avoid requesting permission twice during a development Strict Mode remount.
    queueMicrotask(record);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisibilityChange);
      stop();
      release();
    };
  }, [onCancel, onComplete, onError]);

  return (
    <div className="zc-record">
      <button type="button" className="zc-tool" aria-label="Zrušiť nahrávanie" title="Zrušiť nahrávanie" onClick={onCancel}>
        <Trash2 size={19} aria-hidden="true" />
      </button>
      {seconds === null ? (
        <span role="status"><LoaderCircle className="zc-spin" size={16} aria-hidden="true" /> Čakám na mikrofón…</span>
      ) : (
        <>
          <span role="timer" aria-label="Dĺžka nahrávky">
            <i aria-hidden="true" />{duration(seconds)} / {duration(LIMIT_SECONDS)}
          </span>
          <button type="button" className="zc-primary" onClick={() => recorder.current?.state === 'recording' && recorder.current.stop()}>
            <Square size={13} fill="currentColor" aria-hidden="true" /> Zastaviť
          </button>
        </>
      )}
    </div>
  );
}
