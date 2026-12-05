import { NextResponse } from "next/server";
import { apiError } from "@/lib/auth";
import { coordsFromText, isGoogleMapsLink } from "@/lib/maps-links";

export const runtime = "nodejs";

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const rawUrl = (searchParams.get("url") || "").trim();
  if (!rawUrl) {
    return apiError("url query parameter is required", "bad_request", 400);
  }

  // First try direct coordinate extraction from input text/URL
  const direct = coordsFromText(rawUrl);
  if (direct) {
    return NextResponse.json(direct);
  }

  if (!isGoogleMapsLink(rawUrl)) {
    return apiError(
      "Only https Google Maps links are supported.",
      "no_coordinates",
      422
    );
  }

  // Follow redirects manually, restricting every hop to allowed Google Maps hosts (§6.17)
  let currentUrl = rawUrl;
  for (let hop = 0; hop < 6; hop++) {
    if (!isGoogleMapsLink(currentUrl)) {
      break;
    }
    try {
      const res = await fetch(currentUrl, {
        method: "GET",
        redirect: "manual",
        headers: {
          "User-Agent": "LastMile.Pune/2.0 (Google Maps link resolver)",
        },
      });

      const locationHeader = res.headers.get("location");
      if (locationHeader) {
        const resolvedNext = new URL(locationHeader, currentUrl).toString();
        const foundInLoc = coordsFromText(resolvedNext);
        if (foundInLoc) {
          return NextResponse.json(foundInLoc);
        }
        currentUrl = resolvedNext;
        continue;
      }

      const bodySlice = (await res.text()).slice(0, 60_000);
      const foundInBody = coordsFromText(bodySlice);
      if (foundInBody) {
        return NextResponse.json(foundInBody);
      }
      break;
    } catch {
      break;
    }
  }

  return apiError(
    "Couldn't find a location in that link. Drop a pin directly on the map instead.",
    "no_coordinates",
    422
  );
}
