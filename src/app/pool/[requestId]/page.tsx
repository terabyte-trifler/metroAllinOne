"use client";

import { use, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { doc, onSnapshot } from "firebase/firestore";
import {
  Camera,
  CheckCircle2,
  Clock,
  Loader2,
  Receipt,
  ShieldCheck,
  Users,
  Volume2,
  XCircle,
} from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { PoolMap } from "@/components/LazyMaps";
import { SignedPhoto } from "@/components/SignedPhoto";
import { SimulatedBadge } from "@/components/SimulatedBadge";
import { useUiLocale } from "@/lib/client-session";
import { soloFare } from "@/lib/fare";
import {
  authedFetch,
  ensureSignedIn,
  isFirebaseClientConfigured,
} from "@/lib/firebase-client";
import { getClientDb } from "@/lib/firebase-db";
import { t } from "@/lib/i18n";
import { playSpokenConfirmation, uploadPhoto } from "@/lib/media";
import { getStationById } from "@/lib/metro-stations";
import type { Pool, TripRequest } from "@/lib/types";
import { setVisibleInterval } from "@/lib/visible-interval";

export default function PoolStatusPage({
  params,
}: {
  params: Promise<{ requestId: string }>;
}) {
  const { requestId } = use(params);
  const [locale] = useUiLocale();

  const [trip, setTrip] = useState<TripRequest | null>(null);
  const [pool, setPool] = useState<Pool | null>(null);
  const [missing, setMissing] = useState(false);
  const [loading, setLoading] = useState(true);

  const [plateInput, setPlateInput] = useState("");
  const [plateBusy, setPlateBusy] = useState(false);
  const [plateFeedback, setPlateFeedback] = useState<string | null>(null);
  const [showManualPlate, setShowManualPlate] = useState(false);

  const [meterInput, setMeterInput] = useState("");
  const [meterBusy, setMeterBusy] = useState(false);
  const [meterFeedback, setMeterFeedback] = useState<string | null>(null);
  const [showManualMeter, setShowManualMeter] = useState(false);

  const fetchStatusFallback = useCallback(async () => {
    try {
      const res = await authedFetch(`/api/trips/${requestId}`);
      if (res.status === 404) {
        setMissing(true);
        setLoading(false);
        return;
      }
      if (res.ok) {
        const data = (await res.json()) as {
          request: TripRequest;
          pool: Pool | null;
        };
        setTrip(data.request);
        setPool(data.pool);
        setMissing(false);
        setLoading(false);
      }
    } catch {
      setLoading(false);
    }
  }, [requestId]);

  // Firestore listener on tripRequest + 5s polling fallback (§8.7 & FR-P7)
  useEffect(() => {
    let unsubTrip: (() => void) | null = null;
    let active = true;

    void fetchStatusFallback();

    if (isFirebaseClientConfigured()) {
      ensureSignedIn()
        .then(() => {
          if (!active) return;
          const db = getClientDb();
          unsubTrip = onSnapshot(
            doc(db, "tripRequests", requestId),
            (snap) => {
              if (!snap.exists()) {
                setMissing(true);
                setTrip(null);
                setLoading(false);
                return;
              }
              setMissing(false);
              setTrip({ ...(snap.data() as TripRequest), id: snap.id });
              setLoading(false);
            },
            () => {
              // Handled by 5s polling fallback
            }
          );
        })
        .catch(() => {});
    }

    const stopPoll = setVisibleInterval(() => {
      void fetchStatusFallback();
    }, 5_000);

    return () => {
      active = false;
      stopPoll();
      if (unsubTrip) unsubTrip();
    };
  }, [requestId, fetchStatusFallback]);

  // Firestore listener on pool when poolId is present
  useEffect(() => {
    const poolId = trip?.poolId;
    if (!poolId || !isFirebaseClientConfigured()) {
      if (!poolId) setPool(null);
      return;
    }

    let unsubPool: (() => void) | null = null;
    let active = true;

    ensureSignedIn()
      .then(() => {
        if (!active) return;
        const db = getClientDb();
        unsubPool = onSnapshot(
          doc(db, "pools", poolId),
          (snap) => {
            if (!snap.exists()) {
              setPool(null);
              return;
            }
            setPool({ ...(snap.data() as Pool), id: snap.id });
          },
          () => {}
        );
      })
      .catch(() => {});

    return () => {
      active = false;
      if (unsubPool) unsubPool();
    };
  }, [trip?.poolId]);

  // Matching tick every 30 s while waiting or open (FR-P5)
  useEffect(() => {
    if (!trip?.stationId) return;
    if (trip.status === "cancelled" || trip.status === "solo" || pool?.status === "completed") {
      return;
    }
    const stopTick = setVisibleInterval(() => {
      void authedFetch("/api/match/tick", {
        method: "POST",
        body: JSON.stringify({ station_id: trip.stationId }),
      });
    }, 30_000);
    return stopTick;
  }, [trip?.stationId, trip?.status, pool?.status]);

  const handleSolo = async () => {
    await authedFetch(`/api/trips/${requestId}`, {
      method: "PATCH",
      body: JSON.stringify({ status: "solo" }),
    });
    void fetchStatusFallback();
  };

  const handlePlatePhoto = async (file: File) => {
    if (!pool) return;
    setPlateBusy(true);
    setPlateFeedback(null);
    try {
      const uploaded = await uploadPhoto("plates", file);
      const res = await authedFetch(`/api/pools/${pool.id}/plate`, {
        method: "POST",
        body: JSON.stringify({ photo_path: uploaded.path }),
      });
      const data = await res.json();
      if (!res.ok) {
        setShowManualPlate(true);
        setPlateFeedback(data.error || "Enter the plate manually.");
      } else {
        setPlateFeedback(data.message);
      }
      void fetchStatusFallback();
    } catch {
      setShowManualPlate(true);
      setPlateFeedback("Storage upload unavailable — enter the plate manually below.");
    } finally {
      setPlateBusy(false);
    }
  };

  const handleManualPlate = async () => {
    if (!pool || !plateInput.trim()) return;
    setPlateBusy(true);
    try {
      const res = await authedFetch(`/api/pools/${pool.id}/plate`, {
        method: "POST",
        body: JSON.stringify({ manual_plate: plateInput.trim() }),
      });
      const data = await res.json();
      setPlateFeedback(data.message || data.error);
      void fetchStatusFallback();
    } finally {
      setPlateBusy(false);
    }
  };

  const handleMeterPhoto = async (file: File) => {
    if (!pool) return;
    setMeterBusy(true);
    setMeterFeedback(null);
    try {
      const uploaded = await uploadPhoto("meters", file);
      const res = await authedFetch(`/api/pools/${pool.id}/meter`, {
        method: "POST",
        body: JSON.stringify({ photo_path: uploaded.path }),
      });
      const data = await res.json();
      if (!res.ok) {
        setShowManualMeter(true);
        setMeterFeedback(data.error || "Type the meter fare below.");
      } else {
        setMeterFeedback(`Split completed for ₹${data.meter_fare}.`);
      }
      void fetchStatusFallback();
    } catch {
      setShowManualMeter(true);
      setMeterFeedback("Storage upload unavailable — enter the meter fare manually below.");
    } finally {
      setMeterBusy(false);
    }
  };

  const handleManualMeter = async () => {
    if (!pool || !meterInput.trim()) return;
    setMeterBusy(true);
    try {
      const res = await authedFetch(`/api/pools/${pool.id}/meter`, {
        method: "POST",
        body: JSON.stringify({ manual_fare: Number(meterInput) }),
      });
      const data = await res.json();
      if (!res.ok) {
        setMeterFeedback(data.error || "Invalid fare");
      } else {
        setMeterFeedback(`Split completed for ₹${data.meter_fare}.`);
      }
      void fetchStatusFallback();
    } finally {
      setMeterBusy(false);
    }
  };

  if (loading) {
    return (
      <AppShell>
        <div className="flex items-center justify-center py-20">
          <Loader2 className="h-6 w-6 animate-spin text-neutral-500" />
        </div>
      </AppShell>
    );
  }

  if (missing || !trip) {
    return (
      <AppShell>
        <div className="mx-auto max-w-lg rounded-squircle border border-neutral-200 bg-neutral-50 p-8 text-center">
          <XCircle className="mx-auto h-10 w-10 text-neutral-400" />
          <h1 className="mt-3 text-xl font-medium">
            This ride request no longer exists
          </h1>
          <p className="mt-1 text-sm text-neutral-600">
            It may have been cleared during a demo reset.
          </p>
          <Link
            href="/pool"
            className="mt-5 inline-flex min-h-[48px] items-center justify-center rounded-2xl border-2 border-neutral-950 bg-acid px-5 text-sm font-medium text-neutral-950"
          >
            Request a new ride
          </Link>
        </div>
      </AppShell>
    );
  }

  const station = getStationById(trip.stationId);
  const myMember = pool?.members.find((m) => m.requestId === trip.id);
  const stage =
    pool?.status === "completed"
      ? "completed"
      : pool?.status === "booked" || pool?.status === "in_trip"
        ? "booked"
        : pool?.status === "open"
          ? "matched"
          : "waiting";

  return (
    <AppShell>
      <div className="mx-auto max-w-2xl space-y-6">
        {/* Status Banner */}
        <div className="rounded-squircle border-2 border-neutral-950 bg-white p-5 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-acid px-3 py-1 text-xs font-semibold text-neutral-950">
                {trip.status === "cancelled" && trip.expired
                  ? "Window expired"
                  : trip.status === "solo"
                    ? "Solo auto chosen"
                    : stage === "completed"
                      ? t(locale, "completed")
                      : stage === "booked"
                        ? t(locale, "booked")
                        : stage === "matched"
                          ? t(locale, "matched")
                          : t(locale, "waiting")}
              </span>
              {(trip.isSimulated || pool?.isSimulated) && <SimulatedBadge />}
            </div>

            {trip.confirmationText && (
              <button
                type="button"
                onClick={() =>
                  void playSpokenConfirmation(trip.confirmationText, trip.language)
                }
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-full border border-neutral-300 px-3 text-xs font-medium hover:border-neutral-950"
              >
                <Volume2 className="h-3.5 w-3.5" />
                <span>Hear confirmation</span>
              </button>
            )}
          </div>

          <h1 className="mt-3 text-2xl font-medium tracking-brand">
            {trip.direction === "from_station"
              ? `${station?.name || trip.stationId} → ${trip.destinationName}`
              : `${trip.destinationName} → ${station?.name || trip.stationId}`}
          </h1>
          {trip.confirmationText && (
            <p className="mt-1 text-sm text-neutral-600">{trip.confirmationText}</p>
          )}

          {/* Expired state (FR-P8) */}
          {trip.status === "cancelled" && trip.expired && (
            <div className="mt-4 rounded-xl border border-amber-300 bg-amber-50 p-4">
              <p className="text-sm font-medium text-amber-950">
                Your wait window closed more than 5 minutes ago without a confirmed pool.
              </p>
              <Link
                href={`/pool?station=${encodeURIComponent(trip.stationId)}&dest=${encodeURIComponent(trip.destinationName)}`}
                className="mt-3 inline-flex min-h-[48px] items-center justify-center rounded-xl border-2 border-neutral-950 bg-acid px-4 text-sm font-medium text-neutral-950"
              >
                Request again
              </Link>
            </div>
          )}

          {/* Waiting actions (FR-P8) */}
          {trip.status === "waiting" && !pool && (
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl bg-neutral-50 p-3.5">
              <div className="flex items-center gap-2 text-sm text-neutral-700">
                <Clock className="h-4 w-4 text-neutral-500" />
                <span>
                  Direct {trip.directKm} km · Solo auto ≈ ₹{soloFare(trip.directKm)}
                </span>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={handleSolo}
                  className="min-h-[44px] rounded-xl border border-neutral-300 bg-white px-3.5 text-xs font-medium text-neutral-800 hover:border-neutral-950"
                >
                  {t(locale, "bookSolo")}
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Pool details & co-riders */}
        {pool && (
          <div className="space-y-4 rounded-squircle border border-neutral-200 bg-white p-5 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Users className="h-5 w-5 text-neutral-700" />
                <h2 className="text-lg font-medium">
                  Shared Auto Pool ({pool.members.length} riders · {pool.routeKm} km)
                </h2>
              </div>
              {myMember && (
                <div className="rounded-xl bg-acid px-3 py-1.5 text-sm font-semibold text-neutral-950">
                  Your share ₹{myMember.share}{" "}
                  <span className="font-normal">
                    (saves {myMember.savingPct}% vs ₹{myMember.soloFare} solo)
                  </span>
                </div>
              )}
            </div>

            {pool.driverPlate && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-950">
                <div>
                  <span className="font-semibold">
                    Driver: {pool.driverName || "Assigned Auto"}
                  </span>{" "}
                  · Plate <span className="font-mono font-bold">{pool.driverPlate}</span>
                </div>
                {pool.plateVerified === true && (
                  <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-800">
                    <CheckCircle2 className="h-4 w-4" /> Plate verified
                  </span>
                )}
              </div>
            )}

            {/* Drop / Pickup order with co-riders' first names only (NFR-13) */}
            <div className="divide-y divide-neutral-100 rounded-xl border border-neutral-200">
              {[...pool.members]
                .sort((a, b) => a.dropOrder - b.dropOrder)
                .map((m) => {
                  const isMe = m.requestId === trip.id;
                  return (
                    <div
                      key={m.requestId}
                      className={`flex flex-wrap items-center justify-between gap-2 px-4 py-3 ${
                        isMe ? "bg-yellow-50/70" : "bg-white"
                      }`}
                    >
                      <div>
                        <div className="flex items-center gap-2 text-sm font-medium">
                          <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-neutral-950 text-xs font-bold text-acid">
                            {m.dropOrder}
                          </span>
                          <span>
                            {m.firstName} {isMe ? "(You)" : ""}
                          </span>
                          <span className="text-neutral-400">→</span>
                          <span className="text-neutral-700">{m.destinationName}</span>
                        </div>
                        {pool.status === "completed" && m.explanation && (
                          <p className="mt-1 pl-8 text-xs text-neutral-600">
                            {m.explanation}
                          </p>
                        )}
                      </div>
                      <div className="text-right text-sm">
                        <span className="font-semibold">₹{m.share}</span>
                        <span className="ml-1.5 text-xs text-emerald-700">
                          −{m.savingPct}%
                        </span>
                      </div>
                    </div>
                  );
                })}
            </div>

            {station && (
              <PoolMap
                station={station}
                pools={[pool]}
                highlightRequestId={trip.id}
                className="h-[300px]"
              />
            )}

            {/* Plate Check (FR-P11) */}
            {(pool.status === "booked" || pool.status === "in_trip") && (
              <div className="rounded-xl border border-neutral-200 bg-neutral-50 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-sm font-medium">
                    <ShieldCheck className="h-4 w-4" />
                    <span>{t(locale, "checkPlate")}</span>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <label className="inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-xl border border-neutral-950 bg-white px-3.5 text-xs font-medium hover:bg-neutral-100">
                      <Camera className="h-4 w-4" />
                      <span>{plateBusy ? "Checking…" : "Snap plate photo"}</span>
                      <input
                        type="file"
                        accept="image/*"
                        capture="environment"
                        className="hidden"
                        disabled={plateBusy}
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) void handlePlatePhoto(f);
                        }}
                      />
                    </label>
                    <button
                      type="button"
                      onClick={() => setShowManualPlate((v) => !v)}
                      className="min-h-[44px] rounded-xl border border-neutral-300 bg-white px-3 text-xs font-medium"
                    >
                      Type plate
                    </button>
                  </div>
                </div>

                {showManualPlate && (
                  <div className="mt-3 flex gap-2">
                    <input
                      type="text"
                      value={plateInput}
                      onChange={(e) => setPlateInput(e.target.value)}
                      placeholder="e.g. MH12AB1234"
                      className="min-h-[44px] flex-1 rounded-xl border border-neutral-300 px-3 text-sm uppercase"
                    />
                    <button
                      type="button"
                      disabled={plateBusy || !plateInput.trim()}
                      onClick={handleManualPlate}
                      className="min-h-[44px] rounded-xl bg-neutral-950 px-4 text-xs font-medium text-acid"
                    >
                      Verify
                    </button>
                  </div>
                )}

                {plateFeedback && (
                  <p
                    className={`mt-2 text-xs font-medium ${
                      pool.plateVerified === false
                        ? "text-rose-700"
                        : "text-emerald-800"
                    }`}
                  >
                    {plateFeedback}
                  </p>
                )}

                {pool.platePhotoPath && (
                  <SignedPhoto
                    path={pool.platePhotoPath}
                    alt="Auto number plate"
                    className="mt-3 h-28 w-auto"
                  />
                )}
              </div>
            )}

            {/* Meter Photo & Fare Split (FR-P9) */}
            {(pool.status === "booked" ||
              pool.status === "in_trip" ||
              pool.status === "completed") && (
              <div className="rounded-xl border border-neutral-200 bg-neutral-50 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-sm font-medium">
                    <Receipt className="h-4 w-4" />
                    <span>
                      {pool.status === "completed"
                        ? `Final meter fare: ₹${pool.meterFare ?? pool.estFare}`
                        : t(locale, "snapMeter")}
                    </span>
                  </div>
                  {pool.status !== "completed" && (
                    <div className="flex flex-wrap gap-2">
                      <label className="inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-xl border-2 border-neutral-950 bg-acid px-3.5 text-xs font-medium text-neutral-950">
                        <Camera className="h-4 w-4" />
                        <span>{meterBusy ? "Reading…" : "Snap meter"}</span>
                        <input
                          type="file"
                          accept="image/*"
                          capture="environment"
                          className="hidden"
                          disabled={meterBusy}
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            if (f) void handleMeterPhoto(f);
                          }}
                        />
                      </label>
                      <button
                        type="button"
                        onClick={() => setShowManualMeter((v) => !v)}
                        className="min-h-[44px] rounded-xl border border-neutral-300 bg-white px-3 text-xs font-medium"
                      >
                        Type fare
                      </button>
                    </div>
                  )}
                </div>

                {showManualMeter && pool.status !== "completed" && (
                  <div className="mt-3 flex gap-2">
                    <input
                      type="number"
                      min={15}
                      max={2500}
                      value={meterInput}
                      onChange={(e) => setMeterInput(e.target.value)}
                      placeholder="Meter ₹ (e.g. 92)"
                      className="min-h-[44px] flex-1 rounded-xl border border-neutral-300 px-3 text-sm"
                    />
                    <button
                      type="button"
                      disabled={meterBusy || !meterInput.trim()}
                      onClick={handleManualMeter}
                      className="min-h-[44px] rounded-xl bg-neutral-950 px-4 text-xs font-medium text-acid"
                    >
                      Split ₹
                    </button>
                  </div>
                )}

                {meterFeedback && (
                  <p className="mt-2 text-xs font-medium text-neutral-700">
                    {meterFeedback}
                  </p>
                )}

                {pool.meterPhotoPath && (
                  <SignedPhoto
                    path={pool.meterPhotoPath}
                    alt="Auto meter reading"
                    className="mt-3 h-28 w-auto"
                  />
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </AppShell>
  );
}
