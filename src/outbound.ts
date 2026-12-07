/**
 * k9o-new-relic — outbound New Relic calls behind the credential seam.
 *
 * No code in this file reads, stores, decrypts or forwards a vendor credential. Every request is handed to an injected
 * `AuthenticatedSender` which mirrors the platform's `authenticated_send(role, request)`: the extension builds the canonical
 * request (method, path, non-secret headers, body) and names which New Relic service it is for; the platform attaches the
 * `api-key` header inside its own boundary and returns only the downstream response. The key is never a parameter, a header,
 * a query value or a body field here.
 *
 * Operations (service -> path -> role):
 *   recordEvent    events   POST /v1/accounts/{accountId}/events   new-relic-ingest
 *   flushMetrics   metrics  POST /metric/v1                        new-relic-ingest
 *   flushLogs      logs     POST /log/v1                           new-relic-ingest
 *   flushTraces    traces   POST /v1/traces (OTLP JSON)            new-relic-ingest
 *   nerdGraphQuery graphql  POST /graphql                          new-relic-nerdgraph
 *
 * Two roles, not five: the issuer `new-relic` covers every New Relic host, a binding may pin all of one role's hosts, and the
 * request names the host per call (the route sender maps service + region to it, src/route-sender.ts). The roles are split
 * only by key type: the four ingest APIs take an ingest (license) key, NerdGraph takes a user key, and one secret cannot be
 * both. Which host a call reaches is the install's region (US or EU), the route sender's `region`.
 */

import { ExtensionError, NewRelicErrorCode } from "./error.ts";

// ---------------------------------------------------------------------------
// Seam
// ---------------------------------------------------------------------------

/** Role for the four ingest APIs (events, metrics, logs, OTLP traces): bound to an ingest (license) key. */
export const NEW_RELIC_INGEST_ROLE = "new-relic-ingest";
/** Role for NerdGraph: bound to a user key. */
export const NEW_RELIC_NERDGRAPH_ROLE = "new-relic-nerdgraph";

/** The New Relic API a request is for; the route sender maps it, with the region, to one host. */
export type NewRelicService = "events" | "metrics" | "logs" | "traces" | "graphql";

export type SenderRequest = {
  method: string;
  /** Which New Relic API this is for: the sender picks the host from it and the install's region. */
  service: NewRelicService;
  /** Path-relative request target (e.g. `/v1/accounts/123/events`). No host, no key. */
  url: string;
  headers?: Record<string, string>;
  body?: string;
};

export type SenderResponse = {
  status: number;
  headers: Record<string, string>;
  body: string;
};

/** Mirrors the oracle verb `authenticated_send(role, request)`. */
export interface AuthenticatedSender {
  send(role: string, request: SenderRequest): Promise<SenderResponse>;
}

/** The default when no sender is supplied: refuses, makes no request. */
export const refusingSender: AuthenticatedSender = {
  async send(): Promise<SenderResponse> {
    throw new ExtensionError(
      NewRelicErrorCode.CREDENTIAL_BROKER_UNAVAILABLE,
      "No authenticated sender was supplied. No request was made.",
    );
  },
};

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type CustomEvent = {
  /** Event type name — alphanumeric + underscore; 255 char max per NR. */
  eventType: string;
  /** Additional attributes; values must be string/number/boolean. */
  [attribute: string]: string | number | boolean | undefined;
};

export type EventIngestResult = {
  success: boolean;
  uuid?: string;
};

// ---------------------------------------------------------------------------
// record_event
// ---------------------------------------------------------------------------

/**
 * recordEvent — send one or more custom events to New Relic Insights.
 *
 * Accepts a single event or an array; the Insights API ingests batches.
 * `accountId` is the numeric New Relic account id (non-secret, visible in
 * the New Relic UI); it is a per-call parameter and is never stored.
 */
export async function recordEvent(
  event: CustomEvent | CustomEvent[],
  accountId: string,
  sender: AuthenticatedSender = refusingSender,
): Promise<EventIngestResult> {
  if (typeof accountId !== "string" || !/^\d+$/.test(accountId.trim())) {
    throw new ExtensionError(
      NewRelicErrorCode.VALIDATION_ERROR,
      `accountId must be a numeric string (got: ${String(accountId)}).`,
    );
  }

  const events = Array.isArray(event) ? event : [event];
  if (events.length === 0) {
    throw new ExtensionError(NewRelicErrorCode.INTERNAL_ERROR, "recordEvent requires at least one event.");
  }
  for (const e of events) {
    if (!e || !e.eventType || typeof e.eventType !== "string") {
      throw new ExtensionError(NewRelicErrorCode.INTERNAL_ERROR, "Each event must have an `eventType` string.");
    }
  }

  const res = await sender.send(NEW_RELIC_INGEST_ROLE, {
    method: "POST",
    service: "events",
    url: `/v1/accounts/${encodeURIComponent(accountId.trim())}/events`,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(events),
  });

  if (res.status < 200 || res.status >= 300) {
    throw new ExtensionError(
      NewRelicErrorCode.INTERNAL_ERROR,
      `New Relic Insights error ${res.status}: ${res.body || "(unreadable)"}`,
      { status: res.status },
    );
  }

  try {
    return JSON.parse(res.body) as EventIngestResult;
  } catch {
    return { success: true };
  }
}

// ---------------------------------------------------------------------------
// Telemetry types
// ---------------------------------------------------------------------------

/** A single metric data point per Metric API v1. */
export type NewRelicMetric = {
  name: string;
  type: "gauge" | "count" | "summary";
  value: number | { count: number; sum: number; min: number; max: number };
  timestamp?: number;
  "interval.ms"?: number;
  attributes?: Record<string, unknown>;
};

export type NewRelicMetricPayload = {
  metrics: readonly NewRelicMetric[];
  /** Common attributes applied to all metrics in the payload. */
  common?: { attributes?: Record<string, unknown>; timestamp?: number };
};

/** A single log entry per Log API v1. */
export type NewRelicLogEntry = {
  timestamp?: number;
  message: string;
  attributes?: Record<string, unknown>;
  level?: string;
};

export type NewRelicLogPayload = {
  logs: readonly NewRelicLogEntry[];
  common?: { attributes?: Record<string, unknown> };
};

/** OTLP ResourceSpans envelope for trace ingest. */
export type OtlpTracesPayload = {
  resourceSpans: readonly Record<string, unknown>[];
};

export type MetricFlushResult = { accepted: number };
export type LogFlushResult = { accepted: number };
export type TraceFlushResult = { accepted: number };
export type NerdGraphResult = { data: unknown };

// ---------------------------------------------------------------------------
// Telemetry internals
// ---------------------------------------------------------------------------

function requireObject(value: unknown, name: string): void {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new ExtensionError(NewRelicErrorCode.VALIDATION_ERROR, `${name} must be an object.`);
  }
}

function requireNonEmptyArray(value: unknown, name: string): void {
  if (!Array.isArray(value) || value.length === 0) {
    throw new ExtensionError(
      NewRelicErrorCode.VALIDATION_ERROR,
      `${name} must be a non-empty array.`,
    );
  }
}

/** POST a JSON body to `path` under `role`; return the response on 2xx. */
async function postJson(role: string, service: NewRelicService, path: string, body: unknown, sender: AuthenticatedSender): Promise<SenderResponse> {
  const res = await sender.send(role, {
    method: "POST",
    service,
    url: path,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const { status } = res;
  if (status >= 200 && status < 300) return res;

  let detail = "unknown";
  try {
    const j = JSON.parse(res.body) as { message?: unknown };
    if (typeof j.message === "string" && j.message !== "") detail = j.message;
  } catch {
    /* non-JSON error body: keep "unknown" */
  }
  if (status === 401 || status === 403) {
    throw new ExtensionError(
      NewRelicErrorCode.AUTH_FAILED,
      `New Relic rejected the request (HTTP ${status}).`,
      { status },
    );
  }
  if (status === 404) {
    throw new ExtensionError(
      NewRelicErrorCode.NOT_FOUND,
      `New Relic endpoint not found for ${path} (HTTP 404).`,
      { status },
    );
  }
  if (status === 429) {
    throw new ExtensionError(NewRelicErrorCode.RATE_LIMITED, "New Relic rate limited (HTTP 429).", {
      status,
    });
  }
  throw new ExtensionError(
    NewRelicErrorCode.API_ERROR,
    `New Relic ingest failed (HTTP ${status}): ${detail}`,
    { status },
  );
}

// ---------------------------------------------------------------------------
// flushMetrics — POST /metric/v1
// ---------------------------------------------------------------------------

export async function flushMetrics(
  payload: NewRelicMetricPayload,
  sender: AuthenticatedSender = refusingSender,
): Promise<MetricFlushResult> {
  requireObject(payload, "payload");
  requireNonEmptyArray(payload.metrics, "metrics");
  await postJson(
    NEW_RELIC_INGEST_ROLE,
    "metrics",
    "/metric/v1",
    [{ common: payload.common ?? {}, metrics: payload.metrics }],
    sender,
  );
  return { accepted: payload.metrics.length };
}

// ---------------------------------------------------------------------------
// flushLogs — POST /log/v1
// ---------------------------------------------------------------------------

export async function flushLogs(
  payload: NewRelicLogPayload,
  sender: AuthenticatedSender = refusingSender,
): Promise<LogFlushResult> {
  requireObject(payload, "payload");
  requireNonEmptyArray(payload.logs, "logs");
  await postJson(
    NEW_RELIC_INGEST_ROLE,
    "logs",
    "/log/v1",
    [{ common: payload.common ?? {}, logs: payload.logs }],
    sender,
  );
  return { accepted: payload.logs.length };
}

// ---------------------------------------------------------------------------
// flushTraces — POST /v1/traces (OTLP JSON)
// ---------------------------------------------------------------------------

export async function flushTraces(
  payload: OtlpTracesPayload,
  sender: AuthenticatedSender = refusingSender,
): Promise<TraceFlushResult> {
  requireObject(payload, "payload");
  requireNonEmptyArray(payload.resourceSpans, "resourceSpans");
  await postJson(NEW_RELIC_INGEST_ROLE, "traces", "/v1/traces", payload, sender);
  return { accepted: payload.resourceSpans.length };
}

// ---------------------------------------------------------------------------
// nerdGraphQuery — POST /graphql
// ---------------------------------------------------------------------------

export async function nerdGraphQuery(
  query: string,
  variables?: Record<string, unknown>,
  sender: AuthenticatedSender = refusingSender,
): Promise<NerdGraphResult> {
  if (typeof query !== "string" || query.trim() === "") {
    throw new ExtensionError(NewRelicErrorCode.VALIDATION_ERROR, "NerdGraph query is required.");
  }
  if (variables !== undefined) requireObject(variables, "variables");

  const res = await postJson(
    NEW_RELIC_NERDGRAPH_ROLE,
    "graphql",
    "/graphql",
    { query, variables: variables ?? {} },
    sender,
  );

  let parsed: { data?: unknown; errors?: unknown };
  try {
    parsed = JSON.parse(res.body) as { data?: unknown; errors?: unknown };
  } catch {
    throw new ExtensionError(
      NewRelicErrorCode.API_ERROR,
      `NerdGraph returned a non-JSON response (HTTP ${res.status}).`,
      { status: res.status },
    );
  }
  if (parsed === null || typeof parsed !== "object") {
    throw new ExtensionError(
      NewRelicErrorCode.API_ERROR,
      `NerdGraph returned an unexpected response (HTTP ${res.status}).`,
      { status: res.status },
    );
  }
  if (Array.isArray(parsed.errors) && parsed.errors.length > 0) {
    throw new ExtensionError(
      NewRelicErrorCode.API_ERROR,
      `NerdGraph returned errors: ${JSON.stringify(parsed.errors)}`,
      { status: res.status },
    );
  }
  return { data: parsed.data };
}
