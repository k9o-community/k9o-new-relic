/**
 * k9o-new-relic: New Relic telemetry from Pathmaker Workflows. Custom events, metrics, logs, OTLP traces and NerdGraph queries.
 *
 * This package holds NO vendor credential. Every operation (src/outbound.ts) is handed to an
 * AuthenticatedSender; in the deployed functions that is the route sender (src/route-sender.ts), which asks the platform to send
 * the request with the key bound to a role. The platform sets the `api-key` header from the issuer registry's `new-relic` entry
 * inside its own boundary; the extension never holds, places or sees the key, and no request carries it in a header, a query
 * value or a body.
 *
 * CONNECTION: two roles on the vendor issuer `new-relic` (shape bearer). One issuer covers all New Relic hosts and a binding may
 * pin several, so a role needs no host per API; the request names the host and the platform refuses one the operator did not bind.
 * The roles are split by key type only: the four ingest APIs (events, metrics, logs, OTLP traces) take an ingest (license) key,
 * NerdGraph takes a user key, and one secret cannot be both.
 *   new-relic-ingest     record_event, flush_metrics, flush_logs, flush_traces   the four ingest hosts of the install's site
 *   new-relic-nerdgraph  nerdgraph_query                                         the NerdGraph host of the install's site
 * One site per install, US or EU: the operator binds the hosts of one site (the function payload's `region`, "us" by default,
 * picks them). The registry entry does not set `bindsOneHost`, so the platform does not itself refuse a binding that mixes sites;
 * that is the operator's choice at bind. The Japan and FedRAMP hosts are not offered.
 *
 * No `hooks` declared: the validator refuses hooks without surfaces.runtime_api.function, which this package does not have.
 */

import type { Manifest } from "@k9o/extension-manifest";
import { MANIFEST_VERSION_V2_LAUNCH } from "@k9o/extension-manifest";

export const manifest: Manifest = {
  manifest_version: MANIFEST_VERSION_V2_LAUNCH,
  slug: "new-relic",
  name: "New Relic",
  version: "1.1.0",
  publisher: {
    name: "Kilimanjaro",
    url: "https://kilimanjaro.dev"
  },
  description:
    "Record custom events to New Relic Insights from Pathmaker Workflows, send metrics, logs and OTLP traces, and run NerdGraph queries. US or EU region routing for data residency.",
  permissions: [
    { domain: "egress", action: "authenticated_send", qualifier: ["new-relic-ingest", "new-relic-nerdgraph"] },
  ],
  requires: [
    {
      role: "new-relic-ingest",
      issuer: "new-relic",
      shape: "bearer",
      destination_hosts: [
        "insights-collector.newrelic.com",
        "metric-api.newrelic.com",
        "log-api.newrelic.com",
        "otlp.nr-data.net",
        "insights-collector.eu01.nr-data.net",
        "metric-api.eu.newrelic.com",
        "log-api.eu.newrelic.com",
        "otlp.eu01.nr-data.net",
      ],
    },
    { role: "new-relic-nerdgraph", issuer: "new-relic", shape: "bearer", destination_hosts: ["api.newrelic.com", "api.eu.newrelic.com"] },
  ],
  surfaces: {
    console: null,
    runtime_api: { spec: "./openapi.yaml" },
    background_logic: {
      runtime_tier: "wasm",
      functions: [
        { name: "record_event", runtime: "bun", tier: "sandbox", entry_point: "src/background.ts", description: "Sends one or more custom events to New Relic Insights for an account." },
        { name: "flush_metrics", runtime: "bun", tier: "sandbox", entry_point: "src/background.ts", description: "Sends a batch of metrics to the New Relic Metric API." },
        { name: "flush_logs", runtime: "bun", tier: "sandbox", entry_point: "src/background.ts", description: "Sends a batch of log entries to the New Relic Log API." },
        { name: "flush_traces", runtime: "bun", tier: "sandbox", entry_point: "src/background.ts", description: "Sends OTLP JSON trace spans to New Relic." },
        { name: "nerdgraph_query", runtime: "bun", tier: "sandbox", entry_point: "src/background.ts", description: "Runs one NerdGraph (GraphQL) query against New Relic." },
      ],
    },
  },
  attribution: {
    built_by: "Kilimanjaro",
    function_category: "observability-monitoring",
  },
};
