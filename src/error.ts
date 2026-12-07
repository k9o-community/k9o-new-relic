/**
 * ExtensionError — typed error envelope per broadcast-011 Rule 2 cement.
 *
 * Extension-emitted errors carry a typed `<SLUG_SCREAMING>_*` code via the
 * envelope shape declared in openapi.yaml K9oErrorEnvelope component.
 * Tests using `.rejects.toThrow("<message>")` continue to pass because
 * ExtensionError extends Error and preserves the original message.
 *
 *
 *  - Extension errors use `<SLUG_SCREAMING_CASE>_*` prefix in code field
 *  - Gateway-substrate errors use `K9O_*` prefix (extension correctly doesn't emit those)
 */

export class ExtensionError extends Error {
  constructor(
    public readonly code: string,
    message?: string,
    public readonly details?: Record<string, unknown>,
  ) {
    super(message ?? code);
    this.name = "ExtensionError";
  }
}

/**
 * NEW_RELIC_* codes emitted by src/ (outbound operations and the retired
 * install entry point). VALIDATION_ERROR and INTERNAL_ERROR keep the strings
 * used before the credential seam (recordEvent); CREDENTIAL_BROKER_UNAVAILABLE
 * and the AUTH_FAILED/NOT_FOUND/RATE_LIMITED/API_ERROR group (used by the
 * telemetry operations) are new.
 */
export const NewRelicErrorCode = {
  VALIDATION_ERROR: "NEW_RELIC_VALIDATION_ERROR",
  INTERNAL_ERROR: "NEW_RELIC_INTERNAL_ERROR",
  AUTH_FAILED: "NEW_RELIC_AUTH_FAILED",
  NOT_FOUND: "NEW_RELIC_NOT_FOUND",
  RATE_LIMITED: "NEW_RELIC_RATE_LIMITED",
  API_ERROR: "NEW_RELIC_API_ERROR",
  CREDENTIAL_BROKER_UNAVAILABLE: "NEW_RELIC_CREDENTIAL_BROKER_UNAVAILABLE",
} as const;
