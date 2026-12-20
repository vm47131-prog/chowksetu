import { describe, it, expect, beforeEach, afterEach } from "vitest";
import {
  requireAdminKey,
  isAdminRequest,
  checkRateLimit,
  rateLimitResponse,
} from "../src/lib/security";

const origAdminKey = process.env.CHOWKSETU_ADMIN_KEY;
const origNodeEnv = process.env.NODE_ENV;
const origBackend = process.env.CHOWKSETU_BACKEND;

function setAdminKey(value: string | undefined) {
  if (value === undefined) delete process.env.CHOWKSETU_ADMIN_KEY;
  else process.env.CHOWKSETU_ADMIN_KEY = value;
}
function setNodeEnv(value: string | undefined) {
  if (value === undefined) delete process.env.NODE_ENV;
  else process.env.NODE_ENV = value;
}

afterEach(() => {
  if (origAdminKey === undefined) delete process.env.CHOWKSETU_ADMIN_KEY;
  else process.env.CHOWKSETU_ADMIN_KEY = origAdminKey;
  if (origNodeEnv === undefined) delete process.env.NODE_ENV;
  else process.env.NODE_ENV = origNodeEnv;
  if (origBackend === undefined) delete process.env.CHOWKSETU_BACKEND;
  else process.env.CHOWKSETU_BACKEND = origBackend;
});

describe("security: requireAdminKey", () => {
  it("passes through in dev when no admin key is set", () => {
    setAdminKey(undefined);
    setNodeEnv("development");
    const req = new Request("http://localhost/api/x");
    expect(requireAdminKey(req)).toBeNull();
  });

  it("returns 503 in production when no admin key is set", () => {
    setAdminKey(undefined);
    setNodeEnv("production");
    const req = new Request("http://localhost/api/x");
    const res = requireAdminKey(req);
    expect(res).not.toBeNull();
    expect(res!.status).toBe(503);
  });

  it("returns 401 when key missing", () => {
    setAdminKey("test-key");
    setNodeEnv("development");
    const req = new Request("http://localhost/api/x");
    const res = requireAdminKey(req);
    expect(res!.status).toBe(401);
  });

  it("returns 401 on wrong key", () => {
    setAdminKey("test-key");
    const req = new Request("http://localhost/api/x", {
      headers: { "x-admin-key": "wrong" },
    });
    const res = requireAdminKey(req);
    expect(res!.status).toBe(401);
  });

  it("passes on valid header key", () => {
    setAdminKey("test-key");
    const req = new Request("http://localhost/api/x", {
      headers: { "x-admin-key": "test-key" },
    });
    expect(requireAdminKey(req)).toBeNull();
  });

  it("passes on valid bearer key", () => {
    setAdminKey("test-key");
    const req = new Request("http://localhost/api/x", {
      headers: { authorization: "Bearer test-key" },
    });
    expect(requireAdminKey(req)).toBeNull();
  });

  it("isAdminRequest reflects header match", () => {
    setAdminKey("test-key");
    expect(
      isAdminRequest(
        new Request("http://localhost/x", { headers: { "x-admin-key": "test-key" } }),
      ),
    ).toBe(true);
    expect(isAdminRequest(new Request("http://localhost/x"))).toBe(false);
    setAdminKey(undefined);
    expect(
      isAdminRequest(
        new Request("http://localhost/x", { headers: { "x-admin-key": "any" } }),
      ),
    ).toBe(false);
  });
});

describe("security: checkRateLimit", () => {
  it("allows under limit", () => {
    const r = checkRateLimit("k1", 2, 60_000);
    expect(r.allowed).toBe(true);
    expect(r.retryAfterSec).toBe(0);
  });

  it("blocks after hitting limit and returns retryAfterSec", () => {
    checkRateLimit("k2", 1, 60_000);
    const r = checkRateLimit("k2", 1, 60_000);
    expect(r.allowed).toBe(false);
    expect(r.retryAfterSec).toBeGreaterThan(0);
  });

  it("different keys are independent", () => {
    checkRateLimit("k3a", 1, 60_000);
    expect(checkRateLimit("k3a", 1, 60_000).allowed).toBe(false);
    expect(checkRateLimit("k3b", 1, 60_000).allowed).toBe(true);
  });
});

describe("security: rateLimitResponse", () => {
  it("returns 429 with Retry-After", () => {
    const res = rateLimitResponse(30);
    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBe("30");
  });
});

describe("security: GET /api/workers masks contact without admin", () => {
  it("omits contact for unauthenticated callers", async () => {
    setAdminKey(undefined);
    setNodeEnv("test");
    process.env.CHOWKSETU_BACKEND = "memory";

    const { GET } = await import("../src/app/api/workers/route");
    const res = await GET(new Request("http://localhost/api/workers"));
    const body = await res.json();
    expect(Array.isArray(body.workers)).toBe(true);
    if (body.workers.length > 0) {
      for (const w of body.workers) {
        expect(w.contact).toBeUndefined();
      }
    }
  });
});
