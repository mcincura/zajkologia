import { chatRequest } from './chatApi';
import { deviceToken, isChatWindow } from './chatDevice';

const scope = '/admin/chat';
let installPrompt;
let logoutVersion = 0;

function onPrompt(event) {
  event.preventDefault();
  installPrompt = event;
}

function clearPrompt() {
  installPrompt = null;
}

// Called before React mounts. A prompt captured on the storefront would install the wrong app.
export function captureInstallPrompt() {
  if (!isChatWindow()) return;
  window.addEventListener('beforeinstallprompt', onPrompt);
  window.addEventListener('appinstalled', clearPrompt);
}

export function canPromptInstall() {
  return Boolean(installPrompt);
}

export async function promptInstall() {
  if (!installPrompt) return false;
  const event = installPrompt;
  clearPrompt();
  const choice = await event.prompt() || await event.userChoice;
  return choice?.outcome === 'accepted';
}

function decodeKey(publicKey) {
  const base64 = publicKey.replace(/-/g, '+').replace(/_/g, '/');
  const bytes = Uint8Array.from(atob(base64), char => char.charCodeAt(0));
  if (bytes.length !== 65 || bytes[0] !== 4) throw new Error('Invalid public key');
  return bytes;
}

async function existingChatWorker() {
  const registration = await navigator.serviceWorker?.getRegistration(scope);
  return registration?.scope === new URL(scope, location.origin).href ? registration : null;
}

async function chatWorker() {
  const serviceWorker = navigator.serviceWorker;
  // An installed worker remains usable for a local opt-out while the network is down.
  const registration = await serviceWorker.register('/admin-chat-sw.js', { scope }).catch(existingChatWorker);
  if (!registration) throw new Error('Worker unavailable');
  if (registration.active) return registration;

  // ready can remain pending indefinitely when the initial worker fails to activate.
  let timer;
  try {
    const ready = await Promise.race([
      serviceWorker.ready,
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Worker timeout')), 15000); }),
    ]);
    if (ready.scope !== registration.scope) throw new Error('Unexpected worker scope');
    return ready;
  } finally {
    clearTimeout(timer);
  }
}

export async function checkChatPush(signal) {
  if (!navigator.serviceWorker || !window.PushManager || !window.Notification || window.isSecureContext === false) {
    return { state: 'unsupported' };
  }
  const registration = await chatWorker();
  const manager = registration.pushManager;
  if (!manager?.subscribe) return { state: 'unsupported' };
  const subscription = await manager.getSubscription();
  const device = { manager, subscription };
  if (Notification.permission === 'denied') return { ...device, state: 'denied' };
  try {
    const { publicKey } = await chatRequest('/admin/push/key', { signal });
    const key = decodeKey(publicKey);
    const previousKey = subscription?.options?.applicationServerKey;
    if (previousKey && (previousKey.byteLength !== key.length || !new Uint8Array(previousKey).every((byte, i) => byte === key[i]))) {
      return { ...device, state: 'outdated' };
    }
    if (!subscription) return { ...device, key, state: 'off' };

    // An existing browser subscription alone never authorizes re-enrollment after sign-out.
    const { subscribed } = await chatRequest('/admin/push/status', { data: { endpoint: subscription.endpoint }, signal });
    return { ...device, key, state: subscribed && Notification.permission === 'granted' ? 'on' : 'disconnected' };
  } catch {
    return { ...device, state: 'unavailable' };
  }
}

export async function enableChatPush({ manager, key }) {
  const version = logoutVersion;
  const account = deviceToken();
  // Subscribe directly in the click handler. WebKit requires a fresh user gesture.
  const subscription = await manager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  if (version !== logoutVersion || account !== deviceToken()) {
    await subscription.unsubscribe();
    throw new Error('Signed out');
  }
  const { subscribed } = await chatRequest('/admin/push/subscribe', {
    data: { subscription: subscription.toJSON() },
  });
  if (!subscribed) throw new Error('Subscription failed');
  return { manager, key, subscription, state: 'on' };
}

export async function testChatPush(subscription) {
  try {
    return await chatRequest('/admin/push/test', { data: { endpoint: subscription.endpoint } });
  } catch (error) {
    // The push provider rejected this endpoint permanently. Request a fresh one on the next tap.
    if (error.code === 'push_subscription_expired') await subscription.unsubscribe();
    throw error;
  }
}

async function unsubscribeLocal(subscription, worker) {
  const registration = subscription ? null : await worker;
  const current = subscription || await registration?.pushManager?.getSubscription();
  return !current || current.unsubscribe();
}

export async function disableLocalChatPush(subscription) {
  logoutVersion += 1;
  const worker = existingChatWorker();
  const [local] = await Promise.allSettled([
    unsubscribeLocal(subscription, worker),
    worker.then(async registration => {
      const alerts = await registration?.getNotifications?.();
      alerts?.forEach(item => item.close());
    }),
    Promise.resolve().then(() => navigator.clearAppBadge?.()),
  ]);
  return local.status === 'fulfilled' && local.value;
}

export async function turnOffChatPush(subscription) {
  const [server, local] = await Promise.allSettled([
    chatRequest('/admin/push/unsubscribe', { data: { endpoint: subscription.endpoint } }),
    disableLocalChatPush(subscription),
  ]);
  if (server.status === 'fulfilled' && server.value.subscribed === false) return;
  if (!local.value) throw new Error('Unsubscribe failed');
  return 'local';
}
