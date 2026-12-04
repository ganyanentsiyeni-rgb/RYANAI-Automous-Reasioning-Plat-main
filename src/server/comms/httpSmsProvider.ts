import { createHmac, timingSafeEqual } from 'node:crypto';
import type { SmsDeliveryState, SmsProvider, SmsProviderHealth, SmsSendInput, SmsSendResult, SmsWebhookEvent, SmsWebhookRequest } from './smsProvider.js';

export type HttpSmsDeliveryState = SmsDeliveryState;

export type HttpSmsSendInput = SmsSendInput;
export type HttpSmsSendResult = SmsSendResult;
export type HttpSmsWebhookEvent = SmsWebhookEvent;

export interface HttpSmsGatewayHeartbeat {
  state: 'online' | 'offline';
  phoneId?: string;
  monitorId?: string;
  owner?: string;
  lastHeartbeatAt?: string;
  observedAt: string;
  eventId: string;
}

const HEARTBEAT_STALE_AFTER_MS = 60 * 60 * 1000;
let latestHeartbeat: HttpSmsGatewayHeartbeat | null = null;

/**
 * Provider-neutral RyanAI adapter for httpSMS.
 *
 * This module deliberately contains no Prisma or AgentRun logic. The Comms
 * layer owns authorization, dispatch persistence, and delivery receipts.
 */
export class HttpSmsProvider implements SmsProvider {
  readonly providerId = 'httpsms';
  private readonly baseUrl: string;
  private readonly apiKey: string;
  private readonly webhookSigningKey: string;

  constructor(options?: {
    baseUrl?: string;
    apiKey?: string;
    webhookSigningKey?: string;
  }) {
    this.baseUrl = (options?.baseUrl ?? process.env.HTTPSMS_API_BASE_URL ?? 'https://api.httpsms.com').replace(/\/$/, '');
    this.apiKey = options?.apiKey ?? process.env.HTTPSMS_API_KEY ?? '';
    this.webhookSigningKey = options?.webhookSigningKey ?? process.env.HTTPSMS_WEBHOOK_SIGNING_KEY ?? '';
  }

  /** Outbound delivery needs an API key; inbound webhook verification only needs its signing key. */
  isConfigured(): boolean {
    return Boolean(this.apiKey && this.webhookSigningKey);
  }

  isWebhookConfigured(): boolean {
    return Boolean(this.webhookSigningKey);
  }

  async send(input: HttpSmsSendInput): Promise<HttpSmsSendResult> {
    if (!this.apiKey) throw new Error('httpSMS API key is not configured.');
    if (!/^\+[1-9]\d{7,14}$/.test(input.to) || !/^\+[1-9]\d{7,14}$/.test(input.from)) {
      throw new Error('httpSMS sender and recipient must be valid E.164 numbers.');
    }
    if (!input.body.trim() || input.body.length > 4000) {
      throw new Error('httpSMS message must contain 1–4,000 characters.');
    }

    const response = await fetch(`${this.baseUrl}/v1/messages/send`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': this.apiKey,
      },
      body: JSON.stringify({
        from: input.from,
        to: input.to,
        content: input.body,
        ...(input.requestId ? { request_id: input.requestId } : {}),
      }),
      signal: AbortSignal.timeout(15_000),
    });

    const payload = await response.json().catch(() => ({})) as Record<string, unknown>;
    if (!response.ok) {
      const message = typeof payload.message === 'string'
        ? payload.message
        : 'httpSMS rejected the outbound message.';
      throw new Error(`httpSMS ${response.status}: ${message}`);
    }

    const data = payload.data && typeof payload.data === 'object'
      ? payload.data as Record<string, unknown>
      : payload;
    const providerMessageId = typeof data.id === 'string' ? data.id : '';
    const providerStatus = typeof data.status === 'string'
      ? data.status
      : typeof data.state === 'string' ? data.state : 'PENDING';

    if (!providerMessageId) {
      throw new Error('httpSMS accepted the request without returning a provider message ID.');
    }

    return {
      providerMessageId,
      providerStatus,
      deliveryState: 'accepted',
    };
  }

  verifyWebhook(request: SmsWebhookRequest): boolean {
    return this.verifyWebhookAuthorization(request.headers.authorization);
  }

  verifyWebhookAuthorization(header: string | undefined): boolean {
    if (!this.webhookSigningKey || !header) return false;
    const match = header.match(/^Bearer\s+(.+)$/i);
    if (!match) return false;

    const token = match[1];
    const parts = token.split('.');
    if (parts.length !== 3) return false;

    const [encodedHeader, encodedPayload, encodedSignature] = parts;
    try {
      const headerJson = JSON.parse(Buffer.from(encodedHeader, 'base64url').toString('utf8')) as { alg?: string; typ?: string };
      if (headerJson.alg !== 'HS256') return false;
      const claims = JSON.parse(Buffer.from(encodedPayload, 'base64url').toString('utf8')) as { exp?: number; nbf?: number };
      const now = Math.floor(Date.now() / 1000);
      // httpSMS webhook tokens must carry both temporal claims. Accepting a
      // token without them would turn a signed credential into a replayable
      // bearer token with no bounded validity window.
      if (typeof claims.exp !== 'number' || typeof claims.nbf !== 'number') return false;
      if (now >= claims.exp) return false;
      if (now < claims.nbf) return false;

      const expected = createHmac('sha256', this.webhookSigningKey)
        .update(`${encodedHeader}.${encodedPayload}`)
        .digest('base64url');

      // Reject malformed/non-canonical base64url encodings. Buffer's decoder
      // tolerates alternate trailing pad bits, which can otherwise make a
      // visibly altered signature decode to the same byte sequence.
      if (!/^[A-Za-z0-9_-]+$/.test(encodedSignature)) return false;
      const actualBytes = Buffer.from(encodedSignature, 'base64url');
      if (actualBytes.toString('base64url') !== encodedSignature) return false;

      const expectedBytes = Buffer.from(expected, 'base64url');
      return actualBytes.length === expectedBytes.length
        && timingSafeEqual(actualBytes, expectedBytes);
    } catch {
      return false;
    }
  }

  parseWebhook(
    eventType: string | undefined,
    payload: unknown,
    authorization: string | undefined,
  ): HttpSmsWebhookEvent {
    if (!this.verifyWebhookAuthorization(authorization)) {
      throw new Error('Invalid httpSMS webhook authorization.');
    }
    if (!eventType || (!eventType.startsWith('message.') && !HttpSmsProvider.isHeartbeatEvent(eventType))) {
      throw new Error('Unsupported httpSMS webhook event.');
    }
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      throw new Error('Invalid httpSMS webhook payload.');
    }

    const event = payload as Record<string, unknown>;
    const data = event.data;
    const heartbeat = HttpSmsProvider.isHeartbeatEvent(eventType);
    if (!heartbeat && (!data || typeof data !== 'object' || Array.isArray(data))) {
      throw new Error('httpSMS CloudEvent is missing data.');
    }

    const id = typeof event.id === 'string' ? event.id : '';
    if (!id) throw new Error('httpSMS CloudEvent is missing an event ID.');

    return {
      id,
      type: eventType,
      ...(typeof event.time === 'string' ? { time: event.time } : {}),
      data: (heartbeat && (!data || typeof data !== 'object' || Array.isArray(data)) ? {} : data) as Record<string, unknown>,
    };
  }

  static isHeartbeatEvent(eventType: string): boolean {
    return eventType === 'phone.heartbeat.online' || eventType === 'phone.heartbeat.offline';
  }

  static recordHeartbeat(event: HttpSmsWebhookEvent): HttpSmsGatewayHeartbeat {
    if (!this.isHeartbeatEvent(event.type)) {
      throw new Error('Unsupported httpSMS heartbeat event.');
    }
    const data = event.data;
    const state = event.type.endsWith('.online') ? 'online' : 'offline';
    const heartbeat: HttpSmsGatewayHeartbeat = {
      state,
      ...(typeof data.phone_id === 'string' ? { phoneId: data.phone_id } : {}),
      ...(typeof data.monitor_id === 'string' ? { monitorId: data.monitor_id } : {}),
      ...(typeof data.owner === 'string' ? { owner: data.owner } : {}),
      ...(typeof data.last_heartbeat_timestamp === 'string' ? { lastHeartbeatAt: data.last_heartbeat_timestamp } : {}),
      observedAt: event.time ?? new Date().toISOString(),
      eventId: event.id,
    };
    latestHeartbeat = heartbeat;
    return heartbeat;
  }

  static latestHeartbeat(): HttpSmsGatewayHeartbeat | null {
    return latestHeartbeat;
  }

  static resetHeartbeatForTests(): void {
    latestHeartbeat = null;
  }

  static gatewayHealthSnapshot(now = Date.now()): {
    state: 'online' | 'offline' | 'stale' | 'unknown';
    heartbeat: HttpSmsGatewayHeartbeat | null;
    freshnessMs: number | null;
  } {
    if (!latestHeartbeat) return { state: 'unknown', heartbeat: null, freshnessMs: null };
    const observedAtMs = Date.parse(latestHeartbeat.observedAt);
    const freshnessMs = Number.isFinite(observedAtMs) ? Math.max(0, now - observedAtMs) : null;
    if (latestHeartbeat.state === 'offline') {
      return { state: 'offline', heartbeat: latestHeartbeat, freshnessMs };
    }
    if (freshnessMs !== null && freshnessMs <= HEARTBEAT_STALE_AFTER_MS) {
      return { state: 'online', heartbeat: latestHeartbeat, freshnessMs };
    }
    return { state: 'stale', heartbeat: latestHeartbeat, freshnessMs };
  }

  normalizeDeliveryState(event: HttpSmsWebhookEvent): HttpSmsDeliveryState | null {
    return HttpSmsProvider.mapDeliveryState(event.type);
  }

  normalizeProviderStatus(event: HttpSmsWebhookEvent): string {
    return HttpSmsProvider.providerStatus(event.type, event.data);
  }

  async healthCheck(): Promise<SmsProviderHealth> {
    const checkedAt = new Date().toISOString();
    const gateway = HttpSmsProvider.gatewayHealthSnapshot();
    if (!this.apiKey) {
      return { configured: false, apiReachable: false, gatewayState: gateway.state, checkedAt, safeNote: 'httpSMS API key is not configured.' };
    }
    try {
      const response = await fetch(`${this.baseUrl}/v1/messages`, {
        method: 'GET',
        headers: { Accept: 'application/json', 'x-api-key': this.apiKey },
        signal: AbortSignal.timeout(10_000),
      });
      return {
        configured: true,
        apiReachable: response.ok,
        gatewayState: gateway.state,
        checkedAt,
        safeNote: response.ok ? 'httpSMS API probe succeeded.' : `httpSMS API probe returned HTTP ${response.status}.`,
      };
    } catch {
      return { configured: true, apiReachable: false, gatewayState: gateway.state, checkedAt, safeNote: 'httpSMS API probe failed before an HTTP response.' };
    }
  }

  static mapDeliveryState(eventType: string): HttpSmsDeliveryState | null {
    switch (eventType) {
      case 'message.phone.sent':
        return 'sent';
      case 'message.phone.delivered':
        return 'delivered';
      case 'message.send.failed':
      case 'message.send.expired':
        return 'failed';
      default:
        return null;
    }
  }

  static providerStatus(eventType: string, data: Record<string, unknown>): string {
    if (typeof data.status === 'string') return data.status;
    if (typeof data.reason === 'string') return data.reason;
    return eventType;
  }
}
