import { describe, expect, it } from "vitest";
import { resolveDelivery, safeInternalPath, sanitizeKinds } from "../lib/notifications/kinds";

describe("resolveDelivery", () => {
  it("uses the defaults when the user has no saved settings", () => {
    expect(resolveDelivery(null, "login_expired")).toEqual({ inApp: true, email: true });
  });
  it("respects the master switches", () => {
    expect(resolveDelivery({ email_enabled: false }, "plan_limit")).toEqual({ inApp: true, email: false });
    expect(resolveDelivery({ in_app_enabled: false }, "plan_limit")).toEqual({ inApp: false, email: true });
  });
  it("respects per-type choices", () => {
    const prefs = { kinds: { login_expired: { email: false } } };
    expect(resolveDelivery(prefs, "login_expired")).toEqual({ inApp: true, email: false });
    expect(resolveDelivery(prefs, "plan_limit")).toEqual({ inApp: true, email: true });
  });
  it("a per-type opt-in cannot override a master switch", () => {
    const prefs = { email_enabled: false, kinds: { login_expired: { email: true } } };
    expect(resolveDelivery(prefs, "login_expired").email).toBe(false);
  });
});

describe("sanitizeKinds", () => {
  it("keeps only known kinds and boolean flags", () => {
    const out = sanitizeKinds({
      login_expired: { email: false, inApp: "yes", extra: 1 },
      unknown_kind: { email: true },
      plan_limit: "nope",
    });
    expect(out).toEqual({ login_expired: { email: false } });
  });
  it("handles non-objects", () => {
    expect(sanitizeKinds(null)).toEqual({});
    expect(sanitizeKinds("x")).toEqual({});
  });
});

describe("safeInternalPath", () => {
  it("allows same-site paths only", () => {
    expect(safeInternalPath("/accounts")).toBe("/accounts");
    expect(safeInternalPath("https://evil.example")).toBeNull();
    expect(safeInternalPath("//evil.example")).toBeNull();
    expect(safeInternalPath(null)).toBeNull();
  });
});
