import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  createAdminMarketingCampaign,
  deleteAdminMarketingAttachment,
  loadAdminMarketingCampaign,
  loadAdminMarketingWorkspace,
  queueAdminMarketingCampaign,
  sendAdminMarketingTest,
  syncAdminMarketingBroadcasts,
  updateAdminMarketingCampaign,
  uploadAdminMarketingAttachment,
} from '../../api/client';
import MarketingEmailSection from './MarketingEmailSection';

vi.mock('../../api/client', () => ({
  createAdminMarketingCampaign: vi.fn(),
  deleteAdminMarketingAttachment: vi.fn(),
  loadAdminMarketingCampaign: vi.fn(),
  loadAdminMarketingWorkspace: vi.fn(),
  queueAdminMarketingCampaign: vi.fn(),
  retryAdminMarketingCampaign: vi.fn(),
  sendAdminMarketingTest: vi.fn(),
  syncAdminMarketingBroadcasts: vi.fn(),
  updateAdminMarketingCampaign: vi.fn(),
  uploadAdminMarketingAttachment: vi.fn(),
}));

const draftCampaign = {
  id: 7,
  name: 'Augustové novinky',
  subject: 'Novinky pre tvojho králika',
  preheader: 'Praktické tipy zo Zajkológie',
  bodyMarkdown: 'Ahoj,\n\npozri si **nový článok** o starostlivosti.',
  ctaLabel: 'Prečítať článok',
  ctaUrl: 'https://zajkologia.com/post/novy-clanok',
  status: 'draft',
  audienceCount: 0,
  sentCount: 0,
  failedCount: 0,
  skippedCount: 0,
  attachmentCount: 0,
  attachmentBytes: 0,
  attachments: [],
  updatedAt: '2026-08-28T10:00:00.000Z',
};

const secondDraftCampaign = {
  ...draftCampaign,
  id: 8,
  name: 'Septembrové novinky',
  subject: 'Jesenné tipy pre králika',
  updatedAt: '2026-08-29T10:00:00.000Z',
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(loadAdminMarketingWorkspace).mockResolvedValue({
    audience: { total: 15, active: 12, excluded: 3, guide: 7, discount: 5 },
    campaigns: [draftCampaign],
  });
  vi.mocked(loadAdminMarketingCampaign).mockResolvedValue(draftCampaign);
  vi.mocked(updateAdminMarketingCampaign).mockResolvedValue(draftCampaign);
  vi.mocked(sendAdminMarketingTest).mockResolvedValue({ ok: true });
  vi.mocked(createAdminMarketingCampaign).mockResolvedValue(draftCampaign);
  vi.mocked(queueAdminMarketingCampaign).mockResolvedValue({
    ...draftCampaign,
    status: 'queued',
    audienceCount: 12,
  });
});

describe('MarketingEmailSection', () => {
  it('opens the file input and adds and removes attachments without saving pending text edits', async () => {
    const user = userEvent.setup();
    const file = new File(['%PDF-1.7'], 'Príručka.pdf', { type: 'application/pdf' });
    vi.mocked(uploadAdminMarketingAttachment).mockResolvedValueOnce({ id: 21, filename: file.name, fileSize: file.size });
    vi.mocked(deleteAdminMarketingAttachment).mockResolvedValueOnce({ ok: true });
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    const { container } = render(<MarketingEmailSection />);

    const uploadButton = await screen.findByRole('button', { name: 'Pridať prílohy' });
    const input = container.querySelector('input[type="file"]');
    const openPicker = vi.spyOn(input, 'click');
    try {
      await user.click(uploadButton);
      expect(openPicker).toHaveBeenCalledOnce();
      const subject = screen.getByRole('textbox', { name: /predmet e-mailu/i });
      fireEvent.change(subject, { target: { value: 'Rozpracovaný predmet' } });
      await user.upload(input, file);
      expect(await screen.findByText('Príručka.pdf')).toBeInTheDocument();
      expect(uploadAdminMarketingAttachment).toHaveBeenCalledWith(7, file);

      await user.click(screen.getByRole('button', { name: 'Odstrániť prílohu Príručka.pdf' }));
      expect(await screen.findByText('Príloha bola odstránená.')).toBeInTheDocument();
      expect(screen.queryByText('Príručka.pdf')).toBeNull();
      expect(deleteAdminMarketingAttachment).toHaveBeenCalledWith(7, 21);
      expect(subject).toHaveValue('Rozpracovaný predmet');
      expect(updateAdminMarketingCampaign).not.toHaveBeenCalled();
    } finally {
      confirm.mockRestore();
    }
  });

  it('explains why the attachment control is disabled for a sent campaign', async () => {
    vi.mocked(loadAdminMarketingCampaign).mockResolvedValueOnce({ ...draftCampaign, status: 'completed' });
    render(<MarketingEmailSection />);

    expect(await screen.findByRole('button', { name: 'Pridať prílohy' })).toBeDisabled();
    expect(screen.getByText(/Prílohy možno upravovať iba v koncepte/)).toBeVisible();
  });

  it('shows the single consent-backed audience and a readable formatted preview', async () => {
    render(<MarketingEmailSection />);

    expect(await screen.findByRole('heading', { name: 'Augustové novinky' })).toBeInTheDocument();
    expect(screen.getByText('12')).toBeInTheDocument();
    expect(screen.getByText('PDF príručka')).toBeInTheDocument();
    expect(screen.getByText('Zľavová registrácia')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: /náhľad/i }));
    const preview = screen.getByRole('region', { name: /náhľad e-mailu/i });
    expect(within(preview).getByText('nový článok').tagName).toBe('STRONG');
    expect(within(preview).getByText('Prečítať článok')).toBeInTheDocument();
    expect(within(preview).getByText(/odhlásiť sa z odberu/i)).toBeInTheDocument();
  });

  it('requires the typed live-send confirmation before queueing the active audience', async () => {
    render(<MarketingEmailSection />);
    const liveButton = await screen.findByRole('button', { name: /odoslať 12 odberateľom/i });
    await userEvent.click(liveButton);

    const dialog = await screen.findByRole('dialog', { name: /odoslať ostrú kampaň/i });
    const confirmButton = within(dialog).getByRole('button', { name: /áno, odoslať všetkým/i });
    expect(confirmButton).toBeDisabled();
    await userEvent.type(within(dialog).getByLabelText(/pre potvrdenie/i), 'ODOSLAŤ');
    expect(confirmButton).toBeEnabled();
    await userEvent.click(confirmButton);

    await waitFor(() => expect(queueAdminMarketingCampaign).toHaveBeenCalledWith(7, 'ODOSLAŤ'));
    expect(updateAdminMarketingCampaign).toHaveBeenCalledWith(7, expect.objectContaining({
      subject: 'Novinky pre tvojho králika',
    }));
  });

  it('syncs the consent-backed audience and prevents Broadcasts with legacy attachments', async () => {
    vi.mocked(loadAdminMarketingWorkspace).mockResolvedValue({
      audience: { total: 15, active: 12, excluded: 3, guide: 7, discount: 5 },
      broadcasts: { configured: true },
      campaigns: [{ ...draftCampaign, attachments: [{ id: 9, filename: 'Príručka.pdf', fileSize: 20 }] }],
    });
    vi.mocked(loadAdminMarketingCampaign).mockResolvedValue({
      ...draftCampaign,
      attachments: [{ id: 9, filename: 'Príručka.pdf', fileSize: 20 }],
    });
    vi.mocked(syncAdminMarketingBroadcasts).mockResolvedValue({
      audience: { total: 15, active: 12, excluded: 3, guide: 7, discount: 5 },
      sync: { subscribed: 12 },
    });
    const user = userEvent.setup();
    render(<MarketingEmailSection />);

    expect(await screen.findByText(/kapacita objednávok a doručenia produktov ostáva voľná/i)).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Pridať prílohy' })).toBeNull();
    expect(screen.getByText(/staršia príloha sa cez Resend Broadcasts neodošle/i)).toBeVisible();
    expect(screen.getByRole('button', { name: /odoslať 12 odberateľom/i })).toBeDisabled();

    await user.click(screen.getByRole('button', { name: /synchronizovať odberateľov/i }));
    await waitFor(() => expect(syncAdminMarketingBroadcasts).toHaveBeenCalledOnce());
    expect(screen.getByText(/publikum bolo zosynchronizované s Resendom/i)).toBeVisible();
  });

  it('keeps drafts and tests available while Broadcasts await configuration', async () => {
    vi.mocked(loadAdminMarketingWorkspace).mockResolvedValue({
      audience: { total: 15, active: 12, excluded: 3, guide: 7, discount: 5 },
      broadcasts: { configured: false },
      campaigns: [draftCampaign],
    });
    render(<MarketingEmailSection />);

    expect(await screen.findByText(/ostré odoslanie je zatiaľ vypnuté/i)).toBeVisible();
    expect(screen.getByRole('button', { name: /poslať test/i })).toBeEnabled();
    expect(screen.getByRole('button', { name: /odoslať 12 odberateľom/i })).toBeDisabled();
  });

  it('labels an accepted Broadcast as submitted to Resend instead of delivered', async () => {
    const acceptedCampaign = {
      ...draftCampaign,
      status: 'completed',
      audienceCount: 12,
      broadcastId: 'broadcast_123',
      retryable: false,
    };
    vi.mocked(loadAdminMarketingWorkspace).mockResolvedValue({
      audience: { total: 15, active: 12, excluded: 3, guide: 7, discount: 5 },
      broadcasts: { configured: true },
      campaigns: [acceptedCampaign],
    });
    vi.mocked(loadAdminMarketingCampaign).mockResolvedValue(acceptedCampaign);
    render(<MarketingEmailSection />);

    expect(await screen.findByText(/Resend prevzal kampaň/i)).toBeVisible();
    expect(screen.getAllByText('Odovzdané Resendu').length).toBeGreaterThan(0);
  });

  it('keeps campaign selection locked while an async save is in flight', async () => {
    let resolveSave;
    vi.mocked(loadAdminMarketingWorkspace).mockResolvedValue({
      audience: { total: 15, active: 12, excluded: 3, guide: 7, discount: 5 },
      campaigns: [draftCampaign, secondDraftCampaign],
    });
    vi.mocked(updateAdminMarketingCampaign).mockReturnValue(new Promise((resolve) => {
      resolveSave = resolve;
    }));
    render(<MarketingEmailSection />);

    await screen.findByRole('heading', { name: 'Augustové novinky' });
    await userEvent.click(screen.getByRole('button', { name: /uložiť koncept/i }));
    const secondCampaignButton = screen.getByRole('button', { name: /septembrové novinky/i });
    expect(secondCampaignButton).toBeDisabled();
    fireEvent.click(secondCampaignButton);
    expect(screen.getByRole('heading', { name: 'Augustové novinky' })).toBeInTheDocument();

    await act(async () => resolveSave(draftCampaign));
    await waitFor(() => expect(screen.getByRole('button', { name: /septembrové novinky/i })).toBeEnabled());
  });

  it('prevents duplicate campaign creation while the first request is pending', async () => {
    let resolveCreate;
    vi.mocked(loadAdminMarketingWorkspace).mockResolvedValue({
      audience: { total: 0, active: 0, excluded: 0, guide: 0, discount: 0 },
      campaigns: [],
    });
    vi.mocked(createAdminMarketingCampaign).mockReturnValue(new Promise((resolve) => {
      resolveCreate = resolve;
    }));
    render(<MarketingEmailSection />);

    const newEmailButtons = await screen.findAllByRole('button', { name: /nový e-mail/i });
    const emptyStateButton = newEmailButtons.at(-1);
    fireEvent.click(emptyStateButton);
    fireEvent.click(emptyStateButton);
    expect(createAdminMarketingCampaign).toHaveBeenCalledOnce();
    expect(emptyStateButton).toBeDisabled();

    await act(async () => resolveCreate(draftCampaign));
  });

  it('closes the send dialog with Escape and restores focus to its opener', async () => {
    const user = userEvent.setup();
    render(<MarketingEmailSection />);
    const liveButton = await screen.findByRole('button', { name: /odoslať 12 odberateľom/i });
    await user.click(liveButton);
    await screen.findByRole('dialog', { name: /odoslať ostrú kampaň/i });

    await user.keyboard('{Escape}');

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await waitFor(() => expect(liveButton).toHaveFocus());
  });
});
