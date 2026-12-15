// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import CommunicationsCenter from './CommunicationsCenter';

const comms = vi.hoisted(() => ({
  getCommsStatus: vi.fn(),
  getCommsConversations: vi.fn(),
  sendCommsMessage: vi.fn(),
  requestCommsApproval: vi.fn(),
  getCommsApprovalStatus: vi.fn(),
  assistCommsConversation: vi.fn(),
  prepareCommsAttachments: vi.fn(),
  uploadCommsAttachment: vi.fn(),
  getCommsAttachmentStatuses: vi.fn(),
  getCommsAttachmentDownloadUrl: vi.fn(),
  getCommsProviderReport: vi.fn(),
}));

vi.mock('@/lib/commsApi', () => ({
  getCommsStatus: comms.getCommsStatus,
  getCommsConversations: comms.getCommsConversations,
  sendCommsMessage: comms.sendCommsMessage,
  requestCommsApproval: comms.requestCommsApproval,
  getCommsApprovalStatus: comms.getCommsApprovalStatus,
  assistCommsConversation: comms.assistCommsConversation,
  prepareCommsAttachments: comms.prepareCommsAttachments,
  uploadCommsAttachment: comms.uploadCommsAttachment,
  getCommsAttachmentStatuses: comms.getCommsAttachmentStatuses,
  getCommsAttachmentDownloadUrl: comms.getCommsAttachmentDownloadUrl,
  getCommsProviderReport: comms.getCommsProviderReport,
}));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const conversations = [
  {
    id: 'conversation-whatsapp',
    channel: 'whatsapp',
    externalAddress: '+27110000001',
    updatedAt: '2026-11-05T10:00:00.000Z',
    messages: [{
      id: 'message-whatsapp',
      direction: 'inbound',
      body: 'Please confirm the delivery window.',
      status: 'received',
      providerMessageId: null,
      metadata: null,
      createdAt: '2026-11-05T10:00:00.000Z',
    }],
  },
  {
    id: 'conversation-email',
    channel: 'email',
    externalAddress: 'client@example.com',
    updatedAt: '2026-11-05T11:00:00.000Z',
    messages: [{
      id: 'message-email',
      direction: 'inbound',
      body: 'The invoice reference is RYAN-2048.',
      status: 'received',
      providerMessageId: null,
      metadata: null,
      createdAt: '2026-11-05T11:00:00.000Z',
    }],
  },
];

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.clearAllMocks();
  comms.getCommsStatus.mockResolvedValue({
    status: 'configuration_snapshot',
    enabled: true,
    channels: { whatsapp: true, sms: false, voice: false, email: true, attachments: true },
    note: 'Configuration only.',
  });
  comms.getCommsConversations.mockResolvedValue(conversations);
  comms.getCommsProviderReport.mockResolvedValue({
    conversationId: 'conversation-email', runs: [],
    summary: { runs: 0, providerAttempts: 0, succeeded: 0, failedOrBlocked: 0, degradedRuns: 0, fallbackEvents: 0 },
    note: 'No AgentRun is linked to this conversation yet.',
  });
  comms.prepareCommsAttachments.mockResolvedValue({ success: true, messageId: 'message-1', replayed: false, attachments: [] });
  comms.uploadCommsAttachment.mockResolvedValue(undefined);
  comms.getCommsAttachmentStatuses.mockResolvedValue([]);
  comms.getCommsAttachmentDownloadUrl.mockResolvedValue('https://storage.example.test/download');
  comms.assistCommsConversation.mockResolvedValue({ operation: 'summarize', output: 'Summary: delivery window remains open.', sourceMessageCount: 1 });
  comms.requestCommsApproval.mockResolvedValue({ approvalId: 'approval-1', status: 'pending' });
  comms.sendCommsMessage.mockResolvedValue({
    success: true,
    channel: 'whatsapp',
    providerId: 'provider-message',
    status: 'accepted',
  });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

async function render() {
  await act(async () => {
    root.render(<CommunicationsCenter userId="synthetic-user-a" />);
  });
  await act(async () => {
    await vi.waitFor(() => expect(container.textContent).toContain('client@example.com'));
  });
}

describe('RyanAI Comms inbox controls', () => {
  it('clears the previous account inbox and draft while the next account loads', async () => {
    await render();
    expect(container.textContent).toContain('+27110000001');

    let releaseStatus!: (value: { status: string; enabled: boolean; channels: Record<string, boolean>; note: string }) => void;
    let releaseConversations!: (value: typeof conversations) => void;
    comms.getCommsStatus.mockImplementationOnce(() => new Promise((resolve) => { releaseStatus = resolve; }));
    comms.getCommsConversations.mockImplementationOnce(() => new Promise((resolve) => { releaseConversations = resolve; }));

    await act(async () => root.render(<CommunicationsCenter userId="synthetic-user-b" />));
    expect(container.textContent).not.toContain('+27110000001');
    expect(container.textContent).not.toContain('client@example.com');
    expect(container.textContent).toContain('Loading Comms configuration and persisted conversation history');

    const accountBConversation = [{
      ...conversations[0],
      id: 'conversation-account-b',
      externalAddress: '+27110000002',
      messages: [{ ...conversations[0].messages[0], id: 'message-account-b', body: 'Account B private message.' }],
    }];
    await act(async () => {
      releaseStatus({ status: 'configuration_snapshot', enabled: true, channels: { whatsapp: true }, note: 'Account B configuration.' });
      releaseConversations(accountBConversation);
    });
    await act(async () => vi.waitFor(() => expect(container.textContent).toContain('+27110000002')));
    expect(container.textContent).toContain('Account B private message.');
    expect(container.textContent).not.toContain('+27110000001');
  });

  it('searches persisted message bodies and recipient addresses', async () => {
    await render();
    expect(container.textContent).toContain('2 / 2');

    const search = container.querySelector('input[placeholder="Search this inbox…"]') as HTMLInputElement;
    expect(search).not.toBeNull();
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
      setter?.call(search, 'RYAN-2048');
      search.dispatchEvent(new Event('input', { bubbles: true }));
    });

    expect(container.textContent).toContain('1 / 2');
    const list = container.querySelector('aside');
    expect(list?.textContent).toContain('client@example.com');
    expect(list?.textContent).not.toContain('+27110000001');
  });

  it('labels provider acceptance, uncertainty and delivery receipts as distinct states', async () => {
    const base = conversations[0];
    comms.getCommsConversations.mockResolvedValueOnce([{
      ...base,
      messages: [
        { ...base.messages[0], id: 'accepted-message', direction: 'outbound', status: 'accepted', body: 'Accepted, not delivered.' },
        { ...base.messages[0], id: 'uncertain-message', direction: 'outbound', status: 'uncertain', body: 'Provider outcome unknown.' },
        { ...base.messages[0], id: 'delivered-message', direction: 'outbound', status: 'delivered', body: 'Receipt confirmed.' },
      ],
    }]);
    await act(async () => root.render(<CommunicationsCenter userId="synthetic-user-a" />));
    await act(async () => vi.waitFor(() => expect(container.textContent).toContain('+27110000001')));
    expect(container.textContent).toContain('Accepted by provider · delivery unconfirmed');
    expect(container.textContent).toContain('Uncertain · reconcile before retrying');
    expect(container.textContent).toContain('Delivered · provider receipt confirmed');
    expect(container.textContent).not.toContain('Accepted by provider · delivery confirmed');
  });

  it('renders internal dispatch lifecycle states and provider receipt timestamps clearly', async () => {
    const base = conversations[0];
    comms.getCommsConversations.mockResolvedValueOnce([{
      ...base,
      messages: [
        { ...base.messages[0], id: 'reserved-message', direction: 'outbound', status: 'accepted', deliveryStatus: 'reserved', body: 'Reserved before dispatch.' },
        { ...base.messages[0], id: 'dispatching-message', direction: 'outbound', status: 'accepted', deliveryStatus: 'dispatching', body: 'Provider request underway.' },
        { ...base.messages[0], id: 'reconciled-message', direction: 'outbound', status: 'accepted', deliveryStatus: 'reconciled', body: 'Operator reconciled.' },
        { ...base.messages[0], id: 'receipt-message', direction: 'outbound', status: 'accepted', deliveryStatus: 'delivered', deliveryProviderStatus: 'delivered', deliveryOccurredAt: '2026-11-05T10:05:00.000Z', body: 'Delivery receipt timestamp.' },
      ],
    }]);
    await act(async () => root.render(<CommunicationsCenter userId="synthetic-user-a" />));
    await act(async () => vi.waitFor(() => expect(container.textContent).toContain('+27110000001')));
    expect(container.textContent).toContain('Pending send · reserved, not dispatched');
    expect(container.textContent).toContain('In flight · provider request underway');
    expect(container.textContent).toContain('Reconciled · operator reviewed outcome');
    expect(container.textContent).toContain('provider: delivered');
    expect(container.textContent).toContain('receipt:');
  });


  it('announces delivery updates and distinguishes provider delivery failure from dispatch failure', async () => {
    const base = conversations[0];
    comms.getCommsConversations.mockResolvedValueOnce([{
      ...base,
      messages: [
        { ...base.messages[0], id: 'queued-message', direction: 'outbound', status: 'accepted', deliveryStatus: 'queued', deliveryProviderStatus: 'queued', body: 'Queued with provider.' },
        { ...base.messages[0], id: 'provider-failed-message', direction: 'outbound', status: 'accepted', deliveryStatus: 'failed', deliveryProviderStatus: 'undelivered', body: 'Provider reported failure.' },
        { ...base.messages[0], id: 'unknown-message', direction: 'outbound', status: 'accepted', deliveryStatus: 'unknown', deliveryProviderStatus: 'mystery', body: 'Unknown provider state.' },
        { ...base.messages[0], id: 'dispatch-failed-message', direction: 'outbound', status: 'failed', body: 'Dispatch failed before provider receipt.' },
      ],
    }]);
    await act(async () => root.render(<CommunicationsCenter userId="synthetic-user-a" />));
    await act(async () => vi.waitFor(() => expect(container.textContent).toContain('+27110000001')));

    expect(container.textContent).toContain('Queued by provider · delivery not confirmed');
    expect(container.textContent).toContain('Failed · provider receipt confirms delivery failure');
    expect(container.textContent).toContain('Provider status unknown · delivery unconfirmed');
    expect(container.textContent).toContain('Failed · dispatch or processing failed');
    expect(container.querySelector('[aria-live="polite"]')).not.toBeNull();
  });

  it('filters the conversation list by channel', async () => {
    await render();
    const channelFilter = container.querySelector('aside select') as HTMLSelectElement;
    expect(channelFilter).not.toBeNull();
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set;
      setter?.call(channelFilter, 'email');
      channelFilter.dispatchEvent(new Event('change', { bubbles: true }));
    });

    expect(container.textContent).toContain('1 / 2');
    const list = container.querySelector('aside');
    expect(list?.textContent).toContain('client@example.com');
    expect(list?.textContent).not.toContain('+27110000001');
  });

  it('exposes private file selection and clean-scan gated sharing', async () => {
    await render();
    expect(container.textContent).toContain('Private Comms attachments');
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    expect(input).not.toBeNull();
    expect(input.multiple).toBe(true);
    expect(input.disabled).toBe(false);
  });

  it('shows live workspace metrics and selected conversation context from persisted data', async () => {
    await render();
    expect(container.querySelector('section[aria-label="Communication overview"]')).not.toBeNull();
    expect(container.textContent).toContain('Messages loaded');
    expect(container.textContent).toContain('2');
    expect(container.textContent).toContain('Conversation details');
    expect(container.textContent).toContain('Channel identity');
    expect(container.textContent).toContain('+27110000001');
    expect(container.textContent).toContain('Latest message status');
    expect(container.textContent).toContain('Privacy boundary');
  });

  it('requires a separate human review action before dispatching a message', async () => {
    await render();
    const textarea = container.querySelector('textarea') as HTMLTextAreaElement;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
      setter?.call(textarea, 'Please confirm the delivery window.');
      textarea.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const form = container.querySelector('form') as HTMLFormElement;
    await act(async () => form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
    expect(container.textContent).toContain('Review before dispatch');
    expect(container.textContent).toContain('Request owner approval');
    expect(comms.sendCommsMessage).not.toHaveBeenCalled();

    const approve = Array.from(container.querySelectorAll('button')).find(button => button.textContent?.includes('Request owner approval'));
    expect(approve).toBeTruthy();
    await act(async () => approve?.dispatchEvent(new MouseEvent('click', { bubbles: true })));
    expect(comms.requestCommsApproval).toHaveBeenCalledWith(expect.objectContaining({
      channel: 'whatsapp',
      message: 'Please confirm the delivery window.',
    }), 'synthetic-user-a');
    expect(container.textContent).toContain('Owner approval requested.');
    expect(comms.sendCommsMessage).not.toHaveBeenCalled();
  });

  it('dispatches an external message only after the verified approval status is approved', async () => {
    comms.getCommsApprovalStatus.mockResolvedValue({ approvalId: 'approval-1', status: 'approved' });
    await render();
    const textarea = container.querySelector('textarea') as HTMLTextAreaElement;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
      setter?.call(textarea, 'Approved delivery update.');
      textarea.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const form = container.querySelector('form') as HTMLFormElement;
    await act(async () => form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
    const requestApproval = Array.from(container.querySelectorAll('button')).find(button => button.textContent?.includes('Request owner approval'));
    await act(async () => requestApproval?.dispatchEvent(new MouseEvent('click', { bubbles: true })));
    expect(comms.sendCommsMessage).not.toHaveBeenCalled();

    const checkApproval = Array.from(container.querySelectorAll('button')).find(button => button.textContent?.includes('Check approval status'));
    await act(async () => checkApproval?.dispatchEvent(new MouseEvent('click', { bubbles: true })));
    expect(comms.getCommsApprovalStatus).toHaveBeenCalledWith('approval-1', 'synthetic-user-a');
    expect(container.textContent).toContain('approved this exact message');

    const sendApproved = Array.from(container.querySelectorAll('button')).find(button => button.textContent?.includes('Send approved message'));
    await act(async () => sendApproved?.dispatchEvent(new MouseEvent('click', { bubbles: true })));
    expect(comms.sendCommsMessage).toHaveBeenCalledWith(expect.objectContaining({
      channel: 'whatsapp',
      message: 'Approved delivery update.',
      approvalId: 'approval-1',
    }), 'synthetic-user-a');
  });

  it('shows persisted provider attempts and degraded reasoning in the Comms context panel', async () => {
    comms.getCommsProviderReport.mockImplementation(async (_userId: string, conversationId: string) => ({
      conversationId,
      runs: [{
        run: { id: 'run-provider-report', executionStatus: 'completed', approvalStatus: 'approved', createdAt: '2026-12-04T12:00:00.000Z' },
        attempts: [{
          runId: 'run-provider-report', sequence: 1, eventType: 'provider.attempt.completed',
          payload: { provider: 'nvidia', brain: 'primary', outcome: 'success', latencyMs: 315 },
          createdAt: '2026-12-04T12:00:01.000Z',
        }],
        degradedEvents: [{
          runId: 'run-provider-report', sequence: 2, eventType: 'reasoning.degraded',
          payload: { fallbackStrategy: 'partial_specialist_synthesis' },
          createdAt: '2026-12-04T12:00:02.000Z',
        }],
        fallbackEvents: [],
        summary: { total: 1, succeeded: 1, failedOrBlocked: 0, degradedRuns: 1, fallbackEvents: 0 },
      }],
      summary: { runs: 1, providerAttempts: 1, succeeded: 1, failedOrBlocked: 0, degradedRuns: 1, fallbackEvents: 0 },
      note: 'Provider attempts are persisted evidence.',
    }));
    await render();
    const whatsapp = Array.from(container.querySelectorAll('button')).find(button => button.textContent?.includes('+27110000001'));
    await act(async () => whatsapp?.dispatchEvent(new MouseEvent('click', { bubbles: true })));
    await act(async () => vi.waitFor(() => expect(container.textContent).toContain('partial_specialist_synthesis')));

    expect(comms.getCommsProviderReport).toHaveBeenCalledWith('synthetic-user-a', 'conversation-whatsapp');
    expect(container.textContent).toContain('RyanAI provider report');
    expect(container.textContent).toContain('nvidia');
    expect(container.textContent).toContain('315 ms');
    expect(container.textContent).toContain('AgentRun · completed · approval approved');
    const reportSection = container.querySelector('section[aria-label="RyanAI provider execution report"]');
    const refreshReport = Array.from(reportSection?.querySelectorAll('button') ?? []).find(button => button.textContent?.includes('Refresh'));
    await vi.waitFor(() => expect(comms.getCommsProviderReport).toHaveBeenCalledTimes(1));
    await vi.waitFor(() => expect(refreshReport?.disabled).toBe(false));
    await act(async () => refreshReport?.dispatchEvent(new MouseEvent('click', { bubbles: true })));
    await act(async () => vi.waitFor(() => expect(comms.getCommsProviderReport).toHaveBeenCalledTimes(2)));
  });

  it('runs owner-scoped conversation intelligence without dispatching a message', async () => {
    await render();
    const summarize = Array.from(container.querySelectorAll('button')).find(button => button.textContent?.includes('Summarize'));
    expect(summarize).toBeTruthy();
    await act(async () => summarize?.dispatchEvent(new MouseEvent('click', { bubbles: true })));
    expect(comms.assistCommsConversation).toHaveBeenCalledWith({
      operation: 'summarize',
      conversationId: 'conversation-whatsapp',
      language: undefined,
    }, 'synthetic-user-a');
    expect(container.textContent).toContain('Summary: delivery window remains open.');
    expect(comms.sendCommsMessage).not.toHaveBeenCalled();
  });

  it('keeps file selection available while accurately reporting server-side storage/scanner gating', async () => {
    comms.getCommsStatus.mockResolvedValueOnce({
      status: 'configuration_snapshot',
      enabled: true,
      channels: { whatsapp: true, sms: false, voice: false, email: true, attachments: false },
      note: 'Configuration only.',
    });
    await render();
    expect(container.textContent).toContain('Disabled · storage/scanner required');
    expect(container.textContent).toContain('File selection is available.');
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    expect(input).not.toBeNull();
    expect(input.disabled).toBe(false);
  });

  it('invalidates an approved draft when its attachment selection changes', async () => {
    comms.getCommsApprovalStatus.mockResolvedValue({ approvalId: 'approval-1', status: 'approved' });
    await render();
    const textarea = container.querySelector('textarea') as HTMLTextAreaElement;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
      setter?.call(textarea, 'Approved delivery update.');
      textarea.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const form = container.querySelector('form') as HTMLFormElement;
    await act(async () => form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
    const requestApproval = Array.from(container.querySelectorAll('button')).find(button => button.textContent?.includes('Request owner approval'));
    await act(async () => requestApproval?.dispatchEvent(new MouseEvent('click', { bubbles: true })));
    const checkApproval = Array.from(container.querySelectorAll('button')).find(button => button.textContent?.includes('Check approval status'));
    await act(async () => checkApproval?.dispatchEvent(new MouseEvent('click', { bubbles: true })));
    expect(container.textContent).toContain('approved this exact message');

    const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement;
    const file = new File(['attachment'], 'updated.pdf', { type: 'application/pdf' });
    Object.defineProperty(fileInput, 'files', { configurable: true, value: [file] });
    await act(async () => fileInput.dispatchEvent(new Event('change', { bubbles: true })));

    expect(container.querySelector('[aria-label="Owner Comms approval"]')).toBeNull();
    expect([...container.querySelectorAll('button')].some(button => button.textContent?.includes('Send approved message'))).toBe(false);
    expect(comms.sendCommsMessage).not.toHaveBeenCalled();
  });

  it('discards conversation intelligence results that resolve after an account switch', async () => {
    let releaseAssist!: (value: { operation: string; output: string; sourceMessageCount: number }) => void;
    comms.assistCommsConversation.mockImplementationOnce(() => new Promise((resolve) => { releaseAssist = resolve; }));
    await render();
    const summarize = Array.from(container.querySelectorAll('button')).find(button => button.textContent?.includes('Summarize'));
    await act(async () => summarize?.dispatchEvent(new MouseEvent('click', { bubbles: true })));
    expect(comms.assistCommsConversation).toHaveBeenCalledWith(expect.objectContaining({
      operation: 'summarize',
      conversationId: 'conversation-whatsapp',
    }), 'synthetic-user-a');

    await act(async () => root.render(<CommunicationsCenter userId="synthetic-user-b" />));
    await act(async () => vi.waitFor(() => expect(container.textContent).toContain('client@example.com')));

    await act(async () => {
      releaseAssist({ operation: 'summarize', output: 'PRIVATE ACCOUNT A INTELLIGENCE', sourceMessageCount: 1 });
    });
    expect(container.textContent).not.toContain('PRIVATE ACCOUNT A INTELLIGENCE');
    expect(container.textContent).not.toContain('Communications intelligence is unavailable.');
  });

});
