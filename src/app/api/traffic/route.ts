import { NextResponse } from "next/server";
import {
  citySpeedFromFeed,
  getActiveTrafficIncidents,
  getSpeedsFeed,
} from "@/lib/traffic";

export const runtime = "nodejs";

export async function GET() {
  const nowSec = Math.floor(Date.now() / 1000);
  const [speeds, incidents] = await Promise.all([
    getSpeedsFeed(),
    getActiveTrafficIncidents(nowSec),
  ]);

  const city = citySpeedFromFeed(speeds, nowSec);

  return NextResponse.json({
    at: nowSec,
    speed: city,
    incidents,
  });
}
