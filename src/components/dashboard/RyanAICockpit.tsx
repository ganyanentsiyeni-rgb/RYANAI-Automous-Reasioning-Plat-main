
import { authenticatedFetch } from '@/lib/authenticatedFetch';
import {
  FormEvent,
  ReactNode,
  useCallback,
  useEffect,
  useState,
} from 'react';
import {
  Activity,
  AlertCircle,
  Brain,
  CheckCircle2,
  Cpu,
  Database,
  LoaderCircle,
  Network,
  Send,
  ShieldAlert,
  Wifi,
} from 'lucide-react';

import { useRealtimeEvents } from '@/hooks/useRealtimeEvents';
import { refreshAndAcknowledgeResync } from '@/hooks/realtimeResyncRecovery';
import { usePlatformHealth } from '@/hooks/usePlatformHealth';
import { API_BASE_URL } from '@/lib/apiBaseUrl';
import { API_ROUTES } from '@/config/core';
import { DEFAULT_MODEL } from '@/lib/models';
import { getSnapshotFreshness } from '@/lib/healthFreshness';
import TelemetryMetricCard from '@/components/telemetry/TelemetryMetricCard';
import { createTelemetryMetricSnapshot } from '@/lib/telemetry/contracts';
import AgentRunQueuePanel from '@/components/operations/AgentRunQueuePanel';

type BrainId = 'primary' | 'secondary' | 'logic';

interface BrainHealth {
  brain: BrainId;
  model?: string;
  status: string;
  latencyMs?: number | null;
  checkedAt?: string;
  lastSuccessAt?: string | null;
  lastError?: string | null;
}

interface BrainHealthResponse {
  brains?: BrainHealth[];
  timestamp?: string;
}

interface ProviderHealth {
  providerId: string;
  status: 'HEALTHY' | 'UNCONFIGURED' | 'DEGRADED';
  model: string | null;
  latencyMs: number | null;
  checkedAt: string;
  lastError: string | null;
}
interface BrainRoleHealth {
  brain: BrainId;
  providerId: string;
  model: string | null;
  status: 'HEALTHY' | 'UNCONFIGURED' | 'DEGRADED';
  latencyMs: number | null;
  checkedAt: string;
  lastError: string | null;
}
interface ProviderHealthResponse {
  providers?: ProviderHealth[];
  brainRoles?: BrainRoleHealth[];
  summary?: { total: number; healthy: number; unconfigured: number; degraded: number; deferred: number };
  note?: string;
}

interface BrainRuntimeRole {
  brain: BrainId;
  provider: string;
  adapter: string | null;
  endpoint?: string | null;
  model: string | null;
  credentialConfigured: boolean;
  configurationStatus: 'configured' | 'incomplete' | 'invalid';
}

interface BrainCandidateValidation {
  valid: boolean;
  activation: 'not_activated';
  brain?: BrainId;
  provider?: string;
  adapter?: string;
  endpoint?: string;
  model?: string;
  credentialConfigured?: boolean;
  readyForActivation?: boolean;
  reasons: string[];
  note?: string;
}

interface BrainRuntimeConfigurationResponse {
  roles?: BrainRuntimeRole[];
  policy?: { automaticFallback?: boolean; logicIsIndependentRole?: boolean; gigachat?: string };
}

interface HandoffSnapshot {
  fromAgent: string;
  toAgent: string;
  status: string;
  startedAt?: string;
  completedAt?: string | null;
  error?: string | null;
}

interface StreamEvent {
  status?: 'processing' | 'complete';
  message?: string;
  result?: string;
  error?: string;
  handoffs?: HandoffSnapshot[];
  runId?: string;
  runStatus?: string;
}

interface EvidenceSnapshot {
  eventType: string;
  payload: Record<string, unknown>;
  createdAt: string;
  sequence: number;
}

interface OperationTask {
  id: string;
  status: string;
  createdAt: string;
  completedAt?: string | null;
  error?: string | null;
  handoffs?: HandoffSnapshot[];
  evidence?: EvidenceSnapshot[];
}

interface OperationSnapshot {
  tasks?: OperationTask[];
  queue?: {
    available?: boolean;
    queued?: number | null;
    running?: number | null;
    failed?: number | null;
    cancelled?: number | null;
    total?: number | null;
  };
  worker?: {
    state?: string;
    listenerState?: string | null;
    listenerConnected?: boolean;
    listenerSubscribed?: boolean;
    lastClaimedTask?: {
      runId: string;
      claimedAt: string;
    } | null;
    lastProcessedTask?: {
      runId: string;
      completedAt: string;
      status: string;
    } | null;
  };
}

interface ProcessTelemetry {
  processCpuPercentOfOneCore?: number | null;
  processRssBytes?: number | null;
  inputTokens?: number | null;
  outputTokens?: number | null;
  totalTokens?: number | null;
  tokensPerSecond?: number | null;
  gpuUtilization?: number | null;
  gpuMemoryBytes?: number | null;
}

interface TasksResponse {
  tasks?: OperationTask[];
}

interface AwarenessResponse {
  globalQueue?: OperationSnapshot['queue'];
  worker?: OperationSnapshot['worker'];
}

const labels: Record<BrainId, string> = {
  primary: 'NVIDIA',
  secondary: 'Qwen',
  logic: 'Logic',
};

const regions = [
  { id: 'perception', label: 'Perception' },
  { id: 'planning', label: 'Planning' },
  { id: 'reasoning', label: 'Reasoning' },
  { id: 'memory', label: 'Memory' },
  { id: 'verification', label: 'Verification' },
  { id: 'execution', label: 'Execution' },
] as const;

const BRAIN_SNAPSHOT_STALE_AFTER_MS = 60_000;
const BRAIN_PROVIDER_STALE_AFTER_MS = 600_000;
const API_SNAPSHOT_STALE_AFTER_MS = 90_000;

function errorMessage(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseTimestamp(value?: string | null): number | null {
  if (!value) return null;

  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

/** Cockpit renders only provider health and activity actually reported by the API. */
export default function RyanAICockpit({
  userId,
  isAdmin = false,
}: {
  userId: string;
  isAdmin?: boolean;
}) {
  const request = useCallback(
    (input: string, init?: RequestInit) =>
      authenticatedFetch(input, init, userId),
    [userId],
  );

  const {
    health,
    error: healthError,
    checking,
    refresh,
  } = usePlatformHealth();

  const [prompt, setPrompt] = useState('');
  const [answer, setAnswer] = useState('');
  const [requestError, setRequestError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [activity, setActivity] = useState(
    'No reasoning request is running.',
  );

  const [brains, setBrains] = useState<BrainHealth[]>([]);
  const [brainError, setBrainError] = useState<string | null>(null);
  const [checkedAt, setCheckedAt] = useState<string | null>(null);
  const [probingBrains, setProbingBrains] = useState(false);
  const [probeError, setProbeError] = useState<string | null>(null);
  const [probeSummary, setProbeSummary] = useState<string | null>(null);
  const [providerHealthResults, setProviderHealthResults] = useState<ProviderHealth[]>([]);
  const [brainRoleHealthResults, setBrainRoleHealthResults] = useState<BrainRoleHealth[]>([]);
  const [brainConfiguration, setBrainConfiguration] = useState<BrainRuntimeRole[]>([]);
  const [brainConfigurationError, setBrainConfigurationError] = useState<string | null>(null);
  const [candidateBrain, setCandidateBrain] = useState<BrainId>('primary');
  const [candidateProvider, setCandidateProvider] = useState('nvidia');
  const [candidateEndpoint, setCandidateEndpoint] = useState('https://integrate.api.nvidia.com/v1');
  const [candidateModel, setCandidateModel] = useState('');
  const [validatingCandidate, setValidatingCandidate] = useState(false);
  const [candidateValidation, setCandidateValidation] = useState<BrainCandidateValidation | null>(null);
  const [candidateValidationError, setCandidateValidationError] = useState<string | null>(null);

  const [handoffs, setHandoffs] = useState<HandoffSnapshot[]>([]);
  const [runId, setRunId] = useState<string | null>(null);
  const [runStatus, setRunStatus] = useState('idle');

  const [operationStartedAt, setOperationStartedAt] =
    useState<number | null>(null);
  const [operationFinishedAt, setOperationFinishedAt] =
    useState<number | null>(null);

  const [operationSnapshot, setOperationSnapshot] =
    useState<OperationSnapshot | null>(null);
  const [operationSnapshotError, setOperationSnapshotError] =
    useState<string | null>(null);

  const [regionStates, setRegionStates] =
    useState<Record<string, string>>({});

  const [processTelemetry, setProcessTelemetry] =
    useState<ProcessTelemetry | null>(null);

  const [now, setNow] = useState(() => Date.now());

  // Update the elapsed-time display.
  useEffect(() => {
    const timer = window.setInterval(() => {
      setNow(Date.now());
    }, 5_000);

    return () => window.clearInterval(timer);
  }, []);

  // Read the server-resolved role mapping without exposing provider credentials.
  useEffect(() => {
    if (!isAdmin) return;
    const controller = new AbortController();
    void request(API_BASE_URL + '/api/agent/ops/brains/configuration', {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    }).then(async (response) => {
      if (!response.ok) throw new Error('Brain configuration request failed (HTTP ' + response.status + ').');
      const payload = await response.json() as BrainRuntimeConfigurationResponse;
      setBrainConfiguration(Array.isArray(payload.roles) ? payload.roles : []);
      setBrainConfigurationError(null);
    }).catch((cause) => {
      if (!controller.signal.aborted) setBrainConfigurationError(errorMessage(cause));
    });
    return () => controller.abort();
  }, [isAdmin, request]);

  const validateBrainCandidate = useCallback(async () => {
    if (validatingCandidate) return;
    setValidatingCandidate(true);
    setCandidateValidation(null);
    setCandidateValidationError(null);
    try {
      const response = await request(API_BASE_URL + '/api/agent/ops/brains/configuration/validate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          brain: candidateBrain,
          provider: candidateProvider,
          endpoint: candidateEndpoint,
          model: candidateModel,
        }),
      });
      const payload = await response.json().catch(() => null) as BrainCandidateValidation | { error?: string } | null;
      if (!response.ok && response.status !== 400) {
        throw new Error((payload && 'error' in payload && payload.error) || 'Candidate validation failed (HTTP ' + response.status + ').');
      }
      if (!payload || !('valid' in payload) || !Array.isArray(payload.reasons)) {
        throw new Error('The validation service returned an invalid response.');
      }
      setCandidateValidation(payload);
    } catch (cause) {
      setCandidateValidationError(errorMessage(cause));
    } finally {
      setValidatingCandidate(false);
    }
  }, [validatingCandidate, request, candidateBrain, candidateProvider, candidateEndpoint, candidateModel]);

  // Retrieve the three-brain health snapshot.
  const refreshBrains = useCallback(
    async (signal?: AbortSignal) => {
      try {
        const response = await request(
          API_BASE_URL + '/api/agent/ops/brains',
          {
            method: 'GET',
            headers: { Accept: 'application/json' },
            signal,
          },
        );

        if (!response.ok) {
          throw new Error(
            `Brain health request failed (HTTP ${response.status}).`,
          );
        }

        const payload =
          (await response.json()) as BrainHealthResponse;

        const receivedBrains = Array.isArray(payload.brains)
          ? payload.brains
          : [];

        setBrains(receivedBrains);

        const snapshotMs = parseTimestamp(payload.timestamp);

        setCheckedAt(
          snapshotMs !== null && snapshotMs <= Date.now()
            ? new Date(snapshotMs).toISOString()
            : null,
        );

        setBrainError(null);
      } catch (cause) {
        if (signal?.aborted) return;
        setBrainError(errorMessage(cause));
      }
    },
    [request],
  );

  useEffect(() => {
    const controller = new AbortController();

    const initialRefresh = window.setTimeout(() => {
      void refreshBrains(controller.signal);
    }, 0);

    const timer = window.setInterval(() => {
      void refreshBrains();
    }, 20_000);

    return () => {
      controller.abort();
      window.clearTimeout(initialRefresh);
      window.clearInterval(timer);
    };
  }, [refreshBrains]);

  const probeBrains = useCallback(async () => {
    if (probingBrains) return;
    setProbingBrains(true);
    setProbeError(null);
    setProbeSummary(null);
    try {
      const response = await request(API_BASE_URL + '/api/agent/ops/providers/probe', { method: 'POST', headers: { Accept: 'application/json' } });
      const payload = await response.json().catch(() => null) as ProviderHealthResponse | { error?: string } | null;
      if (!response.ok) {
        throw new Error((payload && 'error' in payload && payload.error) || `Provider probe failed (HTTP ${response.status}).`);
      }
      if (!payload || !('providers' in payload) || !Array.isArray(payload.providers)) {
        throw new Error('The provider probe service returned an invalid response.');
      }
      setProviderHealthResults(payload.providers);
      setBrainRoleHealthResults(Array.isArray(payload.brainRoles) ? payload.brainRoles : []);
      const summary = payload.summary;
      setProbeSummary(summary
        ? `Live provider inference: ${summary.healthy}/${summary.total} healthy · ${summary.unconfigured} unconfigured · ${summary.degraded} degraded. ${payload.note || ''}`
        : `Live provider inference completed for ${payload.providers.length} registered providers.`);
    } catch (cause) {
      setProbeError(errorMessage(cause));
    } finally {
      setProbingBrains(false);
    }
  }, [probingBrains, request]);
  // Retrieve persisted task, queue and worker telemetry.
  const refreshOperation = useCallback(
    async (signal?: AbortSignal) => {
      try {
        const [tasksResponse, awarenessResponse] = await Promise.all([
          request(API_BASE_URL + '/api/agent/ops/tasks', {
            method: 'GET',
            headers: { Accept: 'application/json' },
            signal,
          }),
          request(API_BASE_URL + '/api/agent/ops/awareness', {
            method: 'GET',
            headers: { Accept: 'application/json' },
            signal,
          }),
        ]);

        if (!tasksResponse.ok || !awarenessResponse.ok) {
          throw new Error(
            `Execution telemetry request failed (tasks HTTP ${tasksResponse.status}, worker HTTP ${awarenessResponse.status}).`,
          );
        }

        const [tasksPayload, awarenessPayload] = await Promise.all([
          tasksResponse.json() as Promise<TasksResponse>,
          awarenessResponse.json() as Promise<AwarenessResponse>,
        ]);

        const tasks = Array.isArray(tasksPayload.tasks)
          ? tasksPayload.tasks
          : [];

        setOperationSnapshot({
          tasks,
          queue: isRecord(awarenessPayload.globalQueue)
            ? awarenessPayload.globalQueue as OperationSnapshot['queue']
            : undefined,
          worker: isRecord(awarenessPayload.worker)
            ? awarenessPayload.worker as OperationSnapshot['worker']
            : undefined,
        });

        const selectedTask =
          (runId
            ? tasks.find((task) => task.id === runId)
            : undefined) ??
          (!sending ? tasks[0] : undefined);

        if (selectedTask) {
          if (!sending) {
            setRunId(selectedTask.id);
            setRunStatus(selectedTask.status);

            setHandoffs(
              Array.isArray(selectedTask.handoffs)
                ? selectedTask.handoffs
                : [],
            );

            setOperationStartedAt(
              parseTimestamp(selectedTask.createdAt),
            );

            setOperationFinishedAt(
              parseTimestamp(selectedTask.completedAt),
            );
          }

          const nextRegions: Record<string, string> = {};
          let latestTelemetry: ProcessTelemetry | null = null;

          const evidence = Array.isArray(selectedTask.evidence)
            ? [...selectedTask.evidence]
            : [];

          evidence.sort(
            (a, b) => a.sequence - b.sequence,
          );

          for (const event of evidence) {
            if (
              event.eventType === 'region.started' ||
              event.eventType === 'region.completed' ||
              event.eventType === 'region.failed'
            ) {
              const region = event.payload?.region;

              if (typeof region === 'string') {
                nextRegions[region] = event.eventType.replace(
                  'region.',
                  '',
                );
              }
            }

            if (
              event.eventType === 'execution.telemetry' &&
              isRecord(event.payload)
            ) {
              latestTelemetry =
                event.payload as ProcessTelemetry;
            }
          }

          setRegionStates(nextRegions);
          setProcessTelemetry(latestTelemetry);
        } else if (!sending && !runId) {
          setHandoffs([]);
          setRegionStates({});
          setProcessTelemetry(null);
        }

        setOperationSnapshotError(null);
        return true;
      } catch (cause) {
        if (!signal?.aborted) setOperationSnapshotError(errorMessage(cause));
        return false;
      }
    },
    [request, sending, runId],
  );

  const handleRealtimeTaskEvent = useCallback(() => {
    void refreshOperation();
  }, [refreshOperation]);
  const realtime = useRealtimeEvents('tasks.updates', handleRealtimeTaskEvent, Boolean(userId), undefined, userId);

  useEffect(() => {
    if (!realtime.resyncRequired) return;
    let active = true;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    const recover = async () => {
      const recovered = await refreshAndAcknowledgeResync(refreshOperation, realtime.acknowledgeResync, () => active);
      if (!active || recovered) return;
      retryTimer = setTimeout(() => { void recover(); }, 5_000);
    };
    void recover();
    return () => {
      active = false;
      if (retryTimer) clearTimeout(retryTimer);
    };
  }, [realtime.resyncRequired, realtime.acknowledgeResync, refreshOperation]);

  useEffect(() => {
    const controller = new AbortController();

    const initialRefresh = window.setTimeout(() => {
      void refreshOperation(controller.signal);
    }, 0);

    // Live events are the fast path; polling remains a bounded recovery fallback.
    const timer = window.setInterval(() => {
      void refreshOperation();
    }, realtime.connected ? 30_000 : 5_000);

    return () => {
      controller.abort();
      window.clearTimeout(initialRefresh);
      window.clearInterval(timer);
    };
  }, [refreshOperation, realtime.connected]);

  // Submit an authenticated reasoning request and consume its SSE stream.
  async function runReasoning(
    event: FormEvent<HTMLFormElement>,
  ) {
    event.preventDefault();

    const objective = prompt.trim();

    if (!objective || sending) return;

    setSending(true);
    setRequestError(null);
    setAnswer('');
    setHandoffs([]);
    setRegionStates({});
    setProcessTelemetry(null);
    setRunId(null);
    setRunStatus('queued');

    setOperationStartedAt(Date.now());
    setOperationFinishedAt(null);

    setActivity('Opening authenticated reasoning stream…');

    let reader: ReadableStreamDefaultReader<Uint8Array> | null =
      null;

    try {
      const response = await request(
        API_BASE_URL + API_ROUTES.streamPath,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'text/event-stream',
          },
          body: JSON.stringify({
            prompt: objective,
            model: DEFAULT_MODEL,
          }),
        },
      );

      if (!response.ok) {
        throw new Error(
          `Reasoning request failed (HTTP ${response.status}).`,
        );
      }

      if (!response.body) {
        throw new Error(
          'The reasoning stream is unavailable in this browser.',
        );
      }

      reader = response.body.getReader();

      const decoder = new TextDecoder();
      let buffer = '';
      let completed = false;

      const consume = (frame: string) => {
        const dataLines = frame
          .split(/\r?\n/)
          .filter((line) => line.startsWith('data:'))
          .map((line) => line.slice(5).trim());

        if (!dataLines.length) return;

        const raw = dataLines.join('\n');

        if (!raw || raw === '[DONE]') return;

        let message: StreamEvent;

        try {
          message = JSON.parse(raw) as StreamEvent;
        } catch {
          throw new Error(
            'RyanAI returned an invalid reasoning stream event.',
          );
        }

        if (message.runId) {
          setRunId(message.runId);
        }

        if (message.runStatus) {
          setRunStatus(message.runStatus);
        }

        if (message.status === 'processing') {
          setActivity(
            message.message || 'Orchestrator is processing.',
          );

          if (Array.isArray(message.handoffs)) {
            setHandoffs(message.handoffs);
          }
        }

        if (message.status === 'complete') {
          if (!message.result) {
            throw new Error(
              'RyanAI completed without returning a response.',
            );
          }

          setAnswer(message.result);
          setRunStatus(message.runStatus || 'completed');
          setOperationFinishedAt(Date.now());

          if (Array.isArray(message.handoffs)) {
            setHandoffs(message.handoffs);
          }

          setActivity(
            'Reasoning stream completed successfully.',
          );

          completed = true;
        }

        if (message.error) {
          throw new Error(message.error);
        }
      };

      while (true) {
        const chunk = await reader.read();

        buffer += decoder.decode(chunk.value, {
          stream: !chunk.done,
        });

        // Support both LF and CRLF SSE frame separators.
        const frames = buffer.split(/\r?\n\r?\n/);
        buffer = frames.pop() ?? '';

        for (const frame of frames) {
          consume(frame);
        }

        if (chunk.done) break;
      }

      if (buffer.trim()) {
        consume(buffer);
      }

      if (!completed) {
        throw new Error(
          'Reasoning stream ended before a completion event was received.',
        );
      }
    } catch (cause) {
      setRequestError(errorMessage(cause));
      setRunStatus('failed');
      setOperationFinishedAt(Date.now());
      setActivity('Reasoning request failed.');
    } finally {
      if (reader) {
        try {
          await reader.cancel();
        } catch {
          // The stream may already have closed.
        }
      }

      setSending(false);

      void refreshBrains();
      void refreshOperation();
    }
  }

  const byId = new Map(
    brains.map((brain) => [brain.brain, brain]),
  );

  const checkedAtMs = parseTimestamp(checkedAt);

  const brainSnapshotFreshness = getSnapshotFreshness(
    checkedAt,
    now,
    BRAIN_SNAPSHOT_STALE_AFTER_MS,
  );

  const brainSnapshotKnown =
    brainSnapshotFreshness !== 'unknown' &&
    checkedAtMs !== null;

  const brainSnapshotStale =
    brainSnapshotFreshness === 'stale';

  const brainSnapshotFresh =
    brainSnapshotFreshness === 'fresh';

  const brainSnapshotUnverified =
    brainSnapshotFreshness === 'unknown';

  const apiSnapshotFreshness = getSnapshotFreshness(
    health?.timestamp,
    now,
    API_SNAPSHOT_STALE_AFTER_MS,
  );

  const apiOnline =
    apiSnapshotFreshness === 'fresh' &&
    health?.status === 'online';

  const apiStateLabel =
    apiSnapshotFreshness === 'stale'
      ? 'API telemetry stale'
      : apiSnapshotFreshness === 'unknown'
        ? checking
          ? 'Checking API'
          : 'API status unverified'
        : health?.status === 'online'
          ? 'API online'
          : 'API unavailable';

  const apiServiceValue = (
    value: boolean | undefined,
  ) =>
    apiSnapshotFreshness === 'fresh'
      ? reported(value)
      : apiSnapshotFreshness === 'stale'
        ? 'Telemetry stale'
        : 'Not verified';

  const providerCheckFresh = (brain?: BrainHealth) => {
    const checkedFresh =
      getSnapshotFreshness(
        brain?.checkedAt,
        now,
        BRAIN_PROVIDER_STALE_AFTER_MS,
      ) === 'fresh';

    if (!checkedFresh) return false;

    if (brain?.status === 'HEALTHY') {
      return (
        getSnapshotFreshness(
          brain.lastSuccessAt,
          now,
          BRAIN_PROVIDER_STALE_AFTER_MS,
        ) === 'fresh'
      );
    }

    return true;
  };

  const healthyCount = brainSnapshotFresh
    ? brains.filter(
        (brain) =>
          brain.status === 'HEALTHY' &&
          providerCheckFresh(brain),
      ).length
    : 0;

  const providerReadinessSnapshot =
    createTelemetryMetricSnapshot({
      metricId: 'providers.healthy.count',
      label: 'Verified healthy providers',
      value: brainSnapshotFresh ? healthyCount : null,
      unit: 'count',
      source: '/api/agent/ops/brains',
      observedAt: checkedAt,
      staleAfterMs: BRAIN_SNAPSHOT_STALE_AFTER_MS,
      status: brainSnapshotKnown
        ? 'available'
        : 'unavailable',
    });

  const elapsedSeconds =
    operationStartedAt !== null
      ? Math.max(
          0,
          Math.floor(
            (
              (sending
                ? now
                : operationFinishedAt ?? operationStartedAt) -
              operationStartedAt
            ) / 1000,
          ),
        )
      : null;

  return (
    <section className="mx-auto max-w-7xl px-4 py-7 sm:px-8">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.22em] text-cyan-300">
            Neural operations interface
          </p>

          <h1 className="mt-2 text-3xl font-bold text-white">
            RyanAI Command Cockpit
          </h1>

          <p className="mt-2 max-w-2xl text-sm text-slate-400">
            Live service health, authenticated reasoning activity
            and independently reported brain readiness.
          </p>
        </div>

        <div
          className={
            'inline-flex items-center gap-2 rounded-full border px-3 py-2 text-sm ' +
            (apiOnline
              ? 'border-emerald-300/30 text-emerald-200'
              : apiSnapshotFreshness === 'stale' ||
                  apiSnapshotFreshness === 'unknown'
                ? 'border-amber-300/30 text-amber-200'
                : 'border-rose-300/30 text-rose-200')
          }
        >
          <Activity className="h-4 w-4" />
          {apiStateLabel}
        </div>
      </header>

      {healthError && <Alert tone="error">{healthError}</Alert>}

      <div className="mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <TelemetryMetricCard
          icon={<Database className="h-4 w-4 text-cyan-300" />}
          label="PostgreSQL"
          value={apiServiceValue(health?.services?.database)}
          detail="Dependency signal from the platform health snapshot."
          source="/health"
          observedAt={health?.timestamp ?? null}
          status={health ? 'available' : 'unavailable'}
        />

        <TelemetryMetricCard
          icon={<Wifi className="h-4 w-4 text-cyan-300" />}
          label="Redis"
          value={apiServiceValue(health?.services?.redis)}
          detail="Dependency signal from the platform health snapshot."
          source="/health"
          observedAt={health?.timestamp ?? null}
          status={health ? 'available' : 'unavailable'}
        />

        <TelemetryMetricCard
          icon={<Cpu className="h-4 w-4 text-cyan-300" />}
          label="Reasoning graph"
          value={
            apiSnapshotFreshness === 'fresh'
              ? health?.activeGraph || 'Not reported'
              : apiSnapshotFreshness === 'stale'
                ? 'Telemetry stale'
                : 'Not verified'
          }
          detail="Graph identity reported by the API health endpoint."
          source="/health"
          observedAt={health?.timestamp ?? null}
          status={health ? 'available' : 'unavailable'}
        />

        <TelemetryMetricCard
          icon={<ShieldAlert className="h-4 w-4 text-cyan-300" />}
          label="Provider readiness"
          value={
            brainSnapshotStale
              ? 'Telemetry stale'
              : !brainSnapshotKnown || !brains.length
                ? 'Not reported'
                : `${healthyCount}/3 verified healthy`
          }
          detail="Provider snapshot; each provider has its own probe timestamp."
          source="/api/agent/ops/brains"
          observedAt={checkedAt}
          status={brains.length ? 'available' : 'unavailable'}
          staleAfterMs={BRAIN_SNAPSHOT_STALE_AFTER_MS}
          snapshot={providerReadinessSnapshot}
        />
      </div>

      <AgentRunQueuePanel />

      <section className="mt-7 rounded-2xl border border-cyan-400/20 bg-slate-950/80 p-4 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-xs uppercase tracking-[0.18em] text-cyan-300">
              Neural core network
            </p>
            <h2 className="mt-1 text-xl font-semibold text-white">
              Three-brain status
            </h2>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-3">
            <span className={brainSnapshotStale ? 'text-xs text-amber-200' : 'text-xs text-slate-500'}>
              {brainSnapshotStale && checkedAtMs !== null
                ? 'Brain snapshot stale · last read ' + new Date(checkedAtMs).toLocaleTimeString()
                : brainSnapshotUnverified && checkedAt
                  ? 'Brain timestamp unverified'
                  : checkedAt
                    ? 'Health snapshot ' + new Date(checkedAt).toLocaleTimeString()
                    : 'Awaiting provider health snapshot'}
            </span>
            {isAdmin && <button type="button" onClick={() => void probeBrains()} disabled={probingBrains}
              className="inline-flex items-center gap-2 rounded-lg border border-cyan-300/30 px-3 py-2 text-xs font-semibold text-cyan-100 hover:bg-cyan-300/10 disabled:cursor-not-allowed disabled:opacity-50">
              {probingBrains && <LoaderCircle className="h-3.5 w-3.5 animate-spin" />}
              {probingBrains ? 'Probing providers…' : 'Probe providers + selected brains'}
            </button>}
          </div>
        </div>

        {brainError && <Alert tone="warning">{brainError}</Alert>}
        {probeError && <Alert tone="error">{probeError}</Alert>}
        {probeSummary && <p role="status" className="mt-3 text-xs text-emerald-200">{probeSummary}</p>}
        {brainRoleHealthResults.length > 0 && (
          <section aria-label="Selected brain runtime inference" className="mt-3 rounded-xl border border-cyan-300/20 bg-cyan-300/[0.03] p-3">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-cyan-100">Selected brain runtime · exact model probes</h3>
            <div className="mt-2 grid gap-2 md:grid-cols-3">
              {brainRoleHealthResults.map((role) => (
                <div key={role.brain} className="rounded-lg border border-white/10 bg-slate-900/70 p-3 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold capitalize text-white">{role.brain} · {role.providerId}</span>
                    <span className={role.status === 'HEALTHY' ? 'text-emerald-300' : role.status === 'UNCONFIGURED' ? 'text-slate-400' : 'text-rose-300'}>{role.status}</span>
                  </div>
                  <p className="mt-1 break-all text-slate-400">Runtime model: {role.model || 'Not configured'}</p>
                  <p className="text-slate-400">Inference latency: {typeof role.latencyMs === 'number' ? role.latencyMs + ' ms' : 'Not measured'}</p>
                  {role.lastError && <p className="mt-1 text-amber-200">{role.lastError}</p>}
                </div>
              ))}
            </div>
            <p className="mt-2 text-[11px] text-slate-500">These results probe the provider and model selected by the live brain resolver. A healthy registry provider does not imply a healthy selected brain.</p>
          </section>
        )}
        {providerHealthResults.length > 0 && (
          <div aria-label="Live provider inference results" className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {providerHealthResults.map((provider) => (
              <div key={provider.providerId} className="rounded-lg border border-white/10 bg-slate-900/60 p-3 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold capitalize text-slate-100">{provider.providerId}</span>
                  <span className={provider.status === 'HEALTHY' ? 'text-emerald-300' : provider.status === 'UNCONFIGURED' ? 'text-slate-400' : 'text-rose-300'}>{provider.status}</span>
                </div>
                <p className="mt-1 break-all text-slate-400">Model: {provider.model || 'Not configured'}</p>
                <p className="text-slate-400">Inference latency: {typeof provider.latencyMs === 'number' ? provider.latencyMs + ' ms' : 'Not measured'}</p>
                {provider.lastError && <p className="mt-1 text-amber-200">{provider.lastError}</p>}
                <p className="mt-1 text-slate-600">Checked: {new Date(provider.checkedAt).toLocaleTimeString()}</p>
              </div>
            ))}
          </div>
        )}
        {isAdmin && <p className="mt-2 text-xs text-slate-500">Live probes send challenge inferences to configured registry providers and separately to the exact selected brain models; this can send additional billable requests. Configuration alone never means healthy; evidence is persisted only when the server-side evidence flag is enabled.</p>}
        {isAdmin && (
          <section aria-label="Runtime brain configuration" className="mt-3 rounded-xl border border-white/10 bg-white/[0.03] p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-300">Server-resolved brain configuration</h3>
              <span className="text-[11px] text-slate-500">Read-only · credentials never returned</span>
            </div>
            {brainConfigurationError && <p role="alert" className="mt-2 text-xs text-amber-200">{brainConfigurationError}</p>}
            {brainConfiguration.length === 0 && !brainConfigurationError && <p className="mt-2 text-xs text-slate-500">Loading runtime configuration…</p>}
            <div className="mt-2 grid gap-2 md:grid-cols-3">
              {brainConfiguration.map((role) => (
                <div key={role.brain} className="rounded-lg border border-white/10 p-2 text-xs">
                  <div className="font-semibold capitalize text-white">{role.brain} · {role.provider}</div>
                  <div className="mt-1 text-slate-400">Adapter: {role.adapter ?? 'invalid'}</div>
                  <div className="break-all text-slate-400">Endpoint: {role.endpoint ?? 'invalid or unavailable'}</div>
                  <div className="text-slate-400">Model: {role.model ?? 'not configured'}</div>
                  <div className={role.configurationStatus === 'configured' ? 'mt-1 text-emerald-300' : 'mt-1 text-amber-200'}>
                    {role.configurationStatus === 'configured' ? 'Configuration present' : role.configurationStatus === 'invalid' ? 'Configuration invalid' : 'Configuration incomplete'}
                    {' · Credential '}{role.credentialConfigured ? 'present' : 'missing'}
                  </div>
                </div>
              ))}
            </div>
            <div className="mt-3 border-t border-white/10 pt-3">
              <h4 className="text-xs font-semibold text-slate-200">Validate a proposed configuration</h4>
              <p className="mt-1 text-[11px] text-slate-500">Checks provider compatibility and endpoint policy against the server runtime. Does not save, activate or test inference.</p>
              <div className="mt-2 grid gap-2 sm:grid-cols-2">
                <label className="text-xs text-slate-400">Brain
                  <select aria-label="Candidate brain" value={candidateBrain} onChange={(event) => { const next = event.target.value as BrainId; setCandidateBrain(next); setCandidateProvider(next === 'primary' ? 'nvidia' : next === 'secondary' ? 'qwen' : 'logic'); setCandidateValidation(null); }} className="mt-1 w-full rounded-lg border border-white/10 bg-slate-950 px-3 py-2 text-white">
                    <option value="primary">Primary</option><option value="secondary">Secondary</option><option value="logic">Logic</option>
                  </select>
                </label>
                <label className="text-xs text-slate-400">Provider
                  <input aria-label="Candidate provider" value={candidateProvider} onChange={(event) => { setCandidateProvider(event.target.value); setCandidateValidation(null); }} className="mt-1 w-full rounded-lg border border-white/10 bg-slate-950 px-3 py-2 text-white" />
                </label>
                <label className="text-xs text-slate-400 sm:col-span-2">Inference endpoint
                  <input aria-label="Candidate endpoint" value={candidateEndpoint} onChange={(event) => { setCandidateEndpoint(event.target.value); setCandidateValidation(null); }} className="mt-1 w-full rounded-lg border border-white/10 bg-slate-950 px-3 py-2 text-white" />
                </label>
                <label className="text-xs text-slate-400 sm:col-span-2">Model
                  <input aria-label="Candidate model" value={candidateModel} onChange={(event) => { setCandidateModel(event.target.value); setCandidateValidation(null); }} className="mt-1 w-full rounded-lg border border-white/10 bg-slate-950 px-3 py-2 text-white" />
                </label>
              </div>
              <button type="button" onClick={() => { void validateBrainCandidate(); }} disabled={validatingCandidate || !candidateProvider.trim() || !candidateEndpoint.trim() || !candidateModel.trim()} className="mt-3 rounded-lg border border-cyan-300/30 px-3 py-2 text-xs font-semibold text-cyan-100 disabled:cursor-not-allowed disabled:opacity-50">
                {validatingCandidate ? 'Validating…' : 'Validate candidate'}
              </button>
              {candidateValidationError && <p role="alert" className="mt-2 text-xs text-rose-200">{candidateValidationError}</p>}
              {candidateValidation && (
                <div role="status" className="mt-2 rounded-lg border border-white/10 bg-slate-950/70 p-3 text-xs">
                  <p className={candidateValidation.valid ? 'font-semibold text-emerald-300' : 'font-semibold text-rose-300'}>
                    {candidateValidation.valid ? 'Candidate passes configuration validation' : 'Candidate rejected'}
                  </p>
                  <p className="mt-1 text-slate-400">Activation: not activated · Credential: {candidateValidation.credentialConfigured ? 'present' : 'missing or unavailable'} · Ready: {candidateValidation.readyForActivation ? 'yes' : 'no'}</p>
                  {candidateValidation.reasons.map((reason, index) => <p key={index} className="mt-1 text-amber-200">{reason}</p>)}
                  {candidateValidation.note && <p className="mt-1 text-slate-500">{candidateValidation.note}</p>}
                </div>
              )}
              <p className="mt-2 text-[11px] text-slate-500">API credentials must be configured through authorized Netlify secret management. This panel never accepts or stores secrets.</p>
            </div>
            <p className="mt-2 text-[11px] text-slate-500">Configuration presence is not a successful inference test. Automatic provider fallback is disabled; GigaChat remains evaluation-only.</p>
          </section>
        )}

        {brainSnapshotStale && (
          <Alert tone="warning">
            No fresh brain snapshot has arrived in over 60 seconds.
            Last-known provider states are marked stale and are not
            counted as currently healthy.
          </Alert>
        )}

        {brainSnapshotUnverified && (
          <Alert tone="warning">
            A valid brain snapshot timestamp has not been verified.
            Provider states are not counted as currently healthy.
          </Alert>
        )}

        <div className="mt-5 grid gap-4 lg:grid-cols-3">
          {(['primary', 'secondary', 'logic'] as BrainId[]).map(
            (id) => (
              <BrainCard
                key={id}
                id={id}
                health={byId.get(id)}
                activity={brainActivity(id, handoffs)}
                snapshotFresh={brainSnapshotFresh}
                snapshotStale={brainSnapshotStale}
                providerFresh={providerCheckFresh(byId.get(id))}
                regionStates={regionStates}
              />
            ),
          )}
        </div>

        <div className="mt-5 flex flex-wrap items-center gap-2 rounded-xl border border-white/10 bg-white/[0.03] p-3 text-xs text-slate-400">
          <Network className="h-4 w-4 text-cyan-300" />

          <span>
            Handoff states below are read from persisted PostgreSQL
            execution records.
          </span>

          <span className="text-slate-500">
            No connection is shown unless the worker records it.
          </span>
        </div>
      </section>

      <section className="mt-6 grid gap-4 lg:grid-cols-[1.2fr_0.8fr]">
        <form
          onSubmit={runReasoning}
          className="rounded-2xl border border-white/10 bg-slate-900/70 p-5 sm:p-7"
        >
          <label
            htmlFor="cockpit-prompt"
            className="flex items-center gap-2 font-semibold text-white"
          >
            <Brain className="h-5 w-5 text-cyan-300" />
            Run a reasoning request
          </label>

          <textarea
            id="cockpit-prompt"
            value={prompt}
            onChange={(event) => setPrompt(event.target.value)}
            maxLength={20000}
            rows={4}
            placeholder="Describe the question or task for RyanAI…"
            className="mt-4 w-full resize-y rounded-xl border border-white/10 bg-slate-950 p-4 text-sm text-slate-100 outline-none placeholder:text-slate-600 focus:border-cyan-300/50"
          />

          <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
            <span className="text-xs text-slate-500">
              {prompt.length.toLocaleString()} / 20,000 characters
            </span>

            <button
              type="submit"
              disabled={sending || !prompt.trim() || !apiOnline}
              className="inline-flex items-center gap-2 rounded-lg bg-cyan-400 px-4 py-2.5 text-sm font-semibold text-slate-950 hover:bg-cyan-300 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {sending ? (
                <LoaderCircle className="h-4 w-4 animate-spin" />
              ) : (
                <Send className="h-4 w-4" />
              )}

              {sending ? 'Reasoning…' : 'Run request'}
            </button>
          </div>
        </form>

        <aside className="rounded-2xl border border-white/10 bg-slate-900/70 p-5">
          <div className="flex items-center gap-2 text-sm font-semibold text-white">
            <Activity className="h-4 w-4 text-cyan-300" />
            Live operation
          </div>

          <div className="mt-4 flex items-start gap-3">
            <span
              className={
                'mt-1 inline-flex h-2.5 w-2.5 rounded-full ' +
                (sending
                  ? 'animate-pulse bg-cyan-300'
                  : runStatus === 'completed'
                    ? 'bg-emerald-400'
                    : runStatus === 'failed'
                      ? 'bg-rose-400'
                      : 'bg-slate-600')
              }
            />

            <p
              aria-live="polite"
              className="text-sm leading-6 text-slate-300"
            >
              {activity}
            </p>
          </div>

          <div className="mt-4 grid grid-cols-2 gap-3 border-t border-white/10 pt-4 text-xs">
            <Metric
              label="Execution status"
              value={
                runStatus === 'idle'
                  ? 'No active request'
                  : runStatus
              }
            />

            <Metric
              label="Elapsed"
              value={
                elapsedSeconds !== null
                  ? `${elapsedSeconds}s`
                  : 'Not started'
              }
            />

            <Metric
              label="Request ID"
              value={runId ? runId.slice(0, 12) + '…' : 'Not assigned'}
            />

            <Metric
              label="Worker"
              value={operationSnapshot?.worker?.state || 'Not reported'}
            />

            <Metric
              label="Queue listener"
              value={
                operationSnapshot?.worker?.listenerConnected &&
                operationSnapshot.worker.listenerSubscribed
                  ? 'Connected'
                  : operationSnapshot?.worker?.listenerState ||
                    'Not reported'
              }
            />

            <Metric
              label="Global queue depth"
              value={
                operationSnapshot?.queue?.available &&
                typeof operationSnapshot.queue.queued === 'number'
                  ? String(operationSnapshot.queue.queued)
                  : 'Not reported'
              }
            />

            <Metric
              label="Active executions"
              value={
                operationSnapshot?.queue?.available &&
                typeof operationSnapshot.queue.running === 'number'
                  ? String(operationSnapshot.queue.running)
                  : 'Not reported'
              }
            />
          </div>

          {operationSnapshotError && (
            <p className="mt-3 text-xs text-amber-200">
              Execution snapshot unavailable: {operationSnapshotError}
            </p>
          )}

          <p className="mt-3 text-xs leading-5 text-slate-500">
            Worker state and global reasoning queue counts are read
            from authenticated operational endpoints. Task history
            and handoffs remain owner-scoped.
          </p>

          <div className="mt-4 border-t border-white/10 pt-4">
            <p className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              Persisted brain handoffs
            </p>

            {handoffs.length ? (
              <ul className="mt-2 space-y-2">
                {handoffs.map((handoff, index) => (
                  <li
                    key={
                      handoff.fromAgent +
                      '-' +
                      handoff.toAgent +
                      '-' +
                      index
                    }
                    className="flex items-center justify-between gap-3 text-xs"
                  >
                    <span className="text-slate-300">
                      {agentLabel(handoff.fromAgent)} →{' '}
                      {agentLabel(handoff.toAgent)}
                    </span>

                    <span
                      className={
                        handoff.status === 'completed'
                          ? 'text-emerald-300'
                          : handoff.status === 'failed'
                            ? 'text-rose-300'
                            : handoff.status === 'running'
                              ? 'text-cyan-300'
                              : 'text-slate-500'
                      }
                    >
                      {handoff.status}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-2 text-xs text-slate-500">
                No handoff transitions reported for this request.
              </p>
            )}
          </div>

          <div className="mt-4 border-t border-white/10 pt-4">
            <p className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              Reasoning regions
            </p>

            <div className="mt-2 grid grid-cols-2 gap-2 text-xs">
              {regions.map((region) => {
                const state = regionStates[region.id];

                const label =
                  state === 'started'
                    ? 'Active'
                    : state === 'completed'
                      ? 'Completed'
                      : state === 'failed'
                        ? 'Failed'
                        : 'Not reported';

                const tone =
                  state === 'started'
                    ? 'text-cyan-300'
                    : state === 'completed'
                      ? 'text-emerald-300'
                      : state === 'failed'
                        ? 'text-rose-300'
                        : 'text-slate-500';

                return (
                  <div
                    key={region.id}
                    className="flex justify-between gap-2 rounded-lg bg-white/[0.03] px-2 py-2"
                  >
                    <span className="text-slate-400">
                      {region.label}
                    </span>

                    <span className={tone}>{label}</span>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="mt-4 grid grid-cols-2 gap-2 text-xs">
            <Metric
              label="Process CPU"
              value={
                typeof processTelemetry?.processCpuPercentOfOneCore ===
                'number'
                  ? processTelemetry.processCpuPercentOfOneCore.toFixed(1) +
                    '% of one core'
                  : 'Not reported'
              }
            />

            <Metric
              label="Process RSS"
              value={
                typeof processTelemetry?.processRssBytes === 'number'
                  ? (
                      processTelemetry.processRssBytes / 1048576
                    ).toFixed(1) + ' MB'
                  : 'Not reported'
              }
            />

            <Metric
              label="Token rate"
              value={
                typeof processTelemetry?.tokensPerSecond === 'number'
                  ? processTelemetry.tokensPerSecond.toFixed(1) +
                    ' tokens/s'
                  : 'Not reported'
              }
            />

            <Metric
              label="GPU utilization"
              value={
                typeof processTelemetry?.gpuUtilization === 'number'
                  ? processTelemetry.gpuUtilization.toFixed(1) + '%'
                  : 'Not reported'
              }
            />
          </div>
        </aside>
      </section>

      {requestError && (
        <Alert tone="error">{requestError}</Alert>
      )}

      {answer && (
        <article className="mt-4 rounded-2xl border border-cyan-300/20 bg-slate-900/70 p-5 sm:p-7">
          <h2 className="font-semibold text-cyan-100">
            RyanAI response
          </h2>

          <p className="mt-4 whitespace-pre-wrap text-sm leading-7 text-slate-200">
            {answer}
          </p>
        </article>
      )}

      <button
        type="button"
        onClick={() => {
          void refresh();
          void refreshBrains();
          void refreshOperation();
        }}
        className="mt-5 text-xs text-slate-500 hover:text-cyan-200"
      >
        Refresh service and brain health
      </button>
    </section>
  );
}

function BrainCard({
  id,
  health,
  activity,
  snapshotFresh,
  snapshotStale,
  providerFresh,
  regionStates,
}: {
  id: BrainId;
  health?: BrainHealth;
  activity: string;
  snapshotFresh: boolean;
  snapshotStale: boolean;
  providerFresh: boolean;
  regionStates: Record<string, string>;
}) {
  const status =
    snapshotStale || (snapshotFresh && !providerFresh)
      ? 'STALE'
      : snapshotFresh && providerFresh
        ? health?.status || 'UNKNOWN'
        : 'UNKNOWN';

  const healthy =
    snapshotFresh && status === 'HEALTHY';

  const failed =
    status === 'DEGRADED' ||
    status === 'UNCONFIGURED' ||
    status === 'FAILED';

  const tone = healthy
    ? 'text-emerald-300'
    : failed
      ? 'text-rose-300'
      : 'text-amber-200';

  const border = healthy
    ? 'border-emerald-400/25'
    : failed
      ? 'border-rose-400/25'
      : 'border-amber-300/20';

  return (
    <article
      className={
        'rounded-xl border ' +
        border +
        ' bg-slate-900/80 p-4'
      }
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 font-semibold text-white">
          <Brain className={'h-5 w-5 ' + tone} />
          {labels[id]}
        </div>

        <span
          className={
            'text-[10px] font-semibold uppercase tracking-wider ' +
            tone
          }
        >
          {status}
        </span>
      </div>

      <div className="my-4 flex items-center justify-center">
        <div
          className={
            'relative flex h-24 w-24 items-center justify-center rounded-full border ' +
            border +
            ' bg-slate-950'
          }
        >
          <div
            className={
              'absolute inset-2 rounded-full border border-dashed ' +
              (healthy
                ? 'border-cyan-400/40'
                : 'border-slate-700')
            }
            style={{ animationDuration: '18s' }}
          />

          <Brain className={'h-10 w-10 ' + tone} />
        </div>
      </div>

      <p
        className="truncate text-xs text-slate-400"
        title={health?.model}
      >
        {health?.model || 'Model not reported'}
      </p>

      <div className="mt-2 flex items-center justify-between gap-2 text-xs">
        <span className="text-slate-500">Live execution</span>

        <span
          className={
            activity === 'Completed'
              ? 'text-emerald-300'
              : activity === 'Failed'
                ? 'text-rose-300'
                : activity === 'Processing'
                  ? 'text-cyan-300'
                  : 'text-slate-400'
          }
        >
          {activity}
        </span>
      </div>

      <div className="mt-2 flex justify-between gap-2 text-xs">
        <span className="text-slate-500">Last latency</span>

        <span className="text-slate-300">
          {snapshotFresh &&
          typeof health?.latencyMs === 'number'
            ? health.latencyMs + ' ms'
            : 'Not current'}
        </span>
      </div>

      {health?.lastError && (
        <p className="mt-2 text-xs text-rose-300">
          {health.lastError}
        </p>
      )}

      <div className="mt-4 border-t border-white/10 pt-3">
        <p className="mb-2 text-[10px] uppercase tracking-wider text-slate-500">
          Latest persisted run stages · shared run evidence
        </p>

        <div className="grid grid-cols-2 gap-1.5">
          {regions.map((region) => {
            const state = regionStates[region.id];
            const label = state === 'started' ? 'Active'
              : state === 'completed' ? 'Completed'
                : state === 'failed' ? 'Failed' : 'Not reported';
            const stageTone = state === 'started' ? 'text-cyan-300'
              : state === 'completed' ? 'text-emerald-300'
                : state === 'failed' ? 'text-rose-300' : 'text-slate-500';
            return (
              <div key={region.id} className="flex items-center justify-between gap-1.5 rounded-md bg-slate-950/70 px-2 py-1.5 text-[10px]">
                <span className="text-slate-400">{region.label}</span>
                <span className={stageTone}>{label}</span>
              </div>
            );
          })}
        </div>
      </div>

      <div className="mt-3 flex items-center gap-1.5 text-[10px] text-slate-500">
        {healthy ? (
          <CheckCircle2 className="h-3 w-3 text-emerald-300" />
        ) : (
          <ShieldAlert className="h-3 w-3 text-amber-300" />
        )}

        {healthy
          ? 'Provider health verified'
          : 'Provider requires attention or verification'}
      </div>
    </article>
  );
}

function agentLabel(agent: string): string {
  if (agent === 'supervisor') return 'Orchestrator';
  if (agent === 'primary') return 'NVIDIA';
  if (agent === 'secondary') return 'Qwen';
  if (agent === 'logic') return 'Logic';

  return 'Unknown agent';
}

function brainActivity(
  id: BrainId,
  handoffs: HandoffSnapshot[],
): string {
  const relevant =
    id === 'logic'
      ? handoffs.filter(
          (handoff) => handoff.toAgent === 'logic',
        )
      : handoffs.filter(
          (handoff) =>
            handoff.fromAgent === 'supervisor' &&
            handoff.toAgent === id,
        );

  if (!relevant.length) return 'Not started';

  if (
    relevant.some(
      (handoff) => handoff.status === 'running',
    )
  ) {
    return 'Processing';
  }

  if (
    relevant.some(
      (handoff) => handoff.status === 'failed',
    )
  ) {
    return 'Failed';
  }

  if (
    relevant.every(
      (handoff) => handoff.status === 'completed',
    )
  ) {
    return 'Completed';
  }

  if (
    relevant.every(
      (handoff) => handoff.status === 'pending',
    )
  ) {
    return 'Queued';
  }

  return 'Waiting';
}

function Metric({
  label,
  value,
}: {
  label: string;
  value: string;
}) {
  return (
    <div className="rounded-lg bg-slate-950/70 p-2">
      <div className="text-slate-500">{label}</div>
      <div className="mt-1 font-medium text-slate-300">
        {value}
      </div>
    </div>
  );
}

function Alert({
  children,
  tone,
}: {
  children: ReactNode;
  tone: 'error' | 'warning';
}) {
  return (
    <div
      role="alert"
      className={
        'mt-4 flex gap-2 rounded-xl border p-4 text-sm ' +
        (tone === 'error'
          ? 'border-rose-400/20 bg-rose-400/5 text-rose-200'
          : 'border-amber-400/20 bg-amber-400/5 text-amber-200')
      }
    >
      <AlertCircle className="h-4 w-4 shrink-0" />
      {children}
    </div>
  );
}

function reported(value: boolean | undefined): string {
  if (value === true) return 'Healthy';
  if (value === false) return 'Unavailable';

  return 'Not reported';
}
