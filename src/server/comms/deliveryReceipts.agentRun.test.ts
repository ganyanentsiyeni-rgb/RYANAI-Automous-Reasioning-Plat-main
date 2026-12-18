import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ appendEvidence: vi.fn() }));
vi.mock('../../agent/engineeringEvidence.js', () => ({
  appendRunEvidence: mocks.appendEvidence,
}));

import { appendCommsDeliveryReceipt } from './deliveryReceipts.js';

function database(options: { priorEvidence?: Array<{ id: string }>; receiptExists?: boolean } = {}) {
  const tx = {
    $queryRaw: vi.fn(async (strings: TemplateStringsArray) => {
      const sql = strings.join('');
      return sql.includes('agent_run_evidence') ? (options.priorEvidence ?? []) : [{ id: 'run-1' }];
function database(priorEvidence: Array<{ id: string }> = []) {
  const tx = {
    $queryRaw: vi.fn(async (strings: TemplateStringsArray) => {
      const sql = strings.join('');
      return sql.includes('agent_run_evidence') ? priorEvidence : [{ id: 'run-1' }];
    }),
  };
  const db = {
    outboundCommsDispatch: {
      findUnique: vi.fn().mockResolvedValue({
        communicationMessageId: 'message-1',
        providerMessageId: 'provider-1',
        agentRunId: 'run-1',
      }),
    },
    commsDeliveryReceipt: {
      findUnique: vi.fn()
        .mockResolvedValueOnce(options.receiptExists ? { id: 'receipt-1' } : null)
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ id: 'receipt-1' }),
      createMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    $transaction: vi.fn(async (work: (client: typeof tx) => Promise<unknown>) => work(tx)),
  };
  return { db, tx };
}

const receipt = {
  dispatchId: 'dispatch-1',
  communicationMessageId: 'message-1',
  providerMessageId: 'provider-1',
  providerStatus: 'delivered',
  deliveryState: 'delivered',
};

describe('Comms delivery receipt AgentRun evidence linkage', () => {
  beforeEach(() => vi.clearAllMocks());

  it('records the receipt under the AgentRun bound to the dispatch, never a callback-supplied run', async () => {
    const { db, tx } = database();
    await appendCommsDeliveryReceipt(db as never, receipt);

    expect(db.outboundCommsDispatch.findUnique).toHaveBeenCalledWith({
      where: { id: 'dispatch-1' },
      select: {
        communicationMessageId: true,
        providerMessageId: true,
        agentRunId: true,
      },
    });
    expect(mocks.appendEvidence).toHaveBeenCalledWith(tx, {
      runId: 'run-1',
      eventType: 'comms.delivery.receipt',
      payload: {
        receiptId: 'receipt-1',
        dispatchId: 'dispatch-1',
        communicationMessageId: 'message-1',
        providerMessageId: 'provider-1',
        providerStatus: 'delivered',
        deliveryState: 'delivered',
      },
    });
  });

  it('does not append duplicate AgentRun evidence for a replayed receipt', async () => {
    const { db } = database({ receiptExists: true, priorEvidence: [{ id: 'evidence-1' }] });
    const { db } = database([{ id: 'evidence-1' }]);
    await appendCommsDeliveryReceipt(db as never, receipt);
    expect(mocks.appendEvidence).not.toHaveBeenCalled();
  });

  it('repairs a receipt/evidence partial failure when a provider callback is replayed', async () => {
    const { db } = database({ receiptExists: true });
    await appendCommsDeliveryReceipt(db as never, receipt);
    expect(db.commsDeliveryReceipt.createMany).not.toHaveBeenCalled();
    expect(mocks.appendEvidence).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      runId: 'run-1', eventType: 'comms.delivery.receipt',
      payload: expect.objectContaining({ receiptId: 'receipt-1' }),
    }));
  });

  it('does not create AgentRun evidence for dispatches without an originating run', async () => {
    const { db } = database();
    db.outboundCommsDispatch.findUnique.mockResolvedValue({
      communicationMessageId: 'message-1',
      providerMessageId: 'provider-1',
      agentRunId: null,
    });
    await appendCommsDeliveryReceipt(db as never, receipt);
    expect(mocks.appendEvidence).not.toHaveBeenCalled();
    expect(db.$transaction).not.toHaveBeenCalled();
  });
});
