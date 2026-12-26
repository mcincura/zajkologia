import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Bell, BellOff, BellRing, Download, Share, SquarePlus, X } from 'lucide-react';
import { isChatWindow } from './chatDevice';
import {
  canPromptInstall, checkChatPush, enableChatPush, promptInstall, testChatPush, turnOffChatPush,
} from './chatPush';
import './chatInstall.css';

function ChatDialog({ title, children, onClose }) {
  const ref = useRef(null);
  const titleId = useId();
  useEffect(() => {
    const dialog = ref.current;
    if (dialog.showModal) dialog.showModal();
    else dialog.setAttribute('open', '');
    return () => dialog.close?.();
  }, []);
  return (
    <dialog className="zi-install-dialog" ref={ref} aria-labelledby={titleId} onCancel={onClose}
      onClick={event => { if (event.target === event.currentTarget) onClose(); }}>
      <div>
        <header>
          <img width="42" height="42" src="/icon-192.png" alt="" />
          <h2 id={titleId}>{title}</h2>
          <button type="button" className="zi-install-close" onClick={onClose} aria-label="Zavrieť"><X size={21} /></button>
        </header>
        {children}
      </div>
    </dialog>
  );
}

function InstallGuide({ ios }) {
  if (ios) return (
    <ol>
      <li><Share aria-hidden size={19} /><span>Klepnite na <b>Zdieľať</b> pri adrese stránky alebo v menu prehliadača.</span></li>
      <li><SquarePlus aria-hidden size={19} /><span>Vyberte <b>Pridať na plochu</b>. Ak táto voľba chýba, skúste <b>Upraviť akcie</b> v Safari.</span></li>
      <li><Download aria-hidden size={19} /><span>Ak sa zobrazí voľba <b>Otvoriť ako webovú apku</b>, zapnite ju. Klepnite na <b>Pridať</b>.</span></li>
    </ol>
  );
  if (/Android/i.test(navigator.userAgent)) {
    return <p>V menu Chromu vyberte <b>Inštalovať a vytvoriť odkaz</b> alebo <b>Pridať na plochu</b>. Potvrďte tlačidlom <b>Inštalovať</b>.</p>;
  }
  return <p>V Chrome kliknite na ikonu inštalácie pri adrese stránky. Nájdete ju aj v menu <b>Preniesť, uložiť a zdieľať</b> pod voľbou <b>Inštalovať stránku ako aplikáciu</b>.</p>;
}

function InstallButton({ dedicated, ios }) {
  const transferToPhone = !dedicated && !ios && !/Android/i.test(navigator.userAgent);
  const [open, setOpen] = useState(() => dedicated && new URLSearchParams(location.search).get('install') === '1');
  const [native, setNative] = useState(canPromptInstall);
  const [added, setAdded] = useState(false);

  useEffect(() => {
    if (!dedicated) return;
    const url = new URL(location.href);
    if (url.searchParams.has('install')) {
      url.searchParams.delete('install');
      history.replaceState(history.state, '', url.href);
    }
    const available = () => setNative(true);
    const installed = () => { setAdded(true); setOpen(false); };
    window.addEventListener('beforeinstallprompt', available);
    window.addEventListener('appinstalled', installed);
    return () => {
      window.removeEventListener('beforeinstallprompt', available);
      window.removeEventListener('appinstalled', installed);
    };
  }, [dedicated]);

  async function install() {
    if (transferToPhone) {
      setOpen(true);
      return;
    }
    if (!dedicated) {
      // A fresh document selects the chat manifest before the browser starts installation.
      location.assign('/admin/chat?app=1&install=1');
      return;
    }
    if (canPromptInstall()) {
      setNative(false);
      if (await promptInstall().catch(() => false)) {
        setOpen(false);
        setAdded(true);
        return;
      }
    }
    setOpen(true);
  }

  if (added) return <span role="status">Chat bol pridaný.</span>;
  return (
    <>
      <button type="button" className="zi-install-btn" onClick={install}>
        <SquarePlus size={18} aria-hidden />Add to Home
      </button>
      {open && (
        <ChatDialog title="Pridať chat na plochu" onClose={() => setOpen(false)}>
          {transferToPhone ? (
            <>
              <p>Naskenujte QR kód fotoaparátom iPhonu a otvorte odkaz. Potom vyberte <b>Zdieľať</b> a <b>Pridať na plochu</b>.</p>
              <img className="zi-install-qr" width="180" height="180" src="/admin-chat-install.png"
                alt="QR kód na otvorenie inštalácie chatu v telefóne" />
              <a className="zi-install-desktop" href="/admin/chat?app=1&install=1" target="_blank" rel="noopener noreferrer">
                Nainštalovať na tomto počítači
              </a>
            </>
          ) : native && !ios
            ? <button type="button" className="zi-install-primary" onClick={install}>Nainštalovať chat</button>
            : <InstallGuide ios={ios} />}
          <p>Otvorte chat cez novú ikonu a prihláste sa až tam. Potom môžete zapnúť hlásenia o nových správach.</p>
        </ChatDialog>
      )}
    </>
  );
}

const labels = {
  checking: 'Kontrolujem…', off: 'Zapnúť hlásenia', on: 'Hlásenia zapnuté',
  disconnected: 'Obnoviť hlásenia', outdated: 'Obnoviť hlásenia', denied: 'Hlásenia blokované',
  unsupported: 'Hlásenia nedostupné', unavailable: 'Hlásenia nedostupné',
};

function PushButton({ ios }) {
  const [device, setDevice] = useState({ state: 'checking' });
  const [open, setOpen] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [busy, setBusy] = useState(false);
  const pending = useRef(null);
  const acting = useRef(false);

  const refresh = useCallback(async () => {
    if (acting.current || document.hidden) return;
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    const result = await checkChatPush(controller.signal).catch(() => ({ state: 'unavailable' }));
    if (!controller.signal.aborted) setDevice(result);
  }, []);

  useEffect(() => {
    refresh();
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      pending.current?.abort();
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [refresh]);

  const { state, subscription } = device;
  const canEnable = state === 'off' || state === 'disconnected';
  const Icon = state === 'on' ? BellRing : state === 'denied' || state === 'unsupported' ? BellOff : Bell;

  async function run(action) {
    if (acting.current) return;
    acting.current = true;
    pending.current?.abort();
    setBusy(true);
    setFeedback('');
    let recheck = true;
    try {
      if (action === 'enable') {
        setDevice(await enableChatPush(device));
        recheck = false;
      } else if (action === 'test') {
        const result = await testChatPush(subscription);
        if (result.subscribed === false) throw new Error('Subscription expired');
        setFeedback('Skúšobné hlásenie bolo odoslané.');
      } else {
        const result = await turnOffChatPush(subscription);
        setFeedback('Hlásenia na tomto zariadení sú vypnuté.' + (result === 'local' ? ' Server zmenu nepotvrdil.' : ''));
        setDevice({ state: 'checking' });
      }
    } catch (error) {
      if (Notification.permission === 'denied') setDevice({ state: 'denied' });
      else if (error.name === 'NotAllowedError') setFeedback('Povolenie ste neudelili. Môžete to skúsiť znova.');
      else if (error.code === 'rate_limited') setFeedback('Počkajte chvíľu a skúste to znova.');
      else if (error.code === 'push_subscription_expired') setFeedback('Odber vypršal. Zapnite si hlásenia znova.');
      else if (action === 'test') setFeedback('Skúšobné hlásenie sa nepodarilo odoslať.');
      else setFeedback('Zmenu sa nepodarilo overiť. Skontrolujte pripojenie a skúste to znova.');
    } finally {
      acting.current = false;
      setBusy(false);
      setOpen(true);
      if (recheck) refresh();
    }
  }

  return (
    <>
      <button type="button" className="zi-install-btn zi-push-btn" data-state={state} aria-label={labels[state]}
        title={labels[state]} disabled={busy || state === 'checking'}
        onClick={() => { setFeedback(''); if (canEnable) run('enable'); else setOpen(true); }}>
        <Icon size={18} aria-hidden /><span>{labels[state]}</span>
      </button>
      {open && (
        <ChatDialog title="Hlásenia z chatu" onClose={() => setOpen(false)}>
          {state === 'on' && <p>Hlásenia sú zapnuté. Na zamknutej obrazovke sa nezobrazí obsah správy.</p>}
          {state === 'denied' && <p>Hlásenia sú zablokované. {ios
            ? 'Na zariadení otvorte Nastavenia, vyberte Hlásenia a povoľte ich pre chat.'
            : 'Povoľte ich v nastaveniach webu v prehliadači.'}</p>}
          {state === 'unsupported' && <p>{ios
            ? 'Hlásenia vyžadujú iOS alebo iPadOS 16.4 či novší a chat otvorený z plochy.'
            : 'Tento prehliadač nepodporuje hlásenia alebo stránka nemá zabezpečené pripojenie.'}</p>}
          {state === 'unavailable' && <p>Hlásenia sa teraz nedajú overiť. Skúste to o chvíľu.</p>}
          {state === 'outdated' && <p>Platnosť nastavení uplynula. Vypnite hlásenia na tomto zariadení a znova ich zapnite.</p>}
          {state === 'disconnected' && <p>Toto zariadenie už nie je pripojené na odber hlásení.</p>}
          {state === 'off' && !feedback && <p>Zapnite si upozornenia na nové správy bez zobrazenia ich obsahu.</p>}
          {feedback && <p role="status">{feedback}</p>}
          {canEnable && <button type="button" className="zi-install-primary" disabled={busy} onClick={() => run('enable')}>{labels[state]}</button>}
          {state === 'on' && <button type="button" className="zi-install-primary" disabled={busy} onClick={() => run('test')}>Odoslať skúšobné hlásenie</button>}
          {['unavailable', 'denied'].includes(state) && <button type="button" className="zi-install-primary" disabled={busy} onClick={refresh}>Skontrolovať znova</button>}
          {subscription && <button type="button" className="zi-install-secondary" disabled={busy} onClick={() => run('disable')}>Vypnúť hlásenia</button>}
        </ChatDialog>
      )}
    </>
  );
}

export default function ChatInstall({ installed = false, authenticated = true }) {
  const dedicated = isChatWindow();
  const ios = /iPhone|iPad|iPod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const showPush = authenticated && (installed || (dedicated && !ios));
  if (installed && !showPush) return null;
  return (
    <div className="zi-install">
      {!installed && <InstallButton dedicated={dedicated} ios={ios} />}
      {showPush && <PushButton ios={ios} />}
    </div>
  );
}
