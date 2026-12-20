import { createHmac, timingSafeEqual } from "node:crypto";
import type { NextResponse } from "next/server";
import { normalizeIndianMobile } from "../mobile";

export const SESSION_COOKIE_NAME = "chowksetu_session";
export const SESSION_MAX_AGE_SECONDS = 60 * 60 * 24 * 30;

const DEVELOPMENT_SESSION_SECRET =
  "chowksetu-development-session-secret-do-not-use-in-production";

type SessionPayload = {
  mobile: string;
  exp: number;
};

function getSessionSecret(): string {
  const configuredSecret = process.env.CHOWKSETU_SESSION_SECRET?.trim();
  if (configuredSecret) return configuredSecret;

  if (process.env.NODE_ENV !== "production") return DEVELOPMENT_SESSION_SECRET;
  throw new Error("CHOWKSETU_SESSION_SECRET must be configured in production");
}

function sign(payload: string): Buffer {
  return createHmac("sha256", getSessionSecret()).update(payload).digest();
}

function safeEqual(left: Buffer, right: Buffer): boolean {
  return left.length === right.length && timingSafeEqual(left, right);
}

export function createSessionToken(mobile: string): string {
  const normalized = normalizeIndianMobile(mobile);
  if (!normalized.ok) throw new Error(normalized.error);

  const payload: SessionPayload = {
    mobile: normalized.mobile,
    exp: Math.floor(Date.now() / 1000) + SESSION_MAX_AGE_SECONDS,
  };
  const encodedPayload = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const signature = sign(encodedPayload).toString("base64url");
  return `${encodedPayload}.${signature}`;
}

export function verifySessionToken(token: string): string | null {
  if (typeof token !== "string") return null;
  const parts = token.split(".");
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;

  let actualSignature: Buffer;
  try {
    actualSignature = Buffer.from(parts[1], "base64url");
  } catch {
    return null;
  }
  if (!safeEqual(sign(parts[0]), actualSignature)) return null;

  try {
    const payload = JSON.parse(
      Buffer.from(parts[0], "base64url").toString("utf8"),
    ) as Partial<SessionPayload>;
    if (
      typeof payload.exp !== "number" ||
      !Number.isInteger(payload.exp) ||
      payload.exp <= Math.floor(Date.now() / 1000) ||
      typeof payload.mobile !== "string"
    ) {
      return null;
    }

    const normalized = normalizeIndianMobile(payload.mobile);
    if (!normalized.ok || normalized.mobile !== payload.mobile) return null;
    return normalized.mobile;
  } catch {
    return null;
  }
}

export function getSessionMobileFromRequest(req: Request): string | null {
  const cookieHeader = req.headers.get("cookie");
  if (!cookieHeader) return null;

  const cookie = cookieHeader.split(";").map((part) => part.trim()).find((part) =>
    part.startsWith(`${SESSION_COOKIE_NAME}=`),
  );
  if (!cookie) return null;

  return verifySessionToken(cookie.slice(SESSION_COOKIE_NAME.length + 1));
}

export function setSessionCookie(res: NextResponse, mobile: string): NextResponse {
  res.cookies.set(SESSION_COOKIE_NAME, createSessionToken(mobile), {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    secure: process.env.NODE_ENV === "production",
    maxAge: SESSION_MAX_AGE_SECONDS,
  });
  return res;
}

export function clearSessionCookie(res: NextResponse): NextResponse {
  res.cookies.set(SESSION_COOKIE_NAME, "", {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    secure: process.env.NODE_ENV === "production",
    maxAge: 0,
    expires: new Date(0),
  });
  return res;
}
