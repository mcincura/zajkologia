import { apiUrl } from '../api/client';
import { chatSessionExpired, deviceToken, forgetDevice, isChatWindow } from './chatDevice';
export { chatSessionExpired } from './chatDevice';

const labels = {
  unauthorized: 'Prihlásenie vypršalo. Prihláste sa znova.',
  invalid_credentials: 'Nesprávne používateľské meno alebo heslo.',
  thread_not_found: 'Konverzácia už nie je dostupná.',
  message_not_found: 'Správa už nie je dostupná.',
  thread_blocked: 'Do tejto konverzácie sa už nedá písať.',
  rate_limited: 'Skúste to, prosím, o chvíľu. Odoslali ste príliš veľa požiadaviek.',
  storage_full: 'Úložisko je plné. Zatiaľ môžete poslať text.',
  storage_unavailable: 'Prílohy teraz nie sú dostupné. Skúste poslať text.',
  chat_unavailable: 'Chat je dočasne nedostupný. Skúste to neskôr.',
  invalid_file: 'Prílohu sa nepodarilo overiť. Vyberte iný súbor.',
  unsupported_file: 'Tento formát prílohy nepodporujeme.',
  file_too_large: 'Príloha je príliš veľká. Obrázok môže mať 5 MB a zvuk 2 MB.',
  message_too_long: 'Správa môže mať najviac 2 000 znakov.',
  empty_message: 'Napíšte správu alebo pridajte prílohu.',
};
const connectionError = 'Spojenie sa prerušilo. Skontrolujte internet a skúste to znova.';

function checkSession(response, path, device, signal) {
  if (!path.startsWith('/admin') || response.status !== 401 || signal.aborted) return;
  if (device && device !== deviceToken()) return;
  forgetDevice(device);
  window.dispatchEvent(new Event(chatSessionExpired));
}

function requestOptions(path, token, device, signal, data) {
  const multipart = data instanceof FormData;
  const dedicated = path.startsWith('/admin') && isChatWindow();
  return {
    method: data === undefined ? 'GET' : 'POST',
    credentials: token || dedicated || path === '/device/login' ? 'omit' : 'include',
    cache: 'no-store',
    redirect: 'error',
    headers: {
      'X-Chat-Request': '1',
      ...(device ? { Authorization: 'Bearer chat_' + device } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(data !== undefined && !multipart ? { 'Content-Type': 'application/json' } : {}),
    },
    body: multipart ? data : JSON.stringify(data),
    signal,
  };
}

export async function chatRequest(path, { token, data, signal, blob = false } = {}) {
  const controller = new AbortController();
  const cancel = () => controller.abort();
  if (signal?.aborted) cancel();
  signal?.addEventListener('abort', cancel, { once: true });
  const timer = setTimeout(cancel, blob || data instanceof FormData ? 90000 : 15000);
  try {
    const device = path.startsWith('/admin') && isChatWindow() ? deviceToken() : null;
    const response = await fetch(apiUrl('/api/chat' + path), requestOptions(path, token, device, controller.signal, data));
    checkSession(response, path, device, controller.signal);
    if (blob && response.ok) return await response.blob();
    const result = await response.json().catch(() => null);
    if (!response.ok || !result) {
      const code = result?.error || (response.status === 413 ? 'file_too_large' : 'chat_unavailable');
      throw Object.assign(new Error(labels[code] || 'Požiadavku sa nepodarilo dokončiť. Skúste to znova.'), {
        code, status: response.status,
      });
    }
    return result;
  } catch (error) {
    if (signal?.aborted || error.status) throw error;
    throw new Error(connectionError, { cause: error });
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', cancel);
  }
}

// Fetch allows private visitor tokens in a header. Never put them into event URLs.
export function listenToChat(path, token, onEvent, onConnection) {
  let stopped = false;
  let controller;
  let retry;
  let idle;
  let delay = 1500;
  async function connect() {
    if (stopped) return;
    controller = new AbortController();
    const watchdog = () => {
      clearTimeout(idle);
      idle = setTimeout(() => controller.abort(), 55000);
    };
    watchdog();
    try {
      const device = path.startsWith('/admin') && isChatWindow() ? deviceToken() : null;
      const response = await fetch(apiUrl('/api/chat' + path + '/events'), requestOptions(path, token, device, controller.signal));
      checkSession(response, path, device, controller.signal);
      if (!response.ok || !response.headers.get('content-type')?.includes('text/event-stream')) {
        await response.body?.cancel();
        return;
      }
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      if (stopped) return;
      onConnection(true);
      while (!stopped) {
        const { done, value } = await reader.read();
        if (done || stopped) break;
        watchdog();
        delay = 1500;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop();
        for (const line of lines) {
          if (!line.startsWith('data:')) continue;
          const event = JSON.parse(line.slice(5));
          if (event.type === 'refresh' || event.type === 'typing') onEvent(event);
        }
      }
    } catch {
      // The inbox and visitor conversation both keep polling when streaming fails.
    } finally {
      clearTimeout(idle);
      controller.abort();
      if (!stopped) {
        onConnection(false);
        retry = setTimeout(connect, delay);
        delay = Math.min(delay * 2, 30000);
      }
    }
  }
  connect();
  return () => {
    stopped = true;
    clearTimeout(retry);
    clearTimeout(idle);
    controller?.abort();
  };
}
