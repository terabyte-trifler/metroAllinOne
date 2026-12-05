import { NextResponse } from "next/server";
import { isErrorResponse, requireOperator } from "@/lib/auth";
import { loadSampleData } from "@/lib/demo-data";

export const runtime = "nodejs";
export const maxDuration = 300;

export async function POST(req: Request) {
  const auth = await requireOperator(req);
  if (isErrorResponse(auth)) return auth;

  const summary = await loadSampleData();
  return NextResponse.json({
    ok: true,
    ...summary,
  });
}
