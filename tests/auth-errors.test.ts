import { describe, it, expect } from "vitest";
import { isReauthErrorMessage } from "../lib/scheduler/authErrors";

describe("isReauthErrorMessage", () => {
  it("detects real login problems", () => {
    for (const m of [
      "invalid_grant",
      "Token refresh failed",
      "No refresh_token available",
      "Please reconnect your account",
      "Error validating access token: Session has expired",
      "OAuthException",
      "The access token has expired",
      "Graph error code 190",
      "(#190) bad token",
      "HTTP 401 from LinkedIn",
      "Unauthorized",
      "token revoked",
    ]) expect(isReauthErrorMessage(m), m).toBe(true);
  });
  it("does not flag unrelated errors", () => {
    for (const m of [
      "This content does not have a public media URL.",
      "Content needs a public media URL for Facebook posts.",
      "Media container expired before publishing",
      "Request failed for object 1901234567",
      "Rate limit hit, retry in 401 seconds",
      "Publish failed",
      "",
    ]) expect(isReauthErrorMessage(m), m).toBe(false);
  });
});
