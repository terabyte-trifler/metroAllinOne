import { NextResponse } from "next/server";
import { getAdminDb } from "@/lib/firebase-admin";

export const runtime = "nodejs";

export async function GET() {
  const flash = process.env.GEMINI_MODEL || "gemini-flash-latest";
  const tts = process.env.GEMINI_TTS_MODEL || "gemini-3.8-flash-tts";
  const geminiKeyLoaded = Boolean(process.env.GEMINI_API_KEY?.trim());

  let firestoreReachable = false;
  let firestoreError: string | undefined;

  try {
    await Promise.race([
      getAdminDb().collection("meta").doc("seed").get(),
      new Promise((_, reject) =>
        setTimeout(() => reject(new Error("Firestore health check timed out (5s)")), 5000)
      ),
    ]);
    firestoreReachable = true;
  } catch (err) {
    firestoreReachable = false;
    firestoreError = err instanceof Error ? err.message : String(err);
  }

  return NextResponse.json({
    ok: firestoreReachable,
    models: { flash, tts },
    geminiKeyLoaded,
    firestoreReachable,
    ...(firestoreError ? { firestoreError } : {}),
  });
}
