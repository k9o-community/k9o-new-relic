import { describe, expect, test } from "bun:test";
import {
  recordEvent,
  flushMetrics,
  flushLogs,
  flushTraces,
  nerdGraphQuery,
  refusingSender,
  NEW_RELIC_INGEST_ROLE,
  NEW_RELIC_NERDGRAPH_ROLE,
  type AuthenticatedSender,
  type SenderRequest,
  type SenderResponse,
} from "../src/outbound.ts";
import { ExtensionError } from "../src/error.ts";

type Call = { role: string; request: SenderRequest };

function fakeSender(
  res: Partial<SenderResponse> | ((r: SenderRequest) => Partial<SenderResponse>) = {},
): { sender: AuthenticatedSender; calls: Call[] } {
  const calls: Call[] = [];
  return {
    calls,
    sender: {
      async send(role, request) {
        calls.push({ role, request });
        const r = typeof res === "function" ? res(request) : res;
        return { status: 200, headers: {}, body: "", ...r };
      },
    },
  };
}

async function err(p: Promise<unknown>): Promise<ExtensionError> {
  try {
    await p;
  } catch (e) {
    expect(e).toBeInstanceOf(ExtensionError);
    return e as ExtensionError;
  }
  throw new Error("expected rejection");
}

const OK = { status: 200, body: JSON.stringify({ success: true, uuid: "evt-uuid-001" }) };

describe("recordEvent request shape", () => {
  test("POST /v1/accounts/{id}/events, no host, no credential header", async () => {
    const { sender, calls } = fakeSender(OK);
    const out = await recordEvent({ eventType: "WorkflowStep", durationMs: 42 }, "9876543", sender);
    expect(out).toEqual({ success: true, uuid: "evt-uuid-001" });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.role).toBe(NEW_RELIC_INGEST_ROLE);
    expect(calls[0]!.request.service).toBe("events");
    expect(NEW_RELIC_INGEST_ROLE).toBe("new-relic-ingest");
    const r = calls[0]!.request;
    expect(r.method).toBe("POST");
    expect(r.url).toBe("/v1/accounts/9876543/events");
    expect(r.url.includes("://")).toBe(false);
    expect(r.headers).toEqual({ "Content-Type": "application/json" });
    const names = Object.keys(r.headers!).map((h) => h.toLowerCase());
    expect(names).not.toContain("authorization");
    expect(names.some((n) => n.includes("api-key"))).toBe(false);
    expect(names.some((n) => n.includes("signature"))).toBe(false);
    expect(JSON.parse(r.body!)).toEqual([{ eventType: "WorkflowStep", durationMs: 42 }]);
  });

  test("array of events is sent as one batch; account id is trimmed", async () => {
    const { sender, calls } = fakeSender(OK);
    const events = [{ eventType: "EventA" }, { eventType: "EventB", attr: 1 }];
    await recordEvent(events, " 123 ", sender);
    expect(calls[0]!.request.url).toBe("/v1/accounts/123/events");
    expect(JSON.parse(calls[0]!.request.body!)).toEqual(events);
  });
});

describe("recordEvent validation (no call made)", () => {
  test("rejects bad account ids with NEW_RELIC_VALIDATION_ERROR", async () => {
    const { sender, calls } = fakeSender(OK);
    for (const id of ["", "not-a-number", "12/../3", "1 2", undefined as unknown as string]) {
      const e = await err(recordEvent({ eventType: "E" }, id, sender));
      expect(e.code).toBe("NEW_RELIC_VALIDATION_ERROR");
      expect(e.message).toContain("must be a numeric string");
    }
    expect(calls).toHaveLength(0);
  });

  test("rejects empty batch and missing eventType", async () => {
    const { sender, calls } = fakeSender(OK);
    const e1 = await err(recordEvent([], "1", sender));
    expect(e1.code).toBe("NEW_RELIC_INTERNAL_ERROR");
    expect(e1.message).toContain("at least one event");
    const e2 = await err(recordEvent([{ eventType: "ok" }, {} as never], "1", sender));
    expect(e2.code).toBe("NEW_RELIC_INTERNAL_ERROR");
    expect(e2.message).toContain("eventType");
    expect(calls).toHaveLength(0);
  });
});

describe("recordEvent response and error mapping", () => {
  const run = (res: Partial<SenderResponse>) =>
    recordEvent({ eventType: "E" }, "1", fakeSender(res).sender);

  test("non-2xx -> NEW_RELIC_INTERNAL_ERROR keeping the legacy message shape", async () => {
    for (const status of [400, 401, 403, 429, 500]) {
      const e = await err(run({ status, body: "nope" }));
      expect(e.code).toBe("NEW_RELIC_INTERNAL_ERROR");
      expect(e.message).toBe(`New Relic Insights error ${status}: nope`);
    }
  });

  test("2xx with non-JSON or empty body -> { success: true }", async () => {
    expect(await run({ status: 200, body: "<html>" })).toEqual({ success: true });
    expect(await run({ status: 202, body: "" })).toEqual({ success: true });
  });
});

describe("refusingSender (production default)", () => {
  test("rejects with NEW_RELIC_CREDENTIAL_BROKER_UNAVAILABLE and makes no fetch", async () => {
    const realFetch = globalThis.fetch;
    let fetchCalls = 0;
    globalThis.fetch = (async () => {
      fetchCalls++;
      return new Response("{}");
    }) as unknown as typeof fetch;
    try {
      const direct = await err(refusingSender.send(NEW_RELIC_INGEST_ROLE, { method: "POST", service: "events", url: "/x" }));
      expect(direct.code).toBe("NEW_RELIC_CREDENTIAL_BROKER_UNAVAILABLE");
      expect(direct.message).toContain("authenticated sender");

      expect((await err(recordEvent({ eventType: "E" }, "1", refusingSender))).code).toBe(
        "NEW_RELIC_CREDENTIAL_BROKER_UNAVAILABLE",
      );
      // Default argument is the refusing sender too.
      expect((await err(recordEvent({ eventType: "E" }, "1"))).code).toBe(
        "NEW_RELIC_CREDENTIAL_BROKER_UNAVAILABLE",
      );
      expect(fetchCalls).toBe(0);
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});

// ---------------------------------------------------------------------------
// Telemetry operations
// ---------------------------------------------------------------------------

function assertIngestRequest(r: SenderRequest) {
  expect(r.method).toBe("POST");
  expect(r.url.startsWith("/")).toBe(true);
  expect(r.url.includes("://")).toBe(false);
  expect(r.url.includes("?")).toBe(false);
  expect(r.headers).toEqual({ "Content-Type": "application/json" });
  const names = Object.keys(r.headers!).map((h) => h.toLowerCase());
  expect(names).not.toContain("authorization");
  expect(names.some((n) => n.includes("api-key") || n.includes("token"))).toBe(false);
}

describe("telemetry roles", () => {
  test("the four ingest APIs share the ingest role; NerdGraph has its own", () => {
    expect([NEW_RELIC_INGEST_ROLE, NEW_RELIC_NERDGRAPH_ROLE]).toEqual(["new-relic-ingest", "new-relic-nerdgraph"]);
  });
});

describe("flushMetrics", () => {
  const metric = { name: "cpu", type: "gauge" as const, value: 0.5 };

  test("POST /metric/v1 under the metrics role with a one-element envelope", async () => {
    const { sender, calls } = fakeSender({ status: 202, body: "{}" });
    const out = await flushMetrics(
      { metrics: [metric, { ...metric, name: "mem" }], common: { attributes: { host: "h" } } },
      sender,
    );
    expect(out).toEqual({ accepted: 2 });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.role).toBe("new-relic-ingest");
    const r = calls[0]!.request;
    expect(r.url).toBe("/metric/v1");
    assertIngestRequest(r);
    expect(JSON.parse(r.body!)).toEqual([
      { common: { attributes: { host: "h" } }, metrics: [metric, { ...metric, name: "mem" }] },
    ]);
  });

  test("common defaults to {}", async () => {
    const { sender, calls } = fakeSender({ status: 200 });
    await flushMetrics({ metrics: [metric] }, sender);
    expect(JSON.parse(calls[0]!.request.body!)).toEqual([{ common: {}, metrics: [metric] }]);
  });

  test("rejects empty or missing metrics without a call", async () => {
    const { sender, calls } = fakeSender();
    for (const p of [{ metrics: [] }, {}, null, "x", { metrics: "nope" }]) {
      const e = await err(flushMetrics(p as never, sender));
      expect(e.code).toBe("NEW_RELIC_VALIDATION_ERROR");
    }
    expect(calls).toHaveLength(0);
  });
});

describe("flushLogs", () => {
  const entry = { message: "boom", level: "error", timestamp: 1 };

  test("POST /log/v1 under the logs role with a one-element envelope", async () => {
    const { sender, calls } = fakeSender({ status: 202, body: "" });
    const out = await flushLogs({ logs: [entry], common: { attributes: { svc: "a" } } }, sender);
    expect(out).toEqual({ accepted: 1 });
    expect(calls[0]!.role).toBe("new-relic-ingest");
    const r = calls[0]!.request;
    expect(r.url).toBe("/log/v1");
    assertIngestRequest(r);
    expect(JSON.parse(r.body!)).toEqual([{ common: { attributes: { svc: "a" } }, logs: [entry] }]);
  });

  test("common defaults to {}", async () => {
    const { sender, calls } = fakeSender({ status: 200 });
    expect(await flushLogs({ logs: [entry, entry] }, sender)).toEqual({ accepted: 2 });
    expect(JSON.parse(calls[0]!.request.body!)).toEqual([{ common: {}, logs: [entry, entry] }]);
  });

  test("rejects empty or missing logs without a call", async () => {
    const { sender, calls } = fakeSender();
    for (const p of [{ logs: [] }, {}, undefined, { logs: {} }]) {
      expect((await err(flushLogs(p as never, sender))).code).toBe("NEW_RELIC_VALIDATION_ERROR");
    }
    expect(calls).toHaveLength(0);
  });
});

describe("flushTraces", () => {
  test("POST /v1/traces under the traces role with the OTLP body unchanged", async () => {
    const { sender, calls } = fakeSender({ status: 200, body: "{}" });
    const payload = { resourceSpans: [{ resource: {}, scopeSpans: [] }, { resource: { a: 1 } }] };
    expect(await flushTraces(payload, sender)).toEqual({ accepted: 2 });
    expect(calls[0]!.role).toBe("new-relic-ingest");
    const r = calls[0]!.request;
    expect(r.url).toBe("/v1/traces");
    assertIngestRequest(r);
    expect(JSON.parse(r.body!)).toEqual(payload);
  });

  test("rejects empty or missing resourceSpans without a call", async () => {
    const { sender, calls } = fakeSender();
    for (const p of [{ resourceSpans: [] }, {}, null]) {
      expect((await err(flushTraces(p as never, sender))).code).toBe("NEW_RELIC_VALIDATION_ERROR");
    }
    expect(calls).toHaveLength(0);
  });
});

describe("nerdGraphQuery", () => {
  test("POST /graphql under the graphql role; returns data", async () => {
    const { sender, calls } = fakeSender({ status: 200, body: JSON.stringify({ data: { actor: { id: 1 } } }) });
    const out = await nerdGraphQuery("{ actor { id } }", { a: 1 }, sender);
    expect(out).toEqual({ data: { actor: { id: 1 } } });
    expect(calls[0]!.role).toBe("new-relic-nerdgraph");
    const r = calls[0]!.request;
    expect(r.url).toBe("/graphql");
    assertIngestRequest(r);
    expect(JSON.parse(r.body!)).toEqual({ query: "{ actor { id } }", variables: { a: 1 } });
  });

  test("variables default to {}", async () => {
    const { sender, calls } = fakeSender({ status: 200, body: JSON.stringify({ data: null }) });
    expect(await nerdGraphQuery("{ x }", undefined, sender)).toEqual({ data: null });
    expect(JSON.parse(calls[0]!.request.body!)).toEqual({ query: "{ x }", variables: {} });
  });

  test("a non-empty errors array is NEW_RELIC_API_ERROR; an empty one is not", async () => {
    const bad = fakeSender({ status: 200, body: JSON.stringify({ data: null, errors: [{ message: "nope" }] }) });
    const e = await err(nerdGraphQuery("{ x }", undefined, bad.sender));
    expect(e.code).toBe("NEW_RELIC_API_ERROR");
    expect(e.message).toContain("nope");
    const ok = fakeSender({ status: 200, body: JSON.stringify({ data: { y: 1 }, errors: [] }) });
    expect(await nerdGraphQuery("{ x }", undefined, ok.sender)).toEqual({ data: { y: 1 } });
  });

  test("2xx with non-JSON or non-object body is NEW_RELIC_API_ERROR", async () => {
    for (const body of ["<html>", ""]) {
      const e = await err(nerdGraphQuery("{ x }", undefined, fakeSender({ status: 200, body }).sender));
      expect(e.code).toBe("NEW_RELIC_API_ERROR");
      expect(e.message).toBe("NerdGraph returned a non-JSON response (HTTP 200).");
      expect(e.details).toEqual({ status: 200 });
    }
    const n = await err(nerdGraphQuery("{ x }", undefined, fakeSender({ status: 200, body: "null" }).sender));
    expect(n.code).toBe("NEW_RELIC_API_ERROR");
    expect(n.message).toBe("NerdGraph returned an unexpected response (HTTP 200).");
  });

  test("rejects empty query and non-object variables without a call", async () => {
    const { sender, calls } = fakeSender();
    for (const q of ["", "   ", undefined as unknown as string]) {
      expect((await err(nerdGraphQuery(q, undefined, sender))).code).toBe("NEW_RELIC_VALIDATION_ERROR");
    }
    expect((await err(nerdGraphQuery("{ x }", [] as never, sender))).code).toBe("NEW_RELIC_VALIDATION_ERROR");
    expect((await err(nerdGraphQuery("{ x }", "v" as never, sender))).code).toBe("NEW_RELIC_VALIDATION_ERROR");
    expect(calls).toHaveLength(0);
  });
});

describe("telemetry status mapping (all four operations)", () => {
  const ops: [string, (s: AuthenticatedSender) => Promise<unknown>][] = [
    ["metrics", (s) => flushMetrics({ metrics: [{ name: "n", type: "gauge", value: 1 }] }, s)],
    ["logs", (s) => flushLogs({ logs: [{ message: "m" }] }, s)],
    ["traces", (s) => flushTraces({ resourceSpans: [{}] }, s)],
    ["graphql", (s) => nerdGraphQuery("{ x }", undefined, s)],
  ];

  test("401 and 403 -> NEW_RELIC_AUTH_FAILED", async () => {
    for (const [, op] of ops) {
      for (const status of [401, 403]) {
        const e = await err(op(fakeSender({ status, body: "x" }).sender));
        expect(e.code).toBe("NEW_RELIC_AUTH_FAILED");
        expect(e.details).toEqual({ status });
      }
    }
  });

  test("404 -> NEW_RELIC_NOT_FOUND", async () => {
    for (const [, op] of ops) {
      expect((await err(op(fakeSender({ status: 404, body: "" }).sender))).code).toBe("NEW_RELIC_NOT_FOUND");
    }
  });

  test("429 -> NEW_RELIC_RATE_LIMITED", async () => {
    for (const [, op] of ops) {
      expect((await err(op(fakeSender({ status: 429, body: "" }).sender))).code).toBe("NEW_RELIC_RATE_LIMITED");
    }
  });

  test("other non-2xx -> NEW_RELIC_API_ERROR carrying the vendor message", async () => {
    for (const [, op] of ops) {
      for (const status of [400, 413, 500]) {
        const e = await err(op(fakeSender({ status, body: JSON.stringify({ message: "too big" }) }).sender));
        expect(e.code).toBe("NEW_RELIC_API_ERROR");
        expect(e.message).toBe(`New Relic ingest failed (HTTP ${status}): too big`);
        expect(e.details).toEqual({ status });
      }
      const e2 = await err(op(fakeSender({ status: 502, body: "<html>" }).sender));
      expect(e2.message).toBe("New Relic ingest failed (HTTP 502): unknown");
    }
  });

  test("boundaries: 199 and 300 fail; 200 and 299 succeed", async () => {
    for (const [, op] of ops.slice(0, 3)) {
      expect((await err(op(fakeSender({ status: 199 }).sender))).code).toBe("NEW_RELIC_API_ERROR");
      expect((await err(op(fakeSender({ status: 300 }).sender))).code).toBe("NEW_RELIC_API_ERROR");
      await op(fakeSender({ status: 200 }).sender);
      await op(fakeSender({ status: 299 }).sender);
    }
  });
});

describe("telemetry operations default to refusingSender", () => {
  test("each rejects with NEW_RELIC_CREDENTIAL_BROKER_UNAVAILABLE and makes no fetch", async () => {
    const realFetch = globalThis.fetch;
    let fetchCalls = 0;
    globalThis.fetch = (async () => {
      fetchCalls++;
      return new Response("{}");
    }) as unknown as typeof fetch;
    try {
      const all = [
        flushMetrics({ metrics: [{ name: "n", type: "gauge", value: 1 }] }),
        flushLogs({ logs: [{ message: "m" }] }),
        flushTraces({ resourceSpans: [{}] }),
        nerdGraphQuery("{ x }"),
      ];
      for (const p of all) {
        expect((await err(p)).code).toBe("NEW_RELIC_CREDENTIAL_BROKER_UNAVAILABLE");
      }
      expect(fetchCalls).toBe(0);
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});
