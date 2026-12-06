import type { NextFunction, Request, Response } from "express";
import { prisma, type MiddlewareConfigFn } from "wasp/server";

// App-level abuse protection (S-03, S-04, T-06). It works even when requests bypass nginx, and it
// adds a per-account lockout that per-IP limits can't provide against distributed password guessing.

type Rule = { capacity: number; perMs: number };
const MINUTE = 60_000;

// Per client IP. capacity = burst size; refilled evenly over perMs.
const RULES: Record<string, Rule> = {
  "/auth/email/login": { capacity: 10, perMs: MINUTE },
  "/auth/email/signup": { capacity: 5, perMs: 10 * MINUTE },
  "/auth/email/request-password-reset": { capacity: 5, perMs: 10 * MINUTE },
  "/auth/email/reset-password": { capacity: 5, perMs: 10 * MINUTE },
  "/auth/email/verify-email": { capacity: 10, perMs: 10 * MINUTE },
  "/operations/create-booking": { capacity: 10, perMs: 10 * MINUTE },
  "/operations/change-own-password": { capacity: 5, perMs: 10 * MINUTE },
  // Reference + phone lookups (T-21): tight enough that guessing a 32-bit reference is hopeless.
  "/operations/lookup-booking": { capacity: 10, perMs: 10 * MINUTE },
  "/operations/cancel-booking-by-reference": { capacity: 5, perMs: 10 * MINUTE },
};

export const LOCKOUT = { maxFailures: 5, windowMs: 15 * MINUTE, lockMs: 15 * MINUTE };

const isPrivateAddress = (ip: string) =>
  ip === "::1" || /^127\./.test(ip) || /^10\./.test(ip) || /^192\.168\./.test(ip) || /^172\.(1[6-9]|2\d|3[01])\./.test(ip) || /^f[cd][0-9a-f]{2}:/i.test(ip) || /^fe80:/i.test(ip);

// The proxy's X-Real-IP is trusted only when the connection itself comes from a loopback or private
// address (nginx on the host, via Docker's bridge). A client connecting directly can't spoof it.
export function clientIp(req: Request) {
  const socketIp = String(req.socket?.remoteAddress ?? "").replace(/^::ffff:/, "");
  const forwarded = String(req.headers["x-real-ip"] ?? "").trim();
  return isPrivateAddress(socketIp) && forwarded ? forwarded : socketIp || "unknown";
}

const buckets = new Map<string, { tokens: number; updatedAt: number }>();

// Returns 0 when allowed, otherwise the seconds until the next request would be allowed.
export function takeToken(key: string, rule: Rule, now = Date.now()) {
  if (buckets.size > 50_000) {
    for (const [bucketKey, bucket] of buckets) if (now - bucket.updatedAt > rule.perMs * 2) buckets.delete(bucketKey);
  }
  const refillPerMs = rule.capacity / rule.perMs;
  const bucket = buckets.get(key) ?? { tokens: rule.capacity, updatedAt: now };
  bucket.tokens = Math.min(rule.capacity, bucket.tokens + (now - bucket.updatedAt) * refillPerMs);
  bucket.updatedAt = now;
  buckets.set(key, bucket);
  if (bucket.tokens >= 1) {
    bucket.tokens -= 1;
    return 0;
  }
  return Math.ceil((1 - bucket.tokens) / refillPerMs / 1000);
}

function tooMany(res: Response, retryAfterSeconds: number, message: string) {
  res.setHeader("Retry-After", String(Math.max(1, retryAfterSeconds)));
  res.status(429).json({ message });
}

const minutes = (seconds: number) => Math.max(1, Math.ceil(seconds / 60));

async function recordLoginResult(email: string, status: number, ip: string) {
  if (status === 200) {
    await prisma.loginThrottle.deleteMany({ where: { email } });
    return;
  }
  if (status !== 401) return; // 400 (bad input) and 403 (deactivated) are not password guesses.
  const now = new Date();
  const existing = await prisma.loginThrottle.findUnique({ where: { email } });
  const stale = !existing || now.getTime() - existing.lastFailureAt.getTime() > LOCKOUT.windowMs;
  const failures = stale ? 1 : existing.failures + 1;
  const locked = failures >= LOCKOUT.maxFailures;
  await prisma.loginThrottle.upsert({
    where: { email },
    create: { email, failures, lastFailureAt: now, lockedUntil: locked ? new Date(now.getTime() + LOCKOUT.lockMs) : null },
    update: { failures: locked ? 0 : failures, lastFailureAt: now, ...(locked ? { lockedUntil: new Date(now.getTime() + LOCKOUT.lockMs) } : {}) },
  });
  if (locked) {
    await prisma.auditLog.create({
      data: { actorEmail: email, action: "auth.lockout", entity: "Auth", entityId: email, summary: `${email} locked for ${LOCKOUT.lockMs / MINUTE} minutes after ${LOCKOUT.maxFailures} failed sign-ins`, details: { ip } },
    });
  }
}

export async function rateLimit(req: Request, res: Response, next: NextFunction) {
  try {
    const path = req.originalUrl.split("?")[0];
    const rule = req.method === "POST" ? RULES[path] : undefined;
    if (!rule) return next();

    const wait = takeToken(`${path}|${clientIp(req)}`, rule);
    if (wait) return tooMany(res, wait, `Too many attempts. Try again in ${minutes(wait)} minute${minutes(wait) === 1 ? "" : "s"}.`);

    if (path === "/auth/email/login") {
      const email = String(req.body?.email ?? "").trim().toLowerCase();
      if (email) {
        const throttle = await prisma.loginThrottle.findUnique({ where: { email } });
        const lockedFor = throttle?.lockedUntil ? Math.ceil((throttle.lockedUntil.getTime() - Date.now()) / 1000) : 0;
        if (lockedFor > 0) {
          return tooMany(res, lockedFor, `Too many failed sign-in attempts for this account. Try again in ${minutes(lockedFor)} minute${minutes(lockedFor) === 1 ? "" : "s"}, or ask the owner to reset your password.`);
        }
        res.on("finish", () => {
          recordLoginResult(email, res.statusCode, clientIp(req)).catch((error) => console.error("[rateLimit] could not record login result", error));
        });
      }
    }
    return next();
  } catch (error) {
    // Fail open: a throttling bug must not take sign-in down.
    console.error("[rateLimit]", error);
    return next();
  }
}

export const serverMiddlewareFn: MiddlewareConfigFn = (config) => {
  config.set("playbox.rateLimit", rateLimit);
  return config;
};
