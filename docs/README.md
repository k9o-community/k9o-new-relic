# New Relic

The New Relic extension runs five functions that send events, metrics, logs and traces to New Relic and run NerdGraph (GraphQL) queries. The extension builds each request, and the platform attaches the key and sends it. The extension never holds the key.

For: evaluators, integrators and operators. This documentation describes version `1.1.0`.

## Contents

1. [Quick start](#1-quick-start)
2. [What it does and does not do](#2-what-it-does-and-does-not-do)
3. [Requirements](#3-requirements)
4. [Install and configure](#4-install-and-configure)
5. [Troubleshooting](#5-troubleshooting)
6. [What it stores and where it sends data](#6-what-it-stores-and-where-it-sends-data)
7. [Limits](#7-limits)
8. [Placeholders](#8-placeholders)
9. [Where to go next](#9-where-to-go-next)

## 1. Quick start

Install the extension and bind a key to the role `new-relic-ingest` ([section 4](#4-install-and-configure)). Then record one event:

Illustrative: shows the shape of the call. Replace the placeholders for your project.

```ts
import { createClient } from "@k9o/core";

const k9o = createClient({
  baseUrl: "<gateway-url>",
  apiKey: process.env.K9O_API_KEY,
  orgSlug: "<org-slug>",
  projectSlug: "<project-slug>",
});

const result = await k9o.extensions.get("new-relic").functions.recordEvent({
  accountId: "<account-id>",
  event: [{ eventType: "<event-type>", ok: true }],
});
console.log(result);
```

The result is New Relic's JSON answer, or `{ success: true }` when the answer is not JSON.

Each function has a Platform SDK sample (`.ts`) and a curl sample (`.sh`) in [snippets/illustrative/](snippets/illustrative/).

## 2. What it does and does not do

It does:

| Function | Request | Role | Payload | Result |
|---|---|---|---|---|
| `record_event` | `POST /v1/accounts/<account-id>/events` | `new-relic-ingest` | `accountId`, `event` (one event or an array) | New Relic's answer |
| `flush_metrics` | `POST /metric/v1` | `new-relic-ingest` | `metrics`, optional `common` | `accepted` count |
| `flush_logs` | `POST /log/v1` | `new-relic-ingest` | `logs`, optional `common` | `accepted` count |
| `flush_traces` | `POST /v1/traces` | `new-relic-ingest` | `resourceSpans` (OTLP JSON) | `accepted` count |
| `nerdgraph_query` | `POST /graphql` | `new-relic-nerdgraph` | `query`, optional `variables` | `data` |

Each function also takes `region`: `us` (the default) or `eu`. It selects the New Relic host and is not sent to New Relic.

It does not:

- Hold a New Relic key. The New Relic account id is a field of one function call and is not stored.
- Ship Kilimanjaro metrics, logs or traces to New Relic by itself. A function sends only the payload a caller passes it.
- Create alert policies or dashboards. `nerdgraph_query` runs the one GraphQL query a caller passes.
- Run NRQL (New Relic Query Language) queries as a named function. The only query function is `nerdgraph_query`.
- Carry W3C Trace Context between Kilimanjaro and New Relic. `flush_traces` passes the OTLP (OpenTelemetry Protocol) JSON body through unchanged.
- Receive events or alerts from New Relic. It has no webhook.
- Write audit events, tables, caches or schedules.
- Show a Console page. The manifest sets `console` to `null`.
- Answer the routes in its OpenAPI file. The file lists `/install`, `/uninstall`, `/events/emit` and `/query`; the package registers no handler for any of them.
- Install or uninstall through a handler. The package's `install` function always throws `NEW_RELIC_CREDENTIAL_BROKER_UNAVAILABLE`, `uninstall` does nothing, and no route or function calls either.

## 3. Requirements

| Need | Detail |
|---|---|
| Project | A project with the extension installed (version `1.1.0`). |
| New Relic keys | An ingest (license) key for the four ingest functions and a user key for `nerdgraph_query`. |
| New Relic account | The numeric account id, passed to `record_event`. |
| Runtime | Five sandbox functions on the `bun` runtime, runtime tier `wasm`, entry point `src/background.ts`. |
| Vault | No Vault secret. The extension declares none. |

## 4. Install and configure

The extension asks for one permission, `egress.authenticated_send` for the roles `new-relic-ingest` and `new-relic-nerdgraph`. It has no setting.

| Role | Issuer | Shape | Bound to | Hosts |
|---|---|---|---|---|
| `new-relic-ingest` | `new-relic` | `bearer` | An ingest (license) key | the eight ingest hosts in [section 6](#6-what-it-stores-and-where-it-sends-data) |
| `new-relic-nerdgraph` | `new-relic` | `bearer` | A user key | `api.newrelic.com`, `api.eu.newrelic.com` |

The platform sets the `api-key` header on each request. A host the operator did not bind is refused by the platform.

## 5. Troubleshooting

| You see | Cause | Fix |
|---|---|---|
| `NEW_RELIC_VALIDATION_ERROR` with `region must be "us" or "eu".` | `region` has another value. | Send `us` or `eu`, or leave it out. |
| `NEW_RELIC_VALIDATION_ERROR` with `accountId must be a numeric string` | The `accountId` is missing, is not a string, or has a character other than a digit after trimming. | Send a string of digits, such as `"<account-id>"`. A number value is refused. |
| `NEW_RELIC_INTERNAL_ERROR` with `recordEvent requires at least one event.` | `event` is an empty array. | Send at least one event. |
| `NEW_RELIC_INTERNAL_ERROR` with ``Each event must have an `eventType` string.`` | An event has no `eventType`, or it is not a non-empty string. | Set `eventType` on every event. |
| `NEW_RELIC_VALIDATION_ERROR` with `<name> must be a non-empty array.` | `metrics`, `logs` or `resourceSpans` is missing or empty. | Send at least one entry. |
| `NEW_RELIC_VALIDATION_ERROR` with `NerdGraph query is required.` | `query` is missing, not a string, or blank. | Send a query string. |
| `NEW_RELIC_CREDENTIAL_BROKER_UNAVAILABLE` | The platform's authenticated send did not complete. No New Relic response was received. | Check the binding of the role and its hosts. |
| `NEW_RELIC_INTERNAL_ERROR` with `New Relic Insights error <status>` | `record_event` got a status outside 200 to 299. | Read the status and the body in the message. |
| `NEW_RELIC_AUTH_FAILED` | New Relic answered 401 or 403 to one of the other four functions. | Check the key bound to the role. |
| `NEW_RELIC_NOT_FOUND` | New Relic answered 404 to one of the other four functions. | Check the region. |
| `NEW_RELIC_RATE_LIMITED` | New Relic answered 429 to one of the other four functions. | Wait, then call again. |
| `NEW_RELIC_API_ERROR` | New Relic answered with another error status, or NerdGraph returned errors or an unreadable answer. | Read the message. |
| An error code `NEW_RELIC_LICENSE_INVALID` or `NEW_RELIC_QUERY_TIMEOUT` is expected | The OpenAPI file lists both; the code never raises either. | Handle the codes in this table. |

## 6. What it stores and where it sends data

Tables: none. The package has no migrations. Retention: none. The extension holds no record and no cache. Audit events: none.

Each call makes one request to the platform's authenticated-send route for the role, with the method, the New Relic URL, a `Content-Type: application/json` header and a JSON body. The platform adds the key and sends it to New Relic.

| Function | `us` host | `eu` host | Request body |
|---|---|---|---|
| `record_event` | `insights-collector.newrelic.com` | `insights-collector.eu01.nr-data.net` | The events array, as the caller passed it (a single event is wrapped in an array). |
| `flush_metrics` | `metric-api.newrelic.com` | `metric-api.eu.newrelic.com` | One envelope with `common` (default `{}`) and `metrics`. |
| `flush_logs` | `log-api.newrelic.com` | `log-api.eu.newrelic.com` | One envelope with `common` (default `{}`) and `logs`. |
| `flush_traces` | `otlp.nr-data.net` | `otlp.eu01.nr-data.net` | The payload without `region`, otherwise unchanged. |
| `nerdgraph_query` | `api.newrelic.com` | `api.eu.newrelic.com` | `query` and `variables` (default `{}`). |

Event attributes, metric attributes, log messages and trace spans are passed through as the caller wrote them. The extension does not remove or mask any field.

## 7. Limits

The extension sets no rate limit, payload cap, batch size, timeout or quota of its own, and it does not check the length of an event type or the type of an attribute. New Relic's limits apply to each request.

## 8. Placeholders

| Placeholder | Meaning |
|---|---|
| `<account-id>` | The numeric New Relic account id, as a string of digits. |
| `<event-type>` | The name of a custom event type. |
| `<metric-name>` | The name of a metric. |
| `<service-name>` | A value for a common attribute that you choose. |
| `<log-message>` | The text of a log entry. |
| `<nerdgraph-query>` | A GraphQL query string. |
| `<name>` | The field named in an error message. |
| `<status>` | An HTTP status in an error message. |
| `<gateway-url>` | The base URL of your platform API: scheme and host. |
| `<org-slug>` | The slug of your organization. |
| `<project-slug>` | The slug of your project. |
| `$K9O_BASE_URL` | Base URL of your platform API (curl samples). |
| `$K9O_PROJECT` | The slug of your project (curl samples). |
| `$K9O_API_KEY` | Your project API key, read from the environment. |

## 9. Where to go next

- [Usage guide](usage-guide.md): build the payloads, handle the errors, remove the extension, follow the data.
- [API reference](api-reference.md): every function, table, setting, event and error.
