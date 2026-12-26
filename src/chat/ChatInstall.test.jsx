import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { chatRequest } from './chatApi';
import { captureInstallPrompt, disableLocalChatPush } from './chatPush';
import ChatInstall from './ChatInstall';

vi.mock('./chatApi', () => ({ chatRequest: vi.fn() }));

const publicKey = btoa(String.fromCharCode(4) + 'x'.repeat(64)).replace(/=/g, '');
const endpoint = 'https://push.example.test/device';
const serialized = { endpoint, keys: { auth: 'example', p256dh: 'example' } };
let subscription, manager, worker, current, active;

beforeEach(() => {
  history.replaceState(null, '', '/admin/chat?app=1');
  current = null;
  active = false;
  subscription = {
    endpoint,
    toJSON: () => serialized,
    unsubscribe: vi.fn(async () => { current = null; return true; }),
  };
  vi.stubGlobal('Notification', { permission: 'default' });
  vi.stubGlobal('PushManager', class {});
  vi.stubGlobal('isSecureContext', true);
  manager = {
    getSubscription: vi.fn(async () => current),
    subscribe: vi.fn(async () => {
      Notification.permission = 'granted';
      current = subscription;
      return subscription;
    }),
  };
  worker = { scope: location.origin + '/admin/chat', active: {}, pushManager: manager, getNotifications: vi.fn(async () => []) };
  Object.defineProperties(navigator, {
    serviceWorker: { configurable: true, value: { register: vi.fn(async () => worker), getRegistration: vi.fn(async () => worker) } },
    clearAppBadge: { configurable: true, value: vi.fn() },
  });
  vi.mocked(chatRequest).mockReset().mockImplementation(async path => {
    if (path === '/admin/push/key') return { publicKey };
    if (path === '/admin/push/subscribe') active = true;
    if (path === '/admin/push/unsubscribe') active = false;
    return { subscribed: active };
  });
});

afterEach(() => {
  history.replaceState(null, '', '/');
  delete navigator.serviceWorker;
  delete navigator.clearAppBadge;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('chat installation', () => {
  it('shows a public iPhone setup QR in desktop admin, keeping the open store tab intact', async () => {
    history.replaceState(null, '', '/admin/orders');
    render(<ChatInstall />);
    await userEvent.click(screen.getByRole('button', { name: 'Add to Home' }));
    expect(screen.getByRole('img', { name: /QR kód/ })).toHaveAttribute('src', '/admin-chat-install.png');
    expect(screen.getByRole('link', { name: /počítači/ })).toHaveAttribute('href', '/admin/chat?app=1&install=1');
    expect(location.pathname).toBe('/admin/orders');
  });

  it('keeps notification controls off the store admin and off the signed-out app', () => {
    history.replaceState(null, '', '/admin/orders');
    const { rerender } = render(<ChatInstall />);
    expect(screen.getByRole('button', { name: 'Add to Home' })).toBeVisible();
    history.replaceState(null, '', '/admin/chat?app=1');
    rerender(<ChatInstall authenticated={false} />);
    expect(screen.getAllByRole('button')).toHaveLength(1);
    rerender(<ChatInstall installed authenticated={false} />);
    expect(screen.queryByRole('button')).toBeNull();
    expect(navigator.serviceWorker.register).not.toHaveBeenCalled();
    expect(chatRequest).not.toHaveBeenCalled();
  });

  it('opens the iPhone guide once on arriving from admin and preserves the chat URL', async () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (iPhone) CriOS/130');
    history.replaceState(null, '', '/admin/chat?app=1&install=1&thread=42');
    render(<ChatInstall />);
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent(/Zdieľať.*Pridať na plochu.*Otvoriť ako webovú apku.*Pridať/);
    expect(location.search).toBe('?app=1&thread=42');
    await userEvent.click(screen.getByRole('button', { name: 'Zavrieť' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getAllByRole('button')).toHaveLength(1);
    expect(navigator.serviceWorker.register).not.toHaveBeenCalled();
  });

  it('uses the dedicated Chromium prompt captured before React mounts, once and only after a gesture', async () => {
    captureInstallPrompt();
    const event = new Event('beforeinstallprompt', { cancelable: true });
    event.prompt = vi.fn(async () => ({ outcome: 'accepted' }));
    window.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    render(<ChatInstall authenticated={false} />);
    expect(event.prompt).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Add to Home' }));
    expect(event.prompt).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('status')).toHaveTextContent('Chat bol pridaný');
  });
});

describe('chat notifications', () => {
  it('explains unavailable iOS push without sending an API request or prompting', async () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('iPhone');
    vi.stubGlobal('PushManager', undefined);
    render(<ChatInstall installed />);
    await userEvent.click(await screen.findByRole('button', { name: 'Hlásenia nedostupné' }));
    expect(screen.getByRole('dialog')).toHaveTextContent('16.4');
    expect(chatRequest).not.toHaveBeenCalled();
    expect(manager.subscribe).not.toHaveBeenCalled();
  });

  it('waits for the initial worker before offering push on a dedicated browser tab', async () => {
    let activate;
    worker.active = null;
    navigator.serviceWorker.ready = new Promise(resolve => { activate = resolve; });
    render(<ChatInstall />);
    await waitFor(() => expect(navigator.serviceWorker.register).toHaveBeenCalled());
    expect(screen.getByRole('button', { name: 'Kontrolujem…' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Add to Home' })).toBeVisible();
    await act(() => activate(worker));
    expect(screen.getByRole('button', { name: 'Zapnúť hlásenia' })).toBeEnabled();
    expect(manager.subscribe).not.toHaveBeenCalled();
  });

  it('prepares the worker and key first, subscribes directly on tap, tests and opts out', async () => {
    const user = userEvent.setup();
    render(<ChatInstall installed />);
    const button = await screen.findByRole('button', { name: 'Zapnúť hlásenia' });
    expect(navigator.serviceWorker.register).toHaveBeenCalledWith('/admin-chat-sw.js', { scope: '/admin/chat' });
    expect(manager.subscribe).not.toHaveBeenCalled();
    fireEvent.click(button);
    expect(manager.subscribe).toHaveBeenCalledWith({ userVisibleOnly: true, applicationServerKey: expect.any(Uint8Array) });
    const dialog = within(await screen.findByRole('dialog'));
    expect(chatRequest).toHaveBeenCalledWith('/admin/push/subscribe', { data: { subscription: serialized } });
    await user.click(dialog.getByRole('button', { name: 'Odoslať skúšobné hlásenie' }));
    expect(chatRequest).toHaveBeenCalledWith('/admin/push/test', { data: { endpoint } });
    expect(dialog.getByRole('status')).toHaveTextContent('odoslané');
    await user.click(dialog.getByRole('button', { name: 'Vypnúť hlásenia' }));
    expect(chatRequest).toHaveBeenCalledWith('/admin/push/unsubscribe', { data: { endpoint } });
    expect(subscription.unsubscribe).toHaveBeenCalledOnce();
    expect(navigator.clearAppBadge).toHaveBeenCalledOnce();
    expect(dialog.getByRole('status')).toHaveTextContent('vypnuté');
  });

  it('rechecks server status on resume and never reactivates a stale subscription on its own', async () => {
    Notification.permission = 'granted';
    current = subscription;
    active = true;
    render(<ChatInstall installed />);
    await screen.findByRole('button', { name: 'Hlásenia zapnuté' });
    active = false;
    fireEvent.focus(window);
    await screen.findByRole('button', { name: 'Obnoviť hlásenia' });
    expect(chatRequest).toHaveBeenCalledWith('/admin/push/status', expect.objectContaining({ data: { endpoint } }));
    expect(manager.subscribe).not.toHaveBeenCalled();
    expect(chatRequest).not.toHaveBeenCalledWith('/admin/push/subscribe', expect.anything());
  });

  it('discards an expired endpoint reported by the provider and offers a fresh opt-in', async () => {
    Notification.permission = 'granted';
    current = subscription;
    active = true;
    render(<ChatInstall installed />);
    await userEvent.click(await screen.findByRole('button', { name: 'Hlásenia zapnuté' }));
    chatRequest.mockRejectedValueOnce({ code: 'push_subscription_expired' });
    await userEvent.click(screen.getByRole('button', { name: 'Odoslať skúšobné hlásenie' }));
    expect(screen.getByRole('status')).toHaveTextContent('Odber vypršal');
    expect(subscription.unsubscribe).toHaveBeenCalledOnce();
    expect(within(screen.getByRole('dialog')).getByRole('button', { name: 'Zapnúť hlásenia' })).toBeEnabled();
    expect(manager.subscribe).not.toHaveBeenCalled();
  });

  it('keeps logout scoped to the chat worker when a broader registration exists', async () => {
    current = subscription;
    worker.scope = location.origin + '/';
    await disableLocalChatPush();
    expect(subscription.unsubscribe).not.toHaveBeenCalled();
    expect(worker.getNotifications).not.toHaveBeenCalled();
    expect(navigator.clearAppBadge).toHaveBeenCalledOnce();
  });

  it('allows local opt-out with no network, even if worker update and server requests fail', async () => {
    Notification.permission = 'granted';
    current = subscription;
    navigator.serviceWorker.register.mockRejectedValue(new Error('offline'));
    chatRequest.mockRejectedValue(new Error('offline'));
    render(<ChatInstall installed />);
    await userEvent.click(await screen.findByRole('button', { name: 'Hlásenia nedostupné' }));
    await userEvent.click(screen.getByRole('button', { name: 'Vypnúť hlásenia' }));
    expect(subscription.unsubscribe).toHaveBeenCalledOnce();
    expect(screen.getByRole('status')).toHaveTextContent('Server zmenu nepotvrdil');
  });

  it('handles a failed subscription save without reporting success or silently retrying', async () => {
    render(<ChatInstall installed />);
    const button = await screen.findByRole('button', { name: 'Zapnúť hlásenia' });
    chatRequest.mockRejectedValueOnce(new Error('timeout'));
    await userEvent.click(button);
    expect(screen.getByRole('status')).toHaveTextContent('Zmenu sa nepodarilo overiť');
    expect(screen.queryByRole('button', { name: 'Hlásenia zapnuté' })).toBeNull();
    expect(manager.subscribe).toHaveBeenCalledOnce();
    expect(screen.getByRole('button', { name: 'Vypnúť hlásenia' })).toBeEnabled();
  });

  it('explains blocked permissions in the installed iOS app and detects a later settings change', async () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('iPhone');
    Notification.permission = 'denied';
    render(<ChatInstall installed />);
    await userEvent.click(await screen.findByRole('button', { name: 'Hlásenia blokované' }));
    expect(screen.getByRole('dialog')).toHaveTextContent('Nastavenia');
    expect(manager.subscribe).not.toHaveBeenCalled();
    Notification.permission = 'default';
    await userEvent.click(screen.getByRole('button', { name: 'Skontrolovať znova' }));
    expect(within(screen.getByRole('dialog')).getByRole('button', { name: 'Zapnúť hlásenia' })).toBeEnabled();
  });

  it('cannot attach a pending permission request to a later login', async () => {
    let finish;
    manager.subscribe.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    const { unmount } = render(<ChatInstall installed />);
    await userEvent.click(await screen.findByRole('button', { name: 'Zapnúť hlásenia' }));
    unmount();
    const alert = { close: vi.fn() };
    worker.getNotifications.mockResolvedValue([alert]);
    await disableLocalChatPush();
    expect(alert.close).toHaveBeenCalledOnce();
    await act(() => finish(subscription));
    await waitFor(() => expect(subscription.unsubscribe).toHaveBeenCalledOnce());
    expect(chatRequest).not.toHaveBeenCalledWith('/admin/push/subscribe', expect.anything());
  });
});
