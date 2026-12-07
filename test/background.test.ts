import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { manifest } from "../manifest.ts";
import { handlers, splitRegion } from "../src/handlers.ts";
import { createRouteSender, NEW_RELIC_HOSTS } from "../src/route-sender.ts";
import { ExtensionError, NewRelicErrorCode } from "../src/error.ts";
import {
  NEW_RELIC_INGEST_ROLE,
  NEW_RELIC_NERDGRAPH_ROLE,
  refusingSender,
  type AuthenticatedSender,
  type SenderRequest,
} from "../src/outbound.ts";

const root = join(import.meta.dir, "..");
const background = readFileSync(join(root, "src", "background.ts"), "utf8");

function fake(body = "{}") {
  const calls: { role: string; request: SenderRequest }[] = [];
  const sender: AuthenticatedSender = {
    async send(role, request) {
      calls.push({ role, request });
      return { status: 200, headers: {}, body };
    },
  };
  return { sender, calls };
}

describe("new-relic sandbox functions", () => {
  const fns = (manifest.surfaces.background_logic as { functions: readonly { name: string; runtime: string; tier: string; entry_point: string; description: string }[] }).functions;

  test("manifest declares one bun sandbox function per outbound operation", () => {
    expect(fns.map((f) => f.name)).toEqual(["record_event", "flush_metrics", "flush_logs", "flush_traces", "nerdgraph_query"]);
    for (const f of fns) {
      expect(f.runtime).toBe("bun");
      expect(f.tier).toBe("sandbox");
      expect(f.entry_point).toBe("src/background.ts");
      expect(f.description.length).toBeGreaterThan(0);
    }
  });

  test("declared function names equal the handlers background.ts registers (one loop over every handler)", () => {
    expect(background).toContain("Object.keys(handlers)");
    expect(background).toContain("registry.functions.handle(name");
    expect(Object.keys(handlers).sort()).toEqual(fns.map((f) => f.name).sort());
  });

  test("background.ts builds a route sender per frame and never the refusing sender", () => {
    expect(background).toContain("createRouteSender");
    expect(background).not.toContain("refusingSender");
  });

  test("package.json has build:function", () => {
    const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
    expect(pkg.scripts["build:function"]).toContain("src/background.ts");
  });

  test("record_event dispatches to recordEvent", async () => {
    const { sender, calls } = fake(JSON.stringify({ success: true }));
    await handlers.record_event({ event: { eventType: "X" }, accountId: "123" }, sender);
    expect(calls[0]!.role).toBe(NEW_RELIC_INGEST_ROLE);
    expect(calls[0]!.request.url).toBe("/v1/accounts/123/events");
  });

  test("flush_metrics dispatches to flushMetrics", async () => {
    const { sender, calls } = fake();
    const out = await handlers.flush_metrics({ metrics: [{ name: "m", type: "gauge", value: 1 }] }, sender);
    expect(out).toEqual({ accepted: 1 });
    expect(calls[0]!.role).toBe(NEW_RELIC_INGEST_ROLE);
    expect(calls[0]!.request.url).toBe("/metric/v1");
  });

  test("flush_logs dispatches to flushLogs", async () => {
    const { sender, calls } = fake();
    const out = await handlers.flush_logs({ logs: [{ message: "hi" }] }, sender);
    expect(out).toEqual({ accepted: 1 });
    expect(calls[0]!.role).toBe(NEW_RELIC_INGEST_ROLE);
    expect(calls[0]!.request.url).toBe("/log/v1");
  });

  test("flush_traces dispatches to flushTraces", async () => {
    const { sender, calls } = fake();
    const out = await handlers.flush_traces({ resourceSpans: [{}] }, sender);
    expect(out).toEqual({ accepted: 1 });
    expect(calls[0]!.role).toBe(NEW_RELIC_INGEST_ROLE);
    expect(calls[0]!.request.url).toBe("/v1/traces");
  });

  test("nerdgraph_query dispatches to nerdGraphQuery", async () => {
    const { sender, calls } = fake(JSON.stringify({ data: { a: 1 } }));
    const out = await handlers.nerdgraph_query({ query: "{ actor { user { id } } }", variables: { v: 1 } }, sender);
    expect(out).toEqual({ data: { a: 1 } });
    expect(calls[0]!.role).toBe(NEW_RELIC_NERDGRAPH_ROLE);
    expect(JSON.parse(calls[0]!.request.body!)).toEqual({ query: "{ actor { user { id } } }", variables: { v: 1 } });
  });

  test("every function refuses with CREDENTIAL_BROKER_UNAVAILABLE under the refusing sender", async () => {
    const payloads: Record<string, unknown> = {
      record_event: { event: { eventType: "X" }, accountId: "1" },
      flush_metrics: { metrics: [{ name: "m", type: "gauge", value: 1 }] },
      flush_logs: { logs: [{ message: "hi" }] },
      flush_traces: { resourceSpans: [{}] },
      nerdgraph_query: { query: "{ a }" },
    };
    for (const [name, h] of Object.entries(handlers)) {
      let e: unknown;
      try {
        await h(payloads[name], refusingSender);
      } catch (x) {
        e = x;
      }
      expect(e).toBeInstanceOf(ExtensionError);
      expect((e as ExtensionError).code).toBe(NewRelicErrorCode.CREDENTIAL_BROKER_UNAVAILABLE);
    }
  });
});

describe("new-relic credential grants and placement", () => {
  const KEY = "NRAK-SECRET-VALUE";
  const REGISTRY_HOSTS = [
    "metric-api.newrelic.com", "metric-api.eu.newrelic.com", "log-api.newrelic.com", "log-api.eu.newrelic.com",
    "insights-collector.newrelic.com", "insights-collector.eu01.nr-data.net", "otlp.nr-data.net", "otlp.eu01.nr-data.net",
    "api.newrelic.com", "api.eu.newrelic.com",
  ];

  test("requires pins exactly two vendor roles on issuer new-relic, with no purpose", () => {
    expect(manifest.requires).toEqual([
      {
        role: "new-relic-ingest",
        issuer: "new-relic",
        shape: "bearer",
        destination_hosts: [
          "insights-collector.newrelic.com", "metric-api.newrelic.com", "log-api.newrelic.com", "otlp.nr-data.net",
          "insights-collector.eu01.nr-data.net", "metric-api.eu.newrelic.com", "log-api.eu.newrelic.com", "otlp.eu01.nr-data.net",
        ],
      },
      { role: "new-relic-nerdgraph", issuer: "new-relic", shape: "bearer", destination_hosts: ["api.newrelic.com", "api.eu.newrelic.com"] },
    ]);
    for (const r of manifest.requires ?? []) expect((r as Record<string, unknown>).purpose).toBeUndefined();
  });

  test("the declared hosts are exactly the registry's vendor domains", () => {
    const declared = (manifest.requires ?? []).flatMap((r) => r.destination_hosts ?? []);
    expect([...declared].sort()).toEqual([...REGISTRY_HOSTS].sort());
  });

  test("the egress grants are exactly one authenticated_send for the two roles, and nothing else egress", () => {
    expect(manifest.permissions.filter((p) => p.domain === "egress")).toEqual([
      { domain: "egress", action: "authenticated_send", qualifier: ["new-relic-ingest", "new-relic-nerdgraph"] },
    ]);
    expect(manifest.permissions).toHaveLength(1);
  });

  test("every function sends through the route: no request carries a key in the url, a header or a body, and the host is the region's", async () => {
    const posted: { url: string; headers: Record<string, string>; body: string }[] = [];
    const fetchImpl = async (url: string, init: { method: string; headers: Record<string, string>; body: string }) => {
      posted.push({ url, headers: init.headers, body: init.body });
      return { ok: true, status: 200, text: async () => JSON.stringify({ data: { status: 200, headers: {}, body: Buffer.from(JSON.stringify({ data: {} })).toString("base64"), bodyEncoding: "base64" } }) };
    };
    const payloads: Record<string, Record<string, unknown>> = {
      record_event: { event: { eventType: "X", n: 1 }, accountId: "123" },
      flush_metrics: { metrics: [{ name: "m", type: "gauge", value: 1 }] },
      flush_logs: { logs: [{ message: "hi" }] },
      flush_traces: { resourceSpans: [{ scopeSpans: [] }] },
      nerdgraph_query: { query: "{ actor { user { id } } }" },
    };
    for (const region of ["us", "eu"] as const) {
      posted.length = 0;
      for (const [name, h] of Object.entries(handlers)) {
        const { region: r, payload } = splitRegion({ ...payloads[name], region });
        const sender = createRouteSender({ baseUrl: "https://gw.example.test", projectSlug: "p", extensionSlug: "new-relic", pluginToken: "tok-plugin" }, r, fetchImpl);
        await h(payload, sender);
      }
      expect(posted).toHaveLength(5);
      const hosts = new Set(Object.values(NEW_RELIC_HOSTS[region]));
      for (const c of posted) {
        const sent = JSON.parse(c.body) as { method: string; url: string; headers?: Record<string, string>; body?: string; path?: string };
        const u = new URL(sent.url);
        expect(hosts.has(u.host)).toBe(true);
        expect(REGISTRY_HOSTS).toContain(u.host);
        expect(u.search).toBe("");
        expect(sent.path).toBeUndefined();
        const names = Object.keys(sent.headers ?? {}).map((n) => n.toLowerCase());
        expect(names.filter((n) => n !== "content-type")).toEqual([]);
        expect(JSON.stringify(sent).toLowerCase()).not.toContain("api-key");
        expect(JSON.stringify(sent)).not.toContain(KEY);
        // the only credential on the wire from this code is the plugin token, to the platform's own route
        expect(Object.keys(c.headers).sort()).toEqual(["authorization", "content-type"]);
        expect(c.url).toMatch(/^https:\/\/gw\.example\.test\/@p\/extensions\/new-relic\/credentials\/new-relic-(ingest|nerdgraph)\/send$/);
        // the region is routing, not content
        expect(sent.body ?? "").not.toContain('"region"');
      }
    }
  });

  test("nerdgraph goes under its own role and host, ingest calls under the ingest role", async () => {
    const roles: string[] = [];
    const fetchImpl = async (url: string) => {
      roles.push(/credentials\/([^/]+)\/send/.exec(url)![1]!);
      return { ok: true, status: 200, text: async () => JSON.stringify({ data: { status: 200, headers: {}, body: Buffer.from("{}").toString("base64"), bodyEncoding: "base64" } }) };
    };
    const s = createRouteSender({ baseUrl: "https://gw.example.test", projectSlug: "p", extensionSlug: "new-relic", pluginToken: "t" }, "us", fetchImpl);
    await handlers.nerdgraph_query({ query: "{ a }" }, s);
    await handlers.flush_logs({ logs: [{ message: "x" }] }, s);
    expect(roles).toEqual(["new-relic-nerdgraph", "new-relic-ingest"]);
  });

  test("region must be us or eu; a bad region is refused before any call", () => {
    expect(() => splitRegion({ region: "ap" })).toThrow();
    expect(splitRegion({}).region).toBe("us");
  });
});
