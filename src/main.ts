/**
 * k9o-new-relic — core connector logic.
 *
 * Install is not handled here. No extension holds
 * a vendor credential at install, at rest or at use. The New Relic license
 * key is bound by the platform and attached to outbound calls inside the
 * platform boundary; that authenticated-send verb is not extension-callable
 * yet, so install refuses and the outbound operation (src/outbound.ts)
 * refuses for the same reason.
 *
 * The extension has no inbound webhook (functional specification: outbound telemetry only).
 */

import { ExtensionError, NewRelicErrorCode } from "./error.ts";

/** Why every credential-handling entry point refuses. */
export const RETIRED_MESSAGE =
  "New Relic install is retired until the platform's credential service is available. An extension may not hold a vendor license key, so the key is bound and attached by the platform, which does not offer authenticated send to extensions yet (ruling 2026-10-10).";

// Outbound operations (behind the authenticated-send seam; refuses by default).
export {
  recordEvent,
  flushMetrics,
  flushLogs,
  flushTraces,
  nerdGraphQuery,
  refusingSender,
  NEW_RELIC_INGEST_ROLE,
  NEW_RELIC_NERDGRAPH_ROLE,
  type NewRelicService,
  type NewRelicMetric,
  type NewRelicMetricPayload,
  type NewRelicLogEntry,
  type NewRelicLogPayload,
  type OtlpTracesPayload,
  type MetricFlushResult,
  type LogFlushResult,
  type TraceFlushResult,
  type NerdGraphResult,
  type CustomEvent,
  type EventIngestResult,
  type AuthenticatedSender,
  type SenderRequest,
  type SenderResponse,
} from "./outbound.ts";

/** Retired: refuses. See RETIRED_MESSAGE. */
export async function install(..._args: unknown[]): Promise<never> {
  throw new ExtensionError(NewRelicErrorCode.CREDENTIAL_BROKER_UNAVAILABLE, RETIRED_MESSAGE);
}

/** Retired: nothing is held, so there is nothing to clear. */
export function uninstall(): void {}
