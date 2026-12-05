import { apiError, isErrorResponse, requireAuth } from "@/lib/auth";
import { speakWithGeminiTTS } from "@/lib/gemini";

export const runtime = "nodejs";

export async function POST(req: Request) {
  const auth = await requireAuth(req);
  if (isErrorResponse(auth)) return auth;

  let body: { text?: unknown; voice?: unknown; language?: unknown } = {};
  try {
    body = await req.json();
  } catch {
    return apiError("Invalid JSON body", "bad_request", 400);
  }

  const text = typeof body.text === "string" ? body.text.trim() : "";
  if (!text) {
    return apiError("text is required", "bad_request", 400);
  }
  if (text.length > 400) {
    return apiError("text must be 400 characters or fewer", "bad_request", 400);
  }

  const voice = typeof body.voice === "string" ? body.voice : "Kore";
  const language = typeof body.language === "string" ? body.language : undefined;

  const wavBuffer = await speakWithGeminiTTS({ text, voice, language });
  if (!wavBuffer) {
    return apiError(
      "Text-to-speech is currently unavailable; read the confirmation on screen.",
      "ai_fallback",
      502
    );
  }

  return new Response(new Uint8Array(wavBuffer), {
    status: 200,
    headers: {
      "Content-Type": "audio/wav",
      "Cache-Control": "no-store",
    },
  });
}
