import { GoogleGenAI, Type, type Part, type Schema } from "@google/genai";
import { CONFIG } from "./config";
import { getAdminDb } from "./firebase-admin";
import { isWithinServiceArea, istDateParts, istHm } from "./geo";
import type {
  DemandLevel,
  Language,
  Station,
  TripDirection,
  VehicleType,
} from "./types";

let genAiClient: GoogleGenAI | null = null;

function getGenAi(): GoogleGenAI | null {
  const key = process.env.GEMINI_API_KEY?.trim();
  if (!key) return null;
  if (!genAiClient) {
    genAiClient = new GoogleGenAI({ apiKey: key });
  }
  return genAiClient;
}

export function getTextModelChain(): string[] {
  const primary = process.env.GEMINI_MODEL?.trim() || "gemini-flash-latest";
  const fallbacks = (
    process.env.GEMINI_FALLBACK_MODELS ||
    "gemini-flash-lite-latest,gemini-3.5-flash-lite"
  )
    .split(",")
    .map((m) => m.trim())
    .filter(Boolean);

  const unique: string[] = [];
  for (const m of [primary, ...fallbacks]) {
    if (m && m !== "gemini-2.5-flash" && !unique.includes(m)) {
      unique.push(m);
    }
  }
  return unique;
}

export function getTtsModelChain(): string[] {
  const primary = process.env.GEMINI_TTS_MODEL?.trim() || "gemini-3.8-flash-tts";
  const fallbacks = (
    process.env.GEMINI_TTS_FALLBACK_MODELS || "gemini-2.5-flash-preview-tts"
  )
    .split(",")
    .map((m) => m.trim())
    .filter(Boolean);

  const unique: string[] = [];
  for (const m of [primary, ...fallbacks]) {
    if (m && !unique.includes(m)) {
      unique.push(m);
    }
  }
  return unique;
}

async function logAiCall(entry: {
  name: string;
  latencyMs: number;
  ok: boolean;
  error: string | null;
}): Promise<void> {
  try {
    const db = getAdminDb();
    await db.collection("aiCalls").add({
      ...entry,
      createdAt: Date.now(),
    });
  } catch {
    // Logging failures must never break a request (§7.1)
  }
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`${label} timed out after ${ms}ms`)),
      ms
    );
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

export function parseDataUrlImage(dataUrlOrBase64: string): {
  mimeType: string;
  data: string;
} {
  const trimmed = dataUrlOrBase64.trim();
  const match = /^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/s.exec(trimmed);
  if (match) {
    return { mimeType: match[1]!, data: match[2]! };
  }
  return { mimeType: "image/jpeg", data: trimmed };
}

async function runStructuredCall<T>(params: {
  name: string;
  parts: Part[];
  schema: Schema;
  models?: string[];
}): Promise<T | null> {
  const startedAt = Date.now();
  const ai = getGenAi();
  if (!ai) {
    void logAiCall({
      name: params.name,
      latencyMs: 0,
      ok: false,
      error: "GEMINI_API_KEY not configured",
    });
    return null;
  }

  const chain = params.models ?? getTextModelChain();
  const failures: string[] = [];

  for (const model of chain) {
    try {
      const response = await withTimeout(
        ai.models.generateContent({
          model,
          contents: [{ role: "user", parts: params.parts }],
          config: {
            responseMimeType: "application/json",
            responseSchema: params.schema,
          },
        }),
        CONFIG.GEMINI_TIMEOUT_MS,
        `${params.name}(${model})`
      );
      const rawText = response.text?.trim();
      if (!rawText) {
        throw new Error("Empty response text");
      }
      const parsed = JSON.parse(rawText) as T;
      void logAiCall({
        name: params.name,
        latencyMs: Date.now() - startedAt,
        ok: true,
        error: failures.length > 0 ? `Prior failures: ${failures.join("; ")}` : null,
      });
      return parsed;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      failures.push(`${model}: ${msg}`);
    }
  }

  void logAiCall({
    name: params.name,
    latencyMs: Date.now() - startedAt,
    ok: false,
    error: failures.join(" | "),
  });
  return null;
}

async function runTextCall(params: {
  name: string;
  parts: Part[];
  models?: string[];
}): Promise<string | null> {
  const startedAt = Date.now();
  const ai = getGenAi();
  if (!ai) {
    void logAiCall({
      name: params.name,
      latencyMs: 0,
      ok: false,
      error: "GEMINI_API_KEY not configured",
    });
    return null;
  }

  const chain = params.models ?? getTextModelChain();
  const failures: string[] = [];

  for (const model of chain) {
    try {
      const response = await withTimeout(
        ai.models.generateContent({
          model,
          contents: [{ role: "user", parts: params.parts }],
        }),
        CONFIG.GEMINI_TIMEOUT_MS,
        `${params.name}(${model})`
      );
      const rawText = response.text?.trim();
      if (!rawText) throw new Error("Empty response text");
      void logAiCall({
        name: params.name,
        latencyMs: Date.now() - startedAt,
        ok: true,
        error: failures.length > 0 ? `Prior failures: ${failures.join("; ")}` : null,
      });
      return rawText;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      failures.push(`${model}: ${msg}`);
    }
  }

  void logAiCall({
    name: params.name,
    latencyMs: Date.now() - startedAt,
    ok: false,
    error: failures.join(" | "),
  });
  return null;
}

export function normalizeLanguage(raw?: string | null): Language {
  if (!raw) return "English";
  const lower = raw.toLowerCase();
  if (lower.includes("marathi") || lower.includes("मराठी")) return "Marathi";
  if (lower.includes("hindi") || lower.includes("हिंदी")) return "Hindi";
  return "English";
}

export function parseReadyAtToEpochMs(
  readyAtRaw: string | undefined | null,
  onTrain: boolean,
  now = Date.now()
): number {
  const defaultMs = onTrain ? now + 6 * 60_000 : now;
  if (!readyAtRaw || typeof readyAtRaw !== "string") return defaultMs;
  const trimmed = readyAtRaw.trim();

  const hmMatch = /^(\d{1,2}):(\d{2})$/.exec(trimmed);
  if (hmMatch) {
    const h = Number(hmMatch[1]);
    const m = Number(hmMatch[2]);
    if (h >= 0 && h < 24 && m >= 0 && m < 60) {
      const parts = istDateParts(now);
      const istMidnightUtcMs =
        Date.UTC(parts.year, parts.month - 1, parts.day, 0, 0, 0) -
        5.5 * 3600_000;
      let candidate = istMidnightUtcMs + (h * 60 + m) * 60_000;
      if (candidate < now - 12 * 3600_000) {
        candidate += 24 * 3600_000;
      }
      return Math.max(now, candidate);
    }
  }

  const parsedIso = Date.parse(trimmed);
  if (Number.isFinite(parsedIso)) {
    return Math.max(now, parsedIso);
  }

  return defaultMs;
}

// ---------------------------------------------------------------------------
// #1 parseTripWithGemini
// ---------------------------------------------------------------------------

export interface ParsedTripOutput {
  destination_name: string;
  locality: string;
  lat: number;
  lng: number;
  direction: TripDirection;
  ready_at: string;
  readyAtMs: number;
  flex_minutes: number;
  luggage: "none" | "small" | "large";
  preferences: string[];
  language: Language;
  confirmation_text: string;
}

const PARSE_TRIP_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    destination_name: { type: Type.STRING },
    locality: { type: Type.STRING },
    lat: { type: Type.NUMBER },
    lng: { type: Type.NUMBER },
    direction: { type: Type.STRING, enum: ["from_station", "to_station"] },
    ready_at: { type: Type.STRING },
    flex_minutes: { type: Type.INTEGER },
    luggage: { type: Type.STRING, enum: ["none", "small", "large"] },
    preferences: { type: Type.ARRAY, items: { type: Type.STRING } },
    language: { type: Type.STRING, enum: ["Marathi", "Hindi", "English"] },
    confirmation_text: { type: Type.STRING },
  },
  required: [
    "destination_name",
    "locality",
    "lat",
    "lng",
    "direction",
    "ready_at",
    "flex_minutes",
    "luggage",
    "preferences",
    "language",
    "confirmation_text",
  ],
};

export async function parseTripWithGemini(params: {
  text?: string;
  audio?: { mimeType: string; data: string };
  station: Station;
  directionHint: TripDirection;
  onTrain?: boolean;
  womenOnly?: boolean;
  now?: number;
  modelsOverride?: string[];
}): Promise<ParsedTripOutput | null> {
  const now = params.now ?? Date.now();
  const onTrain = Boolean(params.onTrain);
  const womenOnly = Boolean(params.womenOnly);

  const promptParts: string[] = [
    `You help Pune Metro commuters. Extract the trip from this message, which may be Marathi, Hindi, English or mixed.`,
    `Station: ${params.station.name} (${params.station.lat}, ${params.station.lng}).`,
    `Now: ${istHm(now)} IST.`,
    `Direction hint: ${params.directionHint}.`,
  ];
  if (onTrain) {
    promptParts.push(
      `The rider indicated they are still on the train; estimate ready_at when they reach the station (e.g. +5 to +10 minutes from now).`
    );
  }
  if (womenOnly) {
    promptParts.push(`Include "women-only" in preferences.`);
  }
  promptParts.push(
    `Give approximate coordinates (lat, lng) for the destination in Pune. Put stated needs (large luggage, women-only, elderly, wheelchair) in preferences. Write confirmation_text in the rider's language.`
  );
  if (params.audio?.data) {
    promptParts.push(`Listen to the attached audio message.`);
  } else {
    promptParts.push(`Rider message: "${params.text || ""}"`);
  }

  const parts: Part[] = [{ text: promptParts.join(" ") }];
  if (params.audio?.data) {
    parts.push({
      inlineData: {
        mimeType: params.audio.mimeType || "audio/wav",
        data: params.audio.data,
      },
    });
  }

  const raw = await runStructuredCall<{
    destination_name: string;
    locality: string;
    lat: number;
    lng: number;
    direction: string;
    ready_at: string;
    flex_minutes: number;
    luggage: string;
    preferences: unknown;
    language: string;
    confirmation_text: string;
  }>({
    name: "parseTrip",
    parts,
    schema: PARSE_TRIP_SCHEMA,
    models: params.modelsOverride,
  });

  if (!raw || !raw.destination_name?.trim()) return null;

  const language = normalizeLanguage(raw.language);
  const direction: TripDirection =
    raw.direction === "to_station" || params.directionHint === "to_station"
      ? "to_station"
      : "from_station";

  const flexNum = Number.isFinite(raw.flex_minutes)
    ? Math.round(raw.flex_minutes)
    : 10;
  const flex_minutes = Math.max(3, Math.min(30, flexNum || 10));

  const prefs = Array.isArray(raw.preferences)
    ? raw.preferences.filter((p): p is string => typeof p === "string" && p.trim().length > 0)
    : [];
  if (womenOnly && !prefs.some((p) => p.toLowerCase().includes("women"))) {
    prefs.push("women-only");
  }

  const luggage: "none" | "small" | "large" =
    raw.luggage === "small" || raw.luggage === "large" ? raw.luggage : "none";

  const readyAtMs = onTrain
    ? Math.max(now + 6 * 60_000, parseReadyAtToEpochMs(raw.ready_at, true, now))
    : parseReadyAtToEpochMs(raw.ready_at, false, now);

  return {
    destination_name: raw.destination_name.trim(),
    locality: (raw.locality || "").trim(),
    lat: Number.isFinite(raw.lat) ? raw.lat : params.station.lat,
    lng: Number.isFinite(raw.lng) ? raw.lng : params.station.lng,
    direction,
    ready_at: istHm(readyAtMs),
    readyAtMs,
    flex_minutes,
    luggage,
    preferences: prefs,
    language,
    confirmation_text:
      raw.confirmation_text?.trim() ||
      `Got it — finding a pool for ${raw.destination_name.trim()}.`,
  };
}

// ---------------------------------------------------------------------------
// #2 locateWithMapsGemini (optional, off unless ENABLE_MAPS_GROUNDING=true)
// ---------------------------------------------------------------------------

export async function locateWithMapsGemini(params: {
  destination: string;
  station: Station;
}): Promise<{
  place_name: string;
  address: string;
  lat: number;
  lng: number;
} | null> {
  if (process.env.ENABLE_MAPS_GROUNDING !== "true") return null;
  const startedAt = Date.now();
  const ai = getGenAi();
  if (!ai) return null;

  const prompt = `Find the exact Pune location for "${params.destination}" near ${params.station.name} Metro Station. Return ONLY a JSON object with keys: place_name, address, lat, lng.`;
  const chain = getTextModelChain();
  const failures: string[] = [];

  for (const model of chain) {
    try {
      const response = await withTimeout(
        ai.models.generateContent({
          model,
          contents: prompt,
          config: {
            tools: [{ googleMaps: {} }],
            toolConfig: {
              retrievalConfig: {
                latLng: {
                  latitude: params.station.lat,
                  longitude: params.station.lng,
                },
              },
            },
          },
        }),
        CONFIG.GEMINI_TIMEOUT_MS,
        `locateWithMaps(${model})`
      );
      const text = response.text || "";
      const jsonMatch = /\{[\s\S]*\}/.exec(text);
      if (!jsonMatch) throw new Error("No JSON object in grounded output");
      const parsed = JSON.parse(jsonMatch[0]) as {
        place_name?: string;
        address?: string;
        lat?: number;
        lng?: number;
      };
      if (
        typeof parsed.lat === "number" &&
        typeof parsed.lng === "number" &&
        isWithinServiceArea({ lat: parsed.lat, lng: parsed.lng })
      ) {
        void logAiCall({
          name: "locateWithMaps",
          latencyMs: Date.now() - startedAt,
          ok: true,
          error: failures.length ? failures.join("; ") : null,
        });
        return {
          place_name: parsed.place_name || params.destination,
          address: parsed.address || "",
          lat: parsed.lat,
          lng: parsed.lng,
        };
      }
      throw new Error("Coordinates missing or out of Pune area");
    } catch (err) {
      failures.push(`${model}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  void logAiCall({
    name: "locateWithMaps",
    latencyMs: Date.now() - startedAt,
    ok: false,
    error: failures.join(" | "),
  });
  return null;
}

// ---------------------------------------------------------------------------
// #3 reviewPoolWithGemini
// ---------------------------------------------------------------------------

const REVIEW_POOL_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    approved: { type: Type.BOOLEAN },
    reason: { type: Type.STRING },
    rider_messages: { type: Type.ARRAY, items: { type: Type.STRING } },
  },
  required: ["approved", "reason", "rider_messages"],
};

export async function reviewPoolWithGemini(
  candidateMembers: Array<{
    name: string;
    destination: string;
    luggage: string;
    preferences: string[];
    detourRatio: number;
    savingPct: number;
  }>
): Promise<{ approved: boolean; reason: string; rider_messages: string[] }> {
  const prompt = `These riders passed the distance and fare checks for one shared auto. Check what each said they need. Reject only if a need cannot be met in this pool (e.g. three riders with large luggage, a women-only request with a male co-rider). Give a one-sentence reason.\n\nCandidate:\n${JSON.stringify(candidateMembers)}`;

  const res = await runStructuredCall<{
    approved: boolean;
    reason: string;
    rider_messages: string[];
  }>({
    name: "reviewPool",
    parts: [{ text: prompt }],
    schema: REVIEW_POOL_SCHEMA,
  });

  if (!res) {
    return {
      approved: true,
      reason:
        "Approved via deterministic fallback after passing all distance and fare checks.",
      rider_messages: [],
    };
  }
  return {
    approved: Boolean(res.approved),
    reason: res.reason?.trim() || "Reviewed by Gemini.",
    rider_messages: Array.isArray(res.rider_messages) ? res.rider_messages : [],
  };
}

// ---------------------------------------------------------------------------
// #4 verifyPlateWithGemini
// ---------------------------------------------------------------------------

export function normalizePlate(plate: string): string {
  return plate.replace(/[\s\-_.]/g, "").toUpperCase();
}

const VERIFY_PLATE_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    plate_read: { type: Type.STRING },
    matches: { type: Type.BOOLEAN },
    confidence: { type: Type.NUMBER },
    message: { type: Type.STRING },
  },
  required: ["plate_read", "matches", "confidence", "message"],
};

export async function verifyPlateWithGemini(params: {
  imageBase64: string;
  mimeType: string;
  expectedPlate: string;
}): Promise<{
  plate_read: string;
  matches: boolean;
  confidence: number;
  message: string;
} | null> {
  const prompt = `Read the number plate in this photo. Expected: ${params.expectedPlate}. Indian plates look like MH12AB1234. Compare ignoring spaces and dashes.`;
  const res = await runStructuredCall<{
    plate_read: string;
    matches: boolean;
    confidence: number;
    message: string;
  }>({
    name: "verifyPlate",
    parts: [
      { text: prompt },
      { inlineData: { mimeType: params.mimeType, data: params.imageBase64 } },
    ],
    schema: VERIFY_PLATE_SCHEMA,
  });

  if (!res) return null;
  const normRead = normalizePlate(res.plate_read || "");
  const normExpected = normalizePlate(params.expectedPlate || "");
  const exactMatch = normRead.length >= 4 && normRead === normExpected;

  return {
    plate_read: normRead || res.plate_read,
    matches: exactMatch || (Boolean(res.matches) && normRead === normExpected),
    confidence: Number.isFinite(res.confidence) ? res.confidence : 0.5,
    message:
      res.message ||
      (exactMatch
        ? `Plate ${normRead} matches booked auto.`
        : `Read ${normRead || "unclear"}, expected ${normExpected}.`),
  };
}

// ---------------------------------------------------------------------------
// #5 readMeterWithGemini
// ---------------------------------------------------------------------------

const READ_METER_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    fare_rupees: { type: Type.NUMBER },
    readable: { type: Type.BOOLEAN },
    notes: { type: Type.STRING },
  },
  required: ["fare_rupees", "readable", "notes"],
};

export async function readMeterWithGemini(params: {
  imageBase64: string;
  mimeType: string;
}): Promise<{
  fare_rupees: number;
  readable: boolean;
  notes: string;
} | null> {
  const prompt = `Read the fare in rupees on this auto-rickshaw meter. If unreadable, set readable to false.`;
  return runStructuredCall({
    name: "readMeter",
    parts: [
      { text: prompt },
      { inlineData: { mimeType: params.mimeType, data: params.imageBase64 } },
    ],
    schema: READ_METER_SCHEMA,
  });
}

// ---------------------------------------------------------------------------
// #6 explainSplitWithGemini
// ---------------------------------------------------------------------------

const EXPLAIN_SPLIT_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    explanations: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          requestId: { type: Type.STRING },
          line: { type: Type.STRING },
        },
        required: ["requestId", "line"],
      },
    },
  },
  required: ["explanations"],
};

export async function explainSplitWithGemini(params: {
  total: number;
  members: Array<{
    requestId: string;
    firstName: string;
    language: Language;
    rideKm: number;
    soloFare: number;
    share: number;
    savingPct: number;
  }>;
}): Promise<Record<string, string>> {
  const fallbackMap: Record<string, string> = {};
  for (const m of params.members) {
    fallbackMap[m.requestId] =
      `Meter ₹${params.total}: your share is ₹${m.share} vs ₹${m.soloFare} solo (you save ${m.savingPct}%).`;
  }

  const prompt = `Write one friendly short sentence per rider in their language explaining their fair auto fare split (total ₹${params.total}).\n\n${JSON.stringify(params.members)}`;
  const res = await runStructuredCall<{
    explanations: Array<{ requestId: string; line: string }>;
  }>({
    name: "explainSplit",
    parts: [{ text: prompt }],
    schema: EXPLAIN_SPLIT_SCHEMA,
  });

  if (!res || !Array.isArray(res.explanations)) return fallbackMap;
  for (const item of res.explanations) {
    if (item?.requestId && item?.line?.trim()) {
      fallbackMap[item.requestId] = item.line.trim();
    }
  }
  return fallbackMap;
}

// ---------------------------------------------------------------------------
// #7 speakWithGeminiTTS
// ---------------------------------------------------------------------------

function wrapPcm24kMonoWav(pcm: Buffer): Buffer {
  if (pcm.length >= 4 && pcm.subarray(0, 4).toString("ascii") === "RIFF") {
    return pcm;
  }
  const sampleRate = 24_000;
  const header = Buffer.alloc(44);
  header.write("RIFF", 0, "ascii");
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write("WAVE", 8, "ascii");
  header.write("fmt ", 12, "ascii");
  header.writeUInt32LE(16, 16); // PCM chunk
  header.writeUInt16LE(1, 20); // PCM format
  header.writeUInt16LE(1, 22); // mono
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28); // byte rate
  header.writeUInt16LE(2, 32); // block align
  header.writeUInt16LE(16, 34); // bits per sample
  header.write("data", 36, "ascii");
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

export async function speakWithGeminiTTS(params: {
  text: string;
  voice?: string;
  language?: string;
}): Promise<Buffer | null> {
  const startedAt = Date.now();
  const ai = getGenAi();
  if (!ai) {
    void logAiCall({
      name: "speakTTS",
      latencyMs: 0,
      ok: false,
      error: "GEMINI_API_KEY not configured",
    });
    return null;
  }

  const trimmed = params.text.trim().slice(0, 400);
  if (!trimmed) return null;

  const prompt = params.language
    ? `Speak naturally in ${params.language}: ${trimmed}`
    : trimmed;
  const voiceName = params.voice?.trim() || "Kore";
  const chain = getTtsModelChain();
  const failures: string[] = [];

  for (const model of chain) {
    try {
      const response = await withTimeout(
        ai.models.generateContent({
          model,
          contents: [{ role: "user", parts: [{ text: prompt }] }],
          config: {
            responseModalities: ["AUDIO"],
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: { voiceName },
              },
            },
          },
        }),
        CONFIG.GEMINI_TIMEOUT_MS,
        `speakTTS(${model})`
      );

      const inline =
        response.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data)
          ?.inlineData;
      if (!inline?.data) {
        throw new Error("No audio inlineData returned");
      }
      const rawBuffer = Buffer.from(inline.data, "base64");
      const wavBuffer = wrapPcm24kMonoWav(rawBuffer);
      void logAiCall({
        name: "speakTTS",
        latencyMs: Date.now() - startedAt,
        ok: true,
        error: failures.length > 0 ? `Prior failures: ${failures.join("; ")}` : null,
      });
      return wavBuffer;
    } catch (err) {
      failures.push(`${model}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  void logAiCall({
    name: "speakTTS",
    latencyMs: Date.now() - startedAt,
    ok: false,
    error: failures.join(" | "),
  });
  return null;
}

// ---------------------------------------------------------------------------
// #8 assessSpaceWithGemini
// ---------------------------------------------------------------------------

const ASSESS_SPACE_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    two_wheeler_slots: { type: Type.INTEGER },
    car_slots: { type: Type.INTEGER },
    covered: { type: Type.BOOLEAN },
    gated: { type: Type.BOOLEAN },
    security_notes: { type: Type.STRING },
    concerns: { type: Type.ARRAY, items: { type: Type.STRING } },
    listing_title: { type: Type.STRING },
    listing_text: { type: Type.STRING },
    price_2w_hr: { type: Type.NUMBER },
    price_car_hr: { type: Type.NUMBER },
  },
  required: [
    "two_wheeler_slots",
    "car_slots",
    "covered",
    "gated",
    "security_notes",
    "concerns",
    "listing_title",
    "listing_text",
    "price_2w_hr",
    "price_car_hr",
  ],
};

export interface AssessedSpaceOutput {
  two_wheeler_slots: number;
  car_slots: number;
  covered: boolean;
  gated: boolean;
  security_notes: string;
  concerns: string[];
  listing_title: string;
  listing_text: string;
  price_2w_hr: number;
  price_car_hr: number;
}

export async function assessSpaceWithGemini(params: {
  imageBase64: string;
  mimeType: string;
  stationName: string;
}): Promise<AssessedSpaceOutput | null> {
  const prompt = `This is a private parking space near ${params.stationName} metro station, Pune. Estimate how many two-wheelers and cars fit, whether it's covered or gated, and any concerns. Write a short, friendly listing. Suggest prices; official metro parking is ₹15 per 2 hours for two-wheelers.`;
  return runStructuredCall<AssessedSpaceOutput>({
    name: "assessSpace",
    parts: [
      { text: prompt },
      { inlineData: { mimeType: params.mimeType, data: params.imageBase64 } },
    ],
    schema: ASSESS_SPACE_SCHEMA,
  });
}

// ---------------------------------------------------------------------------
// #9 parseParkingQueryWithGemini
// ---------------------------------------------------------------------------

const PARSE_PARKING_QUERY_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    station: { type: Type.STRING },
    vehicle: { type: Type.STRING, enum: ["two_wheeler", "car"] },
    from: { type: Type.STRING },
    to: { type: Type.STRING },
    days: { type: Type.ARRAY, items: { type: Type.STRING } },
    needs_covered: { type: Type.BOOLEAN },
    language: { type: Type.STRING, enum: ["Marathi", "Hindi", "English"] },
  },
  required: [
    "station",
    "vehicle",
    "from",
    "to",
    "days",
    "needs_covered",
    "language",
  ],
};

export interface ParsedParkingQuery {
  station: string;
  vehicle: VehicleType;
  from: string;
  to: string;
  days: string[];
  needs_covered: boolean;
  language: Language;
}

export async function parseParkingQueryWithGemini(params: {
  text?: string;
  audio?: { mimeType: string; data: string };
  stationName: string;
}): Promise<ParsedParkingQuery | null> {
  const prompt = `Extract a parking search query near Pune Metro station "${params.stationName}". Identify vehicle ("two_wheeler" or "car"), start time "from" (HH:mm 24h), end time "to" (HH:mm 24h), days[], needs_covered boolean, and language. ${
    params.audio?.data ? "Use the attached audio." : `Query: "${params.text || ""}"`
  }`;

  const parts: Part[] = [{ text: prompt }];
  if (params.audio?.data) {
    parts.push({
      inlineData: {
        mimeType: params.audio.mimeType || "audio/wav",
        data: params.audio.data,
      },
    });
  }

  const res = await runStructuredCall<ParsedParkingQuery>({
    name: "parseParkingQuery",
    parts,
    schema: PARSE_PARKING_QUERY_SCHEMA,
  });
  if (!res) return null;
  return {
    ...res,
    vehicle: res.vehicle === "car" ? "car" : "two_wheeler",
    language: normalizeLanguage(res.language),
  };
}

// ---------------------------------------------------------------------------
// #10 checkinPhotoWithGemini
// ---------------------------------------------------------------------------

const CHECKIN_PHOTO_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    plate_read: { type: Type.STRING },
    vehicle_type: { type: Type.STRING },
    colour: { type: Type.STRING },
    visible_damage: { type: Type.ARRAY, items: { type: Type.STRING } },
    summary: { type: Type.STRING },
  },
  required: [
    "plate_read",
    "vehicle_type",
    "colour",
    "visible_damage",
    "summary",
  ],
};

export async function checkinPhotoWithGemini(params: {
  imageBase64: string;
  mimeType: string;
}): Promise<{
  plate_read: string;
  vehicle_type: string;
  colour: string;
  visible_damage: string[];
  summary: string;
}> {
  const prompt = `Inspect this parked vehicle check-in photo. Read the number plate, identify vehicle type and colour, note any visible damage, and write a concise 1-sentence proof summary.`;
  const res = await runStructuredCall<{
    plate_read: string;
    vehicle_type: string;
    colour: string;
    visible_damage: string[];
    summary: string;
  }>({
    name: "checkinPhoto",
    parts: [
      { text: prompt },
      { inlineData: { mimeType: params.mimeType, data: params.imageBase64 } },
    ],
    schema: CHECKIN_PHOTO_SCHEMA,
  });

  if (!res) {
    return {
      plate_read: "",
      vehicle_type: "unknown",
      colour: "",
      visible_damage: [],
      summary: "Photo saved as check-in proof (AI inspection skipped).",
    };
  }
  return res;
}

// ---------------------------------------------------------------------------
// #11 crowdSnapshotWithGemini
// ---------------------------------------------------------------------------

const CROWD_SNAPSHOT_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    people_waiting_min: { type: Type.INTEGER },
    people_waiting_max: { type: Type.INTEGER },
    autos_present: { type: Type.INTEGER },
    demand_level: { type: Type.STRING, enum: ["low", "medium", "high"] },
    notes: { type: Type.STRING },
  },
  required: [
    "people_waiting_min",
    "people_waiting_max",
    "autos_present",
    "demand_level",
    "notes",
  ],
};

export async function crowdSnapshotWithGemini(params: {
  imageBase64: string;
  mimeType: string;
  stationName: string;
}): Promise<{
  people_waiting_min: number;
  people_waiting_max: number;
  autos_present: number;
  demand_level: DemandLevel;
  notes: string;
} | null> {
  const prompt = `Analyze this photo of the auto-rickshaw stand outside ${params.stationName} metro station. Estimate the range of people waiting, count visible autos, set demand_level ("low", "medium", or "high"), and add brief notes.`;
  return runStructuredCall({
    name: "crowdSnapshot",
    parts: [
      { text: prompt },
      { inlineData: { mimeType: params.mimeType, data: params.imageBase64 } },
    ],
    schema: CROWD_SNAPSHOT_SCHEMA,
  });
}

// ---------------------------------------------------------------------------
// #12 askStationWithGemini
// ---------------------------------------------------------------------------

const ASK_STATION_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    answer: { type: Type.STRING },
    cited_pool_ids: { type: Type.ARRAY, items: { type: Type.STRING } },
  },
  required: ["answer", "cited_pool_ids"],
};

export async function askStationWithGemini(params: {
  question: string;
  decisions: Array<{
    id: string;
    poolId: string | null;
    kind: string;
    riders: string[];
    reason: string;
    numbers: Record<string, unknown>;
    timeIst: string;
  }>;
}): Promise<{ answer: string; cited_pool_ids: string[] }> {
  const prompt = `Answer the operator's question using only these decision-log rows. Cite pool IDs. If the rows don't contain the answer, say so.\n\nQuestion:\n${params.question}\n\nDecision log rows:\n${JSON.stringify(params.decisions)}`;
  const res = await runStructuredCall<{
    answer: string;
    cited_pool_ids: string[];
  }>({
    name: "askStation",
    parts: [{ text: prompt }],
    schema: ASK_STATION_SCHEMA,
  });

  if (!res) {
    return {
      answer:
        "Couldn't answer via Gemini right now. Inspect the raw decision log rows below.",
      cited_pool_ids: [],
    };
  }
  return {
    answer: res.answer,
    cited_pool_ids: Array.isArray(res.cited_pool_ids) ? res.cited_pool_ids : [],
  };
}

// ---------------------------------------------------------------------------
// #13 recommendParkingWithGemini
// ---------------------------------------------------------------------------

export interface ParkingOptionForGemini {
  id: string;
  title: string;
  walk_m: number;
  rate_per_hr: number;
  likely_free: number;
  total_slots: number;
  status: string;
  confidence: number;
  basis: string;
  covered: boolean;
  gated: boolean;
  official_lot: boolean;
}

export async function recommendParkingWithGemini(params: {
  request?: string;
  stationName: string;
  vehicle: VehicleType;
  language: Language;
  options: ParkingOptionForGemini[];
}): Promise<{ space_id: string; reason: string; tradeoff: string } | null> {
  if (params.options.length === 0) return null;
  const optionIds = params.options.map((o) => o.id);

  const schema: Schema = {
    type: Type.OBJECT,
    properties: {
      space_id: { type: Type.STRING, enum: optionIds },
      reason: { type: Type.STRING },
      tradeoff: { type: Type.STRING },
    },
    required: ["space_id", "reason", "tradeoff"],
  };

  const reqLabel =
    params.request?.trim() ||
    `${params.vehicle} parking, good value and short walk`;

  const prompt = `You help commuters choose parking near ${params.stationName} metro station in Pune.
Request: "${reqLabel}"
Vehicle: ${params.vehicle}. Reply in ${params.language}.

Options (the only facts you may use; "likely_free" is an estimate whose reliability is "confidence" 0-100 and "basis"):
${JSON.stringify(params.options)}

Choose the single best option for this request. In "reason" (max 2 sentences) say why, citing its walk, price and how sure we are it has space.
Never state a spot is definitely free: if confidence is below 60 or status is "unknown", say the availability is uncertain.
In "tradeoff" (1 sentence) name the best alternative and what it trades off.`;

  const res = await runStructuredCall<{
    space_id: string;
    reason: string;
    tradeoff: string;
  }>({
    name: "recommendParking",
    parts: [{ text: prompt }],
    schema,
  });

  if (!res || !optionIds.includes(res.space_id)) {
    return null;
  }
  return res;
}

// ---------------------------------------------------------------------------
// #14 generateStationReportWithGemini
// ---------------------------------------------------------------------------

export async function generateStationReportWithGemini(params: {
  stationName: string;
  stats: Record<string, unknown>;
  decisions: unknown[];
}): Promise<string> {
  const prompt = `Write a crisp 4-bullet end-of-day operations summary for Maha Metro Station Control at ${params.stationName} using ONLY these stats and decision logs:\nStats:\n${JSON.stringify(params.stats)}\nDecisions: ${JSON.stringify(params.decisions.slice(0, 30))}`;
  const text = await runTextCall({
    name: "stationReport",
    parts: [{ text: prompt }],
  });
  if (text) return text;
  return `Summary (${params.stationName}): ${JSON.stringify(params.stats)}`;
}

// ---------------------------------------------------------------------------
// #15 analyzePlatformFrameWithGemini
// ---------------------------------------------------------------------------

const PLATFORM_FRAME_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    people_count: { type: Type.INTEGER },
    beyond_line: { type: Type.INTEGER },
    on_track: { type: Type.INTEGER },
    in_gap: { type: Type.INTEGER },
    train_present: { type: Type.BOOLEAN },
    train_confidence: { type: Type.NUMBER },
    train_state: {
      type: Type.STRING,
      enum: ["none", "approaching", "stopped", "departing"],
    },
    object_on_track: { type: Type.BOOLEAN },
    fall: { type: Type.BOOLEAN },
    overcrowded: { type: Type.BOOLEAN },
    description: { type: Type.STRING },
  },
  required: [
    "people_count",
    "beyond_line",
    "on_track",
    "in_gap",
    "train_present",
    "train_confidence",
    "train_state",
    "object_on_track",
    "fall",
    "overcrowded",
    "description",
  ],
};

export interface PlatformFrameReading {
  people_count: number;
  beyond_line: number;
  on_track: number;
  in_gap: number;
  train_present: boolean;
  train_confidence: number;
  train_state: "none" | "approaching" | "stopped" | "departing";
  object_on_track: boolean;
  fall: boolean;
  overcrowded: boolean;
  description: string;
}

export async function analyzePlatformFrameWithGemini(params: {
  imageBase64: string;
  mimeType: string;
  stationName: string;
}): Promise<PlatformFrameReading | null> {
  const prompt = `This is one frame from a platform safety camera at ${params.stationName} metro station, Pune.
Count what you can actually see:
- people_count: people on the platform.
- beyond_line: people standing between the yellow safety (tactile) line and the platform edge, or leaning over the edge. If no yellow line is visible, count people within about one step of the edge.
- on_track: people on the track bed below the platform.
- in_gap: people who have slipped or fallen into the gap between a train and the platform edge (only part of the body visible, below platform level next to the train). People standing in a doorway or stepping into the train are NOT in the gap.
- train_present: a train is at or entering the platform; train_confidence 0-1.
- train_state: "none" if no train; "stopped" if a train is standing still at the platform (typically doors open, people boarding or alighting); "approaching" if it is entering or moving towards the platform; "departing" if it is pulling away. If you cannot tell whether it is moving, use "approaching".
- object_on_track: a bag, bottle or other object lying on the track.
- fall: someone lying or fallen on the platform.
- overcrowded: the platform near the edge is packed (people pressed toward the edge).
- description: one short factual sentence about the scene.
If the image is not a platform (e.g. a room), report zeros/false and say so in description. Never guess people you cannot see.`;

  return runStructuredCall<PlatformFrameReading>({
    name: "analyzePlatformFrame",
    parts: [
      { text: prompt },
      { inlineData: { mimeType: params.mimeType, data: params.imageBase64 } },
    ],
    schema: PLATFORM_FRAME_SCHEMA,
  });
}

// ---------------------------------------------------------------------------
// #16 answerSafetyQuestionWithGemini
// ---------------------------------------------------------------------------

const SAFETY_QUESTION_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    answer: { type: Type.STRING },
    cited: { type: Type.ARRAY, items: { type: Type.STRING } },
  },
  required: ["answer", "cited"],
};

export async function answerSafetyQuestionWithGemini(params: {
  question: string;
  stationName: string;
  context: unknown;
}): Promise<{ answer: string; cited: string[] } | null> {
  const prompt = `You assist the safety operator at ${params.stationName} metro station, Pune.
Answer the question using ONLY these records (incidents, tasks, action log, live state). All times are already IST clock times; quote them as given.
Cite incident numbers (e.g. INC-20261204-003) for every claim about an incident and list them in "cited". If the records don't answer it, say so plainly. Max 4 sentences.

Records:
${JSON.stringify(params.context)}

Question: ${params.question}`;

  return runStructuredCall<{ answer: string; cited: string[] }>({
    name: "answerSafetyQuestion",
    parts: [{ text: prompt }],
    schema: SAFETY_QUESTION_SCHEMA,
  });
}

// ---------------------------------------------------------------------------
// #17 writeSafetyReportWithGemini
// ---------------------------------------------------------------------------

export async function writeSafetyReportWithGemini(params: {
  stationName: string;
  context: unknown;
}): Promise<string | null> {
  const prompt = `Write a concise platform safety shift report (Markdown) for ${params.stationName} metro station, Pune, from ONLY these records. All times are already IST clock times; use them as given.
Sections: "Summary" (2-3 sentences), "Incidents" (a table: number, time, type, severity, status, minutes to acknowledge), "Response" (open tasks, slow acknowledgements over 2 minutes), "Patterns" (repeat locations/times if any), "Recommendations" (max 3 bullets).
Do not invent incidents, people or numbers. If there were no incidents, say so.

Records:
${JSON.stringify(params.context)}`;

  return runTextCall({
    name: "writeSafetyReport",
    parts: [{ text: prompt }],
  });
}

// ---------------------------------------------------------------------------
// #18 analyzeGateFrameWithGemini
// ---------------------------------------------------------------------------

const GATE_FRAME_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    people_exiting: { type: Type.INTEGER },
    people_entering: { type: Type.INTEGER },
    people_waiting_for_autos: { type: Type.INTEGER },
    autos_visible: { type: Type.INTEGER },
    description: { type: Type.STRING },
  },
  required: [
    "people_exiting",
    "people_entering",
    "people_waiting_for_autos",
    "autos_visible",
    "description",
  ],
};

export interface GateFrameReading {
  people_exiting: number;
  people_entering: number;
  people_waiting_for_autos: number;
  autos_visible: number;
  description: string;
}

export async function analyzeGateFrameWithGemini(params: {
  imageBase64: string;
  mimeType: string;
  stationName: string;
}): Promise<GateFrameReading | null> {
  const prompt = `This is one frame from a camera over the exit fare gates of ${params.stationName} metro station, Pune.
Count only what you can see:
- people_exiting: people walking out through or just past the gates, towards the street.
- people_entering: people walking in towards the platforms.
- people_waiting_for_autos: people standing at an auto-rickshaw stand or kerb, if one is in view (else 0).
- autos_visible: auto-rickshaws parked or waiting in view (else 0).
- description: one short factual sentence.
If this is not a station gate or concourse, report zeros and say so. Never guess people you cannot see.`;

  return runStructuredCall<GateFrameReading>({
    name: "analyzeGateFrame",
    parts: [
      { text: prompt },
      { inlineData: { mimeType: params.mimeType, data: params.imageBase64 } },
    ],
    schema: GATE_FRAME_SCHEMA,
  });
}
