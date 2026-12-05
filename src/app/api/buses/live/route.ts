import { apiError } from "@/lib/auth";
import { getLiveBuses, isLiveBusFeedDisabled } from "@/lib/buses";
import { jsonResponse } from "@/lib/http";

export const runtime = "nodejs";

export async function GET(req: Request) {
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

  // The feed refreshes every ~15 s upstream; let browsers reuse a response for 10 s.
  const cache = { "Cache-Control": "public, max-age=10" };

  // ?view=map: compact rows [reg, routeShortName, towards, lat, lng] for the live map
  // (~95% smaller than full vehicles with ETA lists).
  if (new URL(req.url).searchParams.get("view") === "map") {
    return jsonResponse(
      req,
      {
        fetchedAtMs: snap.fetchedAtMs,
        feedEpochSec: snap.feedEpochSec,
        count: snap.vehicles.length,
        v: snap.vehicles.map((x) => [
          x.reg,
          x.routeShortName,
          x.towards,
          Math.round(x.lat * 1e5) / 1e5,
          Math.round(x.lng * 1e5) / 1e5,
        ]),
      },
      { headers: cache }
    );
  }

  return jsonResponse(
    req,
    {
      fetchedAtMs: snap.fetchedAtMs,
      feedEpochSec: snap.feedEpochSec,
      count: snap.vehicles.length,
      vehicles: snap.vehicles,
    },
    { headers: cache }
  );
}
