// Authenticated API boundary used by the React Native Agent Console.
const DEFAULT_BACKEND_URL = "https://api.ryanganyane.co.za";

export const MOBILE_REASONING_TIMEOUT_MS = 120_000;
export const MOBILE_SESSION_TIMEOUT_MS = 10_000;
export const MOBILE_HEALTH_TIMEOUT_MS = 8_000;

export interface AgentReasoningResponse {
  status: "completed";
  objective: string;
  result: string;
}

export interface MobileAuthSession {
  accessToken: string;
  isAnonymous: boolean;
}

export type MobileSessionReader = () => Promise<MobileAuthSession | null>;

export interface MobileRequestOptions {
  signal?: AbortSignal;
}

function getBackendOrigin(): URL {
  const configured = process.env.EXPO_PUBLIC_RYANAI_API_URL?.trim();
  let backend: URL;

  try {
    backend = new URL(configured || DEFAULT_BACKEND_URL);
  } catch (cause) {
    throw new Error("RyanAI API URL is invalid.", { cause });
  }

  const hostname = backend.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  const isLoopback =
    hostname === "localhost" ||
    hostname === "::1" ||
    /^127(?:\.\d{1,3}){3}$/.test(hostname);
  const allowsHttp = backend.protocol === "http:" && isLoopback;

  if (backend.protocol !== "https:" && !allowsHttp) {
    throw new Error("RyanAI API URL must use HTTPS outside loopback development.");
  }

  if (
    backend.username ||
    backend.password ||
    backend.search ||
    backend.hash
  ) {
    throw new Error("RyanAI API URL must not contain credentials, query parameters or fragments.");
  }

  return backend;
}

function getReasoningEndpoint(): string {
  return new URL("/api/reason", getBackendOrigin()).toString();
}

async function readErrorMessage(response: Response): Promise<string> {
  const payload = await response.json().catch(() => null) as
    | { error?: unknown; message?: unknown }
    | null;
  if (typeof payload?.error === "string" && payload.error.trim()) {
    return payload.error;
  }
  if (typeof payload?.message === "string" && payload.message.trim()) {
    return payload.message;
  }
  return `RyanAI request failed with HTTP ${response.status}.`;
}

async function readSessionWithTimeout(
  readSession: MobileSessionReader,
  signal: AbortSignal | undefined,
): Promise<MobileAuthSession | null> {
  if (signal?.aborted) throw new Error("RyanAI request was cancelled.");
  let timeoutHandle: ReturnType<typeof setTimeout> | undefined;
  let abortHandler: (() => void) | undefined;
  try {
    return await Promise.race([
      readSession(),
      new Promise<never>((_resolve, reject) => {
        timeoutHandle = setTimeout(
          () => reject(new Error("RyanAI session verification timed out. Please check your connection and try again.")),
          MOBILE_SESSION_TIMEOUT_MS,
        );
        if (signal) {
          abortHandler = () => reject(new Error("RyanAI request was cancelled."));
          signal.addEventListener("abort", abortHandler, { once: true });
        }
      }),
    ]);
  } finally {
    if (timeoutHandle) clearTimeout(timeoutHandle);
    if (signal && abortHandler) signal.removeEventListener("abort", abortHandler);
  }
}

export class MobileApiClient {
  /**
   * Submit reasoning with a bounded end-to-end deadline. The deadline remains
   * active while response headers and the JSON body are being read, so a
   * stalled upstream cannot leave the mobile console loading forever.
   */
  public static async executeObjective(
    objective: string,
    accessToken: string,
    options: MobileRequestOptions = {},
  ): Promise<AgentReasoningResponse> {
    const normalizedObjective = objective.trim();
    if (!normalizedObjective) {
      throw new Error("A non-empty reasoning objective is required.");
    }

    const bearerToken = accessToken.trim();
    if (!bearerToken) {
      throw new Error("Sign in to continue.");
    }

    if (options.signal?.aborted) throw new Error("RyanAI request was cancelled.");

    const controller = new AbortController();
    const abortFromCaller = () => controller.abort(options.signal?.reason);
    options.signal?.addEventListener("abort", abortFromCaller, { once: true });
    let timedOut = false;
    const timeoutHandle = setTimeout(() => {
      timedOut = true;
      controller.abort(new Error("RyanAI reasoning request timed out."));
    }, MOBILE_REASONING_TIMEOUT_MS);

    try {
      const response = await fetch(getReasoningEndpoint(), {
        method: "POST",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          Authorization: `Bearer ${bearerToken}`,
        },
        body: JSON.stringify({ prompt: normalizedObjective }),
        signal: controller.signal,
      });

      if (!response.ok) {
        throw new Error(await readErrorMessage(response));
      }

      const payload = await response.json() as {
        success?: unknown;
        objective?: unknown;
        output?: unknown;
        response?: unknown;
        error?: unknown;
      };

      if (payload.success !== true) {
        throw new Error(
          typeof payload.error === "string" && payload.error.trim()
            ? payload.error
            : "RyanAI could not complete the reasoning request.",
        );
      }

      const result =
        typeof payload.output === "string"
          ? payload.output.trim()
          : typeof payload.response === "string"
            ? payload.response.trim()
            : "";

      if (!result) {
        throw new Error("RyanAI returned no reasoning output.");
      }

      return {
        status: "completed",
        objective:
          typeof payload.objective === "string" && payload.objective.trim()
            ? payload.objective
            : normalizedObjective,
        result,
      };
    } catch (error) {
      if (timedOut) {
        throw new Error("RyanAI API timed out after 120 seconds. Your request may still be processing; check task history before submitting it again.", { cause: error });
      }
      if (options.signal?.aborted) {
        throw new Error("RyanAI request was cancelled.", { cause: error });
      }
      throw error;
    } finally {
      clearTimeout(timeoutHandle);
      options.signal?.removeEventListener("abort", abortFromCaller);
    }
  }

  /** Return bounded public health data, not proof of authenticated readiness. */
  public static async checkHealth(): Promise<unknown> {
    const controller = new AbortController();
    const timeoutHandle = setTimeout(() => controller.abort(), MOBILE_HEALTH_TIMEOUT_MS);
    try {
      const response = await fetch(new URL("/health", getBackendOrigin()).toString(), {
        headers: { Accept: "application/json" },
        signal: controller.signal,
      });
      if (!response.ok) return { status: "offline", httpStatus: response.status };
      return await response.json();
    } catch {
      return { status: "offline", reason: "timeout_or_network_error" };
    } finally {
      clearTimeout(timeoutHandle);
    }
  }
}

/**
 * Resolve the current session at submission time; never cache or persist a
 * bearer token in this client. Supabase remains authoritative for identity.
 */
export async function executeAuthenticatedMobileObjective(
  objective: string,
  readSession: MobileSessionReader,
  options: MobileRequestOptions = {},
): Promise<AgentReasoningResponse> {
  const session = await readSessionWithTimeout(readSession, options.signal);
  if (
    !session ||
    session.isAnonymous ||
    typeof session.accessToken !== "string" ||
    !session.accessToken.trim()
  ) {
    throw new Error("Sign in with your RyanAI account to continue.");
  }

  return MobileApiClient.executeObjective(objective, session.accessToken, options);
}
