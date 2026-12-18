import { randomUUID } from 'node:crypto';
import twilio from 'twilio';
import { Resend } from 'resend';
import { HttpSmsProvider } from './httpSmsProvider.js';
import { isCommunicationsEnabled, isCommunicationsTestAuthorized } from './featureFlags.js';
import { RYANAI_LOCALE } from '../../shared/ryanIdentity.js';
import type { CommsActionPayload } from './authorization.js';

export type GovernedProviderResult = {
  providerMessageId: string;
  providerStatus: string;
};

function required(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`comms_provider_not_configured:${name}`);
  return value;
}

function secureCallbackUrl(): string {
  const callback = required('TWILIO_STATUS_CALLBACK_URL');
  const verification = required('TWILIO_STATUS_WEBHOOK_URL');
  let parsed: URL;
  try { parsed = new URL(callback); } catch { throw new Error('comms_twilio_status_callback_invalid'); }
  if (parsed.protocol !== 'https:' || callback !== verification) {
    throw new Error('comms_twilio_status_callback_unverified');
  }
  return callback;
}

function voiceTwiML(message: string): string {
  const action = required('TWILIO_VOICE_ACTION_URL');
  const parsed = new URL(action);
  if (parsed.protocol !== 'https:') throw new Error('comms_twilio_voice_action_must_use_https');
  const voice = (process.env.RYANAI_TWILIO_VOICE?.trim() || 'Polly.Ayanda-Neural')
    .replace(/[<>&'"]/g, '');
  const escape = (value: string) => value.replace(/[<>&'"]/g, (char) => ({
    '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;',
  })[char] ?? char);
  const turnUrl = new URL(parsed);
  turnUrl.searchParams.set('turnId', randomUUID());
  const say = (text: string) => `<Say language="${RYANAI_LOCALE}" voice="${voice}">${escape(text)}</Say>`;
  return `<?xml version="1.0" encoding="UTF-8"?><Response>${say(message)}<Gather input="speech" language="${RYANAI_LOCALE}" action="${escape(turnUrl.toString())}" method="POST" speechTimeout="auto" timeout="5">${say('Please speak after the tone.')}</Gather>${say('I did not hear a response. Goodbye.')}<Hangup/></Response>`;
}

/**
 * Real provider adapters shared by the durable PA HumanGate worker.
 * This function never authorizes an action: the caller must revalidate the
 * persisted owner/gate/delegation/approval and consume the one-time approval
 * through reserveGovernedCommsDispatch before invoking it.
 */
export async function sendGovernedCommsProvider(input: {
  payload: CommsActionPayload;
  dispatchId: string;
  communicationMessageId: string;
  attachments?: {
    emailAttachments?: Array<{ filename: string; content: Buffer; contentType: string }>;
    mediaUrls?: string[];
  };
}): Promise<GovernedProviderResult> {
  if (!isCommunicationsEnabled() || !isCommunicationsTestAuthorized()) {
    throw new Error('comms_provider_dispatch_disabled');
  }
  const { payload } = input;
  const attachmentIds = payload.attachmentIds ?? [];
  if (attachmentIds.length && !input.attachments) {
    throw new Error('human_gate_comms_attachments_not_prepared');
  }
  if (payload.channel === 'email' && attachmentIds.length
    && input.attachments?.emailAttachments?.length !== attachmentIds.length) {
    throw new Error('human_gate_comms_email_attachment_count_mismatch');
  }
  if ((payload.channel === 'sms' || payload.channel === 'whatsapp') && attachmentIds.length
    && input.attachments?.mediaUrls?.length !== attachmentIds.length) {
    throw new Error('human_gate_comms_media_url_count_mismatch');
  }
  if (payload.channel === 'voice' && attachmentIds.length) {
    throw new Error('human_gate_comms_voice_attachments_unsupported');
  }
  const recipient = payload.recipient;
  const body = payload.body;
  const key = payload.idempotencyKey;
  if (!recipient || !key || (!body && !(payload.channel === 'whatsapp' && payload.contentSid))) {
    throw new Error('comms_provider_payload_invalid');
  }

  if (payload.channel === 'email') {
    const resend = new Resend(required('RESEND_API_KEY'));
    const from = required('RESEND_FROM_EMAIL');
    required('RESEND_WEBHOOK_SECRET');
    const sent = await resend.emails.send({
      from,
      to: [recipient],
      subject: payload.subject || 'RyanAI notification',
      text: body,
      ...(input.attachments?.emailAttachments?.length ? {
        attachments: input.attachments.emailAttachments.map(item => ({
          filename: item.filename,
          content: item.content,
          contentType: item.contentType,
        })),
      } : {}),
      tags: [
        { name: 'ryanai_dispatch_id', value: input.dispatchId },
        { name: 'ryanai_message_id', value: input.communicationMessageId },
      ],
    }, { idempotencyKey: key });
    if (sent.error || !sent.data?.id) {
      throw new Error(sent.error?.message || 'resend_provider_id_missing');
    }
    return { providerMessageId: sent.data.id, providerStatus: 'sent' };
  }

  if (payload.channel === 'sms' && (process.env.RYANAI_SMS_PROVIDER?.trim().toLowerCase() || 'twilio') === 'httpsms') {
    const provider = new HttpSmsProvider();
    if (!provider.isConfigured()) throw new Error('httpsms_provider_not_configured');
    const sent = await provider.send({
      from: required('HTTPSMS_PHONE_NUMBER'),
      to: recipient,
      body,
      requestId: key,
    });
    return { providerMessageId: sent.providerMessageId, providerStatus: sent.providerStatus };
  }

  const accountSid = required('TWILIO_ACCOUNT_SID');
  const authToken = required('TWILIO_AUTH_TOKEN');
  const client = twilio(accountSid, authToken);
  const statusCallback = secureCallbackUrl();
  if (payload.channel === 'whatsapp') {
    const configuredFrom = required('TWILIO_WHATSAPP_NUMBER');
    const sent = await client.messages.create({
      from: configuredFrom.startsWith('whatsapp:') ? configuredFrom : `whatsapp:${configuredFrom}`,
      to: recipient.startsWith('whatsapp:') ? recipient : `whatsapp:${recipient}`,
      ...(payload.contentSid
        ? { contentSid: payload.contentSid, ...(payload.contentVariables ? { contentVariables: payload.contentVariables } : {}) }
        : { body }),
      statusCallback,
      ...(input.attachments?.mediaUrls?.length ? { mediaUrl: input.attachments.mediaUrls } : {}),
    });
    return { providerMessageId: sent.sid, providerStatus: sent.status };
  }
  if (payload.channel === 'sms') {
    const sent = await client.messages.create({
      from: required('TWILIO_PHONE_NUMBER'),
      to: recipient,
      body,
      statusCallback,
      ...(input.attachments?.mediaUrls?.length ? { mediaUrl: input.attachments.mediaUrls } : {}),
    });
    return { providerMessageId: sent.sid, providerStatus: sent.status };
  }
  const sent = await client.calls.create({
    to: recipient,
    from: required('TWILIO_PHONE_NUMBER'),
    twiml: voiceTwiML(body),
    statusCallback,
  });
  return { providerMessageId: sent.sid, providerStatus: sent.status };
}
