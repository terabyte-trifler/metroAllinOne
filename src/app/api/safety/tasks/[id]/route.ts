import { NextResponse } from "next/server";
import { apiError, isErrorResponse, requireOperator } from "@/lib/auth";
import { getAdminDb } from "@/lib/firebase-admin";
import { logSafetyAction, type SafetyTask } from "@/lib/safety";

export const runtime = "nodejs";

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireOperator(req);
  if (isErrorResponse(auth)) return auth;

  const { id } = await context.params;
  let body: { done?: unknown } = {};
  try {
    body = await req.json();
  } catch {
    return apiError("Invalid JSON body", "bad_request", 400);
  }

  const done = Boolean(body.done);
  const db = getAdminDb();
  const taskRef = db.collection("safetyTasks").doc(id);
  const snap = await taskRef.get();
  if (!snap.exists) {
    return apiError("Safety task not found", "not_found", 404);
  }

  const task = { ...(snap.data() as SafetyTask), id: snap.id };
  const now = Date.now();

  await taskRef.update({
    done,
    doneAt: done ? now : null,
  });

  if (done) {
    await logSafetyAction({
      stationId: task.stationId,
      kind: "task_done",
      text: `Completed task for ${task.incidentNumber}: ${task.title}`,
      incidentId: task.incidentId,
      by: auth.uid,
      isSimulated: task.isSimulated,
      at: now,
    });
  }

  return NextResponse.json({ ok: true, id, done });
}
