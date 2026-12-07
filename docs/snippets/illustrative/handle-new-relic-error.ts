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
