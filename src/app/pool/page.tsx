"use client";

import { Suspense, useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  ArrowRight,
  Loader2,
  Mic,
  Square,
  Train,
  ShieldCheck,
  MapPin,
} from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { useStationId, useUiLocale } from "@/lib/client-session";
import { authedFetch } from "@/lib/firebase-client";
import { localeToLanguage, t } from "@/lib/i18n";
import {
  playSpokenConfirmation,
  startWavRecording,
  type WavRecordingSession,
} from "@/lib/media";
import {
  getStationById,
  PRESET_DESTINATIONS,
  type PresetDestination,
} from "@/lib/metro-stations";
import type { TripDirection } from "@/lib/types";

function PoolRequestForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [stationId, setStationId] = useStationId();
  const [locale] = useUiLocale();

  const [firstName, setFirstName] = useState("Aarav");
  const [text, setText] = useState("");
  const [direction, setDirection] = useState<TripDirection>("from_station");
  const [onTrain, setOnTrain] = useState(false);
  const [womenOnly, setWomenOnly] = useState(false);

  const [recording, setRecording] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fallbackPresets, setFallbackPresets] = useState<
    PresetDestination[] | null
  >(null);

  const recSessionRef = useRef<WavRecordingSession | null>(null);

  useEffect(() => {
    const savedName = window.localStorage.getItem("lm_rider_name");
    if (savedName) setFirstName(savedName);

    const qpStation = searchParams.get("station");
    if (qpStation && getStationById(qpStation)) {
      setStationId(qpStation);
    }
    const qpDest = searchParams.get("dest");
    if (qpDest) {
      setText(qpDest);
    }
  }, [searchParams, setStationId]);

  const station = getStationById(stationId);

  const submitTrip = async (payload: {
    text?: string;
    audio?: { mimeType: string; data: string };
    manual_destination?: PresetDestination;
  }) => {
    setSubmitting(true);
    setError(null);
    try {
      window.localStorage.setItem("lm_rider_name", firstName.trim() || "Commuter");
      const res = await authedFetch("/api/trips", {
        method: "POST",
        body: JSON.stringify({
          station_id: stationId,
          direction,
          on_train: onTrain,
          women_only: womenOnly,
          first_name: firstName.trim() || "Commuter",
          language: localeToLanguage(locale),
          ...payload,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        if (data.code === "ai_fallback") {
          setFallbackPresets(data.presets || PRESET_DESTINATIONS);
          setError(data.error || "Pick a preset destination below.");
        } else {
          setError(data.error || "Could not create trip request.");
        }
        return;
      }

      if (data.confirmation_text) {
        void playSpokenConfirmation(
          data.confirmation_text,
          data.trip?.language || localeToLanguage(locale)
        );
      }

      router.push(`/pool/${data.request_id}`);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Network error while requesting pool"
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggleMic = async () => {
    if (recording && recSessionRef.current) {
      setRecording(false);
      setSubmitting(true);
      try {
        const wav = await recSessionRef.current.stop();
        recSessionRef.current = null;
        await submitTrip({ audio: { mimeType: wav.mimeType, data: wav.base64 } });
      } catch (err) {
        setSubmitting(false);
        setError(
          err instanceof Error ? err.message : "Failed to process recorded voice"
        );
      }
      return;
    }

    setError(null);
    try {
      const session = await startWavRecording();
      recSessionRef.current = session;
      setRecording(true);
    } catch {
      setError(
        "Microphone permission unavailable. Type your destination or choose a preset below."
      );
      setFallbackPresets(PRESET_DESTINATIONS);
    }
  };

  return (
    <div className="mx-auto max-w-xl space-y-6">
      <div>
        <span className="inline-flex items-center gap-1.5 rounded-full bg-acid px-3 py-1 text-xs font-medium text-neutral-950">
          <span>{station?.name || "Pune Metro"}</span>
          <span>·</span>
          <span>≥ 15% savings guaranteed</span>
        </span>
        <h1 className="mt-3 text-3xl font-medium tracking-brand">
          {t(locale, "whereTo")}
        </h1>
        <p className="mt-1 text-sm text-neutral-600">
          Speak in Marathi, Hindi or English. Deterministic matching books only when every rider saves ≥ 15% and detour ≤ 30%.
        </p>
      </div>

      {/* Direction toggle */}
      <div className="grid grid-cols-2 gap-2 rounded-squircle border border-neutral-200 bg-neutral-50 p-1.5">
        <button
          type="button"
          onClick={() => setDirection("from_station")}
          className={`min-h-[48px] rounded-2xl px-4 text-sm font-medium transition ${
            direction === "from_station"
              ? "bg-neutral-950 text-acid shadow-sm"
              : "text-neutral-700 hover:text-neutral-950"
          }`}
        >
          {t(locale, "fromStation")} →
        </button>
        <button
          type="button"
          onClick={() => setDirection("to_station")}
          className={`min-h-[48px] rounded-2xl px-4 text-sm font-medium transition ${
            direction === "to_station"
              ? "bg-neutral-950 text-acid shadow-sm"
              : "text-neutral-700 hover:text-neutral-950"
          }`}
        >
          → {t(locale, "toStation")}
        </button>
      </div>

      {/* Voice Mic Card */}
      <div className="rounded-squircle border border-neutral-200 bg-white p-6 shadow-sm">
        <div className="flex flex-col items-center text-center">
          <button
            type="button"
            disabled={submitting}
            onClick={handleToggleMic}
            className={`flex h-20 w-20 items-center justify-center rounded-full border-2 border-neutral-950 transition ${
              recording
                ? "animate-pulse bg-rose-500 text-white"
                : "bg-acid text-neutral-950 hover:scale-105"
            } disabled:opacity-50`}
            aria-label={recording ? t(locale, "stopRecording") : t(locale, "tapMic")}
          >
            {recording ? (
              <Square className="h-8 w-8 fill-current" />
            ) : (
              <Mic className="h-8 w-8" />
            )}
          </button>
          <p className="mt-3 text-sm font-medium text-neutral-900">
            {recording ? t(locale, "stopRecording") : t(locale, "tapMic")}
          </p>
          <p className="mt-1 text-xs text-neutral-500">
            e.g. &ldquo;मला वाकडच्या दत्त मंदिराजवळ जायचं आहे&rdquo; · &ldquo;Jagtap Dairy, I&apos;m still on the train&rdquo;
          </p>
        </div>

        <div className="mt-6 space-y-4 border-t border-neutral-100 pt-5">
          <div>
            <label className="block text-xs font-medium uppercase tracking-wider text-neutral-500">
              First name (only first name shown to co-riders)
            </label>
            <input
              type="text"
              value={firstName}
              onChange={(e) => setFirstName(e.target.value)}
              maxLength={32}
              placeholder="Your first name"
              className="mt-1 min-h-[48px] w-full rounded-xl border border-neutral-300 px-3.5 text-base focus:border-neutral-950 focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-medium uppercase tracking-wider text-neutral-500">
              Destination or pickup message
            </label>
            <textarea
              rows={2}
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder={t(locale, "orTypeDest")}
              className="mt-1 w-full rounded-xl border border-neutral-300 p-3.5 text-base focus:border-neutral-950 focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <label className="flex min-h-[48px] cursor-pointer items-center gap-2.5 rounded-xl border border-neutral-200 px-3.5 py-2 text-sm font-medium hover:bg-neutral-50">
              <input
                type="checkbox"
                checked={onTrain}
                onChange={(e) => setOnTrain(e.target.checked)}
                className="h-4 w-4 accent-neutral-950"
              />
              <Train className="h-4 w-4 text-neutral-600" />
              <span>{t(locale, "stillOnTrain")}</span>
            </label>

            <label className="flex min-h-[48px] cursor-pointer items-center gap-2.5 rounded-xl border border-neutral-200 px-3.5 py-2 text-sm font-medium hover:bg-neutral-50">
              <input
                type="checkbox"
                checked={womenOnly}
                onChange={(e) => setWomenOnly(e.target.checked)}
                className="h-4 w-4 accent-neutral-950"
              />
              <ShieldCheck className="h-4 w-4 text-pink-600" />
              <span>{t(locale, "womenOnly")}</span>
            </label>
          </div>

          <button
            type="button"
            disabled={submitting || (!text.trim() && !recording)}
            onClick={() => submitTrip({ text: text.trim() })}
            className="flex min-h-[52px] w-full items-center justify-center gap-2 rounded-2xl border-2 border-neutral-950 bg-acid px-5 text-base font-medium text-neutral-950 transition hover:bg-yellow-300 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {submitting ? (
              <>
                <Loader2 className="h-5 w-5 animate-spin" />
                <span>{t(locale, "loadingGemini")}</span>
              </>
            ) : (
              <>
                <span>{t(locale, "findPool")}</span>
                <ArrowRight className="h-5 w-5" />
              </>
            )}
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-squircle border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">
          {error}
        </div>
      )}

      {/* Preset destination picker fallback (or quick pick) */}
      <div className="rounded-squircle border border-neutral-200 bg-neutral-50 p-4">
        <p className="text-xs font-medium uppercase tracking-wider text-neutral-500">
          {fallbackPresets
            ? "Manual destination presets (AI fallback)"
            : "Quick Pune destinations"}
        </p>
        <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
          {(fallbackPresets || PRESET_DESTINATIONS).map((preset) => (
            <button
              key={preset.name}
              type="button"
              disabled={submitting}
              onClick={() => submitTrip({ manual_destination: preset })}
              className="flex min-h-[48px] items-center gap-2 rounded-xl border border-neutral-200 bg-white px-3 py-2 text-left text-sm font-medium text-neutral-900 transition hover:border-neutral-950"
            >
              <MapPin className="h-4 w-4 shrink-0 text-neutral-500" />
              <span className="truncate">{preset.name}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

export default function PoolPage() {
  return (
    <AppShell>
      <Suspense
        fallback={
          <div className="flex items-center justify-center py-16">
            <Loader2 className="h-6 w-6 animate-spin text-neutral-500" />
          </div>
        }
      >
        <PoolRequestForm />
      </Suspense>
    </AppShell>
  );
}
