/**
 * The packaged sandbox function for new-relic: one invoke server serving record_event, flush_metrics, flush_logs,
 * flush_traces and nerdgraph_query. `bun run build:function` bundles it to dist/function/background.js.
 *
 * The plugin token rides each frame, so each call builds its own route sender; the registry client is built from an inert boot
 * context and does no I/O. The key is bound to the `new-relic-ingest` and `new-relic-nerdgraph` roles by the platform, which sets
 * the `api-key` header inside its boundary; this code never holds it. `region` ("us" by default, or "eu") picks the New Relic
 * host for the call; a host the operator did not bind is refused by the platform.
 */
import { createExtensionClient, dispatchContextFromFrame, startInvokeServer } from "@k9o/extension-runtime";
import { handlers, splitRegion } from "./handlers.ts";
import { createRouteSender } from "./route-sender.ts";

const EXTENSION_SLUG = "new-relic";

const registry = createExtensionClient({
  context: { pluginToken: "boot-inert", baseUrl: "http://127.0.0.1:0", projectId: "boot", projectSlug: "boot" },
});

for (const name of Object.keys(handlers) as (keyof typeof handlers)[]) {
  registry.functions.handle(name, async (req) => {
    const { region, payload } = splitRegion(req.payload);
    const ctx = dispatchContextFromFrame(req.context).client;
    const { baseUrl, projectSlug, pluginToken } = ctx;
    if (baseUrl === undefined || projectSlug === undefined || pluginToken === undefined) {
      throw new Error("dispatch context incomplete: the frame carries no baseUrl, projectSlug or pluginToken");
    }
    const sender = createRouteSender({ baseUrl, projectSlug, extensionSlug: ctx.extensionSlug ?? EXTENSION_SLUG, pluginToken }, region);
    return handlers[name](payload, sender);
  });
}

startInvokeServer(registry.functions, { bff: registry.bff, hooks: registry.hooks });
