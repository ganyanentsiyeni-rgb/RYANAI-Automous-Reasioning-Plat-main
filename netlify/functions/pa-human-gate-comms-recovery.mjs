import '../runtime-bootstrap.mjs';

export const config = { schedule: '* * * * *' };

/**
 * Durable recovery for approved PA HumanGate -> Comms continuations.
 * Netlify invokes this on its schedule; PostgreSQL lease claims are the
 * concurrency boundary, so missed invocations/NOTIFY events are recovered
 * on the next tick. This function is not exposed as an HTTP dispatch route.
 */
export default async function paHumanGateCommsRecovery() {
  if (process.env.RYANAI_NETLIFY_WORKERS_ENABLED !== 'true') {
    return Response.json({ skipped: true, reason: 'workers_disabled' });
  }

  const [{ prisma }, { processOnePaHumanGateCommsContinuation }, { sendGovernedCommsProvider }] =
    await Promise.all([
      import('../../dist/server/lib/prisma.js'),
      import('../../dist/server/server/comms/paHumanGateCommsResume.js'),
      import('../../dist/server/server/comms/governedProviderAdapters.js'),
    ]);

  try {
    const result = await processOnePaHumanGateCommsContinuation({
      db: prisma,
      sendProvider: (input) => sendGovernedCommsProvider({
        payload: input.payload,
        dispatchId: input.dispatchId,
        communicationMessageId: input.communicationMessageId,
        attachments: input.attachments,
      }),
      leaseMs: 60_000,
      maxAttempts: 8,
    });
    console.info('[netlify-pa-human-gate-comms] Recovery tick completed.', {
      status: result.status,
      continuationId: result.continuationId ?? null,
    });
    return Response.json({ status: result.status });
  } catch {
    // Never log provider errors or payloads; they may contain secrets or PII.
    console.error('[netlify-pa-human-gate-comms] Recovery tick failed closed.');
    return Response.json({ error: 'continuation_worker_failed' }, { status: 503 });
  } finally {
    await prisma.$disconnect().catch(() => undefined);
  }
}
