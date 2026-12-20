import { NextResponse } from "next/server";
import { getSessionMobileFromRequest } from "@/lib/auth/session";

export function GET(req: Request) {
  const mobile = getSessionMobileFromRequest(req);
  return NextResponse.json({
    authenticated: mobile !== null,
    mobile,
  });
}
