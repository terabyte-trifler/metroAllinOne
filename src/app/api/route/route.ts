import { NextResponse } from "next/server";
import { apiError } from "@/lib/auth";
import { isWithinServiceArea } from "@/lib/geo";
import { roadRoute } from "@/lib/road-route";
import type { LatLng } from "@/lib/types";

export const runtime = "nodejs";

export async function POST(req: Request) {
  let body: { points?: unknown } = {};
  try {
    body = await req.json();
  } catch {
    return apiError("Invalid JSON body", "bad_request", 400);
  }

  if (!Array.isArray(body.points) || body.points.length < 2 || body.points.length > 6) {
    return apiError("points must be an array of 2 to 6 coordinates", "bad_request", 400);
  }

  const points: LatLng[] = [];
  for (const raw of body.points) {
    const lat = Number((raw as { lat?: unknown })?.lat);
    const lng = Number((raw as { lng?: unknown })?.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      return apiError("Invalid lat/lng in points", "bad_request", 400);
    }
    if (!isWithinServiceArea({ lat, lng })) {
      return apiError("Point is outside the Pune service area", "out_of_area", 422);
    }
    points.push({ lat, lng });
  }

  const route = roadRoute(points);
  return NextResponse.json(route);
}
