// Regras puras da área +18 (testáveis): PIN, bloqueio e sessão.
export const ADULT_IDLE_MINUTES = 5;
export const ADULT_MAX_ATTEMPTS = 5;
export const ADULT_LOCK_MINUTES = 15;
export const validPin = (p: unknown) => /^\d{4}$/.test(String(p ?? ""));
export const pinLocked = (lockedUntil: string | null, now = new Date()) =>
  !!lockedUntil && new Date(lockedUntil) > now;
export function nextFailure(attempts: number, now = new Date()) {
  const failed = attempts + 1;
  return { failed_attempts: failed,
    locked_until: failed >= ADULT_MAX_ATTEMPTS
      ? new Date(now.getTime() + ADULT_LOCK_MINUTES * 60000).toISOString() : null };
}
export const sessionExpired = (expiresAt: string, now = new Date()) =>
  new Date(expiresAt) <= now;
export const sessionExpiry = (now = new Date()) =>
  new Date(now.getTime() + ADULT_IDLE_MINUTES * 60000).toISOString();
