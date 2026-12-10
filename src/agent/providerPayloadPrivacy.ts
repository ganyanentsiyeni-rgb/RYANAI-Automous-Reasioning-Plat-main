/**
 * Deterministic, dependency-free privacy filter for provider-bound prompt text.
 *
 * This is a defense-in-depth pattern scrubber, not a general PII classifier.
 * It removes common credential formats and structured/direct identifiers.
 * Callers must still minimize data before constructing prompts.
 */
const REDACTION_RULES: ReadonlyArray<readonly [RegExp, string]> = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\\s\\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, '[REDACTED_PRIVATE_KEY]'],
  [/\\bBearer\\s+[A-Za-z0-9._~+/-]+=*/gi, 'Bearer [REDACTED_TOKEN]'],
  [/\\b(?:sk-[A-Za-z0-9_-]{12,}|github_pat_[A-Za-z0-9_]{20,}|gh[pousr]_[A-Za-z0-9]{20,}|xox[baprs]-[A-Za-z0-9-]{12,}|AKIA[0-9A-Z]{16})\\b/g, '[REDACTED_CREDENTIAL]'],
  [/\\b(?:postgres(?:ql)?|mysql|mongodb(?:\\+srv)?):\\/\\/[^\\s/@:]+:[^\\s/@]+@[^\\s]+/gi, '[REDACTED_CONNECTION_STRING]'],
  [/\\b[a-z][a-z0-9+.-]*:\\/\\/[^\\s/@:]+:[^\\s/@]+@[^\\s]+/gi, '[REDACTED_CREDENTIAL_URL]'],
  [/\\b(api[_-]?key|access[_-]?token|refresh[_-]?token|client[_-]?secret|password|passwd|secret|authorization)\\s*[:=]\\s*(?:"[^"]*"|'[^']*'|[^\\s,;]+)/gi, '$1=[REDACTED_SECRET]'],
  [/((["']?)(?:firstName|lastName|fullName|displayName|mobile|address|accountId|userId)\\2\\s*:\\s*)("[^"]*"|'[^']*'|[^,}\\s]+)/gi, '$1"[REDACTED_IDENTIFIER]"'],
  [/\\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\\.[A-Z]{2,}\\b/gi, '[REDACTED_EMAIL]'],
  [/\\b\\d{13}\\b/g, '[REDACTED_ID_NUMBER]'],
  [/(?<!\\w)(?:\\+?27|0)\\s?(?:\\(\\d{2,3}\\)|\\d{2,3})[\\s.-]?\\d{3}[\\s.-]?\\d{4}(?!\\w)/g, '[REDACTED_PHONE]'],
  [/(?<!\\d)(?:\\+\\d{1,3}[\\s.-]?)?(?:\\(?\\d{2,4}\\)?[\\s.-]){2,3}\\d{3,4}(?!\\d)/g, '[REDACTED_PHONE]'],
  [/(?<![\\d.])(?:\\d{1,3}\\.){3}\\d{1,3}(?![\\d.])/g, '[REDACTED_IP_ADDRESS]'],
  [/\\b[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\\b/gi, '[REDACTED_IDENTIFIER]'],
];

export function sanitizeProviderPrompt(prompt: string): string {
  if (typeof prompt !== 'string' || !prompt.trim()) {
    throw new Error('Provider prompt privacy boundary rejected an empty or invalid prompt.');
  }
  // eslint-disable-next-line no-control-regex -- Reject NUL bytes before provider dispatch.
  if (prompt.length > 100_000 || /\\u0000/.test(prompt)) {
    throw new Error('Provider prompt privacy boundary rejected malformed or oversized content.');
  }

  let sanitized = prompt;
  for (const [pattern, replacement] of REDACTION_RULES) {
    sanitized = sanitized.replace(pattern, replacement);
  }
  if (!sanitized.trim()) {
    throw new Error('Provider prompt privacy boundary produced empty content; dispatch was blocked.');
  }
  return sanitized;
}
