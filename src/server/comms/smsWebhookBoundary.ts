import type { SmsProvider, SmsWebhookEvent, SmsWebhookRequest } from './smsProvider.js';

/**
 * Shared Comms trust boundary for provider-specific SMS webhook formats.
 * Each provider retains responsibility for validating its native signature
 * and parsing its native payload into the normalized event contract.
 */
export function parseSmsProviderWebhook(
  provider: SmsProvider,
  request: SmsWebhookRequest,
  eventType?: string,
): SmsWebhookEvent {
  if (!provider.verifyWebhook(request)) {
    throw new Error(`Invalid ${provider.providerId} webhook authorization.`);
  }
  const authorization = provider.providerId === 'twilio'
    ? request.headers['x-twilio-signature']
    : request.headers.authorization;
  return provider.parseWebhook(eventType, request.body, authorization);
}
