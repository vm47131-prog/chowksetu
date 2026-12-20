import { NextResponse } from "next/server";
import {
  resetMemoryDemoRepo,
  getServerRepoConfigError,
} from "@/lib/server-repo";
import { requireAdminKey } from "@/lib/security";

export async function POST(req: Request) {
  try {
    const guard = requireAdminKey(req);
    if (guard) return guard;
    if (
      process.env.NODE_ENV === "production" &&
      process.env.CHOWKSETU_DEMO_ENABLED !== "true"
    ) {
      return NextResponse.json(
        { error: "demo_disabled", message: "Demo reset is disabled in production" },
        { status: 403 },
      );
    }
    const result = await resetMemoryDemoRepo();
    return NextResponse.json(result, { status: 200 });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unknown error";
    if (message === "Demo reset API is restricted to memory mode") {
      return NextResponse.json(
        { error: "reset_restricted", message },
        { status: 400 },
      );
    }
    return getServerRepoConfigError(err);
  }
}
