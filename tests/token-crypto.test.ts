import { describe, it, expect, beforeEach } from "vitest";
import {
  encryptTokenAes256Gcm,
  decryptTokenAes256Gcm,
  createOAuthStateToken,
  verifyOAuthStateToken,
  consumeOAuthNonceOnce,
} from "../lib/security/tokenCrypto";

describe("Step 3.11 tokenCrypto and OAuth state verification", () => {
  beforeEach(() => {
    process.env.TOKEN_ENCRYPTION_KEY = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
  });

  it("encrypts and decrypts round-trip, detects tampering, and reads legacy plaintext", () => {
    const cipher = encryptTokenAes256Gcm("secret-oauth-token");
    expect(cipher.startsWith("enc:v1:")).toBe(true);
    expect(decryptTokenAes256Gcm(cipher)).toBe("secret-oauth-token");

    const parts = cipher.split(".");
    const tampered = `${parts[0]}.${parts[1]}.tamperedPayload`;
    expect(() => decryptTokenAes256Gcm(tampered)).toThrow();

    expect(decryptTokenAes256Gcm("legacy-plaintext-token")).toBe("legacy-plaintext-token");
  });

  it("rejects expired, reused, and wrong-provider/user OAuth states", () => {
    const issuedAt = 1_700_000_000_000;
    const state = createOAuthStateToken({ userId: "user-1", provider: "instagram", issuedAtMs: issuedAt });

    const valid = verifyOAuthStateToken({
      state,
      expectedProvider: "instagram",
      maxAgeMs: 10 * 60 * 1000,
      nowMs: issuedAt + 60_000,
    });
    expect(valid.valid).toBe(true);
    expect(valid.userId).toBe("user-1");

    const expired = verifyOAuthStateToken({
      state,
      expectedProvider: "instagram",
      maxAgeMs: 10 * 60 * 1000,
      nowMs: issuedAt + 11 * 60 * 1000,
    });
    expect(expired.valid).toBe(false);
    expect(expired.reason).toBe("state_expired");

    const wrongProvider = verifyOAuthStateToken({
      state,
      expectedProvider: "facebook",
      maxAgeMs: 10 * 60 * 1000,
      nowMs: issuedAt + 1000,
    });
    expect(wrongProvider.valid).toBe(false);
    expect(wrongProvider.reason).toBe("provider_mismatch");

    const payloadPart = state.split(".")[0];
    const decoded = JSON.parse(Buffer.from(payloadPart, "base64url").toString("utf8")) as { nonce: string };
    expect(consumeOAuthNonceOnce(decoded.nonce, issuedAt + 1000)).toBe(true);
    expect(consumeOAuthNonceOnce(decoded.nonce, issuedAt + 2000)).toBe(false);
  });
});