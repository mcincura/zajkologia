import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import VisitorChat from './VisitorChat';
import { chatRequest, listenToChat } from './chatApi';
import {
  readVisitorSession, resetVisitorSession, saveVisitorHistory, startVisitorSession,
} from './visitorHistory';

vi.mock('./chatApi', () => ({
  chatRequest: vi.fn(),
  listenToChat: vi.fn(() => () => {}),
}));

// jsdom has no IndexedDB. Model just the one-key async read/write transaction
// used by the visitor cache, and exercise the real hook, dialog and composer.
function memoryDatabase() {
  let value;
  return {
    open() {
      const request = {
        result: {
          close() {},
          transaction() {
            const transaction = {
              objectStore: () => ({
                get() {
                  const read = {};
                  queueMicrotask(() => {
                    read.result = value;
                    read.onsuccess();
                    transaction.oncomplete();
                  });
                  return read;
                },
                put(next) { value = structuredClone(next); },
              }),
            };
            return transaction;
          },
        },
      };
      queueMicrotask(() => request.onsuccess());
      return request;
    },
  };
}

const launcher = () => screen.getByRole('button', { name: /Otvoriť chat/ });
const settings = () => screen.getByRole('button', { name: 'Nastavenia chatu' });
const thread = { id: 'existing', unreadCount: 2 };
const message = { id: 1, text: 'Ahoj zo Zajkológie', sender: 'admin', createdAt: '2026-03-01T10:00:00Z' };

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('indexedDB', memoryDatabase());
  vi.stubGlobal('BroadcastChannel', undefined);
  vi.mocked(chatRequest).mockResolvedValue({ thread: null, messages: [] });
});

afterEach(() => vi.unstubAllGlobals());

describe('visitor history', () => {
  it('uses a stable 256-bit identity and bounds history to the last 100 confirmed messages', async () => {
    expect(await readVisitorSession()).toBeNull();
    const { token } = await startVisitorSession();
    expect(token).toMatch(/^[a-f0-9]{64}$/);
    expect((await startVisitorSession()).token).toBe(token);

    const messages = Array.from({ length: 130 }, (_, i) => ({ ...message, id: i + 1 }));
    await saveVisitorHistory(token, thread, [...messages, { id: -1 }, { id: 'pending' }]);
    expect((await readVisitorSession()).messages).toEqual(messages.slice(-100));
  });

  it('discards an old tab’s delayed updates after a reset', async () => {
    const { token } = await startVisitorSession();
    await saveVisitorHistory(token, thread, [message]);
    const next = await resetVisitorSession(token);
    expect(next.token).not.toBe(token);
    await saveVisitorHistory(token, thread, [message]);
    expect(await readVisitorSession()).toEqual({ token: next.token, thread: null, messages: [] });
  });

  it('keeps new messages when a minimized tab saves an older snapshot, and drops expired history', async () => {
    const { token } = await startVisitorSession();
    const latest = { ...message, id: 2, text: 'Nová odpoveď' };
    await saveVisitorHistory(token, thread, [message, latest]);
    await saveVisitorHistory(token, thread, [message]);
    expect((await readVisitorSession()).messages).toEqual([message, latest]);
    await saveVisitorHistory(token, null, []);
    expect(await readVisitorSession()).toEqual({ token, thread: null, messages: [] });
  });
});

describe('visitor widget', () => {
  it('waits for the first open, preserves a draft and stops requesting an empty chat when minimized', async () => {
    const user = userEvent.setup();
    render(<VisitorChat />);
    expect(launcher()).toBeInTheDocument();
    expect(await readVisitorSession()).toBeNull();
    expect(chatRequest).not.toHaveBeenCalled();
    await user.click(launcher());
    const heading = await screen.findByRole('heading', { name: 'Sme tu pre teba!' });
    expect(heading).toBeVisible();
    expect(heading.parentElement.querySelector('img')).toBeNull();
    expect(screen.getByText('Máš otázku ohľadom svojho králika, potrebuješ poradiť alebo máš otázku ohľadom objednávky? Neváhaj nám napísať.')).toBeVisible();
    const title = screen.getByRole('heading', { name: 'Zajkológia' });
    expect(title).toHaveFocus();
    expect(title.parentElement.querySelector('img')).toHaveAttribute('src', '/icon-192.png');
    expect(screen.getByText(/prehliadači aj na serveri/)).toBeVisible();
    expect(chatRequest).toHaveBeenCalledTimes(1);
    expect(chatRequest).toHaveBeenCalledWith('/visitor/messages', expect.objectContaining({
      token: expect.stringMatching(/^[0-9a-f]{64}$/),
    }));
    expect(listenToChat).not.toHaveBeenCalled();

    await user.type(screen.getByRole('textbox'), 'Otázka');
    await user.click(screen.getByRole('button', { name: 'Vybrať GIF' }));
    await user.keyboard('{Escape}');
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(launcher()).toHaveFocus());
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(chatRequest).toHaveBeenCalledTimes(1);
    await user.click(launcher());
    expect(screen.getByRole('textbox')).toHaveValue('Otázka');
  });

  it('restores a minimized chat, then clears this browser’s history only after confirmation', async () => {
    const user = userEvent.setup();
    const { token } = await startVisitorSession();
    await saveVisitorHistory(token, thread, [message]);
    vi.mocked(chatRequest).mockImplementation(async (path, options) => {
      if (options.token !== token) return { thread: null, messages: [] };
      return { thread: { ...thread, unreadCount: path === '/visitor' ? 2 : 0 }, messages: [message] };
    });

    render(<VisitorChat />);
    expect(await screen.findByRole('button', { name: /neprečítané správy 2/ })).toBeVisible();
    await waitFor(() => expect(chatRequest).toHaveBeenCalledWith('/visitor', expect.objectContaining({ token })));
    expect(listenToChat).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await user.click(launcher());
    expect(await screen.findByText(message.text)).toBeVisible();
    await user.click(settings());
    await user.click(screen.getByRole('button', { name: /Vymazať históriu v/ }));
    expect(screen.getByText(/Kópia správ a príloh zostane na serveri/)).toBeVisible();
    expect((await readVisitorSession()).token).toBe(token);
    await user.click(screen.getByRole('button', { name: /Vymazať a začať/ }));
    expect(await screen.findByRole('heading', { name: 'Sme tu pre teba!' })).toBeVisible();
    expect(screen.queryByText(message.text)).not.toBeInTheDocument();
    const next = await readVisitorSession();
    expect(next.token).not.toBe(token);
    expect(next.messages).toEqual([]);
  });

  it('closes a restored page after another tab cleared history without BroadcastChannel', async () => {
    const user = userEvent.setup();
    const { token } = await startVisitorSession();
    render(<VisitorChat />);
    await user.click(launcher());
    await screen.findByRole('dialog');
    await resetVisitorSession(token);
    window.dispatchEvent(new Event('pageshow'));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(launcher()).toBeVisible();
  });

  it('works temporarily when storage is disabled and warns before sending', async () => {
    const user = userEvent.setup();
    vi.stubGlobal('indexedDB', undefined);
    render(<VisitorChat />);
    await user.click(launcher());
    expect(await screen.findByText(/Históriu sa nepodarilo uložiť/)).toBeVisible();
    expect(screen.getByRole('textbox')).toBeEnabled();
    expect(chatRequest).toHaveBeenCalledTimes(1);
  });

  it('fits a compact viewport as the keyboard opens and releases listeners after Escape', async () => {
    const user = userEvent.setup();
    const scrollTo = vi.fn();
    vi.stubGlobal('scrollTo', scrollTo);
    vi.stubGlobal('scrollY', 896);
    const viewport = Object.assign(new EventTarget(), { height: 740, offsetTop: 0, scale: 1 });
    const compact = Object.assign(new EventTarget(), { matches: true });
    vi.stubGlobal('visualViewport', viewport);
    vi.stubGlobal('matchMedia', () => compact);

    render(<VisitorChat />);
    await user.click(launcher());
    const dialog = await screen.findByRole('dialog');
    expect(dialog.style.getPropertyValue('--chat-height')).toBe('740px');
    vi.stubGlobal('scrollY', 1337);
    viewport.height = 328;
    viewport.offsetTop = 42;
    viewport.dispatchEvent(new Event('resize'));
    expect(dialog.style.getPropertyValue('--chat-height')).toBe('328px');
    expect(dialog.style.getPropertyValue('--chat-top')).toBe('42px');
    await user.click(settings());
    await user.keyboard('{Escape}');
    expect(screen.getByRole('heading', { name: 'Zajkológia' })).toHaveFocus();
    expect(scrollTo).not.toHaveBeenCalled();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(scrollTo).toHaveBeenCalledWith({ top: 896, behavior: 'instant' });
    viewport.height = 740;
    viewport.dispatchEvent(new Event('resize'));
    expect(dialog.style.getPropertyValue('--chat-height')).toBe('328px');
  });

  it('only creates reply audio after opting in and closes it when muted', async () => {
    const user = userEvent.setup();
    const start = vi.fn();
    const close = vi.fn();
    const resume = vi.fn();
    vi.stubGlobal('AudioContext', class {
      state = 'running';
      currentTime = 0;
      resume = resume;
      close = close;
      createOscillator() {
        return { frequency: {}, connect: (target) => target, start, stop: vi.fn() };
      }
      createGain() {
        return {
          connect: vi.fn(),
          gain: {
            setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn(),
          },
        };
      }
    });
    render(<VisitorChat />);
    await user.click(launcher());
    await screen.findByRole('dialog');
    await user.click(settings());
    const toggle = screen.getByRole('button', { name: /Zvuk odpovedí/ });
    expect(toggle).toHaveAttribute('aria-pressed', 'false');
    expect(resume).not.toHaveBeenCalled();
    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-pressed', 'true');
    expect(start).toHaveBeenCalledTimes(1);
    await user.click(toggle);
    expect(close).toHaveBeenCalledTimes(1);
    expect(toggle).toHaveAttribute('aria-pressed', 'false');
  });
});
