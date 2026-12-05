import { NextResponse } from "next/server";
import { apiError, isErrorResponse, requireOperator } from "@/lib/auth";
import { DEFAULT_STATION_ID } from "@/lib/config";
import { getAdminDb } from "@/lib/firebase-admin";
import { askStationWithGemini } from "@/lib/gemini";
import { istHms } from "@/lib/geo";
import type { DecisionLog } from "@/lib/types";

export const runtime = "nodejs";

export async function POST(req: Request) {
  const auth = await requireOperator(req);
  if (isErrorResponse(auth)) return auth;

  let body: { station_id?: unknown; question?: unknown } = {};
  try {
    body = await req.json();
  } catch {
    return apiError("Invalid JSON body", "bad_request", 400);
  }

  const stationId =
    typeof body.station_id === "string" && body.station_id.trim()
      ? body.station_id.trim()
      : DEFAULT_STATION_ID;
  const question =
    typeof body.question === "string" ? body.question.trim() : "";
  if (!question) {
    return apiError("question is required", "bad_request", 400);
  }

  const db = getAdminDb();
  const snap = await db
    .collection("decisions")
    .where("stationId", "==", stationId)
    .orderBy("createdAt", "desc")
    .limit(50)
    .get();

  const rows = snap.docs.map((doc) => {
    const d = doc.data() as DecisionLog;
    return {
      id: doc.id,
      poolId: d.poolId ?? null,
      kind: d.kind,
      riders: d.riderNames || [],
      reason: d.reason,
      numbers: d.numbers || {},
      timeIst: istHms(d.createdAt),
    };
  });

  const res = await askStationWithGemini({
    question,
    decisions: rows,
  });

  return NextResponse.json({
    answer: res.answer,
    cited_pool_ids: res.cited_pool_ids,
    rows,
  });
}
