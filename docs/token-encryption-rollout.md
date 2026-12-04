# Token Encryption Key Rotation & Rollout Order (Phase 3.11)

## Rollout Order
1. **Backup accounts**: Export/snapshot `public.accounts` tokens before changing encryption or running backfill.
2. **Set key in Vercel**: Configure `TOKEN_ENCRYPTION_KEY` (64-char hex / 32-byte key) in Vercel environment variables across preview/production.
3. **Deploy**: Deploy `feat/phase3-credits-and-publishing` with encryption on write and dual-read (legacy plaintext + `enc:v1:` ciphertext).
4. **Backfill**: Run the manual backfill script/route against `public.accounts` so existing plaintext tokens are encrypted with `encryptTokenAes256Gcm`.
5. **Test**: Verify OAuth connect/callback state checks, token refresh, and publishing across connected accounts.

## Key Rotation Procedure
- Provision the new `TOKEN_ENCRYPTION_KEY` in a maintenance window, decrypt existing `enc:v1:` tokens with the previous key, re-encrypt with the new key, update `TOKEN_ENCRYPTION_KEY` in Vercel, and re-verify publisher decryption.