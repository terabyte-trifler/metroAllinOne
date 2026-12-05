import { NextResponse } from "next/server";
import { apiError, isErrorResponse, requireAuth } from "@/lib/auth";
import { recommendParkingWithGemini, type ParkingOptionForGemini } from "@/lib/gemini";
import type { Language, VehicleType } from "@/lib/types";

export const runtime = "nodejs";

/**
 * Gemini parking pick (FR-K9), fetched after /api/parking/search returned its
 * ranked results with defer_recommendation, so results render without waiting on Gemini.
 * Body: the `recommendation_input` object from the search response.
 */
export async function POST(req: Request) {
  const auth = await requireAuth(req);
  if (isErrorResponse(auth)) return auth;

  let body: Record<string, unknown> = {};
  try {
    body = await req.json();
  } catch {
    return apiError("Invalid JSON body", "bad_request", 400);
  }

  const str = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "");
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
  const rawOptions = Array.isArray(body.options) ? body.options.slice(0, 5) : [];
  const options: ParkingOptionForGemini[] = rawOptions
    .filter((o): o is Record<string, unknown> => !!o && typeof o === "object")
    .map((o) => ({
      id: str(o.id, 80),
      title: str(o.title, 120),
      walk_m: num(o.walk_m),
      rate_per_hr: num(o.rate_per_hr),
      likely_free: num(o.likely_free),
      total_slots: num(o.total_slots),
      status: str(o.status, 20),
      confidence: num(o.confidence),
      basis: str(o.basis, 200),
      covered: o.covered === true,
      gated: o.gated === true,
      official_lot: o.official_lot === true,
    }))
    .filter((o) => o.id);
  if (options.length === 0) return apiError("No options to choose from", "bad_request", 400);

  const language: Language =
    body.language === "Hindi" || body.language === "Marathi" ? body.language : "English";
  const vehicle: VehicleType = body.vehicle === "car" ? "car" : "two_wheeler";

  const recommendation = await recommendParkingWithGemini({
    request: str(body.request, 300) || undefined,
    stationName: str(body.stationName, 80) || "the metro station",
    vehicle,
    language,
    options,
  });
  return NextResponse.json({ recommendation });
}
