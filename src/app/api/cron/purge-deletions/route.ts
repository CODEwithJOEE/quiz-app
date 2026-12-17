import { NextResponse } from "next/server";
import { purgeExpiredAccounts } from "@/lib/purge";

// Called daily by the scheduler in vercel.json.
// Vercel sends "Authorization: Bearer $CRON_SECRET" when CRON_SECRET is set.
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    // Fail closed: never run an unauthenticated purge.
    return NextResponse.json({ error: "CRON_SECRET is not configured" }, { status: 503 });
  }
  if (req.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const result = await purgeExpiredAccounts();
  return NextResponse.json(result, { status: result.ok ? 200 : 500 });
}
