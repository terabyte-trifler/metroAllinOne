import { NextResponse } from "next/server";
import { apiError, isErrorResponse, requireAuth } from "@/lib/auth";
import { getAdminAuth } from "@/lib/firebase-admin";

export const runtime = "nodejs";

export async function POST(req: Request) {
  const auth = await requireAuth(req);
  if (isErrorResponse(auth)) return auth;

  let body: { passcode?: unknown } = {};
  try {
    body = await req.json();
  } catch {
    return apiError("Invalid JSON body", "bad_request", 400);
  }

  // Demo mode: with no OPS_PASSCODE configured, every signed-in user may become
  // an operator. Set OPS_PASSCODE to require a passcode again.
  const provided = typeof body.passcode === "string" ? body.passcode.trim() : "";
  const expected = process.env.OPS_PASSCODE?.trim() || "";

  if (expected && provided !== expected) {
    return apiError("Invalid operator passcode", "forbidden", 403);
  }

  await getAdminAuth().setCustomUserClaims(auth.uid, { operator: true });

  return NextResponse.json({ ok: true, uid: auth.uid, operator: true });
}
