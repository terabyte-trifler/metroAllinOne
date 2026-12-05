import { NextResponse } from "next/server";
import { apiError } from "@/lib/auth";
import { getLiveBuses, isLiveBusFeedDisabled } from "@/lib/buses";

export const runtime = "nodejs";

export async function GET() {
  if (isLiveBusFeedDisabled()) {
    return apiError(
      "Live bus feed is disabled via LIVE_BUS_FEED_URL=off",
      "live_unavailable",
      503
    );
  }

  const snap = await getLiveBuses();
  if (!snap) {
    return apiError(
      "Live PMPML bus feed is currently unavailable",
      "live_unavailable",
      503
    );
  }

  return NextResponse.json({
    fetchedAtMs: snap.fetchedAtMs,
    feedEpochSec: snap.feedEpochSec,
    count: snap.vehicles.length,
    vehicles: snap.vehicles,
  });
}
