import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify';
import { requireUser } from './auth.js';
import { DEFAULT_LANGUAGE, isRyanLanguage } from '../../shared/languages.js';
import { issueRealtimeVoiceTicket, type RedisVoiceTicketStore } from '../voice/realtimeVoiceTicket.js';
import { decryptFcmToken, encryptFcmToken, hashFcmToken, isFcmDeliveryConfigured, sendFcmNotification } from '../phoneLink/fcm.js';

const digest = (value: string) => createHash('sha256').update(value).digest('hex');
const DEVICE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const DEVICE_NAME_MAX = 80;
const STORAGE_NOT_READY_MESSAGE = 'PhoneLink storage is not ready. Apply the reviewed PhoneLink database migration before pairing.';
const CAPABILITIES = new Set([
  'files.receive', 'files.send', 'comms.receive', 'notifications.receive',
  'voice.upload', 'voice.live', 'camera.upload', 'share.receive', 'tasks.receive',
]);

type DeviceBody = { deviceName?: string; platform?: string; capabilities?: string[] };
type PairingBody = { pairingCode?: string; deviceName?: string; platform?: string; capabilities?: string[] };

function safeCapabilities(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter((item): item is string => typeof item === 'string' && CAPABILITIES.has(item)))];
}

function safeDeviceName(value: unknown): string {
  return typeof value === 'string' ? value.trim().slice(0, DEVICE_NAME_MAX) || 'Android device' : 'Android device';
}

/**
 * PhoneLink v1 deliberately uses the authenticated RyanAI account as the
 * identity authority. Pairing codes are short-lived, single-use and stored
 * only as SHA-256 digests. Native device sessions use a short-lived exchange code and a revocable bearer token; the server stores only its digest.
 */
export const phoneLinkRoutes: FastifyPluginAsync = async (fastify) => {
  fastify.addHook('preHandler', async (request, reply) => {
    if (request.url.startsWith('/api/phonelink/device-sessions/exchange')
      || request.url.startsWith('/api/phonelink/mobile/')) return;
    await requireUser(request, reply);
  });

  const authenticateDevice = async (request: FastifyRequest, reply: FastifyReply) => {
    const token = /^Bearer ([A-Za-z0-9_-]{40,60})$/.exec(request.headers.authorization ?? '')?.[1];
    if (!token) {
      reply.code(401).send({ error: 'A valid PhoneLink device session is required.' });
      return null;
    }
    const devices = await fastify.prisma.$queryRawUnsafe<Array<{ id: string; user_id: string; capabilities: string[]; notifications_enabled: boolean }>>(
      'SELECT id, user_id, capabilities, notifications_enabled FROM phonelink_devices WHERE device_token_hash = $1 AND status = $2 LIMIT 1',
      digest(token), 'paired',
    );
    const device = devices[0];
    if (!device) {
      reply.code(401).send({ error: 'PhoneLink device session is expired or revoked. Pair this phone again.' });
      return null;
    }
    await fastify.prisma.$executeRawUnsafe(
      'UPDATE phonelink_devices SET last_seen_at = NOW() WHERE id = $1 AND status = $2',
      device.id, 'paired',
    );
    return device;
  };

  fastify.post<{ Body: { exchangeCode?: string } }>('/api/phonelink/device-sessions/exchange', async (request, reply) => {
    const code = typeof request.body?.exchangeCode === 'string' ? request.body.exchangeCode.trim() : '';
    if (!/^[A-Za-z0-9_-]{30,50}$/.test(code)) return reply.code(400).send({ error: 'Invalid one-time device exchange code.' });
    const deviceToken = randomBytes(32).toString('base64url');
    const result = await fastify.prisma.$transaction(async (tx) => {
      const exchanges = await tx.$queryRawUnsafe<Array<{ device_id: string }>>(
        'UPDATE phonelink_device_exchanges SET consumed_at = NOW() WHERE exchange_hash = $1 AND consumed_at IS NULL AND expires_at > NOW() RETURNING device_id',
        digest(code),
      );
      const exchange = exchanges[0];
      if (!exchange) return null;
      const updated = await tx.$queryRawUnsafe<Array<{ id: string; device_name: string; capabilities: string[] }>>(
        'UPDATE phonelink_devices SET device_token_hash = $1, last_seen_at = NOW(), updated_at = NOW() WHERE id = $2 AND status = $3 RETURNING id, device_name, capabilities',
        digest(deviceToken), exchange.device_id, 'paired',
      );
      return updated[0] ?? null;
    });
    if (!result) return reply.code(410).send({ error: 'The one-time exchange has expired or already been used.' });
    return { deviceToken, device: { id: result.id, deviceName: result.device_name, capabilities: result.capabilities } };
  });

  fastify.get('/api/phonelink/mobile/push-token', async (request, reply) => {
    const device = await authenticateDevice(request, reply);
    if (!device) return;
    const capable = (device.capabilities ?? []).includes('notifications.receive');
    try {
      const rows = await fastify.prisma.$queryRawUnsafe<Array<{ enabled: boolean; opted_in_at: Date | null }>>(
        'SELECT (notifications_enabled = TRUE AND push_opted_in_at IS NOT NULL AND push_token_ciphertext IS NOT NULL) AS enabled, push_opted_in_at AS opted_in_at FROM phonelink_devices WHERE id = $1 AND status = $2',
        device.id, 'paired',
      );
      return { capable, providerConfigured: isFcmDeliveryConfigured(), consented: device.notifications_enabled === true, enabled: rows[0]?.enabled === true, optedInAt: rows[0]?.opted_in_at?.toISOString() ?? null };
    } catch {
      // Older databases without the reviewed FCM migration report push as disabled;
      // this keeps the existing PhoneLink inbox available before migration rollout.
      return { capable, providerConfigured: isFcmDeliveryConfigured(), consented: device.notifications_enabled === true, enabled: false, optedInAt: null };
    }
  });

  fastify.post<{ Body: { token?: string; consent?: boolean } }>('/api/phonelink/mobile/push-token', {
    config: { rateLimit: { max: 8, timeWindow: '1 minute' } },
    schema: {
      body: {
        type: 'object',
        additionalProperties: false,
        required: ['token', 'consent'],
        properties: {
          token: { type: 'string', minLength: 40, maxLength: 4096 },
          consent: { type: 'boolean' },
        },
      },
    },
  }, async (request, reply) => {
    const device = await authenticateDevice(request, reply);
    if (!device) return;
    if (!(device.capabilities ?? []).includes('notifications.receive')) {
      return reply.code(403).send({ error: 'This PhoneLink device has not been granted notification permission.' });
    }
    if (request.body.consent !== true) return reply.code(400).send({ error: 'Explicit notification consent is required.' });
    const token = request.body.token?.trim() ?? '';
    if (!isFcmDeliveryConfigured()) return reply.code(503).send({ error: 'RyanAI FCM server credentials and token encryption are not configured.' });
    if (!token || token.length < 40 || token.length > 4096) return reply.code(400).send({ error: 'Invalid Firebase device token.' });
    try {
      const encrypted = encryptFcmToken(token);
      await fastify.prisma.$executeRawUnsafe(
        'UPDATE phonelink_devices SET notifications_enabled = TRUE, notifications_opted_in_at = COALESCE(notifications_opted_in_at, NOW()), notifications_opted_out_at = NULL, push_provider = $1, push_token_ciphertext = $2, push_token_hash = $3, push_opted_in_at = NOW(), updated_at = NOW() WHERE id = $4 AND status = $5',
        'fcm', encrypted, hashFcmToken(token), device.id, 'paired',
      );
    } catch (cause) {
      request.log.error({ deviceId: device.id, reason: cause instanceof Error ? cause.message : 'configuration_error' }, 'PhoneLink FCM registration could not be stored');
      return reply.code(503).send({ error: 'RyanAI push registration is not configured. Try again later.' });
    }
    return { success: true, provider: 'fcm', enabled: true };
  });

  fastify.delete('/api/phonelink/mobile/push-token', async (request, reply) => {
    const device = await authenticateDevice(request, reply);
    if (!device) return;
    try {
      await fastify.prisma.$executeRawUnsafe(
        'UPDATE phonelink_devices SET notifications_enabled = FALSE, notifications_opted_out_at = NOW(), push_provider = NULL, push_token_ciphertext = NULL, push_token_hash = NULL, push_opted_in_at = NULL, updated_at = NOW() WHERE id = $1 AND status = $2',
        device.id, 'paired',
      );
    } catch (cause) {
      request.log.error({ deviceId: device.id, reason: cause instanceof Error ? cause.message : 'storage_unavailable' }, 'PhoneLink push opt-out could not be persisted');
      return reply.code(503).send({ error: 'RyanAI could not confirm notification opt-out. Keep notifications disabled in Android settings and retry.' });
    }
    return { success: true, enabled: false };
  });

  fastify.post<{ Body: { language?: string; voice?: string; anniversaryEvolution?: boolean } }>('/api/phonelink/mobile/voice-ticket', {
    config: { rateLimit: { max: 8, timeWindow: '1 minute' } },
    schema: { body: { type: 'object', additionalProperties: false, properties: { language: { type: 'string', maxLength: 16 }, voice: { type: 'string', maxLength: 32 }, anniversaryEvolution: { type: 'boolean' } } } },
  }, async (request, reply) => {
    const device = await authenticateDevice(request, reply);
    if (!device) return;
    if (!(device.capabilities ?? []).includes('voice.live')) {
      return reply.code(403).send({ error: 'This PhoneLink device has not been granted the live voice capability.' });
    }
    const requestedLanguage = request.body?.language;
    const language = requestedLanguage && isRyanLanguage(requestedLanguage) ? requestedLanguage : DEFAULT_LANGUAGE;
    const redis = fastify.runtimeStateStore as unknown as RedisVoiceTicketStore;
    const issued = await issueRealtimeVoiceTicket(redis, { userId: device.user_id, isOwner: false, language, requestedVoice: request.body?.voice, anniversaryEvolution: request.body?.anniversaryEvolution, deviceId: device.id });
    if (!issued) return reply.code(503).send({ error: 'Could not authorize a live voice session. Please retry.' });
    return reply.code(201).send(issued);
  });

  fastify.post<{ Body: { enabled?: boolean } }>('/api/phonelink/mobile/notifications/consent', {
    schema: { body: { type: 'object', additionalProperties: false, required: ['enabled'], properties: { enabled: { type: 'boolean' } } } },
  }, async (request, reply) => {
    const device = await authenticateDevice(request, reply);
    if (!device) return;
    const enabled = request.body.enabled === true;
    const updated = await fastify.prisma.$executeRawUnsafe(
      `UPDATE phonelink_devices
       SET notifications_enabled = $1,
           capabilities = CASE
             WHEN $1 THEN (SELECT COALESCE(jsonb_agg(DISTINCT capability), '[]'::jsonb)
                           FROM jsonb_array_elements_text(capabilities || '["notifications.receive"]'::jsonb) AS items(capability))
             ELSE (SELECT COALESCE(jsonb_agg(capability), '[]'::jsonb)
                   FROM jsonb_array_elements_text(capabilities) AS items(capability)
                   WHERE capability <> 'notifications.receive')
           END,
           notifications_opted_in_at = CASE WHEN $1 THEN NOW() ELSE notifications_opted_in_at END,
           notifications_opted_out_at = CASE WHEN $1 THEN NULL ELSE NOW() END,
           updated_at = NOW()
       WHERE id = $2 AND status = 'paired'`,
      enabled, device.id,
    );
    if (!updated) return reply.code(404).send({ error: 'Paired PhoneLink device not found.' });
    return { success: true, notificationsEnabled: enabled, provider: 'unconfigured' };
  });

  fastify.get('/api/phonelink/mobile/events', async (request, reply) => {
    const device = await authenticateDevice(request, reply);
    if (!device) return;
    const events = await fastify.prisma.$queryRawUnsafe<Array<Record<string, unknown>>>(
      'SELECT id, device_id AS "deviceId", event_type AS "eventType", title, body, metadata, CASE WHEN status = \'queued\' AND expires_at <= NOW() THEN \'expired\' ELSE status END AS status, created_at AS "createdAt", expires_at AS "expiresAt", acknowledged_at AS "acknowledgedAt" FROM phonelink_events WHERE device_id = $1 ORDER BY created_at DESC LIMIT 100',
      device.id,
    );
    const granted = new Set(device.capabilities ?? []);
    return { notificationsEnabled: device.notifications_enabled === true, events: events.filter(event => {
      const type = String(event.eventType ?? '');
      if (type.startsWith('comms.')) return granted.has('comms.receive');
      if (type.startsWith('studio.')) return granted.has('tasks.receive');
      if (type === 'file.ready') return granted.has('files.send');
      return false;
    }) };
  });

  fastify.post<{ Params: { eventId: string } }>('/api/phonelink/mobile/events/:eventId/ack', async (request, reply) => {
    if (!DEVICE_ID.test(request.params.eventId)) return reply.code(400).send({ error: 'Invalid event reference.' });
    const device = await authenticateDevice(request, reply);
    if (!device) return;
    const updated = await fastify.prisma.$executeRawUnsafe(
      'UPDATE phonelink_events SET status = $1, acknowledged_at = COALESCE(acknowledged_at, NOW()) WHERE id = $2 AND device_id = $3 AND status IN ($4, $1)',
      'acknowledged', request.params.eventId, device.id, 'queued',
    );
    if (!updated) return reply.code(404).send({ error: 'Queued event not found.' });
    return { success: true, status: 'acknowledged' };
  });

  fastify.get('/api/phonelink/devices', async (request) => {
    const userId = request.authUser!.id;
    const devices = await fastify.prisma.$queryRawUnsafe<Array<Record<string, unknown>>>(
      'SELECT id, device_name AS "deviceName", platform, capabilities, status, last_seen_at AS "lastSeenAt", created_at AS "createdAt" FROM phonelink_devices WHERE user_id = $1 ORDER BY created_at DESC',
      userId,
    );
    return { devices };
  });

  fastify.post('/api/phonelink/pairings', async (request, reply) => {
    const userId = request.authUser!.id;
    const code = randomBytes(18).toString('base64url');
    const expiresAt = new Date(Date.now() + 5 * 60 * 1000);
    try {
      await fastify.prisma.$executeRawUnsafe(
        'INSERT INTO phonelink_pairings (id, user_id, code_hash, expires_at) VALUES ($1, $2, $3, $4)',
        randomUUID(), userId, digest(code), expiresAt,
      );
    } catch (error) {
      // Storage errors (e.g. the reviewed migration is not applied yet) must surface as an
      // actionable 503 instead of a generic 500 that the workspace shows as "Internal Server Error".
      request.log.error({ err: error }, 'PhoneLink pairing code creation failed');
      return reply.code(503).send({ error: STORAGE_NOT_READY_MESSAGE });
    }
    reply.code(201);
    return { pairingCode: code, expiresAt: expiresAt.toISOString(), expiresInSeconds: 300 };
  });

  fastify.post<{ Body: PairingBody }>('/api/phonelink/pairings/claim', async (request, reply) => {
    const userId = request.authUser!.id;
    const code = typeof request.body?.pairingCode === 'string' ? request.body.pairingCode.trim() : '';
    if (!/^[A-Za-z0-9_-]{20,40}$/.test(code)) return reply.code(400).send({ error: 'Enter a valid PhoneLink pairing code.' });
    const deviceId = randomUUID();
    const exchangeCode = randomBytes(24).toString('base64url');
    const deviceName = safeDeviceName(request.body?.deviceName);
    const platform = typeof request.body?.platform === 'string' ? request.body.platform.slice(0, 32) : 'android';
    const capabilities = safeCapabilities(request.body?.capabilities);
    try {
      const result = await fastify.prisma.$transaction(async (tx) => {
        // Serialize approvals per account so concurrent QR scans cannot exceed the five-device cap.
        await tx.$queryRawUnsafe(
          'SELECT pg_advisory_xact_lock(hashtext($1), 1213486163)',
          userId,
        );
        const activeDevices = await tx.$queryRawUnsafe<Array<{ count: number }>>(
          'SELECT COUNT(*)::int AS count FROM phonelink_devices WHERE user_id = $1 AND status = $2',
          userId, 'paired',
        );
        if ((activeDevices[0]?.count ?? 0) >= 5) return 'limit' as const;
        const claimed = await tx.$queryRawUnsafe<Array<{ user_id: string }>>(
          'UPDATE phonelink_pairings SET consumed_at = NOW() WHERE code_hash = $1 AND user_id = $2 AND consumed_at IS NULL AND expires_at > NOW() RETURNING user_id',
          digest(code), userId,
        );
        if (!claimed.length) return 'invalid' as const;
        await tx.$executeRawUnsafe(
          'INSERT INTO phonelink_devices (id, user_id, device_name, platform, capabilities, status, last_seen_at) VALUES ($1, $2, $3, $4, $5::jsonb, $6, NOW())',
          deviceId, userId, deviceName, platform, JSON.stringify(capabilities), 'paired',
        );
        await tx.$executeRawUnsafe(
          "INSERT INTO phonelink_device_exchanges (id, device_id, exchange_hash, expires_at) VALUES ($1, $2, $3, NOW() + INTERVAL '2 minutes')",
          randomUUID(), deviceId, digest(exchangeCode),
        );
        return 'ok' as const;
      });
      if (result === 'limit') return reply.code(409).send({ error: 'This account already has five active PhoneLink devices. Unlink a device before pairing another.' });
      if (result === 'invalid') return reply.code(404).send({ error: 'Pairing code is expired, already used or belongs to another account.' });
      reply.code(201);
      return { device: { id: deviceId, deviceName, platform, capabilities, status: 'paired' }, exchangeCode, exchangeExpiresInSeconds: 120 };
    } catch (error) {
      request.log.error({ err: error }, 'PhoneLink device pairing failed');
      return reply.code(503).send({ error: STORAGE_NOT_READY_MESSAGE });
    }
  });

  fastify.patch<{ Params: { id: string }; Body: DeviceBody }>('/api/phonelink/devices/:id', async (request, reply) => {
    if (!DEVICE_ID.test(request.params.id)) return reply.code(400).send({ error: 'Invalid device id.' });
    const userId = request.authUser!.id;
    const name = safeDeviceName(request.body?.deviceName);
    const capabilities = safeCapabilities(request.body?.capabilities);
    const updated = await fastify.prisma.$executeRawUnsafe(
      `UPDATE phonelink_devices SET device_name = $1, capabilities = $2::jsonb, notifications_enabled = CASE WHEN $2::jsonb @> '["notifications.receive"]'::jsonb THEN notifications_enabled ELSE FALSE END, notifications_opted_out_at = CASE WHEN $2::jsonb @> '["notifications.receive"]'::jsonb THEN notifications_opted_out_at ELSE COALESCE(notifications_opted_out_at, NOW()) END, updated_at = NOW() WHERE id = $3 AND user_id = $4 AND status = $5`,
      name, JSON.stringify(capabilities), request.params.id, userId, 'paired',
    );
    if (!updated) return reply.code(404).send({ error: 'Trusted device not found.' });
    if (!capabilities.includes('notifications.receive')) {
      try {
        await fastify.prisma.$executeRawUnsafe(
          'UPDATE phonelink_devices SET notifications_enabled = FALSE, notifications_opted_out_at = NOW(), push_provider = NULL, push_token_ciphertext = NULL, push_token_hash = NULL, push_opted_in_at = NULL, updated_at = NOW() WHERE id = $1 AND user_id = $2',
          request.params.id, userId,
        );
      } catch (cause) {
        request.log.warn({ deviceId: request.params.id, reason: cause instanceof Error ? cause.message : 'storage_unavailable' }, 'PhoneLink capability update could not clear optional FCM registration columns');
      }
    }
    return { success: true, device: { id: request.params.id, deviceName: name, capabilities } };
  });

  fastify.delete<{ Params: { id: string } }>('/api/phonelink/devices/:id', async (request, reply) => {
    if (!DEVICE_ID.test(request.params.id)) return reply.code(400).send({ error: 'Invalid device id.' });
    const result = await fastify.prisma.$executeRawUnsafe(
      'UPDATE phonelink_devices SET status = $1, revoked_at = NOW(), notifications_enabled = FALSE, notifications_opted_out_at = COALESCE(notifications_opted_out_at, NOW()), push_provider = NULL, push_token_ciphertext = NULL, push_token_hash = NULL, push_opted_in_at = NULL, updated_at = NOW() WHERE id = $2 AND user_id = $3 AND status <> $1',
      'revoked', request.params.id, request.authUser!.id,
    );
    if (!result) return reply.code(404).send({ error: 'Trusted device not found.' });
    try {
      await fastify.prisma.$executeRawUnsafe(
        'UPDATE phonelink_devices SET push_provider = NULL, push_token_ciphertext = NULL, push_token_hash = NULL, push_opted_in_at = NULL, updated_at = NOW() WHERE id = $1',
        request.params.id,
      );
    } catch (cause) {
      request.log.warn({ deviceId: request.params.id, reason: cause instanceof Error ? cause.message : 'storage_unavailable' }, 'PhoneLink device revoked; optional FCM registration cleanup was unavailable');
    }
    return { success: true, status: 'revoked' };
  });

  fastify.post<{ Body: { type?: string; title?: string; body?: string; metadata?: Record<string, unknown> } }>('/api/phonelink/events', async (request, reply) => {
    const allowedTypes = new Set(['comms.dispatch.accepted', 'comms.delivery.updated', 'studio.task.updated', 'file.ready']);
    const type = typeof request.body?.type === 'string' ? request.body.type : '';
    const title = typeof request.body?.title === 'string' ? request.body.title.trim().slice(0, 120) : '';
    const body = typeof request.body?.body === 'string' ? request.body.body.trim().slice(0, 1000) : '';
    if (!allowedTypes.has(type) || !title) return reply.code(400).send({ error: 'Choose a supported PhoneLink event and a title.' });
    const userId = request.authUser!.id;
    const metadata = request.body?.metadata && typeof request.body.metadata === 'object' && !Array.isArray(request.body.metadata) ? request.body.metadata : {};
    const result = await fastify.prisma.$queryRawUnsafe<Array<{ id: string }>>(
      'INSERT INTO phonelink_events (id, user_id, device_id, event_type, title, body, metadata, status, expires_at) SELECT gen_random_uuid(), d.user_id, d.id, $2, $3, $4, $5::jsonb, $6, NOW() + INTERVAL \'7 days\' FROM phonelink_devices d WHERE d.user_id = $1 AND d.status = $7 AND d.capabilities @> $8::jsonb RETURNING id, device_id, event_type',
      userId, type, title, body, JSON.stringify(metadata), 'queued', 'paired', JSON.stringify([type.startsWith('comms.') ? 'comms.receive' : type.startsWith('studio.') ? 'tasks.receive' : 'files.send']),
    );
    if (result.length > 0 && isFcmDeliveryConfigured()) {
      const pushTargets = await fastify.prisma.$queryRawUnsafe<Array<{ id: string; device_id: string; event_type: string; push_token_ciphertext: string }>>(
        'SELECT e.id, e.device_id, e.event_type, d.push_token_ciphertext FROM phonelink_events e JOIN phonelink_devices d ON d.id = e.device_id WHERE e.id = ANY($1::uuid[]) AND d.status = $2 AND d.notifications_enabled = TRUE AND d.push_provider = $3 AND d.push_opted_in_at IS NOT NULL AND d.push_token_ciphertext IS NOT NULL',
        result.map(item => item.id), 'paired', 'fcm',
      );
      for (const target of pushTargets) {
        const queued = await fastify.prisma.$queryRawUnsafe<Array<{ id: string }>>(
          "INSERT INTO phonelink_push_deliveries (event_id, device_id, provider, status) VALUES ($1, $2, $3, $4) ON CONFLICT (event_id, device_id) DO NOTHING RETURNING id",
          target.id, target.device_id, 'fcm', 'queued',
        );
        if (!queued.length) continue;
        try {
          const token = decryptFcmToken(target.push_token_ciphertext);
          const delivery = await sendFcmNotification({ token, eventId: target.id, eventType: target.event_type });
          await fastify.prisma.$executeRawUnsafe(
            'UPDATE phonelink_push_deliveries SET status = $1, provider_message_id = $2, updated_at = NOW() WHERE id = $3',
            'sent', delivery.messageId, queued[0].id,
          );
        } catch (cause) {
          const code = typeof cause === 'object' && cause !== null && 'code' in cause
            ? String((cause as { code?: unknown }).code ?? 'FCM_SEND_FAILED').slice(0, 80)
            : 'FCM_SEND_FAILED';
          await fastify.prisma.$executeRawUnsafe(
            'UPDATE phonelink_push_deliveries SET status = $1, error_code = $2, updated_at = NOW() WHERE id = $3',
            'failed', code, queued[0].id,
          );
          if (code === 'UNREGISTERED') {
            await fastify.prisma.$executeRawUnsafe(
              'UPDATE phonelink_devices SET push_provider = NULL, push_token_ciphertext = NULL, push_token_hash = NULL, push_opted_in_at = NULL, updated_at = NOW() WHERE id = $1 AND push_token_hash = $2',
              target.device_id, hashFcmToken(decryptFcmToken(target.push_token_ciphertext)),
            );
          }
          request.log.warn({ eventId: target.id, deviceId: target.device_id, code }, 'PhoneLink push delivery failed; inbox event remains queued');
        }
      }
    }
    reply.code(201);
    return { queued: result.length, eventIds: result.map(item => item.id) };
  });

  fastify.get('/api/phonelink/events', async (request) => {
    const events = await fastify.prisma.$queryRawUnsafe<Array<Record<string, unknown>>>(
      'SELECT id, device_id AS "deviceId", event_type AS "eventType", title, body, metadata, CASE WHEN status = \'queued\' AND expires_at <= NOW() THEN \'expired\' ELSE status END AS status, created_at AS "createdAt", expires_at AS "expiresAt", acknowledged_at AS "acknowledgedAt" FROM phonelink_events WHERE user_id = $1 ORDER BY created_at DESC LIMIT 100',
      request.authUser!.id,
    );
    return { events };
  });

  fastify.delete<{ Params: { eventId: string } }>('/api/phonelink/events/:eventId', async (request, reply) => {
    if (!DEVICE_ID.test(request.params.eventId)) return reply.code(400).send({ error: 'Invalid event reference.' });
    const deleted = await fastify.prisma.$executeRawUnsafe(
      'DELETE FROM phonelink_events WHERE id = $1 AND user_id = $2',
      request.params.eventId, request.authUser!.id,
    );
    if (!deleted) return reply.code(404).send({ error: 'PhoneLink inbox event not found.' });
    return { success: true, deleted: true };
  });

  fastify.get<{ Params: { id: string } }>('/api/phonelink/devices/:id/events', async (request, reply) => {
    if (!DEVICE_ID.test(request.params.id)) return reply.code(400).send({ error: 'Invalid device id.' });
    const events = await fastify.prisma.$queryRawUnsafe<Array<Record<string, unknown>>>(
      'SELECT id, device_id AS "deviceId", event_type AS "eventType", title, body, metadata, CASE WHEN status = \'queued\' AND expires_at <= NOW() THEN \'expired\' ELSE status END AS status, created_at AS "createdAt", expires_at AS "expiresAt", acknowledged_at AS "acknowledgedAt" FROM phonelink_events WHERE device_id = $1 AND user_id = $2 ORDER BY created_at DESC LIMIT 100',
      request.params.id, request.authUser!.id,
    );
    return { events };
  });

  fastify.post<{ Params: { id: string; eventId: string } }>('/api/phonelink/devices/:id/events/:eventId/ack', async (request, reply) => {
    if (!DEVICE_ID.test(request.params.id) || !DEVICE_ID.test(request.params.eventId)) return reply.code(400).send({ error: 'Invalid event reference.' });
    const updated = await fastify.prisma.$executeRawUnsafe(
      'UPDATE phonelink_events SET status = $1, acknowledged_at = COALESCE(acknowledged_at, NOW()) WHERE id = $2 AND device_id = $3 AND user_id = $4 AND status IN ($5, $1)',
      'acknowledged', request.params.eventId, request.params.id, request.authUser!.id, 'queued',
    );
    if (!updated) return reply.code(404).send({ error: 'Queued event not found.' });
    return { success: true, status: 'acknowledged' };
  });

  fastify.get('/api/phonelink/capabilities', async () => ({
    capabilities: [
      { id: 'files.receive', label: 'Send files to RyanAI', state: 'storage_adapter_required', approval: 'per upload' },
      { id: 'files.send', label: 'Receive files from RyanAI', state: 'storage_adapter_required', approval: 'per download' },
      { id: 'share.receive', label: 'Android share-sheet intake', state: 'companion_required', approval: 'per share' },
      { id: 'comms.receive', label: 'Receive RyanAI Comms updates', state: 'available', approval: 'per device' },
      { id: 'notifications.receive', label: 'Receive RyanAI notifications', state: isFcmDeliveryConfigured() ? 'available' : 'server_configuration_required', approval: 'explicit Android permission and per-device opt-in' },
      { id: 'voice.upload', label: 'Upload voice notes', state: 'companion_required', approval: 'per recording' },
      { id: 'voice.live', label: 'Live RyanAI voice session', state: 'available', approval: 'explicit start/stop and Android microphone permission per session' },
      { id: 'camera.upload', label: 'Upload camera captures', state: 'companion_required', approval: 'per capture' },
      { id: 'tasks.receive', label: 'Receive Studio task updates', state: 'task_event_adapter_required', approval: 'per device' },
    ],
  }));
};
