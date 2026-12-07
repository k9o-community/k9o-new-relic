import { describe, expect, test } from "bun:test";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { manifest } from "../manifest.ts";
import * as main from "../src/main.ts";
import { install, uninstall, RETIRED_MESSAGE } from "../src/main.ts";
import { NewRelicErrorCode } from "../src/error.ts";

describe("new-relic manifest", () => {
  test("slug is 'new-relic'", () => {
    expect(manifest.slug).toBe("new-relic");
  });

  test("attribution.trailblazer is omitted (platform-assigned)", () => {
    expect(manifest.attribution?.trailblazer).toBeUndefined();
  });

  test("declares no hooks and no webhookIngress", () => {
    expect(manifest.hooks).toBeUndefined();
    expect((manifest as Record<string, unknown>)["webhookIngress"]).toBeUndefined();
  });

  test("declares the credential roles and the grant, not a key or a header", () => {
    expect((manifest.requires ?? []).map((r) => r.role)).toEqual(["new-relic-ingest", "new-relic-nerdgraph"]);
    const text = readFileSync(join(import.meta.dir, "..", "manifest.ts"), "utf8");
    expect(text).not.toContain("PENDING platform support");
  });
});

describe("new-relic install (retired)", () => {
  test("refuses with NEW_RELIC_CREDENTIAL_BROKER_UNAVAILABLE whatever it is given", async () => {
    const inputs = [[], [{ config: { NEW_RELIC_LICENSE_KEY: "NRAK-test" } }], [{}, {}]];
    for (const args of inputs) {
      let e: unknown;
      try {
        await install(...args);
      } catch (x) {
        e = x;
      }
      expect((e as { code?: string }).code).toBe(NewRelicErrorCode.CREDENTIAL_BROKER_UNAVAILABLE);
      expect((e as Error).message).toBe(RETIRED_MESSAGE);
    }
  });

  test("uninstall is a harmless no-op", () => {
    expect(uninstall()).toBeUndefined();
  });

  test("main.ts re-exports the outbound seam", () => {
    for (const k of [
      "recordEvent",
      "flushMetrics",
      "flushLogs",
      "flushTraces",
      "nerdGraphQuery",
      "refusingSender",
      "NEW_RELIC_INGEST_ROLE",
      "NEW_RELIC_NERDGRAPH_ROLE",
    ]) {
      expect((main as Record<string, unknown>)[k]).toBeDefined();
    }
  });
});

describe("new-relic has no inbound alert receiver", () => {
  test("receiveAlert is not exported and the manifest subscribes to no webhook", () => {
    expect((main as Record<string, unknown>)["receiveAlert"]).toBeUndefined();
    expect((manifest as unknown as { permissions: { domain: string }[] }).permissions.some((p) => p.domain === "webhooks")).toBe(false);
  });
});

describe("no vendor-credential custody in src", () => {
  const srcDir = join(import.meta.dir, "..", "src");
  const files = readdirSync(srcDir).filter((f) => f.endsWith(".ts"));

  test("src has files to check", () => {
    expect(files).toContain("outbound.ts");
  });

  test("no src file mentions kibo, client_secret, refresh_token, Authorization or process.env", () => {
    const offenders: string[] = [];
    for (const f of files) {
      const text = readFileSync(join(srcDir, f), "utf8");
      // route-sender.ts sends the plugin token to the platform's own route as `authorization`; nothing else may name it.
      const needles = f === "route-sender.ts" ? [/kibo/i, /client_secret/i, /refresh_token/i, /process\.env/] : [/kibo/i, /client_secret/i, /refresh_token/i, /authorization/i, /process\.env/];
      for (const needle of needles) {
        if (needle.test(text)) offenders.push(`${f}: ${needle}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  test("outbound.ts does not import the extension client or call fetch", () => {
    const text = readFileSync(join(srcDir, "outbound.ts"), "utf8");
    expect(text).not.toContain("@k9o/extension-runtime");
    expect(/\bfetch\s*\(/.test(text)).toBe(false);
  });
});
