/**
 * Decides whether a publish/refresh error means the account's login is no longer valid
 * (so the user must reconnect). Deliberately strict: a bare "401", "190" or the word
 * "expired" appearing somewhere in a message is NOT enough, because that would disconnect
 * healthy accounts on unrelated errors (e.g. "media container expired", ids containing 190).
 */
const REAUTH_PATTERNS: RegExp[] = [
  /invalid_grant/i,
  /token refresh failed/i,
  /no refresh_token/i,
  /\breconnect/i,
  /\brevoked\b/i,
  /\bunauthorized\b/i,
  /invalid oauth/i,
  /oauthexception/i,
  /error validating access token/i,
  /access token (has )?(expired|is invalid|was invalidated)/i,
  /session has expired/i,
  /\btoken (has )?expired\b/i,
  /\bexpired (access )?token\b/i,
  /\bcode["':= #]*190\b/i,
  /\(#?190\)/,
  /\b(http|status|error)[ :=]*401\b/i,
];

export function isReauthErrorMessage(message: string): boolean {
  const m = message || "";
  return REAUTH_PATTERNS.some((re) => re.test(m));
}
