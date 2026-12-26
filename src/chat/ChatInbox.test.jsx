import { act, render, renderHook, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { chatRequest, listenToChat } from './chatApi';
import ChatInbox from './ChatInbox';
import { useConversation } from './useConversation';

vi.mock('./chatApi', () => ({ chatRequest: vi.fn(), listenToChat: vi.fn(() => () => {}) }));
const message = (id, text) => ({ id, text, sender: 'visitor', createdAt: '2026-07-14T12:31:22Z' });
const one = { id: 1, lastMessage: message(5, 'Moja prvá otázka'), unreadCount: 1 };
const two = { id: 2, lastMessage: message(6, 'Moja druhá otázka'), unreadCount: 0 };
const inbox = { notify: vi.fn(), version: 1, unreadCount: 1, toggleSound: vi.fn() };

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(chatRequest).mockImplementation(async path => {
    if (path.startsWith('/admin/threads?')) return { threads: [one, two], unreadCount: 1 };
    const thread = path.startsWith('/admin/threads/1/') ? one : two;
    if (path.endsWith('/read')) return { thread: { ...thread, unreadCount: 0 } };
    return { thread, messages: [thread.lastMessage] };
  });
});

describe('admin inbox', () => {
  it('never sends a draft to a different visitor when switching conversations', async () => {
    const user = userEvent.setup();
    render(<ChatInbox inbox={inbox} />);
    await user.click(await screen.findByRole('button', { name: /Návštevník #1/ }));
    const field = await screen.findByLabelText('Správa');
    await user.type(field, 'Súkromná odpoveď');
    expect(chatRequest).toHaveBeenCalledWith('/admin/threads/1/read', expect.objectContaining({ data: { messageId: 5 } }));
    await user.click(screen.getByRole('button', { name: /Návštevník #2/ }));
    expect(await screen.findByLabelText('Správa')).toHaveValue('');
    expect(screen.getByRole('log')).toHaveTextContent('Moja druhá otázka');
    expect(screen.getByRole('log')).not.toHaveTextContent('Moja prvá otázka');
    await user.click(screen.getByRole('button', { name: 'Archivovať' }));
    expect(chatRequest).toHaveBeenCalledWith('/admin/threads/2/state', { data: { archived: true } });
    expect(await screen.findByText('Vyberte konverzáciu')).toBeVisible();
  });

  it('sends only an encoded query and active folder to the search endpoint', async () => {
    const user = userEvent.setup();
    render(<ChatInbox inbox={inbox} />);
    await user.click(screen.getByRole('button', { name: 'Archív' }));
    await user.type(screen.getByLabelText('Hľadať správy'), '#2 & 3');
    await waitFor(() => expect(chatRequest).toHaveBeenCalledWith('/admin/threads?archived=1&q=%232+%26+3', expect.anything()));
  });

  it('does not acknowledge incoming messages while the reader is viewing older history', async () => {
    const { result } = renderHook(() => useConversation({ role: 'admin', threadId: 2, active: true, enabled: true }));
    await waitFor(() => expect(result.current.loading).toBe(false));
    act(() => result.current.onAtBottomChange(false));
    const reply = message(7, 'Nová správa');
    vi.mocked(chatRequest).mockImplementation(async path => path.endsWith('/read')
      ? { thread: { ...two, unreadCount: 0 } }
      : { thread: { ...two, unreadCount: 1 }, messages: [reply] });
    act(() => listenToChat.mock.calls[0][2]({ type: 'refresh', threadId: 2 }));
    await waitFor(() => expect(result.current.messages).toHaveLength(2));
    expect(chatRequest).not.toHaveBeenCalledWith('/admin/threads/2/read', expect.anything());
    act(() => result.current.onAtBottomChange(true));
    await waitFor(() => expect(chatRequest).toHaveBeenCalledWith('/admin/threads/2/read', expect.objectContaining({ data: { messageId: 7 } })));
  });
});
