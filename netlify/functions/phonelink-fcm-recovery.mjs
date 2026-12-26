import '../runtime-bootstrap.mjs';

export const config = { schedule: '* * * * *' };

/** Bounded scheduled FCM recovery; disabled until explicitly enabled after migration and secrets are configured. */
export default async function phoneLinkFcmRecovery() {
  if (process.env.PHONELINK_FCM_WORKER_ENABLED !== 'true') {
    return Response.json({ skipped: true, reason: 'phonelink_fcm_worker_disabled' });
  }
  if (process.env.PHONELINK_FCM_ENABLED !== 'true') {
    return Response.json({ skipped: true, reason: 'phonelink_fcm_delivery_disabled' });
  }
  let prisma;
  try {
    ({ prisma } = await import('../../dist/server/lib/prisma.js'));
    const { processPhoneLinkPushDeliveryBatch } = await import('../../dist/server/server/phoneLink/fcmDeliveryWorker.js');
    return Response.json(await processPhoneLinkPushDeliveryBatch(8));
  } catch {
    console.error('[netlify-phonelink-fcm] Scheduled recovery invocation failed.');
    return Response.json({ error: 'phonelink_fcm_recovery_failed' }, { status: 503 });
  } finally {
    await prisma?.$disconnect().catch(() => undefined);
  }
}
