import { NextResponse } from "next/server";
import { apiError } from "@/lib/auth";
import { searchPlaces } from "@/lib/places";

export const runtime = "nodejs";

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const q = (searchParams.get("q") || "").trim();

  if (q.length > 80) {
    return apiError("Query must be 80 characters or fewer", "bad_request", 400);
  }
  if (!q) {
    return NextResponse.json({ results: [], places: [] });
  }

  const hits = searchPlaces(q, 8);
  return NextResponse.json({ results: hits, places: hits });
}
