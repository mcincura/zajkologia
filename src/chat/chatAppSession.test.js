import { afterEach, describe, expect, it, vi } from 'vitest';
import { chatRequest, chatSessionExpired, listenToChat } from './chatApi';
import { chatAppSession, loginChatApp, logoutChatApp } from './chatAppSession';
import { deviceToken, saveDevice } from './chatDevice';
import { disableLocalChatPush } from './chatPush';

vi.mock('../api/client', () => ({ apiUrl: path => path }));
vi.mock('./chatPush', () => ({ disableLocalChatPush: vi.fn() }));

const device = 'fa'.repeat(32);
const visitor = 'de'.repeat(32);
const login = { username: 'admin', isAuthenticated: true, token: device };

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  localStorage.clear();
  history.replaceState({}, '', '/');
});

describe('installed chat session', () => {
  it('sends only chat credentials even on a browser blocking cross-site cookies', async () => {
    history.replaceState({}, '', '/admin/chat?app=1');
    const fetch = vi.fn(async () => Response.json({ ok: true }));
    vi.stubGlobal('fetch', fetch);
    expect(await chatAppSession()).toEqual({ isAuthenticated: false });
    expect(fetch).not.toHaveBeenCalled();
    fetch.mockResolvedValueOnce(Response.json(login));
    expect(await loginChatApp('admin', 'example')).toEqual({ isAuthenticated: true, username: 'admin' });
    expect(fetch.mock.calls[0][1].credentials).toBe('omit');
    expect(fetch.mock.calls[0][1].headers.Authorization).toBeUndefined();
    await chatAppSession();
    await chatRequest('/admin/threads/3/messages');
    const cancel = listenToChat('/admin', undefined, vi.fn(), vi.fn());
    cancel();
    for (const [url, options] of fetch.mock.calls.slice(1)) {
      expect(url).not.toContain(device);
      expect(options.credentials).toBe('omit');
      expect(options.headers.Authorization).toBe('Bearer chat_' + device);
    }
    await chatRequest('/visitor/messages', { token: visitor });
    expect(fetch.mock.calls.at(-1)[1].headers.Authorization).toBe('Bearer ' + visitor);
    history.replaceState({}, '', '/admin/chat');
    await chatRequest('/admin/threads');
    expect(fetch.mock.calls.at(-1)[1].headers.Authorization).toBeUndefined();
    expect(fetch.mock.calls.at(-1)[1].credentials).toBe('include');
  });

  it('drops stale sessions without signing out an already renewed device', async () => {
    history.replaceState({}, '', '/admin/chat?app=1');
    saveDevice(device);
    const expired = vi.fn();
    window.addEventListener(chatSessionExpired, expired);
    try {
      vi.stubGlobal('fetch', async () => Response.json({ error: 'unauthorized' }, { status: 401 }));
      const pending = chatAppSession();
      await Promise.resolve();
      saveDevice(visitor);
      expect((await pending).isAuthenticated).toBe(false);
      expect(deviceToken()).toBe(visitor);
      expect(expired).not.toHaveBeenCalled();
      expect((await chatAppSession()).isAuthenticated).toBe(false);
      expect(deviceToken()).toBe(null);
      expect(expired).toHaveBeenCalledOnce();
    } finally {
      window.removeEventListener(chatSessionExpired, expired);
    }
  });

  it('removes credentials and the local subscription even if logout goes offline', async () => {
    history.replaceState({}, '', '/admin/chat?app=1');
    saveDevice(device);
    const fetch = vi.fn(async () => { throw new Error('offline'); });
    vi.stubGlobal('fetch', fetch);
    disableLocalChatPush.mockResolvedValueOnce(true);
    await expect(logoutChatApp()).rejects.toThrow('Server nepotvrdil');
    expect(fetch.mock.calls[0][1].headers.Authorization).toBe('Bearer chat_' + device);
    expect(deviceToken()).toBe(null);
    expect(disableLocalChatPush).toHaveBeenCalledOnce();
  });

  it('retries a failed unsubscribe on next launch without retaining a login credential', async () => {
    history.replaceState({}, '', '/admin/chat?app=1');
    saveDevice(device);
    vi.stubGlobal('fetch', async () => { throw new Error('offline'); });
    disableLocalChatPush.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    await expect(logoutChatApp()).rejects.toThrow('Hlásenia môžu byť stále aktívne');
    expect(deviceToken()).toBe(null);
    expect(await chatAppSession()).toEqual({ isAuthenticated: false });
    expect(disableLocalChatPush).toHaveBeenCalledTimes(2);
    expect(localStorage.length).toBe(0);
  });
});
