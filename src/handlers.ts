/**
 * The payload-to-operation mapping for each sandbox function, kept apart from background.ts so it can be tested without
 * starting the invoke server. Each handler calls the matching operation in outbound.ts with the sender it is given.
 */
import {
  flushLogs,
  flushMetrics,
  flushTraces,
  nerdGraphQuery,
  recordEvent,
  type AuthenticatedSender,
  type CustomEvent,
  type NewRelicLogPayload,
  type NewRelicMetricPayload,
  type OtlpTracesPayload,
} from "./outbound.ts";

import { regionOf, type NewRelicRegion } from "./route-sender.ts";

type Payload = Record<string, unknown>;

function body(payload: unknown): Payload {
  return (payload ?? {}) as Payload;
}

/**
 * Splits the install's `region` off a function payload so it selects the host and is never sent to New Relic (an OTLP trace
 * payload is forwarded whole). "us" by default, or "eu".
 */
export function splitRegion(payload: unknown): { region: NewRelicRegion; payload: Payload } {
  const { region, ...rest } = body(payload);
  return { region: regionOf(region), payload: rest };
}

export const handlers = {
  record_event: (payload: unknown, sender: AuthenticatedSender) => {
    const p = body(payload);
    return recordEvent(p.event as CustomEvent | CustomEvent[], p.accountId as string, sender);
  },
  flush_metrics: (payload: unknown, sender: AuthenticatedSender) => flushMetrics(body(payload) as NewRelicMetricPayload, sender),
  flush_logs: (payload: unknown, sender: AuthenticatedSender) => flushLogs(body(payload) as NewRelicLogPayload, sender),
  flush_traces: (payload: unknown, sender: AuthenticatedSender) => flushTraces(body(payload) as OtlpTracesPayload, sender),
  nerdgraph_query: (payload: unknown, sender: AuthenticatedSender) => {
    const p = body(payload);
    return nerdGraphQuery(p.query as string, p.variables as Record<string, unknown> | undefined, sender);
  },
} as const;
