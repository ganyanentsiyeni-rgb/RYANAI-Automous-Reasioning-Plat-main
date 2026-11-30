import twilio from 'twilio';
import type { SmsDeliveryState, SmsProvider, SmsProviderHealth, SmsSendInput, SmsSendResult, SmsWebhookEvent, SmsWebhookRequest } from './smsProvider.js';

export class TwilioSmsProvider implements SmsProvider {
  readonly providerId = 'twilio';
  private readonly accountSid: string;
  private readonly authToken: string;
  private readonly fromNumber: string;
  private readonly webhookUrl: string;
  private readonly statusCallbackUrl: string;

  constructor(options?: {
    accountSid?: string;
    authToken?: string;
    fromNumber?: string;
    webhookUrl?: string;
    statusCallbackUrl?: string;
  }) {
    this.accountSid = options?.accountSid ?? process.env.TWILIO_ACCOUNT_SID?.trim() ?? '';
    this.authToken = options?.authToken ?? process.env.TWILIO_AUTH_TOKEN?.trim() ?? '';
    this.fromNumber = options?.fromNumber ?? process.env.TWILIO_PHONE_NUMBER?.trim() ?? '';
    this.webhookUrl = options?.webhookUrl ?? process.env.TWILIO_SMS_WEBHOOK_URL?.trim() ?? '';
    this.statusCallbackUrl = options?.statusCallbackUrl ?? process.env.TWILIO_STATUS_WEBHOOK_URL?.trim() ?? '';
  }

  isConfigured(): boolean {
    return Boolean(this.accountSid && this.authToken && this.fromNumber && this.webhookUrl);
  }

  async send(input: SmsSendInput): Promise<SmsSendResult> {
    if (!this.accountSid || !this.authToken) throw new Error('Twilio credentials are not configured.');
    if (!this.fromNumber) throw new Error('Twilio SMS sender is not configured.');
    if (!this.statusCallbackUrl || !this.statusCallbackUrl.startsWith('https://')) throw new Error('Twilio HTTPS delivery-status callback is not configured.');
    if (!/^\+[1-9]\d{7,14}$/.test(input.to) || !/^\+[1-9]\d{7,14}$/.test(input.from)) {
      throw new Error('Twilio SMS sender and recipient must be valid E.164 numbers.');
    }
    if (!input.body.trim() || input.body.length > 4000) {
      throw new Error('Twilio SMS message must contain 1–4,000 characters.');
    }

    const client = twilio(this.accountSid, this.authToken);
    const message = await client.messages.create({
      from: input.from,
      to: input.to,
      body: input.body,
      statusCallback: this.statusCallbackUrl,
    });

    return {
      providerMessageId: message.sid,
      providerStatus: message.status,
      deliveryState: 'accepted',
    };
  }

  verifyWebhook(request: SmsWebhookRequest): boolean {
    if (!this.authToken || !this.webhookUrl) return false;
    const signature = request.headers['x-twilio-signature'];
    if (typeof signature !== 'string') return false;
    const body = request.body && typeof request.body === 'object' && !Array.isArray(request.body)
      ? request.body as Record<string, string>
      : {};
    // Twilio signs the exact configured public callback URL; using Fastify's
    // relative request URL here would invalidate otherwise legitimate callbacks.
    const expectedAccountSid = this.accountSid;
    if (expectedAccountSid && body.AccountSid !== expectedAccountSid) return false;
    return twilio.validateRequest(this.authToken, signature, this.webhookUrl, body);
  }

  verifyStatusWebhook(request: SmsWebhookRequest): boolean {
    if (!this.authToken || !this.statusCallbackUrl) return false;
    const signature = request.headers['x-twilio-signature'];
    if (typeof signature !== 'string') return false;
    const body = request.body && typeof request.body === 'object' && !Array.isArray(request.body)
      ? request.body as Record<string, string>
      : {};
    if (this.accountSid && body.AccountSid !== this.accountSid) return false;
    return twilio.validateRequest(this.authToken, signature, this.statusCallbackUrl, body);
  }

  parseWebhook(
    eventType: string | undefined,
    payload: unknown,
    authorization: string | undefined,
  ): SmsWebhookEvent {
    if (!this.verifyWebhook({ url: '', headers: { 'x-twilio-signature': authorization }, body: payload })) {
      throw new Error('Invalid Twilio webhook authorization.');
    }
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      throw new Error('Invalid Twilio webhook payload.');
    }
    const data = payload as Record<string, unknown>;
    const id = typeof data.MessageSid === 'string' ? data.MessageSid : '';
    if (!id) throw new Error('Twilio webhook is missing MessageSid.');
    return {
      id,
      type: eventType || 'message.status',
      data,
    };
  }

  normalizeDeliveryState(event: SmsWebhookEvent): SmsDeliveryState | null {
    const status = String(event.data.MessageStatus ?? '').toLowerCase();
    switch (status) {
      case 'queued':
      case 'accepted':
      case 'sending':
        return 'accepted';
      case 'sent':
        return 'sent';
      case 'delivered':
        return 'delivered';
      case 'failed':
        return 'failed';
      case 'undelivered':
        return 'undelivered';
      default:
        return null;
    }
  }

  normalizeProviderStatus(event: SmsWebhookEvent): string {
    return typeof event.data.MessageStatus === 'string'
      ? event.data.MessageStatus
      : event.type;
  }

  async healthCheck(): Promise<SmsProviderHealth> {
    const checkedAt = new Date().toISOString();
    if (!this.accountSid || !this.authToken || !this.fromNumber || !this.webhookUrl) {
      return {
        configured: false,
        apiReachable: false,
        gatewayState: 'unknown',
        checkedAt,
        safeNote: 'Twilio SMS configuration is incomplete.',
      };
    }

    try {
      const account = await twilio(this.accountSid, this.authToken).api.accounts(this.accountSid).fetch();
      return {
        configured: true,
        apiReachable: account.status === 'active',
        gatewayState: 'unknown',
        checkedAt,
        safeNote: account.status === 'active'
          ? 'Twilio account health probe succeeded.'
          : `Twilio account status is ${account.status}.`,
      };
    } catch {
      return {
        configured: true,
        apiReachable: false,
        gatewayState: 'unknown',
        checkedAt,
        safeNote: 'Twilio account health probe failed before provider confirmation.',
      };
    }
  }
}
