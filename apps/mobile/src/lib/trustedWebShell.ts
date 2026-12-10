const configuredWebUrl = process.env.EXPO_PUBLIC_RYANAI_WEB_URL?.trim() ?? "";\nexport const isRyanAIWebShellConfigured = configuredWebUrl.length > 0;

export type TrustedWebShell = {
  url: string;
  origin: string;
};

/**
 * The website origin is configured independently from NETLIFY_HEALTH_URL:
 * the latter identifies the API health endpoint and is not proof that the
 * same host serves the RyanAI web application.
 */
export function resolveTrustedWebShell(rawUrl = configuredWebUrl): TrustedWebShell | null {
  if (!rawUrl) return null;
  try {
    const parsed = new URL(rawUrl);
    if (
      parsed.protocol !== "https:" ||
      parsed.username ||
      parsed.password ||
      parsed.hostname.endsWith(".invalid") ||
      parsed.hostname === "localhost" ||
      parsed.hostname === "127.0.0.1"
    ) return null;
    parsed.hash = "";
    return { url: parsed.toString(), origin: parsed.origin };
  } catch {
    return null;
  }
}

export function isTrustedWebShellNavigation(rawUrl: string, trustedOrigin: string): boolean {
  try {
    const candidate = new URL(rawUrl);
    return candidate.protocol === "https:" && candidate.origin === trustedOrigin;
  } catch {
    return false;
  }
}

export type RyanAINativeBridgeMessage = {
  channel: "ryanai-native";
  version: 1;
  type: "ready";
};

export function parseRyanAINativeBridgeMessage(raw: string): RyanAINativeBridgeMessage | null {
  if (raw.length > 4096) return null;
  try {
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== "object" || Array.isArray(value)) return null;
    const message = value as Record<string, unknown>;
    const keys = Object.keys(message).sort();
    if (
      keys.length !== 3 ||
      keys[0] !== "channel" ||
      keys[1] !== "type" ||
      keys[2] !== "version" ||
      message.channel !== "ryanai-native" ||
      message.version !== 1 ||
      message.type !== "ready"
    ) return null;
    return { channel: "ryanai-native", version: 1, type: "ready" };
  } catch {
    return null;
  }
}
