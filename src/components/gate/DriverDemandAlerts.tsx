"use client";

import { useCallback, useEffect, useState } from "react";
import { BellRing, Volume2, ArrowRight } from "lucide-react";
import { SimulatedBadge } from "@/components/SimulatedBadge";
import { authedFetch } from "@/lib/firebase-client";
import { playSpokenConfirmation } from "@/lib/media";
import type { DemandLevel, Language } from "@/lib/types";
import { setVisibleInterval } from "@/lib/visible-interval";

export interface DriverAlertItem {
  id: string;
  stationId: string;
  stationName: string;
  demand: DemandLevel;
  expectedRiders10: number;
  exitsPerMin: number;
  autosWaiting: number;
  standQueue: number;
  distanceM: number;
  message: Record<Language, string>;
  isSimulated?: boolean;
  createdAt: number;
}

interface DriverDemandAlertsProps {
  stationId: string;
  onSelectStation: (stationId: string) => void;
}

export function DriverDemandAlerts({
  stationId,
  onSelectStation,
}: DriverDemandAlertsProps) {
  const [alerts, setAlerts] = useState<DriverAlertItem[]>([]);
  const [lang, setLang] = useState<Language>("Marathi"); // Marathi default per FR-DR3

  const fetchAlerts = useCallback(async () => {
    try {
      const res = await authedFetch(
        `/api/driver/alerts?station_id=${encodeURIComponent(stationId)}`
      );
      if (res.ok) {
        const data = (await res.json()) as { alerts?: DriverAlertItem[] };
        setAlerts(data.alerts || []);
      }
    } catch {
      // ignore transient network failure
    }
  }, [stationId]);

  useEffect(() => {
    void fetchAlerts();
    const stop = setVisibleInterval(() => void fetchAlerts(), 15_000); // Polled every 15 s per FR-DR3
    return stop;
  }, [fetchAlerts]);

  if (alerts.length === 0) return null;

  return (
    <section className="space-y-3 rounded-squircle border-2 border-neutral-950 bg-amber-50/70 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <BellRing className="h-5 w-5 text-amber-700" />
          <h2 className="text-base font-semibold tracking-brand">
            Riders waiting near you (within 3 km)
          </h2>
        </div>

        <div className="inline-flex rounded-full border border-neutral-300 bg-white p-0.5 text-xs">
          {(["Marathi", "Hindi", "English"] as Language[]).map((l) => (
            <button
              key={l}
              type="button"
              onClick={() => setLang(l)}
              className={`rounded-full px-2.5 py-1 font-medium ${
                lang === l
                  ? "bg-neutral-950 text-acid"
                  : "text-neutral-600 hover:text-neutral-950"
              }`}
            >
              {l === "Marathi" ? "मराठी" : l === "Hindi" ? "हिंदी" : "EN"}
            </button>
          ))}
        </div>
      </div>

      <div className="space-y-2.5">
        {alerts.map((alert) => {
          const distLabel =
            alert.distanceM < 100
              ? "At your station"
              : `· ${(alert.distanceM / 1000).toFixed(1)} km away`;
          const msg =
            alert.message?.[lang] ||
            alert.message?.Marathi ||
            alert.message?.English ||
            "";

          return (
            <div
              key={alert.id}
              className="rounded-2xl border border-neutral-200 bg-white p-4 shadow-sm"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2 text-sm font-semibold">
                  <span>{alert.stationName}</span>
                  <span className="text-neutral-500">{distLabel}</span>
                  {alert.isSimulated && <SimulatedBadge />}
                </div>

                <span className="rounded-full bg-acid px-2.5 py-0.5 text-xs font-bold uppercase text-neutral-950">
                  {alert.demand} demand
                </span>
              </div>

              <div className="mt-2 flex flex-wrap gap-3 text-xs text-neutral-600">
                <span>~{alert.expectedRiders10} riders in 10 min</span>
                <span>·</span>
                <span>{alert.autosWaiting} autos at stand</span>
                <span>·</span>
                <span>{alert.exitsPerMin} people/min leaving</span>
              </div>

              <p className="mt-2.5 text-sm font-medium text-neutral-900">{msg}</p>

              <div className="mt-3 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => void playSpokenConfirmation(msg, lang)}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-neutral-900 bg-white px-3.5 text-xs font-medium hover:bg-neutral-50"
                >
                  <Volume2 className="h-4 w-4" />
                  <span>Hear it</span>
                </button>
                <button
                  type="button"
                  onClick={() => onSelectStation(alert.stationId)}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border-2 border-neutral-950 bg-acid px-3.5 text-xs font-medium text-neutral-950"
                >
                  <span>Show pools</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
