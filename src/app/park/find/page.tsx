"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  ExternalLink,
  Loader2,
  Mic,
  Sparkles,
  Square,
  Shield,
} from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { ParkingAvailability } from "@/components/ParkingAvailability";
import { ParkingDemandChart } from "@/components/ParkingDemandChart";
import { SimulatedBadge } from "@/components/SimulatedBadge";
import { useStationId, useUiLocale } from "@/lib/client-session";
import { authedFetch } from "@/lib/firebase-client";
import { localeToLanguage, t } from "@/lib/i18n";
import { googleMapsWalkingUrl } from "@/lib/maps-links";
import { startWavRecording, type WavRecordingSession } from "@/lib/media";
import { getStationById } from "@/lib/metro-stations";
import type { RankedParkingResult } from "@/lib/parking";
import type { StationParkingDemand } from "@/lib/parking-availability";
import type { VehicleType } from "@/lib/types";

export default function FindParkingPage() {
  const router = useRouter();
  const [stationId, setStationId] = useStationId();
  const [locale] = useUiLocale();
  const station = getStationById(stationId)!;

  const [queryText, setQueryText] = useState("");
  const [vehicle, setVehicle] = useState<VehicleType>("two_wheeler");
  const [fromTime, setFromTime] = useState("09:00");
  const [toTime, setToTime] = useState("18:00");
  const [needsCovered, setNeedsCovered] = useState(false);

  const [recording, setRecording] = useState(false);
  const [searching, setSearching] = useState(false);
  const [bookingIdBusy, setBookingIdBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [results, setResults] = useState<RankedParkingResult[]>([]);
  const [startsAt, setStartsAt] = useState<number>(Date.now());
  const [endsAt, setEndsAt] = useState<number>(Date.now() + 4 * 3_600_000);
  const [recLoading, setRecLoading] = useState(false);
  const searchSeqRef = useRef(0);
  const [recommendation, setRecommendation] = useState<{
    space_id: string;
    reason: string;
    tradeoff: string;
  } | null>(null);
  const [demand, setDemand] = useState<StationParkingDemand | null>(null);

  const recRef = useRef<WavRecordingSession | null>(null);

  const runSearch = useCallback(
    async (extra?: {
      text?: string;
      audio?: { mimeType: string; data: string };
      manual_form?: boolean;
    }) => {
      setSearching(true);
      setError(null);
      try {
        const res = await authedFetch("/api/parking/search", {
          method: "POST",
          body: JSON.stringify({
            station_id: stationId,
            vehicle_type: vehicle,
            from_time: fromTime,
            to_time: toTime,
            needs_covered: needsCovered,
            language: localeToLanguage(locale),
            defer_recommendation: true,
            ...(extra || { manual_form: true }),
          }),
        });
        const data = await res.json();
        if (!res.ok) {
          setError(data.error || "Search failed");
          return;
        }
        if (data.station_id && data.station_id !== stationId) {
          setStationId(data.station_id);
        }
        setResults(data.results || []);
        setStartsAt(data.starts_at);
        setEndsAt(data.ends_at);
        setRecommendation(null);
        setDemand(data.demand || null);
        // Results are on screen; fetch the Gemini pick in the background.
        if (data.recommendation_input) {
          const searchId = ++searchSeqRef.current;
          setRecLoading(true);
          authedFetch("/api/parking/recommend", {
            method: "POST",
            body: JSON.stringify(data.recommendation_input),
          })
            .then((r) => (r.ok ? r.json() : null))
            .then((d) => {
              if (searchId === searchSeqRef.current) setRecommendation(d?.recommendation || null);
            })
            .catch(() => {})
            .finally(() => {
              if (searchId === searchSeqRef.current) setRecLoading(false);
            });
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : "Search failed");
      } finally {
        setSearching(false);
      }
    },
    [stationId, vehicle, fromTime, toTime, needsCovered, locale, setStationId]
  );

  useEffect(() => {
    void runSearch({ manual_form: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stationId]);

  const handleVoiceSearch = async () => {
    if (recording && recRef.current) {
      setRecording(false);
      const wav = await recRef.current.stop();
      recRef.current = null;
      await runSearch({
        audio: { mimeType: wav.mimeType, data: wav.base64 },
      });
      return;
    }
    try {
      recRef.current = await startWavRecording();
      setRecording(true);
    } catch {
      setError("Microphone unavailable — type your query or use the filters.");
    }
  };

  const handleBook = async (spaceId: string) => {
    setBookingIdBusy(spaceId);
    setError(null);
    try {
      const res = await authedFetch("/api/parking/bookings", {
        method: "POST",
        body: JSON.stringify({
          space_id: spaceId,
          vehicle_type: vehicle,
          starts_at: startsAt,
          ends_at: endsAt,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Could not book slot");
        return;
      }
      router.push(`/park/booking/${data.booking.id}`);
    } finally {
      setBookingIdBusy(null);
    }
  };

  const recSpace = recommendation
    ? results.find((r) => r.space.id === recommendation.space_id)
    : null;

  return (
    <AppShell>
      <div className="mx-auto max-w-3xl space-y-6">
        <div>
          <span className="inline-flex rounded-full bg-acid px-3 py-1 text-xs font-semibold text-neutral-950">
            Within 500 m · Live Confidence & Crowd Reports
          </span>
          <h1 className="mt-2 text-3xl font-medium tracking-brand">
            {t(locale, "findParking")} · {station.name}
          </h1>
        </div>

        {/* Voice/Text + Filter Card */}
        <div className="space-y-4 rounded-squircle border border-neutral-200 bg-white p-5 shadow-sm">
          <div className="flex gap-2">
            <button
              type="button"
              onClick={handleVoiceSearch}
              className={`inline-flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border-2 border-neutral-950 ${
                recording ? "animate-pulse bg-rose-500 text-white" : "bg-acid"
              }`}
              title="Speak parking search"
            >
              {recording ? (
                <Square className="h-5 w-5 fill-current" />
              ) : (
                <Mic className="h-5 w-5" />
              )}
            </button>
            <input
              type="text"
              value={queryText}
              onChange={(e) => setQueryText(e.target.value)}
              placeholder='e.g. "Bike parking near the station, 8 to 7, covered"'
              className="min-h-[48px] flex-1 rounded-xl border border-neutral-300 px-3.5 text-sm"
            />
            <button
              type="button"
              disabled={searching}
              onClick={() =>
                void runSearch(
                  queryText.trim()
                    ? { text: queryText.trim() }
                    : { manual_form: true }
                )
              }
              className="min-h-[48px] rounded-xl bg-neutral-950 px-5 text-xs font-semibold text-acid"
            >
              {searching ? <Loader2 className="h-4 w-4 animate-spin" /> : "Search"}
            </button>
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <select
              value={vehicle}
              onChange={(e) => setVehicle(e.target.value as VehicleType)}
              className="min-h-[44px] rounded-xl border border-neutral-300 bg-white px-3 text-xs font-medium"
            >
              <option value="two_wheeler">Two-wheeler</option>
              <option value="car">Car</option>
            </select>
            <input
              type="time"
              value={fromTime}
              onChange={(e) => setFromTime(e.target.value)}
              className="min-h-[44px] rounded-xl border border-neutral-300 px-3 text-xs"
            />
            <input
              type="time"
              value={toTime}
              onChange={(e) => setToTime(e.target.value)}
              className="min-h-[44px] rounded-xl border border-neutral-300 px-3 text-xs"
            />
            <label className="flex min-h-[44px] cursor-pointer items-center gap-2 rounded-xl border border-neutral-200 px-3 text-xs font-medium">
              <input
                type="checkbox"
                checked={needsCovered}
                onChange={(e) => setNeedsCovered(e.target.checked)}
                className="h-4 w-4 accent-neutral-950"
              />
              <span>Covered only</span>
            </label>
          </div>
        </div>

        {error && (
          <div className="rounded-xl border border-rose-300 bg-rose-50 p-4 text-sm text-rose-950">
            {error}
          </div>
        )}

        {/* Gemini Pick Card (FR-K9) */}
        {recLoading && !recommendation && results.length > 0 && (
          <div className="mt-6 animate-pulse rounded-3xl border-2 border-neutral-200 bg-neutral-50 p-5 text-sm text-neutral-500">
            Gemini is picking the best option…
          </div>
        )}
        {recommendation && recSpace && (
          <div className="rounded-squircle border-2 border-neutral-950 bg-acid/30 p-5">
            <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-neutral-900">
              <Sparkles className="h-4 w-4" />
              <span>Gemini Pick · {recSpace.space.listingTitle}</span>
            </div>
            <p className="mt-2 text-sm font-medium text-neutral-900">
              {recommendation.reason}
            </p>
            <p className="mt-1 text-xs text-neutral-700">
              <strong>Trade-off:</strong> {recommendation.tradeoff}
            </p>
          </div>
        )}

        {/* Ranked Results */}
        <div className="space-y-4">
          {searching ? (
            <div className="flex items-center justify-center py-12">
              <Loader2 className="h-6 w-6 animate-spin text-neutral-400" />
            </div>
          ) : results.length === 0 ? (
            <div className="rounded-squircle border border-neutral-200 bg-neutral-50 p-8 text-center text-sm text-neutral-600">
              No free parking spaces within 500 m match your criteria right now. Try switching stations or loading sample data in Station Control.
            </div>
          ) : (
            results.map((item, idx) => {
              const sp = item.space;
              const isOfficial = sp.kind === "operator";
              return (
                <div
                  key={sp.id}
                  className="space-y-3 rounded-squircle border border-neutral-200 bg-white p-5 shadow-sm"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-neutral-950 text-xs font-bold text-acid">
                          {idx + 1}
                        </span>
                        <h2 className="text-base font-semibold">
                          {sp.listingTitle}
                        </h2>
                        {isOfficial && (
                          <span className="rounded-full border border-sky-300 bg-sky-50 px-2.5 py-0.5 text-[11px] font-semibold text-sky-900">
                            Official lot
                          </span>
                        )}
                        {sp.isSimulated && <SimulatedBadge />}
                      </div>
                      <p className="mt-1 text-xs text-neutral-600">
                        {item.walkM} m walk to {station.name} ·{" "}
                        {sp.covered ? "Covered" : "Open"} ·{" "}
                        {sp.gated ? "Gated" : "Street access"}
                      </p>
                    </div>

                    <div className="text-right">
                      <div className="text-lg font-bold">
                        ₹{item.ratePerHr}
                        <span className="text-xs font-normal text-neutral-500">
                          /hr
                        </span>
                      </div>
                      <div className="text-xs text-neutral-600">
                        Total ₹{item.totalPrice}
                      </div>
                    </div>
                  </div>

                  {sp.securityNotes && (
                    <div className="flex items-center gap-1.5 text-xs text-neutral-600">
                      <Shield className="h-3.5 w-3.5 text-neutral-500" />
                      <span>{sp.securityNotes}</span>
                    </div>
                  )}

                  <ParkingAvailability
                    spaceId={sp.id}
                    vehicle={vehicle}
                    availability={item.availability}
                    onReported={() => void runSearch({ manual_form: true })}
                  />

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <a
                      href={googleMapsWalkingUrl(station, sp)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-neutral-300 px-3.5 text-xs font-medium text-neutral-800 hover:border-neutral-950"
                    >
                      <span>Walking directions</span>
                      <ExternalLink className="h-3.5 w-3.5" />
                    </a>

                    <button
                      type="button"
                      disabled={bookingIdBusy === sp.id}
                      onClick={() => void handleBook(sp.id)}
                      className="min-h-[46px] rounded-2xl border-2 border-neutral-950 bg-acid px-5 text-sm font-semibold text-neutral-950 hover:bg-yellow-300 disabled:opacity-50"
                    >
                      {bookingIdBusy === sp.id
                        ? "Booking…"
                        : `Book · ₹${item.totalPrice}`}
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Station Demand Analytics Chart (FR-K10) */}
        <ParkingDemandChart demand={demand} stationName={station.name} />
      </div>
    </AppShell>
  );
}
