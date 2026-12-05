"use client";

import { useCallback, useEffect, useState } from "react";
import { Car, CheckCircle2, Loader2, Users } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { SimulatedBadge } from "@/components/SimulatedBadge";
import { DriverDemandAlerts } from "@/components/gate/DriverDemandAlerts";
import { useStationId, useUiLocale } from "@/lib/client-session";
import { authedFetch } from "@/lib/firebase-client";
import { t } from "@/lib/i18n";
import { playSpokenConfirmation } from "@/lib/media";
import { getStationById } from "@/lib/metro-stations";
import type { Pool } from "@/lib/types";
import { setVisibleInterval } from "@/lib/visible-interval";

export default function DriverPage() {
  const [stationId, setStationId] = useStationId();
  const [locale] = useUiLocale();

  const [driverName, setDriverName] = useState("Ramesh Kadam");
  const [driverPlate, setDriverPlate] = useState("MH12AB1234");
  const [pools, setPools] = useState<Pool[]>([]);
  const [loading, setLoading] = useState(true);
  const [acceptingId, setAcceptingId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem("lm_driver_profile");
      if (saved) {
        const parsed = JSON.parse(saved) as { name?: string; plate?: string };
        if (parsed.name) setDriverName(parsed.name);
        if (parsed.plate) setDriverPlate(parsed.plate);
      }
    } catch {
      // ignore
    }
  }, []);

  const saveProfile = (name: string, plate: string) => {
    try {
      window.localStorage.setItem(
        "lm_driver_profile",
        JSON.stringify({ name, plate })
      );
    } catch {
      // ignore
    }
  };

  const fetchPools = useCallback(async () => {
    try {
      const res = await authedFetch(
        `/api/driver/pools?station_id=${encodeURIComponent(stationId)}`
      );
      if (res.ok) {
        const data = (await res.json()) as { pools?: Pool[] };
        setPools(data.pools || []);
      }
    } finally {
      setLoading(false);
    }
  }, [stationId]);

  useEffect(() => {
    setLoading(true);
    void fetchPools();
    const stop = setVisibleInterval(() => void fetchPools(), 5_000); // Polled every 5 s per FR-DR1
    return stop;
  }, [fetchPools]);

  const handleAccept = async (poolId: string) => {
    setAcceptingId(poolId);
    setFeedback(null);
    saveProfile(driverName, driverPlate);

    try {
      const res = await authedFetch("/api/drivers/me/accept", {
        method: "POST",
        body: JSON.stringify({
          pool_id: poolId,
          name: driverName.trim() || "Ramesh Kadam",
          plate: driverPlate.trim() || "MH12AB1234",
        }),
      });
      const data = await res.json();
      if (res.status === 409) {
        setFeedback("Pool was already taken by another driver.");
      } else if (!res.ok) {
        setFeedback(data.error || "Could not accept pool.");
      } else {
        setFeedback(data.briefing_text || "Pool accepted!");
        if (data.briefing_text) {
          void playSpokenConfirmation(data.briefing_text, "English");
        }
      }
      void fetchPools();
    } finally {
      setAcceptingId(null);
    }
  };

  const station = getStationById(stationId);

  return (
    <AppShell>
      <div className="mx-auto max-w-2xl space-y-6">
        <div>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-acid px-3 py-1 text-xs font-semibold text-neutral-950">
            <Car className="h-3.5 w-3.5" />
            <span>{t(locale, "driverView")}</span>
          </span>
          <h1 className="mt-2 text-3xl font-medium tracking-brand">
            Guaranteed Shared Pools · {station?.name || stationId}
          </h1>
          <p className="mt-1 text-sm text-neutral-600">
            Higher ₹/km than solo trips, pre-matched stops in one direction.
          </p>
        </div>

        {/* Driver Identity Bar */}
        <div className="grid grid-cols-1 gap-3 rounded-squircle border border-neutral-200 bg-neutral-50 p-4 sm:grid-cols-2">
          <div>
            <label className="block text-xs font-medium uppercase tracking-wider text-neutral-500">
              Driver Name
            </label>
            <input
              type="text"
              value={driverName}
              onChange={(e) => {
                setDriverName(e.target.value);
                saveProfile(e.target.value, driverPlate);
              }}
              className="mt-1 min-h-[48px] w-full rounded-xl border border-neutral-300 bg-white px-3 text-sm font-medium"
            />
          </div>
          <div>
            <label className="block text-xs font-medium uppercase tracking-wider text-neutral-500">
              Auto Number Plate
            </label>
            <input
              type="text"
              value={driverPlate}
              onChange={(e) => {
                const up = e.target.value.toUpperCase();
                setDriverPlate(up);
                saveProfile(driverName, up);
              }}
              className="mt-1 min-h-[48px] w-full rounded-xl border border-neutral-300 bg-white px-3 font-mono text-sm font-bold uppercase"
            />
          </div>
        </div>

        {/* Gate Counter Rush Alerts (FR-DR3) */}
        <DriverDemandAlerts
          stationId={stationId}
          onSelectStation={(nextId) => setStationId(nextId)}
        />

        {feedback && (
          <div className="rounded-squircle border border-emerald-300 bg-emerald-50 p-4 text-sm font-medium text-emerald-950">
            {feedback}
          </div>
        )}

        {/* Pools List */}
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-medium">
              Pools at {station?.name || stationId} ({pools.length})
            </h2>
          </div>

          {loading ? (
            <div className="flex items-center justify-center py-12">
              <Loader2 className="h-6 w-6 animate-spin text-neutral-400" />
            </div>
          ) : pools.length === 0 ? (
            <div className="rounded-squircle border border-neutral-200 bg-neutral-50 p-8 text-center text-sm text-neutral-600">
              No pools awaiting a driver at this station right now. Try spawning demo riders in Station Control or switching stations.
            </div>
          ) : (
            pools.map((pool) => {
              const ordered = [...pool.members].sort(
                (a, b) => a.dropOrder - b.dropOrder
              );
              const rsPerKm = (
                pool.estFare / Math.max(0.2, pool.routeKm)
              ).toFixed(1);
              const alreadyAccepted = Boolean(pool.driverId);
              const toStation = pool.direction === "to_station";
              const stationName =
                getStationById(pool.stationId)?.name || station?.name || "Station";
              // Source → destination for the whole trip, in stop order.
              const routeStops = toStation
                ? [...ordered.map((m) => m.destinationName), `${stationName} Metro`]
                : [`${stationName} Metro`, ...ordered.map((m) => m.destinationName)];

              return (
                <div
                  key={pool.id}
                  className="rounded-squircle border border-neutral-200 bg-white p-5 shadow-sm"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Users className="h-4 w-4 text-neutral-700" />
                      <span className="text-base font-semibold">
                        {pool.members.length} riders · {pool.routeKm} km
                      </span>
                      {pool.isSimulated && <SimulatedBadge />}
                    </div>
                    <div className="rounded-xl bg-acid px-3 py-1 text-sm font-bold text-neutral-950">
                      ₹{pool.estFare}{" "}
                      <span className="text-xs font-medium">
                        (₹{rsPerKm}/km)
                      </span>
                    </div>
                  </div>

                  <div className="mt-3 rounded-lg border border-neutral-200 px-3 py-2 text-xs text-neutral-700">
                    <span className="mr-1.5 rounded bg-neutral-950 px-1.5 py-0.5 font-semibold uppercase tracking-wide text-acid">
                      {toStation ? "To metro" : "From metro"}
                    </span>
                    {routeStops.join(" → ")}
                  </div>

                  <ol className="mt-2 space-y-1.5 text-sm">
                    {ordered.map((m) => (
                      <li
                        key={m.requestId}
                        className="flex items-center justify-between rounded-lg bg-neutral-50 px-3 py-2"
                      >
                        <span>
                          <strong className="mr-1.5">
                            {toStation ? "Pickup" : "Drop"} {m.dropOrder} ·
                          </strong>
                          {m.firstName} — {m.destinationName}
                        </span>
                        <span className="text-xs font-medium text-neutral-600">
                          ₹{m.share}
                        </span>
                      </li>
                    ))}
                  </ol>

                  <div className="mt-4 flex items-center justify-end">
                    {alreadyAccepted ? (
                      <span className="inline-flex min-h-[48px] items-center gap-1.5 rounded-xl border border-emerald-300 bg-emerald-50 px-4 text-sm font-semibold text-emerald-900">
                        <CheckCircle2 className="h-4 w-4" />
                        <span>Assigned to you ({pool.driverPlate})</span>
                      </span>
                    ) : (
                      <button
                        type="button"
                        disabled={acceptingId === pool.id}
                        onClick={() => void handleAccept(pool.id)}
                        className="min-h-[48px] rounded-2xl border-2 border-neutral-950 bg-acid px-6 text-sm font-semibold text-neutral-950 transition hover:bg-yellow-300 disabled:opacity-50"
                      >
                        {acceptingId === pool.id
                          ? "Accepting…"
                          : "Accept Pool"}
                      </button>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </section>
      </div>
    </AppShell>
  );
}
