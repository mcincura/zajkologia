import { afterEach, describe, expect, it, vi } from 'vitest';
import { chatRequest, chatSessionExpired, listenToChat } from './chatApi';

vi.mock('../api/client', () => ({ apiUrl: path => path }));
const token = 'ab'.repeat(32);

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('private chat transport', () => {
  it('uses separate credentials and leaves the multipart boundary to the browser', async () => {
    const fetch = vi.fn(async () => Response.json({ ok: true }));
    vi.stubGlobal('fetch', fetch);
    const data = new FormData();
    data.append('text', 'Ahoj!');
    await chatRequest('/visitor/messages', { token, data });
    const [url, visitor] = fetch.mock.calls[0];
    expect(url).toBe('/api/chat/visitor/messages');
    expect(visitor.credentials).toBe('omit');
    expect(visitor.headers).toEqual({ Authorization: 'Bearer ' + token, 'X-Chat-Request': '1' });
    expect(visitor.body).toBe(data);
    await chatRequest('/admin/threads/1/messages', { data: { text: 'Dobrý deň!' } });
    const admin = fetch.mock.calls[1][1];
    expect(admin.credentials).toBe('include');
    expect(admin.headers.Authorization).toBeUndefined();
    expect(admin.headers['Content-Type']).toBe('application/json');
  });

  it('invalidates an admin screen on session expiry only for admin requests', async () => {
    const listener = vi.fn();
    window.addEventListener(chatSessionExpired, listener);
    try {
      vi.stubGlobal('fetch', async () => Response.json({ error: 'unauthorized' }, { status: 401 }));
      await expect(chatRequest('/visitor', { token })).rejects.toMatchObject({ status: 401 });
      expect(listener).not.toHaveBeenCalled();
      await expect(chatRequest('/admin/unread')).rejects.toMatchObject({ code: 'unauthorized' });
      expect(listener).toHaveBeenCalledOnce();
    } finally {
      window.removeEventListener(chatSessionExpired, listener);
    }
  });

  it('handles chunked event frames and reconnects after a closed stream until stopped', async () => {
    vi.useFakeTimers();
    const event = vi.fn();
    const status = vi.fn();
    const fetch = vi.fn(async () => new Response(new ReadableStream({
      start(controller) {
        for (const part of [': connected\n\ndata: {"type":"ref', 'resh","threadId":12}\r\n\r\n']) {
          controller.enqueue(new TextEncoder().encode(part));
        }
        controller.close();
      },
    }), { headers: { 'Content-Type': 'text/event-stream; charset=utf-8' } }));
    vi.stubGlobal('fetch', fetch);
    const stop = listenToChat('/visitor', token, event, status);
    await vi.advanceTimersByTimeAsync(1);
    expect(event).toHaveBeenCalledWith({ type: 'refresh', threadId: 12 });
    expect(status.mock.calls).toEqual([[true], [false]]);
    await vi.advanceTimersByTimeAsync(1600);
    expect(fetch).toHaveBeenCalledTimes(2);
    stop();
    expect(vi.getTimerCount()).toBe(0);
  });
});
