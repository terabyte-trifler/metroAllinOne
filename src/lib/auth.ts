import { NextResponse } from "next/server";
import type { DecodedIdToken } from "firebase-admin/auth";
import { getAdminAuth } from "./firebase-admin";

export type ApiErrorCode =
  | "bad_request"
  | "unauthorized"
  | "forbidden"
  | "not_found"
  | "conflict"
  | "no_coordinates"
  | "out_of_area"
  | "too_soon"
  | "location_invalid"
  | "ai_fallback"
  | "live_unavailable"
  | "storage_error";

export function apiError(
  error: string,
  code: ApiErrorCode,
  status: number,
  extra?: Record<string, unknown>
): NextResponse {
  return NextResponse.json({ error, code, ...(extra || {}) }, { status });
}

export interface AuthContext {
  uid: string;
  isOperator: boolean;
  token: DecodedIdToken;
}

export async function requireAuth(
  req: Request
): Promise<AuthContext | NextResponse> {
  const header = req.headers.get("authorization") || req.headers.get("Authorization");
  if (!header || !header.toLowerCase().startsWith("bearer ")) {
    return apiError("Missing Authorization Bearer token", "unauthorized", 401);
  }
  const idToken = header.slice(7).trim();
  if (!idToken) {
    return apiError("Empty Authorization Bearer token", "unauthorized", 401);
  }
  try {
    const decoded = await getAdminAuth().verifyIdToken(idToken);
    return {
      uid: decoded.uid,
      isOperator: decoded.operator === true,
      token: decoded,
    };
  } catch {
    return apiError("Invalid or expired Firebase ID token", "unauthorized", 401);
  }
}

export async function requireOperator(
  req: Request
): Promise<AuthContext | NextResponse> {
  const auth = await requireAuth(req);
  if (auth instanceof NextResponse) return auth;
  if (!auth.isOperator) {
    return apiError("Operator access required", "forbidden", 403);
  }
  return auth;
}

export function isErrorResponse(
  val: AuthContext | NextResponse
): val is NextResponse {
  return val instanceof NextResponse;
}
