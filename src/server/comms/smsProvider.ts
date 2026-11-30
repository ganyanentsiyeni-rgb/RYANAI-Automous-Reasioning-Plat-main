export type SmsDeliveryState =
  | 'accepted'
  | 'sent'
  | 'delivered'
  | 'failed'
  | 'undelivered';

export type SmsGatewayState = 'online' | 'offline' | 'stale' | 'unknown';

export interface SmsSendInput {
  from: string;
  to: string;
  body: string;
  requestId?: string;
}

export interface SmsSendResult {
  providerMessageId: string;
  providerStatus: string;
  deliveryState: SmsDeliveryState;
}

export interface SmsWebhookRequest {
  url: string;
  headers: Record<string, string | undefined>;
  body: unknown;
}

export interface SmsWebhookEvent {
  id: string;
  type: string;
  time?: string;
  data: Record<string, unknown>;
}

export interface SmsProviderHealth {
  configured: boolean;
  apiReachable: boolean | null;
  gatewayState: SmsGatewayState;
  checkedAt: string;
  safeNote: string;
}

export interface SmsProvider {
  readonly providerId: string;
  isConfigured(): boolean;
  send(input: SmsSendInput): Promise<SmsSendResult>;
  verifyWebhook(request: SmsWebhookRequest): boolean;
  parseWebhook(
    eventType: string | undefined,
    payload: unknown,
    authorization: string | undefined,
  ): SmsWebhookEvent;
  normalizeDeliveryState(event: SmsWebhookEvent): SmsDeliveryState | null;
  normalizeProviderStatus(event: SmsWebhookEvent): string;
  healthCheck(): Promise<SmsProviderHealth>;
}
