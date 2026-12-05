import { NextResponse } from "next/server";
import { jsonResponse } from "@/lib/http";
import { apiError } from "@/lib/auth";
import { isWithinServiceArea } from "@/lib/geo";
import { planJourney } from "@/lib/planner";

export const runtime = "nodejs";

function clampPlanAt(rawAt: unknown): number {
  const nowSec = Math.floor(Date.now() / 1000);
  const at = Number(rawAt);
  if (
    Number.isFinite(at) &&
    at >= nowSec - 3600 &&
    at <= nowSec + 7 * 86_400
  ) {
    return Math.round(at);
  }
  return nowSec;
}

export async function POST(req: Request) {
  let body: {
    from?: { lat?: unknown; lng?: unknown; name?: unknown };
    to?: { lat?: unknown; lng?: unknown; name?: unknown };
    at?: unknown;
  } = {};

  try {
    body = await req.json();
  } catch {
    return apiError("Invalid JSON body", "bad_request", 400);
  }

  const fromLat = Number(body.from?.lat);
  const fromLng = Number(body.from?.lng);
  const toLat = Number(body.to?.lat);
  const toLng = Number(body.to?.lng);

  if (
    !Number.isFinite(fromLat) ||
    !Number.isFinite(fromLng) ||
    !Number.isFinite(toLat) ||
    !Number.isFinite(toLng)
  ) {
    return apiError("from and to coordinates are required", "bad_request", 400);
  }

  if (!isWithinServiceArea({ lat: fromLat, lng: fromLng })) {
    return apiError(
      "Origin is more than 45 km from Pune centre (outside service area).",
      "out_of_area",
      422,
      { which: "from" }
    );
  }
  if (!isWithinServiceArea({ lat: toLat, lng: toLng })) {
    return apiError(
      "Destination is more than 45 km from Pune centre (outside service area).",
      "out_of_area",
      422,
      { which: "to" }
    );
  }

  const plan = await planJourney({
    from: {
      lat: fromLat,
      lng: fromLng,
      name: typeof body.from?.name === "string" ? body.from.name : "Origin",
    },
    to: {
      lat: toLat,
      lng: toLng,
      name: typeof body.to?.name === "string" ? body.to.name : "Destination",
    },
    atEpochSec: clampPlanAt(body.at),
  });

  return jsonResponse(req, plan);
}

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const rawFrom = searchParams.get("from") || "";
  const rawTo = searchParams.get("to") || "";
  const [fLat, fLng] = rawFrom.split(",").map(Number);
  const [tLat, tLng] = rawTo.split(",").map(Number);

  if (
    !Number.isFinite(fLat) ||
    !Number.isFinite(fLng) ||
    !Number.isFinite(tLat) ||
    !Number.isFinite(tLng)
  ) {
    return apiError(
      "Provide ?from=lat,lng&to=lat,lng",
      "bad_request",
      400
    );
  }

  if (!isWithinServiceArea({ lat: fLat, lng: fLng })) {
    return apiError(
      "Origin is outside the Pune service area",
      "out_of_area",
      422,
      { which: "from" }
    );
  }
  if (!isWithinServiceArea({ lat: tLat, lng: tLng })) {
    return apiError(
      "Destination is outside the Pune service area",
      "out_of_area",
      422,
      { which: "to" }
    );
  }

  const plan = await planJourney({
    from: { lat: fLat, lng: fLng, name: searchParams.get("from_name") || "Origin" },
    to: { lat: tLat, lng: tLng, name: searchParams.get("to_name") || "Destination" },
    atEpochSec: clampPlanAt(searchParams.get("at")),
  });

  return jsonResponse(req, plan);
}
