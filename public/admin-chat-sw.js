// Push only. Leave all pages, authentication and private chat media on the network.
self.addEventListener('install', event => event.waitUntil(self.skipWaiting()));
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));

function safeThreadId(value) {
  return Number.isSafeInteger(value) && value > 0 ? value : null;
}

async function updateBadge(count) {
  if (!Number.isSafeInteger(count) || count < 0) return;
  try {
    if (count) await self.navigator.setAppBadge?.(count);
    else await self.navigator.clearAppBadge?.();
  } catch { /* The notification works independently of the badge. */ }
}

self.addEventListener('push', event => {
  let payload;
  try { payload = event.data?.json(); } catch { /* Still show a generic notification. */ }
  const test = payload?.type === 'test';
  const threadId = payload?.type === 'chat' ? safeThreadId(payload.threadId) : null;
  const notification = self.registration.showNotification('Zajkológia · Chat', {
    body: test ? 'Skúšobné hlásenie. Všetko funguje.' : 'Máte novú správu.',
    icon: '/icon-192.png',
    tag: test ? 'chat-test' : 'chat-' + (threadId || 'inbox'),
    renotify: true,
    data: { threadId },
  });
  event.waitUntil(Promise.all([notification, updateBadge(payload?.unreadCount)]));
});

async function tellApp(client, threadId) {
  const message = { type: 'open-chat', threadId };
  if (!self.MessageChannel) {
    client.postMessage(message);
    return true;
  }
  // A window can be focusable before React has mounted its message listener.
  const channel = new self.MessageChannel();
  let timeout;
  try {
    const received = new Promise(resolve => {
      channel.port1.onmessage = event => resolve(event.data === 'received');
      timeout = setTimeout(() => resolve(false), 1500);
    });
    client.postMessage(message, [channel.port2]);
    return await received;
  } finally {
    clearTimeout(timeout);
    channel.port1.close();
  }
}

async function openChat(threadId) {
  const target = '/admin/chat?app=1' + (threadId ? '&thread=' + threadId : '');
  const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  for (const client of windows) {
    const url = new URL(client.url);
    if (url.origin !== self.location.origin || !/^\/admin\/chat\/?$/.test(url.pathname)
      || url.searchParams.get('app') !== '1' || client.frameType === 'nested') continue;
    try {
      if (!client.focused) await client.focus();
      if (await tellApp(client, threadId)) return;
      if (await client.navigate(target)) return;
    } catch { /* A closed or discarded window may no longer be focusable. */ }
  }
  return self.clients.openWindow(target);
}

self.addEventListener('notificationclick', event => {
  event.notification.close();
  event.waitUntil(openChat(safeThreadId(event.notification.data?.threadId)));
});
