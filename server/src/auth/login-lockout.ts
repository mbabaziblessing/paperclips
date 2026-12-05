import type { RequestHandler } from "express";

/**
 * Temporary per-account lockout for email/password sign-in.
 *
 * Better Auth rate-limits requests per IP, which stops a single client from
 * hammering the endpoint but does not stop a slow, distributed password guess
 * against one account. This adds the missing dimension: after a handful of
 * failed attempts for the same email address, further attempts are refused for
 * a short window.
 *
 * The state is process-local and deliberately small. A restart clears it, and a
 * multi-instance deployment would need a shared store — both are acceptable for
 * the single-instance Stage 1 target, and neither weakens the other controls.
 */

export const LOGIN_LOCKOUT_MAX_FAILURES = 5;
export const LOGIN_LOCKOUT_WINDOW_MS = 15 * 60_000;
export const LOGIN_LOCKOUT_DURATION_MS = 15 * 60_000;

interface AttemptRecord {
  failures: number;
  firstFailureAt: number;
  lockedUntil: number;
}

const attempts = new Map<string, AttemptRecord>();

function normalizeEmail(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const email = value.trim().toLowerCase();
  return email.length > 0 ? email : null;
}

function prune(now: number) {
  // Bound memory: an entry is useless once both its window and lock have
  // expired. Runs on every request; the map is tiny in practice.
  for (const [email, record] of attempts) {
    const windowExpired = now - record.firstFailureAt > LOGIN_LOCKOUT_WINDOW_MS;
    const lockExpired = record.lockedUntil !== 0 && record.lockedUntil <= now;
    if (windowExpired && lockExpired) attempts.delete(email);
  }
}

/**
 * Middleware mounted ahead of the Better Auth sign-in handler. It refuses a
 * locked account with `429` and observes the response to count failures.
 *
 * Only a `2xx` resets the counter: a validation error or a server fault is not
 * evidence that the password was wrong, so it does not extend a lockout.
 */
export function loginLockoutMiddleware(): RequestHandler {
  return (req, res, next) => {
    const now = Date.now();
    prune(now);
    const email = normalizeEmail((req.body as { email?: unknown } | undefined)?.email);
    if (!email) {
      next();
      return;
    }

    const record = attempts.get(email);
    if (record && record.lockedUntil > now) {
      const retryAfterSeconds = Math.max(1, Math.ceil((record.lockedUntil - now) / 1000));
      res.setHeader("Retry-After", String(retryAfterSeconds));
      res.status(429).json({
        code: "account_locked",
        message: "Too many failed sign-in attempts. Try again in a few minutes.",
        retryAfterSeconds,
      });
      return;
    }

    res.on("finish", () => {
      const status = res.statusCode;
      if (status >= 200 && status < 300) {
        attempts.delete(email);
        return;
      }
      if (status !== 401 && status !== 403) return;

      const current = attempts.get(email);
      const withinWindow =
        current && now - current.firstFailureAt <= LOGIN_LOCKOUT_WINDOW_MS ? current : null;
      const failures = (withinWindow?.failures ?? 0) + 1;
      attempts.set(email, {
        failures,
        firstFailureAt: withinWindow?.firstFailureAt ?? now,
        lockedUntil:
          failures >= LOGIN_LOCKOUT_MAX_FAILURES ? now + LOGIN_LOCKOUT_DURATION_MS : 0,
      });
    });

    next();
  };
}

/** Test-only: clear all lockout state between cases. */
export function resetLoginLockoutState() {
  attempts.clear();
}
