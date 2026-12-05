import { NextResponse } from "next/server";
import { apiError, isErrorResponse, requireOperator } from "@/lib/auth";
import { getAdminDb } from "@/lib/firebase-admin";
import { logSafetyAction, type SafetyIncident } from "@/lib/safety";

export const runtime = "nodejs";

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireOperator(req);
  if (isErrorResponse(auth)) return auth;

  const { id } = await context.params;
  let body: { action?: unknown } = {};
  try {
    body = await req.json();
  } catch {
    return apiError("Invalid JSON body", "bad_request", 400);
  }

  const action = body.action;
  if (action !== "acknowledge" && action !== "resolve") {
    return apiError("action must be 'acknowledge' or 'resolve'", "bad_request", 400);
  }

  const db = getAdminDb();
  const incRef = db.collection("safetyIncidents").doc(id);
  const snap = await incRef.get();
  if (!snap.exists) {
    return apiError("Incident not found", "not_found", 404);
  }

  const inc = { ...(snap.data() as SafetyIncident), id: snap.id };
  const now = Date.now();

  if (action === "acknowledge") {
    await incRef.update({
      status: "acknowledged",
      acknowledgedAt: inc.acknowledgedAt || now,
      acknowledgedBy: auth.uid,
    });
    await logSafetyAction({
      stationId: inc.stationId,
      kind: "acknowledged",
      text: `Acknowledged ${inc.number} (${inc.title})`,
      incidentId: inc.id,
      by: auth.uid,
      isSimulated: inc.isSimulated,
      at: now,
    });
  } else {
    await incRef.update({
      status: "resolved",
      acknowledgedAt: inc.acknowledgedAt || now,
      acknowledgedBy: inc.acknowledgedBy || auth.uid,
      resolvedAt: now,
    });
    await logSafetyAction({
      stationId: inc.stationId,
      kind: "resolved",
      text: `Resolved ${inc.number} (${inc.title})`,
      incidentId: inc.id,
      by: auth.uid,
      isSimulated: inc.isSimulated,
      at: now,
    });
  }

  return NextResponse.json({ ok: true, id, action });
}
