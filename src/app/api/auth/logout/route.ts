import { NextResponse } from "next/server";
import { clearSessionCookie } from "@/lib/auth/session";

export function POST() {
  return clearSessionCookie(NextResponse.json({ ok: true }));
}
