const storageKey = 'zajkologia-chat-device-v1';
export const chatSessionExpired = 'zajkologia:admin-session-expired';

export const isStandalone = typeof window !== 'undefined' && Boolean(
  window.navigator.standalone || window.matchMedia?.('(display-mode: standalone)').matches
);

export function isChatWindow() {
  return typeof window !== 'undefined' && /^\/admin\/chat\/?$/.test(location.pathname)
    && (isStandalone || new URLSearchParams(location.search).get('app') === '1');
}

export function deviceToken() {
  try {
    const value = localStorage.getItem(storageKey);
    return /^[a-f0-9]{64}$/.test(value) ? value : null;
  } catch {
    return null;
  }
}

export function saveDevice(token) {
  try {
    if (/^[a-f0-9]{64}$/.test(token)) {
      localStorage.setItem(storageKey, token);
      if (deviceToken() === token) return;
    }
  } catch { /* Explain disabled storage on the sign-in screen. */ }
  throw new Error('Na prihlásenie povoľte ukladanie údajov pre túto stránku.');
}

export function forgetDevice(token) {
  if (token && token === deviceToken()) localStorage.removeItem(storageKey);
}

if (isChatWindow()) {
  window.addEventListener('storage', event => {
    if (event.key === null || (event.key === storageKey && event.oldValue)) {
      window.dispatchEvent(new Event(chatSessionExpired));
    }
  });
}
