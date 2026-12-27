import { StrictMode } from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ChatConversation from './ChatConversation';

const button = name => screen.getByRole('button', { name });
const input = () => screen.getByRole('textbox', { name: 'Správa' });
const send = () => button('Odoslať správu');
const message = { id: 8, sender: 'visitor', text: 'Ahoj', createdAt: '2026-03-01T10:00:00Z' };
const image = new File(['image'], 'zajko.jpg', { type: 'image/jpeg' });
const preview = () => screen.getByAltText('Náhľad prílohy');

beforeEach(() => {
  class ObjectURL extends URL {
    static createObjectURL = vi.fn(() => 'blob:chat');
    static revokeObjectURL = vi.fn();
  }
  vi.stubGlobal('URL', ObjectURL);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('chat history', () => {
  it('distinguishes loading, empty, retry, date groups, receipts and older messages', async () => {
    const user = userEvent.setup();
    const onRetry = vi.fn();
    const onLoadMore = vi.fn();
    const props = { role: 'visitor', emptyState: 'Vitaj', onRetry, onLoadMore };
    const { rerender } = render(<ChatConversation {...props} loading />);
    expect(screen.getByText('Načítavam správy…')).toBeVisible();
    rerender(<ChatConversation {...props} error="Výpadok" />);
    expect(screen.getByText('Vitaj')).toBeVisible();
    expect(screen.getByRole('alert')).toHaveTextContent('Výpadok');
    await user.click(button('Skúsiť znova'));
    expect(onRetry).toHaveBeenCalledOnce();
    rerender(<ChatConversation {...props} hasMore typing thread={{ adminReadId: 8 }}
      messages={[message, { ...message, id: 9, text: 'Otázka' }, { ...message, id: 10, sender: 'admin', text: 'Áno' }]} />);
    expect(screen.getByLabelText('Prečítané')).toBeVisible();
    expect(screen.getByLabelText('Odoslané')).toBeVisible();
    expect(screen.getAllByText(/1\. marca 2026/)).toHaveLength(1);
    expect(screen.getByText('Zajkológia píše…')).toBeVisible();
    await user.click(button('Načítať staršie správy'));
    expect(onLoadMore).toHaveBeenCalledOnce();
  });

  it.each(['visitor', 'admin'])('keeps the %s reader in place until they jump to new messages', role => {
    const onAtBottomChange = vi.fn();
    const props = { role, messages: [message], onAtBottomChange };
    const { rerender } = render(<ChatConversation {...props} />);
    const history = screen.getByRole('region', { name: 'História správ' });
    Object.defineProperties(history, { scrollHeight: { value: 800 }, clientHeight: { value: 200 } });
    history.scrollTop = 42;
    fireEvent.scroll(history);
    expect(onAtBottomChange).toHaveBeenLastCalledWith(false);
    expect(button('Na koniec')).toBeVisible();
    const incoming = { ...message, id: 9, sender: role === 'admin' ? 'visitor' : 'admin' };
    rerender(<ChatConversation {...props} messages={[message, incoming]} />);
    expect(history.scrollTop).toBe(42);
    expect(onAtBottomChange).toHaveBeenLastCalledWith(false);
    fireEvent.click(button('Nové správy'));
    expect(history.scrollTop).toBe(800);
    expect(onAtBottomChange).toHaveBeenLastCalledWith(true);
    expect(screen.queryByRole('button', { name: 'Nové správy' })).not.toBeInTheDocument();
  });

  it('removes the shortcut when the reader scrolls back down manually', () => {
    render(<ChatConversation role="visitor" messages={[message]} />);
    const history = screen.getByRole('region', { name: 'História správ' });
    Object.defineProperties(history, { scrollHeight: { value: 800 }, clientHeight: { value: 200 } });
    history.scrollTop = 40;
    fireEvent.scroll(history);
    expect(button('Na koniec')).toBeVisible();
    history.scrollTop = 600;
    fireEvent.scroll(history);
    expect(screen.queryByRole('button', { name: 'Na koniec' })).not.toBeInTheDocument();
  });

  it('fetches private blobs once across refreshes, retries failed loads and releases the URL', async () => {
    const media = { ...message, file: { type: 'image', name: 'image.jpg' } };
    const loadFile = vi.fn().mockRejectedValueOnce(new Error()).mockResolvedValue(image);
    const props = { role: 'admin', messages: [media], loadFile };
    const { rerender, unmount } = render(<StrictMode><ChatConversation {...props} /></StrictMode>);
    fireEvent.click(await screen.findByText('Načítať prílohu znova'));
    expect(await screen.findByAltText('image.jpg')).toHaveAttribute('src', 'blob:chat');
    expect(loadFile).toHaveBeenCalledWith(media);
    expect(screen.getByLabelText('Stiahnuť prílohu')).toHaveAttribute('download', 'image.jpg');
    rerender(<StrictMode><ChatConversation {...props} messages={[{ ...media }]} /></StrictMode>);
    expect(loadFile).toHaveBeenCalledTimes(2);
    unmount();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:chat');
  });

  it.each(['visitor', 'admin'])('plays, seeks and downloads incoming and outgoing %s voice notes', async role => {
    const file = { type: 'audio', name: 'sprava.m4a' };
    const messages = [{ ...message, file }, { ...message, id: 9, sender: 'admin', file }];
    const props = { role, messages, loadFile: async () => new Blob(['voice']) };
    const { rerender } = render(<ChatConversation {...props} />);
    const players = await screen.findAllByRole('group', { name: 'Hlasová správa' });
    expect(players).toHaveLength(2);
    const audios = players.map(player => player.querySelector('audio'));
    for (const audio of audios) {
      expect(audio).not.toHaveAttribute('controls');
      expect(audio).not.toBeVisible();
      Object.defineProperties(audio, { duration: { value: 65 }, paused: { value: true, writable: true } });
      audio.play = vi.fn(() => { audio.paused = false; fireEvent.play(audio); });
      audio.pause = vi.fn(() => { audio.paused = true; fireEvent.pause(audio); });
      fireEvent.loadedMetadata(audio);
    }
    for (const link of screen.getAllByRole('link', { name: 'Stiahnuť prílohu' })) {
      expect(link).toHaveAttribute('href', 'blob:chat');
      expect(link).toHaveAttribute('download', file.name);
    }
    const controls = screen.getAllByRole('button', { name: 'Prehrať hlasovú správu' });
    const slider = screen.getAllByRole('slider', { name: 'Priebeh hlasovej správy' })[0];
    fireEvent.click(controls[0]);
    expect(button('Pozastaviť hlasovú správu')).toBe(controls[0]);
    audios[0].currentTime = 3.5;
    fireEvent.timeUpdate(audios[0]);
    expect(slider).toHaveAttribute('aria-valuetext', '0:03 z 1:05');
    fireEvent.change(slider, { target: { value: '38' } });
    expect(audios[0].currentTime).toBe(38);
    fireEvent.click(controls[1]);
    expect(audios[0].pause).toHaveBeenCalledOnce();
    rerender(<ChatConversation {...props} active={false} />);
    expect(audios[1].pause).toHaveBeenCalledOnce();
    fireEvent.ended(audios[0]);
    expect(slider).toHaveValue('0');
  });

  it('resolves unindexed WebM duration and keeps a download available on playback failure', async () => {
    const note = { ...message, file: { type: 'audio', name: 'sprava.webm' } };
    render(<ChatConversation role="visitor" messages={[note]} loadFile={async () => new Blob(['webm'])} />);
    const slider = await screen.findByRole('slider');
    const audio = screen.getByLabelText('Hlasová správa').querySelector('audio');
    Object.defineProperty(audio, 'duration', { value: Infinity, writable: true });
    fireEvent.loadedMetadata(audio);
    expect(slider).toBeDisabled();
    audio.duration = 17.4;
    fireEvent.seeked(audio);
    expect(audio.currentTime).toBe(0);
    expect(slider).toHaveAttribute('aria-valuetext', '0:00 z 0:17');
    fireEvent.error(audio);
    expect(button('Načítať prílohu znova')).toBeVisible();
    expect(screen.getByRole('link', { name: 'Stiahnuť prílohu' })).toHaveAttribute('download', 'sprava.webm');
  });
});

describe('chat composer', () => {
  it('keeps multiline drafts and ids after failed sends, and uses a new id after editing', async () => {
    const user = userEvent.setup();
    const onTyping = vi.fn();
    const onSend = vi.fn().mockRejectedValueOnce(new Error('Výpadok'))
      .mockRejectedValueOnce(new Error('Výpadok')).mockResolvedValue(undefined);
    const { rerender } = render(<ChatConversation role="visitor" onSend={onSend} onTyping={onTyping} />);
    await user.type(input(), 'Prvý{Shift>}{Enter}{/Shift}Druhý');
    expect(onTyping).toHaveBeenCalled();
    expect(onSend).not.toHaveBeenCalled();
    await user.keyboard('{Enter}');
    expect(input()).toHaveValue('Prvý\nDruhý');
    expect(screen.getByRole('alert')).toHaveTextContent('Výpadok');
    rerender(<ChatConversation role="visitor" thread={{ id: 1 }} onSend={onSend} />);
    await user.click(button('Odoslať znova'));
    expect(onSend.mock.calls[0][0]).toEqual(onSend.mock.calls[1][0]);
    expect(onSend.mock.calls[0][0].clientId).toMatch(/^[a-f0-9-]{36}$/);
    await user.type(input(), '!');
    await user.click(send());
    expect(onSend.mock.calls[2][0].clientId).not.toBe(onSend.mock.calls[0][0].clientId);
    expect(input()).toHaveValue('');
  });

  it('allows 2,000 Unicode characters, ignores composing Enter, and blocks overlong drafts', () => {
    const onSend = vi.fn();
    render(<ChatConversation role="visitor" onSend={onSend} />);
    fireEvent.change(input(), { target: { value: '🐰'.repeat(2000) } });
    expect(send()).toBeEnabled();
    fireEvent.keyDown(input(), { key: 'Enter', isComposing: true });
    expect(onSend).not.toHaveBeenCalled();
    fireEvent.change(input(), { target: { value: 'x'.repeat(2001) } });
    expect(send()).toBeDisabled();
    expect(screen.getByRole('alert')).toHaveTextContent('2 000');
  });

  it('does not expose a draft to another admin thread and disables blocked conversations', async () => {
    const { rerender } = render(<ChatConversation role="admin" thread={{ id: 1 }} />);
    fireEvent.change(input(), { target: { value: 'Súkromná odpoveď' } });
    rerender(<ChatConversation role="admin" thread={{ id: 2, blocked: true }} />);
    expect(input()).toHaveValue('');
    expect(input()).toBeDisabled();
    expect(send()).toBeDisabled();
    expect(screen.getByRole('status')).toHaveTextContent('nedá písať');
  });

  it('previews pasted images and rejects unsupported or oversized attachments', async () => {
    const user = userEvent.setup();
    render(<ChatConversation role="visitor" />);
    const upload = screen.getByLabelText('Obrázok alebo GIF');
    fireEvent.change(upload, { target: { files: [new File(['x'], 'image.svg', { type: 'image/svg+xml' })] } });
    expect(screen.getByRole('alert')).toHaveTextContent('JPG');
    fireEvent.change(upload, { target: { files: [new File([new Uint8Array(5242881)], 'big.png', { type: 'image/png' })] } });
    expect(screen.getByRole('alert')).toHaveTextContent('5 MB');
    expect(send()).toBeDisabled();
    fireEvent.paste(input(), { clipboardData: { files: [image] } });
    expect(preview()).toHaveAttribute('src', 'blob:chat');
    expect(send()).toBeEnabled();
    await user.click(button('Odstrániť prílohu'));
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:chat');
    expect(send()).toBeDisabled();
  });

  it('sends an emoji and a local GIF reaction only after confirmation', async () => {
    const onSend = vi.fn();
    const user = userEvent.setup();
    const blob = new Blob(['GIF89a'], { type: 'image/gif' });
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, blob: async () => blob })));
    render(<ChatConversation role="visitor" onSend={onSend} />);
    await user.click(button('Pridať emoji'));
    await user.click(button('🐰'));
    expect(input()).toHaveValue('🐰');
    await user.click(button('Vybrať GIF'));
    await user.click(button('Ahoj'));
    expect(preview()).toBeVisible();
    expect(onSend).not.toHaveBeenCalled();
    await user.click(send());
    expect(onSend).toHaveBeenCalledWith(expect.objectContaining({
      text: '🐰', file: expect.objectContaining({ name: 'ahoj.gif', type: 'image/gif' }),
    }));
  });
});

function setupMicrophone(mime, getUserMedia) {
  const track = { stop: vi.fn() };
  const stream = { getTracks: () => [track] };
  const getMedia = getUserMedia || vi.fn(async () => stream);
  vi.stubGlobal('navigator', Object.create(navigator, {
    mediaDevices: { value: { getUserMedia: getMedia } },
  }));
  class Recorder {
    static isTypeSupported = type => type === mime;
    constructor(_stream, options) { this.mimeType = options.mimeType; }
    start() { this.state = 'recording'; }
    stop() {
      this.state = 'inactive';
      this.ondataavailable({ data: new Blob(['sample'], { type: mime }) });
      this.onstop();
    }
  }
  vi.stubGlobal('MediaRecorder', Recorder);
  return { track, stream, getMedia };
}

describe('voice messages', () => {
  it.each(['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus'])('previews and sends %s', async mime => {
    const user = userEvent.setup();
    const onSend = vi.fn();
    const { track, getMedia } = setupMicrophone(mime);
    render(<StrictMode><ChatConversation role="visitor" onSend={onSend} /></StrictMode>);
    await user.click(button('Nahrať hlasovú správu'));
    await user.click(await screen.findByText('Zastaviť'));
    expect(getMedia).toHaveBeenCalledOnce();
    expect(track.stop).toHaveBeenCalled();
    expect(screen.getByLabelText('Náhľad hlasovej správy')).toBeVisible();
    expect(onSend).not.toHaveBeenCalled();
    await user.click(send());
    expect(onSend).toHaveBeenCalledWith(expect.objectContaining({
      file: expect.objectContaining({ type: mime.split(';')[0], size: 6 }),
    }));
  });

  it('cancels recording on minimize and stops a late microphone grant', async () => {
    const request = Promise.withResolvers();
    const { track, stream } = setupMicrophone('audio/mp4', () => request.promise);
    const { rerender } = render(<ChatConversation role="visitor" />);
    await userEvent.click(button('Nahrať hlasovú správu'));
    rerender(<ChatConversation role="visitor" active={false} />);
    await act(async () => request.resolve(stream));
    await waitFor(() => expect(track.stop).toHaveBeenCalled());
    rerender(<ChatConversation role="visitor" />);
    expect(button('Nahrať hlasovú správu')).toBeEnabled();
    expect(screen.queryByLabelText('Náhľad hlasovej správy')).not.toBeInTheDocument();
  });

  it('does not request access if the tab was already hidden', async () => {
    const { getMedia } = setupMicrophone('audio/mp4');
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    render(<ChatConversation role="visitor" />);
    await userEvent.click(button('Nahrať hlasovú správu'));
    expect(await screen.findByLabelText('Nahrať hlasovú správu')).toBeEnabled();
    expect(getMedia).not.toHaveBeenCalled();
  });

  it('discards a pending permission request even after switching back to this tab', async () => {
    const request = Promise.withResolvers();
    const { track, stream } = setupMicrophone('audio/mp4', () => request.promise);
    const start = vi.spyOn(MediaRecorder.prototype, 'start');
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
    render(<ChatConversation role="visitor" />);
    await userEvent.click(button('Nahrať hlasovú správu'));
    expect(screen.getByText('Čakám na mikrofón…')).toBeVisible();
    hidden.mockReturnValue(true);
    fireEvent(document, new Event('visibilitychange'));
    expect(button('Nahrať hlasovú správu')).toBeEnabled();
    hidden.mockReturnValue(false);
    fireEvent(document, new Event('visibilitychange'));
    await act(async () => request.resolve(stream));
    expect(track.stop).toHaveBeenCalledOnce();
    expect(start).not.toHaveBeenCalled();
    expect(send()).toBeDisabled();
  });

  it('checks visibility again when a stream resolves before the visibilitychange event', async () => {
    const request = Promise.withResolvers();
    const { track, stream } = setupMicrophone('audio/mp4', () => request.promise);
    const start = vi.spyOn(MediaRecorder.prototype, 'start');
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
    render(<ChatConversation role="visitor" />);
    await userEvent.click(button('Nahrať hlasovú správu'));
    hidden.mockReturnValue(true);
    await act(async () => request.resolve(stream));
    expect(track.stop).toHaveBeenCalledOnce();
    expect(start).not.toHaveBeenCalled();
    expect(button('Nahrať hlasovú správu')).toBeEnabled();
  });

  it('offers an audio file when access is denied and enforces the 2 MB limit', async () => {
    setupMicrophone('audio/mp4', async () => { throw new DOMException('Denied', 'NotAllowedError'); });
    render(<ChatConversation role="visitor" />);
    await userEvent.click(button('Nahrať hlasovú správu'));
    expect(await screen.findByText('Vybrať zvukový súbor')).toBeVisible();
    const upload = screen.getByLabelText('Zvukový súbor');
    fireEvent.change(upload, { target: { files: [new File([new Uint8Array(2097153)], 'note.m4a', { type: 'audio/x-m4a' })] } });
    expect(screen.getByRole('alert')).toHaveTextContent('2 MB');
    expect(send()).toBeDisabled();
  });
});
