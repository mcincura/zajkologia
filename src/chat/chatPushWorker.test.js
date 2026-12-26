import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const source = readFileSync('public/admin-chat-sw.js', 'utf8');
let worker, events;

beforeEach(() => {
  events = {};
  worker = {
    addEventListener: (type, handler) => { events[type] = handler; },
    location: { origin: 'https://example.test' },
    registration: { showNotification: vi.fn(async () => {}) },
    navigator: { setAppBadge: vi.fn(), clearAppBadge: vi.fn() },
    clients: { matchAll: vi.fn(async () => []), openWindow: vi.fn() },
  };
  runInNewContext(source, { self: worker, URL, setTimeout, clearTimeout });
});

async function dispatch(type, options) {
  let pending;
  events[type]({ ...options, waitUntil(task) { pending = task; } });
  await pending;
}

describe('admin push worker', () => {
  it('displays a generic notification and badge, never handles fetches or displays message text', async () => {
    expect(events.fetch).toBeUndefined();
    const payload = { type: 'chat', threadId: 73, unreadCount: 2, text: 'private message', name: 'private name' };
    await dispatch('push', { data: { json: () => payload } });
    const show = worker.registration.showNotification;
    expect(show).toHaveBeenCalledWith('Zajkológia · Chat', expect.objectContaining({ data: { threadId: 73 } }));
    expect(JSON.stringify(show.mock.calls)).not.toContain('private');
    expect(worker.navigator.setAppBadge).toHaveBeenCalledWith(2);
  });

  it('shows malformed and test notifications even without a working badge API', async () => {
    worker.navigator.clearAppBadge.mockRejectedValue(new Error('denied'));
    await dispatch('push', { data: { json: () => ({ type: 'test', threadId: 5, unreadCount: 0 }) } });
    await dispatch('push', { data: { json: () => { throw new Error('invalid'); } } });
    expect(worker.registration.showNotification).toHaveBeenCalledTimes(2);
    expect(worker.registration.showNotification.mock.calls[0][1].data).toEqual({ threadId: null });
    expect(worker.navigator.clearAppBadge).toHaveBeenCalledOnce();
  });

  it('focuses and messages the open app without navigating away from an ordinary admin page', async () => {
    const app = { url: 'https://example.test/admin/chat?app=1', focus: vi.fn(), postMessage: vi.fn() };
    const admin = { url: 'https://example.test/admin/chat', focus: vi.fn(), postMessage: vi.fn() };
    worker.clients.matchAll.mockResolvedValue([admin, app]);
    const notification = { close: vi.fn(), data: { threadId: 73 } };
    await dispatch('notificationclick', { notification });
    expect(notification.close).toHaveBeenCalledOnce();
    expect(app.focus).toHaveBeenCalledOnce();
    expect(app.postMessage).toHaveBeenCalledWith({ type: 'open-chat', threadId: 73 });
    expect(admin.focus).not.toHaveBeenCalled();
    expect(worker.clients.openWindow).not.toHaveBeenCalled();
  });

  it('deep links only to a validated thread in the chat app, even if focus fails', async () => {
    worker.clients.matchAll.mockResolvedValue([{ url: 'https://example.test/admin/chat?app=1', focus: vi.fn().mockRejectedValue(new Error('closed')) }]);
    for (const threadId of [42, '1&token=secret', null]) {
      await dispatch('notificationclick', { notification: { close: vi.fn(), data: { threadId } } });
    }
    expect(worker.clients.openWindow.mock.calls).toEqual([
      ['/admin/chat?app=1&thread=42'], ['/admin/chat?app=1'], ['/admin/chat?app=1'],
    ]);
  });

  it('navigates a still-loading app to the thread if the listener has not mounted', async () => {
    vi.useFakeTimers();
    try {
      worker.MessageChannel = class {
        port1 = { close: vi.fn() };
        port2 = {};
      };
      runInNewContext(source, { self: worker, URL, setTimeout, clearTimeout });
      const client = {
        url: 'https://example.test/admin/chat?app=1', focused: true,
        postMessage: vi.fn(), navigate: vi.fn(async () => true),
      };
      worker.clients.matchAll.mockResolvedValue([client]);
      const click = dispatch('notificationclick', { notification: { close: vi.fn(), data: { threadId: 7 } } });
      await vi.advanceTimersByTimeAsync(1500);
      await click;
      expect(client.navigate).toHaveBeenCalledWith('/admin/chat?app=1&thread=7');
      expect(worker.clients.openWindow).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
});
