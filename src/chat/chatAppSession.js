import { chatRequest } from './chatApi';
import { deviceToken, forgetDevice, saveDevice } from './chatDevice';
import { disableLocalChatPush } from './chatPush';

export { isStandalone } from './chatDevice';

const retryKey = 'zajkologia-chat-unsubscribe';
const pendingMessage = 'Hlásenia môžu byť stále aktívne. Pripojte sa na internet alebo ich vypnite v nastaveniach zariadenia.';
let cleanup;

async function retryUnsubscribe() {
  // The installation guide must still open in a browser with storage blocked.
  try {
    if (!localStorage.getItem(retryKey)) return true;
  } catch {
    return true;
  }
  cleanup ??= disableLocalChatPush().then(done => {
    if (done) localStorage.removeItem(retryKey);
    return done;
  }).finally(() => { cleanup = null; });
  return cleanup;
}

window.addEventListener('online', () => { void retryUnsubscribe().catch(() => {}); });

export async function chatAppSession() {
  if (!await retryUnsubscribe()) throw new Error(pendingMessage);
  const token = deviceToken();
  if (!token) return { isAuthenticated: false };
  try {
    const me = await chatRequest('/admin/device');
    return token === deviceToken() ? me : { isAuthenticated: false };
  } catch (error) {
    if (error.status === 401) return { isAuthenticated: false };
    throw error;
  }
}

export async function loginChatApp(username, password) {
  if (!await retryUnsubscribe()) throw new Error(pendingMessage);
  const result = await chatRequest('/device/login', { data: { username, password } });
  saveDevice(result.token);
  return { isAuthenticated: true, username: result.username };
}

export async function logoutChatApp() {
  const token = deviceToken();
  // Snapshot credentials for the revocation request, then clear the phone immediately.
  try { localStorage.setItem(retryKey, '1'); } catch { /* Still attempt both revocations. */ }
  const revoke = token && chatRequest('/admin/device/logout', { data: {} });
  forgetDevice(token);
  const [server, local] = await Promise.allSettled([revoke, disableLocalChatPush()]);
  const remoteFailure = server.status === 'rejected' && server.reason.status !== 401;
  if (local.value || !remoteFailure) localStorage.removeItem(retryKey);
  else throw new Error(pendingMessage);
  if (remoteFailure) {
    throw new Error('Odhlásili ste sa v zariadení. Server nepotvrdil odhlásenie.');
  }
}
