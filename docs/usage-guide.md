# New Relic usage guide

Tasks in the order you do them. For orientation, see the [README](README.md); for every field and error, see the [API reference](api-reference.md). Placeholders are listed in the README.

For: integrators and operators.

The tasks below build the payloads, read the errors, remove the extension and follow the data. Before the first call, install the extension and bind a key to each role you use ([README section 4](README.md#4-install-and-configure)).

## Contents

1. [Prepare the payload for a function](#1-prepare-the-payload-for-a-function)
2. [Read the error a function returns](#2-read-the-error-a-function-returns)
3. [Stop it and remove its data](#3-stop-it-and-remove-its-data)
4. [Follow the data end to end](#4-follow-the-data-end-to-end)

## 1. Prepare the payload for a function

**Goal**: Build the body each of the five functions accepts.

**Before you start**: The extension is installed in a project. You have the numeric New Relic account id for `<account-id>`. Each function also takes `region`: `us` (the default) or `eu`.

1. Fill the placeholders in the sample of the function you call: `snippets/illustrative/<function_name>.ts` or `.sh`. The one for `record_event` follows.

`snippets/illustrative/record_event.ts`

Illustrative: shows the shape of the call. Replace the placeholders for your project.

```ts
// Illustrative: shows the shape of the call. Replace the placeholders for your project.

import { createClient } from "@k9o/core";

const k9o = createClient({
  baseUrl: "<gateway-url>",
  apiKey: process.env.K9O_API_KEY,
  orgSlug: "<org-slug>",
  projectSlug: "<project-slug>",
});

const result = await k9o.extensions.get("new-relic").functions.recordEvent({
  accountId: "<account-id>",
  event: [{ eventType: "<event-type>", durationMs: 120, ok: true }],
});
console.log(result);
```

2. Keep `accountId` a string of digits. A number is refused.
3. Keep every array non-empty.

**Check**: Each body has the required fields in the [API reference](api-reference.md#1-functions) for its function.

**When it goes wrong**:

- `NEW_RELIC_VALIDATION_ERROR` with `accountId must be a numeric string`: the value is a number or has a non-digit character.
- `NEW_RELIC_INTERNAL_ERROR` with `Each event must have an eventType string.`: an event has no `eventType`.

**Next**: read the errors (task 2).

## 2. Read the error a function returns

**Goal**: Choose the next step from the error code.

**Before you start**: You have an error from a function call, with its `code` and message.

1. Pass the error to the snippet. It returns one of `stop`, `fix-input`, `check-key`, `wait-and-retry` or `read-message`.

`snippets/illustrative/handle-new-relic-error.ts`

Illustrative: shows the shape of the call. Replace the placeholders for your project.

```ts
// Choose the caller's next step from the error code a New Relic function returns.

type FunctionError = { code?: string; message: string };

export function nextStep(error: FunctionError): "stop" | "fix-input" | "check-key" | "wait-and-retry" | "read-message" {
  switch (error.code) {
    case "NEW_RELIC_CREDENTIAL_BROKER_UNAVAILABLE":
      // The platform's authenticated send did not complete and no New Relic response was received. Check the binding of the role and its hosts.
      return "stop";
    case "NEW_RELIC_VALIDATION_ERROR":
      return "fix-input";
    case "NEW_RELIC_AUTH_FAILED":
      return "check-key";
    case "NEW_RELIC_RATE_LIMITED":
      return "wait-and-retry";
    default:
      // NEW_RELIC_NOT_FOUND, NEW_RELIC_API_ERROR and NEW_RELIC_INTERNAL_ERROR: the message says which check failed or carries New Relic's own detail.
      return "read-message";
  }
}
```

**Check**: `NEW_RELIC_CREDENTIAL_BROKER_UNAVAILABLE` returns `stop`. No New Relic response was received; check the binding of the role and its hosts before you call again.

**When it goes wrong**:

- The code is missing: the error did not come from the extension. The extension's own codes all start with `NEW_RELIC_`.
- `NEW_RELIC_INTERNAL_ERROR` on `record_event` can mean a vendor status. Read the message: it starts `New Relic Insights error <status>`.

**Next**: remove the extension (task 3).

## 3. Stop it and remove its data

**Goal**: Remove the extension from a project.

**Before you start**: You are an operator of the project.

1. Uninstall the extension from the project.

**Check**: The extension is gone from the project's extension list. The extension creates no table and no schedule, and it holds no credential.

**When it goes wrong**: There is no data of the extension to delete. Data already sent stays in your New Relic account.

**Next**: follow the data (task 4).

## 4. Follow the data end to end

**Goal**: See what enters a function, what the extension builds and what leaves.

**Before you start**: Task 1 is done.

| Step | What happens |
|---|---|
| In | A caller passes a payload to one of the five functions. |
| Checked | `region` picks the New Relic host, and the function validates the fields listed in the [API reference](api-reference.md#1-functions). A failure returns a `NEW_RELIC_VALIDATION_ERROR` or `NEW_RELIC_INTERNAL_ERROR` before any request is sent. |
| Built | A request with `Content-Type: application/json` and a JSON body, under the role `new-relic-ingest` or `new-relic-nerdgraph`. |
| Out | The platform's authenticated-send route adds the key and sends the request to the New Relic host. |
| Stored | Nothing. No table, cache or audit event. |
