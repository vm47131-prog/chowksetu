import { NextResponse } from "next/server";
import { z } from "zod";
import { normalizeIndianMobile } from "@/lib/mobile";
import {
  checkRateLimit,
  getClientIp,
  rateLimitResponse,
} from "@/lib/security";
import { setSessionCookie } from "@/lib/auth/session";
import { verifyOtp } from "@/lib/auth/otp-store";

const VerifyOtpSchema = z.object({
  mobile: z.string(),
  otp: z.string().regex(/^\d{6}$/),
}).strict();

const RATE_WINDOW_MS = 15 * 60 * 1000;

export async function POST(req: Request) {
  const ip = getClientIp(req);
  const ipLimit = checkRateLimit(`auth:verify-otp:ip:${ip}`, 20, RATE_WINDOW_MS);
  if (!ipLimit.allowed) return rateLimitResponse(ipLimit.retryAfterSec);

  try {
    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json({ error: "invalid_json" }, { status: 400 });
    }
    const parsed = VerifyOtpSchema.parse(body);
    const normalized = normalizeIndianMobile(parsed.mobile);
    if (!normalized.ok) {
      return NextResponse.json(
        { error: "invalid_mobile", message: normalized.error },
        { status: 400 },
      );
    }

    const mobileLimit = checkRateLimit(
      `auth:verify-otp:mobile:${normalized.mobile}`,
      10,
      RATE_WINDOW_MS,
    );
    if (!mobileLimit.allowed) return rateLimitResponse(mobileLimit.retryAfterSec);

    if (!(await verifyOtp(normalized.mobile, parsed.otp))) {
      return NextResponse.json(
        { error: "invalid_or_expired_otp" },
        { status: 401 },
      );
    }

    const response = NextResponse.json({ ok: true, mobile: normalized.mobile });
    return setSessionCookie(response, normalized.mobile);
  } catch (error) {
    if (error instanceof z.ZodError) {
      return NextResponse.json(
        { error: "validation_error", issues: error.issues },
        { status: 400 },
      );
    }
    console.error("[auth/verify-otp]", error);
    return NextResponse.json({ error: "otp_verification_failed" }, { status: 500 });
  }
}
