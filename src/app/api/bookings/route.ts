import { NextResponse } from "next/server";
import { z } from "zod";
import {
  getServerRepo,
  getServerRepoConfigError,
} from "@/lib/server-repo";
import {
  bookWorkerSlot,
  cancelBooking,
  getBookingById,
  rescheduleBooking,
} from "@/lib/booking-service";
import { normalizeIndianMobile } from "@/lib/mobile";
import { checkRateLimit, getClientIp, rateLimitResponse } from "@/lib/security";
import { getSessionMobileFromRequest } from "@/lib/auth/session";

const BookingBodySchema = z.object({
  hub_id: z.string().min(1),
  worker_id: z.string().min(1),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  slot_time: z.string().regex(/^\d{2}:\d{2}$/),
  customer_name: z.string().min(1),
  mobile: z.string().min(1),
  idempotency_key: z.string().min(1),
}).strict();

const BookingQuerySchema = z.object({
  booking_id: z.string().min(1),
  mobile: z.string().optional(),
});

const RescheduleBodySchema = z.object({
  booking_id: z.string().min(1),
  mobile: z.string().optional(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  slot_time: z.string().regex(/^\d{2}:\d{2}$/),
}).strict();

const CancelBodySchema = z.object({
  booking_id: z.string().min(1),
  mobile: z.string().optional(),
  reason: z.string().optional(),
}).strict();

function stripIdempotencyKey(booking: any) {
  const { idempotency_key: _ik, ...rest } = booking;
  return rest;
}

function invalidMobileResponse(message: string) {
  return NextResponse.json(
    { error: "invalid_mobile", message },
    { status: 400 },
  );
}

function resolveOwnerMobile(
  sessionMobile: string | null,
  rawMobile: string | undefined,
): { ok: true; mobile: string } | { ok: false; response: NextResponse } {
  if (sessionMobile) {
    if (rawMobile !== undefined) {
      const normalized = normalizeIndianMobile(rawMobile);
      if (!normalized.ok || normalized.mobile !== sessionMobile) {
        return {
          ok: false,
          response: NextResponse.json(
            { error: "forbidden", message: "Mobile does not match authenticated session" },
            { status: 403 },
          ),
        };
      }
    }
    return { ok: true, mobile: sessionMobile };
  }

  if (rawMobile === undefined) {
    return {
      ok: false,
      response: invalidMobileResponse("Mobile number is required."),
    };
  }
  const normalized = normalizeIndianMobile(rawMobile);
  if (!normalized.ok) {
    return { ok: false, response: invalidMobileResponse(normalized.error) };
  }
  return { ok: true, mobile: normalized.mobile };
}

export async function GET(req: Request) {
  try {
    const ip = getClientIp(req);
    const rl = checkRateLimit(ip, 20, 60 * 1000);
    if (!rl.allowed) return rateLimitResponse(rl.retryAfterSec);

    const { repo } = await getServerRepo();
    const sessionMobile = getSessionMobileFromRequest(req);
    const { searchParams } = new URL(req.url);
    const parsed = BookingQuerySchema.parse({
      booking_id: searchParams.get("booking_id"),
      mobile: searchParams.get("mobile") ?? undefined,
    });
    const owner = resolveOwnerMobile(sessionMobile, parsed.mobile);
    if (!owner.ok) return owner.response;

    const result = await getBookingById(repo, parsed.booking_id, owner.mobile);
    switch (result.status) {
      case "found":
        return NextResponse.json({ booking: stripIdempotencyKey(result.booking) }, { status: 200 });
      case "invalid_mobile":
        return invalidMobileResponse(result.reason);
      case "not_found":
        return NextResponse.json({ error: "not_found", message: "Booking not found" }, { status: 404 });
      case "forbidden":
        return NextResponse.json({ error: "forbidden", message: "Mobile does not match booking" }, { status: 403 });
      default:
        return NextResponse.json({ error: "not_found", message: "Booking not found" }, { status: 404 });
    }
  } catch (err) {
    if (err instanceof z.ZodError) {
      return NextResponse.json({ error: "validation_error", issues: err.issues }, { status: 400 });
    }
    return getServerRepoConfigError(err);
  }
}

export async function POST(req: Request) {
  try {
    const ip = getClientIp(req);
    const rl = checkRateLimit(ip, 15, 60 * 1000);
    if (!rl.allowed) return rateLimitResponse(rl.retryAfterSec);

    const { repo } = await getServerRepo();
    const body = await req.json();
    const parsed = BookingBodySchema.parse(body);
    const mobile = normalizeIndianMobile(parsed.mobile);
    if (!mobile.ok) return invalidMobileResponse(mobile.error);

    const result = await bookWorkerSlot(repo, { ...parsed, mobile: mobile.mobile });

    switch (result.status) {
      case "confirmed":
        return NextResponse.json(result, { status: 201 });
      case "idempotent_replay":
        return NextResponse.json(result, { status: 200 });
      case "slot_conflict":
        return NextResponse.json(result, { status: 409 });
      case "worker_not_found":
        return NextResponse.json(result, { status: 404 });
      case "invalid_slot":
      case "worker_unavailable":
        return NextResponse.json(result, { status: 400 });
      default:
        return NextResponse.json(result, { status: 400 });
    }
  } catch (err) {
    if (err instanceof z.ZodError) {
      return NextResponse.json(
        { error: "validation_error", issues: err.issues },
        { status: 400 },
      );
    }
    return getServerRepoConfigError(err);
  }
}

export async function PATCH(req: Request) {
  try {
    const ip = getClientIp(req);
    const rl = checkRateLimit(ip, 15, 60 * 1000);
    if (!rl.allowed) return rateLimitResponse(rl.retryAfterSec);

    const { repo } = await getServerRepo();
    const sessionMobile = getSessionMobileFromRequest(req);
    const body = await req.json();
    const parsed = RescheduleBodySchema.parse(body);
    const owner = resolveOwnerMobile(sessionMobile, parsed.mobile);
    if (!owner.ok) return owner.response;

    const result = await rescheduleBooking(repo, {
      booking_id: parsed.booking_id,
      mobile: owner.mobile,
      date: parsed.date,
      slot_time: parsed.slot_time,
    });

    switch (result.status) {
      case "rescheduled":
        return NextResponse.json({ booking: stripIdempotencyKey(result.booking) }, { status: 200 });
      case "slot_conflict":
        return NextResponse.json(result, { status: 409 });
      case "not_found":
        return NextResponse.json({ error: "not_found", message: "Booking not found" }, { status: 404 });
      case "forbidden":
        return NextResponse.json({ error: "forbidden", message: "Mobile does not match booking" }, { status: 403 });
      case "invalid_mobile":
        return invalidMobileResponse(result.reason);
      case "already_cancelled":
        return NextResponse.json({ error: "already_cancelled", message: "Booking is already cancelled" }, { status: 400 });
      case "invalid_slot":
        return NextResponse.json({ error: "invalid_slot", message: result.reason }, { status: 400 });
      default:
        return NextResponse.json({ error: "invalid_slot", message: "Invalid slot" }, { status: 400 });
    }
  } catch (err) {
    if (err instanceof z.ZodError) {
      return NextResponse.json({ error: "validation_error", issues: err.issues }, { status: 400 });
    }
    return getServerRepoConfigError(err);
  }
}

export async function DELETE(req: Request) {
  try {
    const ip = getClientIp(req);
    const rl = checkRateLimit(ip, 15, 60 * 1000);
    if (!rl.allowed) return rateLimitResponse(rl.retryAfterSec);

    const { repo } = await getServerRepo();
    const sessionMobile = getSessionMobileFromRequest(req);
    const body = await req.json();
    const parsed = CancelBodySchema.parse(body);
    const owner = resolveOwnerMobile(sessionMobile, parsed.mobile);
    if (!owner.ok) return owner.response;

    const result = await cancelBooking(repo, {
      booking_id: parsed.booking_id,
      mobile: owner.mobile,
      reason: parsed.reason,
    });

    switch (result.status) {
      case "cancelled":
        return NextResponse.json({ booking: stripIdempotencyKey(result.booking) }, { status: 200 });
      case "not_found":
        return NextResponse.json({ error: "not_found", message: "Booking not found" }, { status: 404 });
      case "forbidden":
        return NextResponse.json({ error: "forbidden", message: "Mobile does not match booking" }, { status: 403 });
      case "invalid_mobile":
        return invalidMobileResponse(result.reason);
      case "already_cancelled":
        return NextResponse.json({ error: "already_cancelled", message: "Booking is already cancelled" }, { status: 400 });
      default:
        return NextResponse.json({ error: "not_found", message: "Booking not found" }, { status: 404 });
    }
  } catch (err) {
    if (err instanceof z.ZodError) {
      return NextResponse.json({ error: "validation_error", issues: err.issues }, { status: 400 });
    }
    return getServerRepoConfigError(err);
  }
}
