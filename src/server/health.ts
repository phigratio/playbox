import { prisma } from "wasp/server";
import type { HealthCheck } from "wasp/server/api";

// GET /health for uptime monitors and the container healthcheck (F-20, T-17). Unlike "/", it proves the
// API can reach Postgres. No auth, no details beyond up/down.
export const healthCheck: HealthCheck = async (_req, res, _context) => {
  const started = Date.now();
  try {
    await prisma.$queryRaw`SELECT 1`;
    res.set("Cache-Control", "no-store").json({ status: "ok", db: "ok", ms: Date.now() - started });
  } catch {
    res.set("Cache-Control", "no-store").status(503).json({ status: "error", db: "unreachable" });
  }
};
