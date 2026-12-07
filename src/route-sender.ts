/**
 * The production AuthenticatedSender: asks the platform to send a request with the credential bound to a role.
 *
 *   POST {baseUrl}/@{project}/extensions/{slug}/credentials/{role}/send
 *   body  { method, url, headers?, body? }          url is absolute https on a host the binding pins
 *   reply { data: { status, headers, body, bodyEncoding } }
 *
 * The extension never holds the credential: the platform attaches the `api-key` header inside its own boundary. This code holds
 * only the frame's plugin token, which it sends to the platform's own route and nowhere else. The host is one of New Relic's own,
 * chosen from the request's service and the install's region (US or EU); a host the operator did not bind is refused by the
 * platform, not routed elsewhere. A request whose target names a host, a scheme or a dot segment is refused before any call.
 */
import { ExtensionError, NewRelicErrorCode } from "./error.ts";
import type { AuthenticatedSender, NewRelicService, SenderRequest, SenderResponse } from "./outbound.ts";

export type RouteSenderContext = {
  baseUrl: string;
  projectSlug: string;
  extensionSlug: string;
  pluginToken: string;
};

export type NewRelicRegion = "us" | "eu";

/** One host per service and region: the registry's `new-relic` vendor domains. */
export const NEW_RELIC_HOSTS: Readonly<Record<NewRelicRegion, Readonly<Record<NewRelicService, string>>>> = {
  us: {
    events: "insights-collector.newrelic.com",
    metrics: "metric-api.newrelic.com",
    logs: "log-api.newrelic.com",
    traces: "otlp.nr-data.net",
    graphql: "api.newrelic.com",
  },
  eu: {
    events: "insights-collector.eu01.nr-data.net",
    metrics: "metric-api.eu.newrelic.com",
    logs: "log-api.eu.newrelic.com",
    traces: "otlp.eu01.nr-data.net",
    graphql: "api.eu.newrelic.com",
  },
};

type Fetch = (url: string, init: { method: string; headers: Record<string, string>; body: string }) => Promise<{ ok: boolean; status: number; text(): Promise<string> }>;

function refuse(reason: string, details?: Record<string, unknown>): ExtensionError {
  return new ExtensionError(NewRelicErrorCode.CREDENTIAL_BROKER_UNAVAILABLE, `The platform's authenticated send did not complete (${reason}). No New Relic response was received.`, details);
}

/** The install's region from a function payload: "us" (the default) or "eu"; anything else is refused. */
export function regionOf(value: unknown): NewRelicRegion {
  if (value === undefined || value === null) return "us";
  if (value === "us" || value === "eu") return value;
  throw new ExtensionError(NewRelicErrorCode.VALIDATION_ERROR, 'region must be "us" or "eu".');
}

/** A path-relative target: starts with one `/`, no scheme or host, no dot segments, no backslash. */
function checkTarget(target: unknown): string {
  if (typeof target !== "string" || !/^\/(?!\/)/.test(target) || /[\\\u0000-\u001f]/.test(target) || /(^|\/)\.\.?(\/|\?|$)/.test(target.split("?")[0]! + "/")) {
    throw refuse("bad_target");
  }
  return target;
}

export function createRouteSender(ctx: RouteSenderContext, region: NewRelicRegion = "us", fetchImpl: Fetch = fetch as unknown as Fetch): AuthenticatedSender {
  const hosts = NEW_RELIC_HOSTS[region];
  if (hosts === undefined) throw new TypeError('createRouteSender: region must be "us" or "eu"');
  return {
    async send(role: string, request: SenderRequest): Promise<SenderResponse> {
      const host = hosts[request.service];
      if (host === undefined) throw refuse("bad_service");
      const target = checkTarget(request.url);
      const payload: Record<string, unknown> = { method: request.method, url: `https://${host}${target}` };
      if (request.headers !== undefined) payload.headers = request.headers;
      if (request.body !== undefined) payload.body = request.body;

      const res = await fetchImpl(`${ctx.baseUrl}/@${encodeURIComponent(ctx.projectSlug)}/extensions/${encodeURIComponent(ctx.extensionSlug)}/credentials/${encodeURIComponent(role)}/send`, {
        method: "POST",
        headers: { authorization: `Bearer ${ctx.pluginToken}`, "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      const text = await res.text();
      let json: unknown = null;
      try {
        json = JSON.parse(text);
      } catch {
        /* not JSON */
      }
      if (!res.ok) {
        // The platform's code only; never its message, which could echo a request value.
        const j = json as { error?: { code?: unknown }; code?: unknown } | null;
        const code = typeof j?.error?.code === "string" ? j.error.code : typeof j?.code === "string" ? j.code : null;
        throw refuse(`platform ${res.status}`, { platformStatus: res.status, platformCode: code });
      }
      const data = (json as { data?: { status?: unknown; headers?: unknown; body?: unknown; bodyEncoding?: unknown } } | null)?.data;
      if (data === undefined || typeof data.status !== "number") throw refuse("unreadable_reply");
      const raw = typeof data.body === "string" ? data.body : "";
      return {
        status: data.status,
        headers: (typeof data.headers === "object" && data.headers !== null ? data.headers : {}) as Record<string, string>,
        body: data.bodyEncoding === "base64" ? Buffer.from(raw, "base64").toString("utf8") : raw,
      };
    },
  };
}
