import { useEffect, useRef, useState } from 'react';
import { Pause, Play } from 'lucide-react';

function clock(seconds) {
  const whole = Math.floor(seconds);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}

export default function VoicePlayer({ src, previewRef, onError }) {
  const localRef = useRef(null);
  const audioRef = previewRef ?? localRef;
  const findingEnd = useRef(false);
  const [playing, setPlaying] = useState(false);
  const [position, setPosition] = useState(0);
  const [duration, setDuration] = useState(0);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const audio = audioRef.current;
    return () => { if (!audio.paused) audio.pause(); };
  }, [audioRef]);

  function readDuration({ currentTarget: audio }) {
    if (Number.isFinite(audio.duration)) setDuration(audio.duration);
  }

  function loadMetadata(event) {
    const audio = event.currentTarget;
    readDuration(event);
    // MediaRecorder WebM blobs can lack a duration. Seeking past the end
    // lets the browser find it without decoding a second copy into memory.
    if (audio.duration === Infinity && audio.paused) {
      findingEnd.current = true;
      audio.currentTime = 1e8;
    }
  }

  function updateTime({ currentTarget: audio }) {
    if (!findingEnd.current) setPosition(audio.currentTime);
  }

  function seeked(event) {
    if (findingEnd.current) {
      findingEnd.current = false;
      readDuration(event);
      event.currentTarget.currentTime = 0;
    } else updateTime(event);
  }

  function playbackError() {
    if (onError) onError();
    else setFailed(true);
  }

  function reset() {
    findingEnd.current = false;
    setPlaying(false);
    setFailed(false);
    setPosition(0);
    setDuration(0);
  }

  async function toggle() {
    const audio = audioRef.current;
    if (!audio.paused) return audio.pause();
    if (findingEnd.current || audio.ended) {
      findingEnd.current = false;
      audio.currentTime = 0;
    }
    try {
      await audio.play();
    } catch (error) {
      if (error.name !== 'AbortError' && audio === audioRef.current) playbackError();
    }
  }

  function seek(event) {
    const value = event.currentTarget.valueAsNumber;
    audioRef.current.currentTime = value;
    setPosition(value);
  }

  const elapsed = clock(position);
  const length = duration ? clock(duration) : '–:––';
  return (
    <div className="zc-voice" role="group" aria-label={previewRef ? 'Náhľad hlasovej správy' : 'Hlasová správa'}>
      <audio
        ref={audioRef} hidden preload="metadata" src={src}
        onLoadedMetadata={loadMetadata} onDurationChange={readDuration}
        onTimeUpdate={updateTime} onSeeked={seeked} onError={playbackError} onEmptied={reset}
        onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)}
        onEnded={() => { setPlaying(false); setPosition(0); }}
      />
      <button type="button" className="zc-voice__play" onClick={toggle}
        aria-label={playing ? 'Pozastaviť hlasovú správu' : 'Prehrať hlasovú správu'}>
        {playing ? <Pause size={18} fill="currentColor" aria-hidden="true" />
          : <Play size={18} fill="currentColor" aria-hidden="true" />}
      </button>
      {failed ? <span role="alert">Nahrávku sa nepodarilo prehrať.</span> : (
        <div className="zc-voice__timeline">
          <input type="range" min="0" max={duration} step="any" disabled={!duration}
            value={Math.min(position, duration)} onChange={seek}
            style={{ '--played': `${duration ? Math.min(position / duration, 1) * 100 : 0}%` }}
            aria-label="Priebeh hlasovej správy" aria-valuetext={duration ? `${elapsed} z ${length}` : elapsed} />
          <div className="zc-voice__time" aria-hidden="true">{elapsed}<span>{length}</span></div>
        </div>
      )}
    </div>
  );
}
