import { NextResponse } from "next/server";
import { z } from "zod";
import { normalizeIndianMobile } from "@/lib/mobile";
import {
  checkRateLimit,
  getClientIp,
  rateLimitResponse,
} from "@/lib/security";
import { getOtpProvider } from "@/lib/auth/otp-provider";
import { getOtpStore, issueOtp } from "@/lib/auth/otp-store";

const RequestOtpSchema = z.object({
  mobile: z.string(),
}).strict();

const RATE_WINDOW_MS = 15 * 60 * 1000;

export async function POST(req: Request) {
  const ip = getClientIp(req);
  const ipLimit = checkRateLimit(`auth:request-otp:ip:${ip}`, 10, RATE_WINDOW_MS);
  if (!ipLimit.allowed) return rateLimitResponse(ipLimit.retryAfterSec);

  try {
    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json({ error: "invalid_json" }, { status: 400 });
    }
    const parsed = RequestOtpSchema.parse(body);
    const normalized = normalizeIndianMobile(parsed.mobile);
    if (!normalized.ok) {
      return NextResponse.json(
        { error: "invalid_mobile", message: normalized.error },
        { status: 400 },
      );
    }

    const mobileLimit = checkRateLimit(
      `auth:request-otp:mobile:${normalized.mobile}`,
      3,
      RATE_WINDOW_MS,
    );
    if (!mobileLimit.allowed) return rateLimitResponse(mobileLimit.retryAfterSec);

    const provider = getOtpProvider();
    const otp = await issueOtp(normalized.mobile);
    let delivery: { delivered: boolean; devOtp?: string };
    try {
      delivery = await provider.sendOtp(normalized.mobile, otp);
    } catch (error) {
      await getOtpStore().delete(normalized.mobile);
      throw error;
    }
    if (!delivery.delivered) {
      await getOtpStore().delete(normalized.mobile);
      return NextResponse.json(
        { error: "otp_delivery_unavailable" },
        { status: 503 },
      );
    }

    return NextResponse.json({
      ok: true,
      mobile: normalized.mobile,
      expires_in_seconds: 300,
      ...(delivery.devOtp ? { dev_otp: delivery.devOtp } : {}),
    });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return NextResponse.json(
        { error: "validation_error", issues: error.issues },
        { status: 400 },
      );
    }
    console.error("[auth/request-otp]", error);
    return NextResponse.json({ error: "otp_request_failed" }, { status: 500 });
  }
}
