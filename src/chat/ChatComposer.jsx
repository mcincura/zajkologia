import { useCallback, useId, useLayoutEffect, useRef, useState } from 'react';
import { ImagePlus, LoaderCircle, Mic, Send, Smile, X } from 'lucide-react';
import VoiceRecorder from './VoiceRecorder';
import hello from './reactions/ahoj.gif';
import thanks from './reactions/dakujem.gif';
import joy from './reactions/radost.gif';
import night from './reactions/dobru-noc.gif';

const reactions = [
  [hello, 'Ahoj', 'ahoj.gif'],
  [thanks, 'Ďakujem', 'dakujem.gif'],
  [joy, 'Radosť', 'radost.gif'],
  [night, 'Dobrú noc', 'dobru-noc.gif'],
];
const emojis = ['🐰', '🥕', '❤️', '😊', '😍', '👍', '🙏', '👋', '🐇', '🥬', '🌿', '🤍', '😄', '😂', '🥹', '😢'];
const imageTypes = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'];
const soundTypes = ['audio/webm', 'audio/ogg', 'audio/mp4'];
const maxLength = 2000;

function newMessageId() {
  if (crypto.randomUUID) return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
}

function normalizeFile(file) {
  const mime = file.type.split(';')[0].trim();
  // Browsers often report local, audio-only .webm files as video/webm.
  // The server verifies that the uploaded container only has an audio track.
  const aliases = { 'audio/x-m4a': 'audio/mp4', 'audio/m4a': 'audio/mp4', 'video/webm': 'audio/webm' };
  const type = aliases[mime] ?? mime;
  return type === file.type ? file : new File([file], file.name, { type });
}

function fileError(file) {
  if (!file.size) return 'Súbor je prázdny. Vyberte iný súbor.';
  if (imageTypes.includes(file.type)) return file.size > 5 * 1024 * 1024 ? 'Obrázok alebo GIF môže mať najviac 5 MB.' : '';
  if (soundTypes.includes(file.type)) return file.size > 2 * 1024 * 1024 ? 'Hlasová správa môže mať najviac 2 MB.' : '';
  return 'Vyberte obrázok JPG, PNG, GIF alebo WebP, prípadne nahrávku M4A, Ogg alebo WebM.';
}

function DraftFile({ file, onRemove, disabled }) {
  const preview = useRef(null);
  useLayoutEffect(() => {
    const url = URL.createObjectURL(file);
    preview.current.src = url;
    return () => URL.revokeObjectURL(url);
  }, [file]);

  return (
    <div className="zc-draft">
      {file.type.startsWith('audio/') ? (
        <audio ref={preview} controls preload="metadata" aria-label="Náhľad hlasovej správy" />
      ) : (
        <>
          <img ref={preview} alt="Náhľad prílohy" />
          <span>{file.name}</span>
        </>
      )}
      <button type="button" className="zc-tool" disabled={disabled} onClick={onRemove} aria-label="Odstrániť prílohu" title="Odstrániť prílohu">
        <X aria-hidden="true" size={18} />
      </button>
    </div>
  );
}

export default function ChatComposer({ role, onSend, onTyping, active, disabled }) {
  const [text, setText] = useState('');
  const [file, setFile] = useState(null);
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState('');
  const [warning, setWarning] = useState('');
  const [recording, setRecording] = useState(false);
  const [picker, setPicker] = useState('');
  const [addingGif, setAddingGif] = useState(false);
  const [offerAudio, setOfferAudio] = useState(false);
  const textarea = useRef(null);
  const imageInput = useRef(null);
  const audioInput = useRef(null);
  const clientId = useRef(null);
  const pickerId = useId();
  const pickerButton = useRef(null);
  const options = useRef(null);
  const length = Array.from(text).length;
  const locked = sending || disabled || addingGif;
  const canSend = !locked && !recording && length <= maxLength && Boolean(file || text.trim());
  const canRecord = Boolean(navigator.mediaDevices?.getUserMedia && window.MediaRecorder);

  // Minimizing or losing permission must end capture, even if a mic prompt is open.
  if (!active || disabled) {
    if (recording) setRecording(false);
    if (picker) setPicker('');
  }

  useLayoutEffect(() => {
    if (picker) options.current?.querySelector('button')?.focus({ preventScroll: true });
  }, [picker]);

  useLayoutEffect(() => {
    const el = textarea.current;
    if (!el || !active) return;
    const fit = () => {
      el.style.height = 'auto';
      el.style.height = `${el.scrollHeight}px`;
    };
    if (el.clientWidth) fit();
    else {
      const frame = requestAnimationFrame(fit);
      return () => cancelAnimationFrame(frame);
    }
  }, [text, active, recording]);

  const resetError = useCallback(() => {
    clientId.current = null;
    setSendError('');
    setWarning('');
    setOfferAudio(false);
  }, []);

  const attach = useCallback((upload) => {
    setRecording(false);
    if (!upload) return;
    const candidate = normalizeFile(upload);
    const issue = fileError(candidate);
    if (issue) {
      setWarning(issue);
      return;
    }
    resetError();
    setPicker('');
    setFile(candidate);
  }, [resetError]);

  const micError = useCallback((message) => {
    setRecording(false);
    setWarning(message);
    setOfferAudio(true);
  }, []);
  const cancelRecording = useCallback(() => setRecording(false), []);

  async function submit(event) {
    event.preventDefault();
    if (!canSend) return;
    setPicker('');
    setWarning('');
    setSendError('');
    setSending(true);
    // Keep the id across an ambiguous network failure until the draft changes.
    try {
      clientId.current ??= newMessageId();
      await onSend({ text: text.trim(), file, clientId: clientId.current });
      resetError();
      setText('');
      setFile(null);
    } catch (error) {
      setSendError(error?.message || 'Správu sa nepodarilo odoslať.');
    } finally {
      setSending(false);
    }
  }

  function updateText(next) {
    resetError();
    setText(next);
    if (next.trim()) onTyping?.();
  }

  function addEmoji(emoji) {
    const el = textarea.current;
    const { selectionStart: start, selectionEnd: end } = el;
    updateText(text.slice(0, start) + emoji + text.slice(end));
    setPicker('');
    el.focus({ preventScroll: true });
    requestAnimationFrame(() => el.setSelectionRange(start + emoji.length, start + emoji.length));
  }

  async function addGif(url, name) {
    setAddingGif(true);
    try {
      const response = await fetch(url);
      if (!response.ok) throw new Error();
      const blob = await response.blob();
      if (blob.type !== 'image/gif') throw new Error();
      attach(new File([blob], name, { type: blob.type }));
    } catch {
      setWarning('GIF sa nepodarilo načítať. Skúste to znova.');
      setPicker('');
    } finally {
      setAddingGif(false);
    }
  }

  function togglePicker(event, next) {
    pickerButton.current = event.currentTarget;
    setPicker(picker === next ? '' : next);
  }

  function onKeyDown(event) {
    if (event.key === 'Escape' && (picker || recording)) {
      event.preventDefault();
      event.stopPropagation();
      if (picker) pickerButton.current?.focus();
      setPicker('');
      setRecording(false);
    }
  }

  function chooseFile(event) {
    attach(event.target.files?.[0]);
    event.target.value = '';
  }

  return (
    <form className="zc-compose" onSubmit={submit} onKeyDown={onKeyDown} aria-label="Nová správa">
      <input hidden ref={imageInput} type="file" aria-label="Obrázok alebo GIF" accept={imageTypes.join(',')} onChange={chooseFile} />
      <input hidden ref={audioInput} type="file" aria-label="Zvukový súbor" accept={[...soundTypes, 'audio/x-m4a', '.m4a', '.ogg', '.webm'].join(',')} onChange={chooseFile} />
      {(warning || sendError || length > maxLength) && (
        <div className="zc-alert" role="alert">
          <span>
            {length > maxLength ? 'Skráťte správu na 2 000 znakov.' : warning || sendError}
            {offerAudio && <button type="button" onClick={() => audioInput.current.click()} disabled={locked}>Vybrať zvukový súbor</button>}
            {!warning && sendError && <button type="submit" disabled={!canSend}>Odoslať znova</button>}
          </span>
          {warning && <button type="button" aria-label="Zavrieť upozornenie" onClick={() => { setWarning(''); setOfferAudio(false); }}><X size={17} aria-hidden="true" /></button>}
        </div>
      )}
      {file && <DraftFile file={file} disabled={locked} onRemove={() => { setFile(null); resetError(); }} />}
      {picker && (
        <div ref={options} className={`zc-picker zc-picker--${picker}`} id={pickerId} role="group" aria-label={picker === 'gif' ? 'Animované GIFy' : 'Emoji'}>
          {picker === 'gif'
            ? reactions.map(([url, label, name]) => (
              <button type="button" key={name} onClick={() => addGif(url, name)} disabled={locked} title={label}>
                <img src={url} alt={label} />
              </button>
            ))
            : emojis.map(emoji => <button key={emoji} type="button" onClick={() => addEmoji(emoji)}>{emoji}</button>)}
        </div>
      )}
      {recording ? (
        <VoiceRecorder onCancel={cancelRecording} onComplete={attach} onError={micError} />
      ) : (
        <>
          <div className="zc-field">
            <textarea
              ref={textarea}
              aria-label="Správa"
              rows={1}
              value={text}
              disabled={disabled}
              readOnly={sending}
              placeholder={role === 'visitor' ? 'Napíš správu…' : 'Napíšte správu…'}
              onChange={event => updateText(event.target.value)}
              onFocus={() => setPicker('')}
              onPaste={event => {
                if (locked || !event.clipboardData.files?.length) return;
                event.preventDefault();
                attach(event.clipboardData.files[0]);
              }}
              onKeyDown={event => {
                if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing && event.keyCode !== 229) submit(event);
              }}
            />
            {length >= 1900 && <span className="zc-count">{length}/2000</span>}
          </div>
          <div className="zc-toolbar">
            <button type="button" className="zc-tool" onClick={() => imageInput.current.click()} aria-label="Pridať obrázok alebo GIF" title="Pridať obrázok alebo GIF (do 5 MB)" disabled={locked}>
              <ImagePlus size={20} aria-hidden="true" />
            </button>
            <button type="button" className="zc-tool" onClick={event => togglePicker(event, 'gif')} aria-expanded={picker === 'gif'} aria-controls={picker === 'gif' ? pickerId : undefined} aria-label="Vybrať GIF" title="Vybrať GIF" disabled={locked}>
              <span className="zc-gif">GIF</span>
            </button>
            <button type="button" className="zc-tool" onClick={event => togglePicker(event, 'emoji')} aria-expanded={picker === 'emoji'} aria-controls={picker === 'emoji' ? pickerId : undefined} aria-label="Pridať emoji" title="Pridať emoji" disabled={locked}>
              <Smile size={20} aria-hidden="true" />
            </button>
            <button
              type="button"
              className="zc-tool"
              aria-label={canRecord ? 'Nahrať hlasovú správu' : 'Pridať zvukový súbor'}
              title={canRecord ? 'Nahrať hlasovú správu' : 'Pridať zvukový súbor (do 2 MB)'}
              disabled={locked || Boolean(file)}
              onClick={() => {
                setPicker('');
                setWarning('');
                setOfferAudio(false);
                if (canRecord) setRecording(true);
                else audioInput.current.click();
              }}
            >
              <Mic size={20} aria-hidden="true" />
            </button>
            <button type="submit" className="zc-primary" disabled={!canSend} aria-label={sending ? 'Odosielam správu' : 'Odoslať správu'}>
              <span>{sending ? 'Odosielam' : 'Odoslať'}</span>
              {sending ? <LoaderCircle className="zc-spin" size={17} aria-hidden="true" /> : <Send size={16} aria-hidden="true" />}
            </button>
          </div>
        </>
      )}
    </form>
  );
}
