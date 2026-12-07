# New Relic API reference

Every function, route, table, setting, event and error of the New Relic extension. For orientation, see the [README](README.md).


## Contents

1. [Functions](#1-functions)
2. [Routes and webhooks](#2-routes-and-webhooks)
3. [Tables](#3-tables)
4. [Schedules](#4-schedules)
5. [Settings](#5-settings)
6. [Events the extension writes](#6-events-the-extension-writes)
7. [Errors](#7-errors)

## 1. Functions

The package serves five functions from one invoke server (`src/background.ts`, runtime `bun`, tier `sandbox`). The manifest declares all five. They have no schedule and no event subscription. Each one asks the platform to send its request with the key bound to a role.

Every function takes an optional `region` field, `us` (the default) or `eu`. It selects the New Relic host and is not sent to New Relic. Another value is refused with `NEW_RELIC_VALIDATION_ERROR` (`region must be "us" or "eu".`).

Each function has a sample in `snippets/illustrative/`: `<function_name>.ts` and `<function_name>.sh`.

### `record_event`

Checks one event or a batch of custom events and builds the New Relic event-ingest request.

| | |
|---|---|
| Called by | a caller of the extension's functions |
| Needs | `egress.authenticated_send` for the role `new-relic-ingest` |
| Idempotent | no |
| Limits | none set by the extension |

**Input**

| Field | Type | Required | Default | Notes |
|---|---|---|---|---|
| `accountId` | string | yes | | Digits only after trimming. Trimmed before use and URL-encoded in the path. Not stored. |
| `event` | object or array of object | yes | | One event or an array. An empty array is refused. |
| `event[].eventType` | string | yes | | Non-empty. The only field the extension checks. Other fields are attributes and are passed through. |

**Output** (when New Relic returns a 2xx response)

| Field | Type | Notes |
|---|---|---|
| `success` | boolean | The parsed response body when it is JSON. When the body is empty or is not JSON, the output is `{ "success": true }`. |
| `uuid` | string | Present when New Relic's body carries it. |

The request built: `POST /v1/accounts/<accountId>/events`, header `Content-Type: application/json`, body the events array.

**Errors**

| Code | Status | When | What to do |
|---|---|---|---|
| `NEW_RELIC_VALIDATION_ERROR` | not set by the package | `accountId` is missing, not a string, or not all digits. Message `accountId must be a numeric string (got: <value>).` | Send a string of digits. |
| `NEW_RELIC_INTERNAL_ERROR` | not set by the package | `event` is an empty array (`recordEvent requires at least one event.`), or an event has no non-empty string `eventType` (`Each event must have an eventType string.`). | Fix the events. |
| `NEW_RELIC_CREDENTIAL_BROKER_UNAVAILABLE` | not set by the package | The platform's authenticated send did not complete. No New Relic response was received. | Check the binding of the role and its hosts. |
| `NEW_RELIC_INTERNAL_ERROR` | not set by the package | New Relic returns a status outside 200 to 299. Message `New Relic Insights error <status>: <body>`; `details.status` holds the status. | Read the message. |

`record_event` does not map 401, 403, 404 or 429 to a specific code. They all return `NEW_RELIC_INTERNAL_ERROR`.

**Example**: `snippets/illustrative/record_event.ts`, `snippets/illustrative/record_event.sh`

### `flush_metrics`

Checks a batch of metrics and builds the Metric API request.

| | |
|---|---|
| Called by | a caller of the extension's functions |
| Needs | `egress.authenticated_send` for the role `new-relic-ingest` |
| Idempotent | no |
| Limits | none set by the extension |

**Input**

| Field | Type | Required | Default | Notes |
|---|---|---|---|---|
| `metrics` | array of object | yes | | Non-empty. An entry has `name` (string), `type` (`gauge`, `count` or `summary`), `value` (number, or an object with `count`, `sum`, `min`, `max`), and optionally `timestamp` (number), `interval.ms` (number) and `attributes` (object). The extension does not check an entry's fields. |
| `common` | object | no | `{}` | `attributes` and `timestamp` that apply to every metric. |

**Output**

| Field | Type | Notes |
|---|---|---|
| `accepted` | integer | The number of entries in `metrics` that were sent. It is the length of the array you passed, not a count from New Relic. |

The request built: `POST /metric/v1`, header `Content-Type: application/json`, body `[ { "common": <common or {}>, "metrics": <metrics> } ]`.

**Errors**

| Code | Status | When | What to do |
|---|---|---|---|
| `NEW_RELIC_VALIDATION_ERROR` | not set by the package | The payload is not an object (`payload must be an object.`), or `metrics` is missing or empty (`metrics must be a non-empty array.`). | Fix the payload. |
| `NEW_RELIC_CREDENTIAL_BROKER_UNAVAILABLE` | not set by the package | The platform's authenticated send did not complete. No New Relic response was received. | Check the binding of the role and its hosts. |
| `NEW_RELIC_AUTH_FAILED` | not set by the package | New Relic returns 401 or 403. Message `New Relic rejected the request (HTTP <status>).` | Check the key bound to the role. |
| `NEW_RELIC_NOT_FOUND` | not set by the package | New Relic returns 404. Message `New Relic endpoint not found for /metric/v1 (HTTP 404).` | Check the region. |
| `NEW_RELIC_RATE_LIMITED` | not set by the package | New Relic returns 429. | Wait, then retry. |
| `NEW_RELIC_API_ERROR` | not set by the package | New Relic returns any other status outside 200 to 299. Message `New Relic ingest failed (HTTP <status>): <detail>`, where `<detail>` is the `message` field of New Relic's JSON body, or `unknown`. | Read the message. |

**Example**: `snippets/illustrative/flush_metrics.ts`, `snippets/illustrative/flush_metrics.sh`

### `flush_logs`

Checks a batch of log entries and builds the Log API request.

| | |
|---|---|
| Called by | a caller of the extension's functions |
| Needs | `egress.authenticated_send` for the role `new-relic-ingest` |
| Idempotent | no |
| Limits | none set by the extension |

**Input**

| Field | Type | Required | Default | Notes |
|---|---|---|---|---|
| `logs` | array of object | yes | | Non-empty. An entry has `message` (string), and optionally `timestamp` (number), `level` (string) and `attributes` (object). The extension does not check an entry's fields. |
| `common` | object | no | `{}` | `attributes` that apply to every entry. |

**Output**

| Field | Type | Notes |
|---|---|---|
| `accepted` | integer | The number of entries in `logs`, as you passed them. |

The request built: `POST /log/v1`, header `Content-Type: application/json`, body `[ { "common": <common or {}>, "logs": <logs> } ]`.

**Errors**: the same set as `flush_metrics`, with `logs must be a non-empty array.` for the empty-input case and the path `/log/v1` in the 404 message.

**Example**: `snippets/illustrative/flush_logs.ts`, `snippets/illustrative/flush_logs.sh`

### `flush_traces`

Checks an OTLP JSON trace payload and builds the trace request.

| | |
|---|---|
| Called by | a caller of the extension's functions |
| Needs | `egress.authenticated_send` for the role `new-relic-ingest` |
| Idempotent | no |
| Limits | none set by the extension |

**Input**

| Field | Type | Required | Default | Notes |
|---|---|---|---|---|
| `resourceSpans` | array of object | yes | | Non-empty. The extension does not check an entry. Any other field of the payload except `region` is sent too. |

**Output**

| Field | Type | Notes |
|---|---|---|
| `accepted` | integer | The number of entries in `resourceSpans`, as you passed them. |

The request built: `POST /v1/traces`, header `Content-Type: application/json`, body the payload without `region`.

**Errors**: the same set as `flush_metrics`, with `resourceSpans must be a non-empty array.` for the empty-input case and the path `/v1/traces` in the 404 message.

**Example**: `snippets/illustrative/flush_traces.ts`, `snippets/illustrative/flush_traces.sh`

### `nerdgraph_query`

Checks one GraphQL query and builds the NerdGraph request.

| | |
|---|---|
| Called by | a caller of the extension's functions |
| Needs | `egress.authenticated_send` for the role `new-relic-nerdgraph` |
| Idempotent | no |
| Limits | none set by the extension |

**Input**

| Field | Type | Required | Default | Notes |
|---|---|---|---|---|
| `query` | string | yes | | Not blank after trimming. The query is sent as written. |
| `variables` | object | no | `{}` | Must be an object when present. `null` and an array are refused. |

**Output** (when New Relic returns a 2xx response with a JSON object body and no errors)

| Field | Type | Notes |
|---|---|---|
| `data` | any | The `data` field of the response. |

The request built: `POST /graphql`, header `Content-Type: application/json`, body `{ "query": <query>, "variables": <variables or {}> }`.

**Errors**

| Code | Status | When | What to do |
|---|---|---|---|
| `NEW_RELIC_VALIDATION_ERROR` | not set by the package | `query` is missing, not a string or blank (`NerdGraph query is required.`), or `variables` is present and is not an object (`variables must be an object.`). | Fix the input. |
| `NEW_RELIC_CREDENTIAL_BROKER_UNAVAILABLE` | not set by the package | The platform's authenticated send did not complete. No New Relic response was received. | Check the binding of the role and its hosts. |
| `NEW_RELIC_AUTH_FAILED`, `NEW_RELIC_NOT_FOUND`, `NEW_RELIC_RATE_LIMITED`, `NEW_RELIC_API_ERROR` | not set by the package | New Relic returns a status outside 200 to 299; the mapping is the one in `flush_metrics`, with the path `/graphql`. | As for `flush_metrics`. |
| `NEW_RELIC_API_ERROR` | not set by the package | A 2xx response body is not JSON (`NerdGraph returned a non-JSON response (HTTP <status>).`), is not an object (`NerdGraph returned an unexpected response (HTTP <status>).`), or has a non-empty `errors` array (`NerdGraph returned errors: <errors as JSON>`). | Read the message. An empty `errors` array is not an error. |

**Example**: `snippets/illustrative/nerdgraph_query.ts`, `snippets/illustrative/nerdgraph_query.sh`

## 2. Routes and webhooks

The manifest declares the runtime API spec `./openapi.yaml`. The spec lists four `POST` paths. The package registers no handler for any of them.

| Path | Operation id | Spec summary | Handler in the package |
|---|---|---|---|
| `/install` | `install` | Install or re-install | none. The exported `install` function always throws `NEW_RELIC_CREDENTIAL_BROKER_UNAVAILABLE`, and no route calls it. |
| `/uninstall` | `uninstall` | Uninstall | none. The exported `uninstall` function does nothing, and no route calls it. |
| `/events/emit` | `events_emit` | Emit a custom event | none. `record_event` is the function that sends events. |
| `/query` | `query_run` | Run an NRQL query | none. `nerdgraph_query` runs GraphQL, not NRQL. |

The response a request to one of these paths gets is the gateway's, and the extension does not state it.

The extension has no webhook. The manifest declares no webhook ingress and no `webhooks` permission.

## 3. Tables

None. The package has no migrations and creates no table.

## 4. Schedules

None.

## 5. Settings

None. The manifest declares no setting, and the code reads no install setting. The region is a field of each call (section 1).

## 6. Events the extension writes

None. The code writes no audit event.

## 7. Errors

Every error the code raises is an `ExtensionError` carrying a `code` and a message. The package sets no HTTP status for any of them. The status the gateway returns for a failed function call is not stated by the extension.

| Code | Raised by | Reasons | A retry can succeed |
|---|---|---|---|
| `NEW_RELIC_VALIDATION_ERROR` | all five functions | `region` not `us` or `eu`; `accountId` not a numeric string; `payload`, `variables` not an object; `metrics`, `logs`, `resourceSpans` not a non-empty array; blank `query` | no |
| `NEW_RELIC_INTERNAL_ERROR` | `record_event` | empty event array; an event without a string `eventType`; a status outside 200 to 299 from the sender | only for a New Relic status that is temporary |
| `NEW_RELIC_AUTH_FAILED` | the four telemetry and query functions | New Relic status 401 or 403 | after the key is corrected |
| `NEW_RELIC_NOT_FOUND` | the four telemetry and query functions | New Relic status 404 | no |
| `NEW_RELIC_RATE_LIMITED` | the four telemetry and query functions | New Relic status 429 | yes, after a wait |
| `NEW_RELIC_API_ERROR` | the four telemetry and query functions | any other status outside 200 to 299; NerdGraph body not JSON, not an object, or with a non-empty `errors` array | depends on the message |
| `NEW_RELIC_CREDENTIAL_BROKER_UNAVAILABLE` | all five functions, and `install` | the platform's authenticated send did not complete | after the binding is corrected |

The four telemetry and query functions are `flush_metrics`, `flush_logs`, `flush_traces` and `nerdgraph_query`.

The OpenAPI file's error envelope lists the codes `K9O_VALIDATION_ERROR`, `K9O_UNAUTHORIZED`, `K9O_FORBIDDEN`, `K9O_NOT_FOUND`, `K9O_RATE_LIMITED`, `K9O_BFF_INTERNAL_ERROR`, `K9O_WEBHOOK_SIGNATURE_INVALID`, `NEW_RELIC_LICENSE_INVALID`, `NEW_RELIC_QUERY_TIMEOUT` and `NEW_RELIC_RATE_LIMITED`. The `K9O_` codes belong to the gateway. The extension raises `NEW_RELIC_RATE_LIMITED` and never raises `NEW_RELIC_LICENSE_INVALID` or `NEW_RELIC_QUERY_TIMEOUT`.

Snippet: `snippets/illustrative/handle-new-relic-error.ts` chooses the next step from a code.
