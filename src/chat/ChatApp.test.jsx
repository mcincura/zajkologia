import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ChatApp from './ChatApp';
import { chatRequest, chatSessionExpired } from './chatApi';
import { chatAppSession, loginChatApp, logoutChatApp } from './chatAppSession';

vi.mock('./chatApi', () => ({
  chatSessionExpired: 'chat-session-expired',
  chatRequest: vi.fn(),
  listenToChat: vi.fn(() => () => {}),
}));
vi.mock('./chatAppSession', () => ({
  isStandalone: true,
  chatAppSession: vi.fn(),
  loginChatApp: vi.fn(),
  logoutChatApp: vi.fn(),
}));
vi.mock('./ChatInstall', () => ({
  default: ({ authenticated }) => <button>{authenticated ? 'Zapnúť hlásenia' : 'Pridať na plochu'}</button>,
}));

const main = '/admin/chat?app=1';
const first = { id: 1, unreadCount: 0, lastMessage: message(10, 'Prvá správa') };
const archived = { id: 123, archived: true, unreadCount: 1, lastMessage: message(20, 'Otázka z archívu') };
function message(id, text) {
  return { id, text, sender: 'visitor', createdAt: '2026-07-14T12:31:22Z' };
}

let channel;
let worker;
function openThread(threadId) {
  act(() => worker.dispatchEvent(new MessageEvent('message', { data: { type: 'open-chat', threadId } })));
}

beforeEach(() => {
  vi.clearAllMocks();
  history.replaceState(null, '', main);
  worker = new EventTarget();
  vi.stubGlobal('BroadcastChannel', class {
    constructor() { channel = this; }
    postMessage = vi.fn();
    close = vi.fn();
  });
  vi.stubGlobal('navigator', Object.create(navigator, {
    serviceWorker: { value: worker },
    setAppBadge: { value: vi.fn() },
    clearAppBadge: { value: vi.fn() },
  }));
  chatAppSession.mockResolvedValue({ isAuthenticated: true });
  loginChatApp.mockResolvedValue({ isAuthenticated: true });
  logoutChatApp.mockResolvedValue(undefined);
  chatRequest.mockImplementation(async (path, { data }) => {
    if (path.startsWith('/admin/threads?')) return { threads: [first], unreadCount: 3 };
    if (path.startsWith('/admin/threads/404/')) throw new Error('Konverzácia už nie je dostupná.');
    const thread = path.startsWith('/admin/threads/123/') ? archived : first;
    if (path.endsWith('/read')) return { thread: { ...thread, unreadCount: 0 } };
    if (data?.text) return { thread, message: { ...message(21, data.text), sender: 'admin' } };
    return { thread, messages: [thread.lastMessage] };
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  history.replaceState(null, '', '/');
});

describe('home-screen chat', () => {
  it('keeps the tapped thread through login, looks it up outside page one, and can reply', async () => {
    const user = userEvent.setup();
    history.replaceState(null, '', main + '&thread=123');
    chatAppSession.mockResolvedValue({ isAuthenticated: false });
    render(<ChatApp />);
    const username = await screen.findByLabelText('Prihlasovacie meno');
    expect(username).toHaveValue('admin');
    expect(username).toHaveAttribute('autocomplete', 'username');
    const password = screen.getByLabelText('Heslo');
    expect(password).toHaveAttribute('autocomplete', 'current-password');
    expect(password).toHaveAttribute('type', 'password');
    expect(chatRequest).not.toHaveBeenCalled();
    await user.type(password, 'test{Enter}');
    expect(loginChatApp).toHaveBeenCalledWith('admin', 'test');
    expect(await screen.findByRole('log')).toHaveTextContent('Otázka z archívu');
    expect(location.search).toBe('?app=1');
    expect(screen.getByRole('button', { name: 'Archív' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Zapnúť hlásenia' })).toBeVisible();
    expect(chatRequest).toHaveBeenCalledWith('/admin/threads/123/read', expect.objectContaining({ data: { messageId: 20 } }));
    expect(chatRequest).not.toHaveBeenCalledWith('/admin/threads/1/read', expect.anything());
    await user.type(screen.getByLabelText('Správa'), 'Moja odpoveď{Enter}');
    await waitFor(() => expect(chatRequest).toHaveBeenCalledWith('/admin/threads/123/messages',
      expect.objectContaining({ data: expect.objectContaining({ text: 'Moja odpoveď' }) })));
  });

  it('switches on warm taps, keeps drafts on repeated taps, and never treats invalid IDs as paths', async () => {
    const user = userEvent.setup();
    render(<ChatApp />);
    await user.click(await screen.findByRole('button', { name: /Návštevník #1/ }));
    await user.type(screen.getByLabelText('Správa'), 'Draft');
    for (const id of [1, '1/../../2', 0, -1, null, 2 ** 54]) openThread(id);
    expect(screen.getByLabelText('Správa')).toHaveValue('Draft');
    openThread(123);
    expect(await screen.findByRole('log')).toHaveTextContent('Otázka z archívu');
    expect(screen.getByLabelText('Správa')).toHaveValue('');
    expect(chatRequest.mock.calls.some(([path]) => path.includes('..'))).toBe(false);
  });

  it('does not acknowledge missing threads or enable a reply, and allows return to the inbox', async () => {
    const user = userEvent.setup();
    history.replaceState(null, '', main + '&thread=404');
    render(<ChatApp />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Konverzácia už nie je dostupná.');
    expect(screen.queryByLabelText('Správa')).toBeNull();
    expect(chatRequest.mock.calls.some(([path]) => path.endsWith('/read'))).toBe(false);
    await user.click(screen.getByRole('button', { name: 'Späť na konverzácie' }));
    expect(location.search).toBe('?app=1');
    expect(screen.getByText('Vyberte konverzáciu')).toBeVisible();
  });

  it('only acknowledges a notification after the app becomes visible', async () => {
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    history.replaceState(null, '', main + '&thread=123');
    render(<ChatApp />);
    expect(await screen.findByRole('log')).toHaveTextContent('Otázka z archívu');
    expect(chatRequest).not.toHaveBeenCalledWith('/admin/threads/123/read', expect.anything());
    expect(navigator.setAppBadge).not.toHaveBeenCalled();
    hidden.mockReturnValue(false);
    act(() => document.dispatchEvent(new Event('visibilitychange')));
    await waitFor(() => expect(chatRequest).toHaveBeenCalledWith('/admin/threads/123/read',
      expect.objectContaining({ data: { messageId: 20 } })));
  });

  it('keeps a new notification open if archiving the previous thread finishes late', async () => {
    const user = userEvent.setup();
    render(<ChatApp />);
    await user.click(await screen.findByRole('button', { name: /Návštevník #1/ }));
    let finish;
    const archive = new Promise(resolve => { finish = resolve; });
    const request = chatRequest.getMockImplementation();
    chatRequest.mockImplementation((path, options) => path.endsWith('/state') ? archive : request(path, options));
    await user.click(screen.getByRole('button', { name: 'Archivovať' }));
    openThread(123);
    await screen.findByText('Otázka z archívu');
    await act(async () => finish({ thread: { ...first, archived: true } }));
    expect(screen.getByRole('log')).toHaveTextContent('Otázka z archívu');
  });

  it('aborts a superseded request before showing or acknowledging the old conversation', async () => {
    const user = userEvent.setup();
    render(<ChatApp />);
    const row = await screen.findByRole('button', { name: /Návštevník #1/ });
    let resolve;
    const slow = new Promise(done => { resolve = done; });
    const request = chatRequest.getMockImplementation();
    chatRequest.mockImplementation((path, options) => path === '/admin/threads/123/messages' ? slow : request(path, options));
    openThread(123);
    await user.click(row);
    await act(async () => resolve({ thread: archived, messages: [archived.lastMessage] }));
    expect(await screen.findByRole('log')).toHaveTextContent('Prvá správa');
    expect(chatRequest).not.toHaveBeenCalledWith('/admin/threads/123/read', expect.anything());
  });

  it('updates the app badge and closes access on sign-out, including across tabs', async () => {
    const user = userEvent.setup();
    render(<ChatApp />);
    await waitFor(() => expect(navigator.setAppBadge).toHaveBeenCalledWith(3));
    await user.click(screen.getByRole('button', { name: 'Odhlásiť sa' }));
    expect(logoutChatApp).toHaveBeenCalledOnce();
    expect(channel.postMessage).toHaveBeenCalledWith('logout');
    await user.type(await screen.findByLabelText('Heslo'), 'test{Enter}');
    await screen.findByText('Prvá správa');
    act(() => channel.onmessage({ data: 'logout' }));
    expect(screen.queryByText('Prvá správa')).toBeNull();
    expect(screen.getByLabelText('Heslo')).toHaveValue('');
    expect(navigator.clearAppBadge).toHaveBeenCalled();
  });

  it('does not let a late session check restore access after the session expired', async () => {
    let finish;
    chatAppSession.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    render(<ChatApp />);
    act(() => window.dispatchEvent(new Event(chatSessionExpired)));
    await act(async () => finish({ isAuthenticated: true }));
    expect(screen.getByRole('alert')).toHaveTextContent('Prihlásenie vypršalo.');
    expect(chatRequest).not.toHaveBeenCalled();
  });

  it('can retry a failed session check without re-entering credentials or losing the target', async () => {
    const user = userEvent.setup();
    chatAppSession.mockRejectedValueOnce(new Error('Spojenie sa prerušilo.'));
    history.replaceState(null, '', main + '&thread=123');
    render(<ChatApp />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Spojenie sa prerušilo.');
    await user.click(screen.getByRole('button', { name: 'Skúsiť znova' }));
    expect(await screen.findByRole('log')).toHaveTextContent('Otázka z archívu');
    expect(loginChatApp).not.toHaveBeenCalled();
  });

  it('follows keyboard resize and pan, leaving pinch zoom to the browser', async () => {
    const viewport = Object.assign(new EventTarget(), { height: 812, offsetTop: 0, scale: 1 });
    vi.stubGlobal('visualViewport', viewport);
    render(<ChatApp />);
    const main = screen.getByRole('main');
    await screen.findByText('Prvá správa');
    expect(main.style.getPropertyValue('--app-height')).toBe('812px');
    viewport.height = 338;
    viewport.dispatchEvent(new Event('resize'));
    viewport.offsetTop = 34;
    viewport.dispatchEvent(new Event('scroll'));
    expect(main.style.getPropertyValue('--app-height')).toBe('338px');
    expect(main.style.getPropertyValue('--app-top')).toBe('34px');
    viewport.scale = 2;
    viewport.height = 169;
    viewport.dispatchEvent(new Event('resize'));
    expect(main.style.getPropertyValue('--app-height')).toBe('338px');
  });
});
