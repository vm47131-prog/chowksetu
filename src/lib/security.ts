import { NextResponse } from "next/server";
import { timingSafeEqual } from "crypto";

function getAdminKey(): string | undefined {
  return process.env.CHOWKSETU_ADMIN_KEY;
}
function isProduction(): boolean {
  return process.env.NODE_ENV === "production";
}

export interface RateLimitResult {
  allowed: boolean;
  retryAfterSec: number;
}

interface WindowEntry {
  timestamps: number[];
}

const rateLimitStore = new Map<string, WindowEntry>();

export function getClientIp(request: Request): string {
  const xff = request.headers.get("x-forwarded-for");
  if (xff) return xff.split(",")[0].trim();
  return "unknown";
}

export function isAdminRequest(request: Request): boolean {
  const adminKey = getAdminKey();
  if (!adminKey) return false;
  const header =
    request.headers.get("x-admin-key") ??
    request.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  if (!header) return false;
  try {
    const keyBuf = Buffer.from(adminKey, "utf8");
    const headerBuf = Buffer.from(header, "utf8");
    if (keyBuf.length !== headerBuf.length) return false;
    return timingSafeEqual(keyBuf, headerBuf);
  } catch {
    return false;
  }
}

export function requireAdminKey(request: Request): NextResponse | null {
  const adminKey = getAdminKey();
  if (isProduction() && !adminKey) {
    return NextResponse.json(
      { error: "admin_not_configured", message: "CHOWKSETU_ADMIN_KEY is not set in production" },
      { status: 503 },
    );
  }
  if (!adminKey) {
    return null;
  }
  const header =
    request.headers.get("x-admin-key") ??
    request.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  if (!header) {
    return NextResponse.json({ error: "unauthorized", message: "Missing admin key" }, { status: 401 });
  }
  try {
    const keyBuf = Buffer.from(adminKey, "utf8");
    const headerBuf = Buffer.from(header, "utf8");
    if (keyBuf.length !== headerBuf.length) {
      return NextResponse.json({ error: "unauthorized", message: "Invalid admin key" }, { status: 401 });
    }
    if (!timingSafeEqual(keyBuf, headerBuf)) {
      return NextResponse.json({ error: "unauthorized", message: "Invalid admin key" }, { status: 401 });
    }
  } catch {
    return NextResponse.json({ error: "unauthorized", message: "Invalid admin key" }, { status: 401 });
  }
  return null;
}

export function checkRateLimit(
  key: string,
  limit: number,
  windowMs: number,
): RateLimitResult {
  const now = Date.now();
  let entry = rateLimitStore.get(key);
  if (!entry) {
    entry = { timestamps: [] };
    rateLimitStore.set(key, entry);
  }
  const cutoff = now - windowMs;
  entry.timestamps = entry.timestamps.filter((t) => t > cutoff);
  if (entry.timestamps.length >= limit) {
    const oldest = entry.timestamps[0];
    const retryAfterSec = Math.ceil((oldest + windowMs - now) / 1000);
    return { allowed: false, retryAfterSec: Math.max(1, retryAfterSec) };
  }
  entry.timestamps.push(now);
  return { allowed: true, retryAfterSec: 0 };
}

export function rateLimitResponse(retryAfterSec: number): NextResponse {
  return NextResponse.json(
    { error: "rate_limited", message: "Too many requests", retryAfterSec },
    { status: 429, headers: { "Retry-After": String(retryAfterSec) } },
  );
}
