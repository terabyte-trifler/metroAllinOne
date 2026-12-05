"use client";

import { useState } from "react";
import { AlertTriangle, Clock } from "lucide-react";
import { authedFetch } from "@/lib/firebase-client";
import type { ParkingAvailabilityEstimate } from "@/lib/parking-availability";
import type { ReportLevel, VehicleType } from "@/lib/types";

interface ParkingAvailabilityProps {
  spaceId: string;
  vehicle: VehicleType;
  availability: ParkingAvailabilityEstimate;
  onReported?: () => void;
}

export function ParkingAvailability({
  spaceId,
  vehicle,
  availability,
  onReported,
}: ParkingAvailabilityProps) {
  const [freeCount, setFreeCount] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const submitReport = async (level: ReportLevel) => {
    setBusy(true);
    setMsg(null);
    try {
      const res = await authedFetch(`/api/parking/spaces/${spaceId}/reports`, {
        method: "POST",
        body: JSON.stringify({
          level,
          vehicle_type: vehicle,
          ...(freeCount.trim() !== "" ? { free_slots: Number(freeCount) } : {}),
        }),
      });
      const data = await res.json();
      if (res.status === 429) {
        setMsg("Please wait 5 minutes before reporting again on this space.");
      } else if (!res.ok) {
        setMsg(data.error || "Could not save report.");
      } else {
        setMsg("Thanks — live availability updated!");
        setFreeCount("");
        onReported?.();
      }
    } finally {
      setBusy(false);
    }
  };

  const statusColors: Record<string, string> = {
    available: "bg-emerald-100 text-emerald-900 border-emerald-300",
    filling: "bg-amber-100 text-amber-900 border-amber-300",
    full: "bg-rose-100 text-rose-900 border-rose-300",
    unknown: "bg-neutral-100 text-neutral-800 border-neutral-300",
  };

  return (
    <div className="space-y-2.5 rounded-xl border border-neutral-200 bg-neutral-50/80 p-3 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span
            className={`rounded-full border px-2.5 py-0.5 font-semibold capitalize ${
              statusColors[availability.status] || statusColors.unknown
            }`}
          >
            {availability.status === "filling"
              ? "Filling up"
              : availability.status}
          </span>
          <span className="font-semibold text-neutral-900">
            ~{availability.likelyFree} of {availability.totalSlots} likely free
          </span>
        </div>

        <span className="rounded-md border border-neutral-300 bg-white px-2 py-0.5 font-medium text-neutral-800">
          Confidence: <strong>{availability.confidence}/100</strong> (
          {availability.confidenceLabel})
        </span>
      </div>

      <p className="text-neutral-600">{availability.basis}</p>

      {(availability.conflict || availability.stale) && (
        <div className="flex items-center gap-1.5 font-medium text-amber-800">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
          <span>
            {availability.conflict
              ? "Conflicting Free & Full reports in last 30 min"
              : "Stale report (> 60 min old)"}
          </span>
        </div>
      )}

      {availability.recentReports.length > 0 && (
        <div className="flex flex-wrap gap-1.5 text-[11px] text-neutral-500">
          <Clock className="mt-0.5 h-3 w-3" />
          {availability.recentReports.map((r) => {
            const mins = Math.max(
              1,
              Math.round((Date.now() - r.createdAt) / 60_000)
            );
            return (
              <span
                key={r.id}
                className="rounded bg-white px-1.5 py-0.5 border border-neutral-200"
              >
                {r.byOwner ? "Owner" : "Rider"}: {r.level}
                {r.freeSlots !== null ? ` (${r.freeSlots} free)` : ""} · {mins}m ago
              </span>
            );
          })}
        </div>
      )}

      {/* Crowd report buttons (FR-K8) */}
      <div className="flex flex-wrap items-center gap-1.5 border-t border-neutral-200/80 pt-2">
        <span className="mr-1 font-medium text-neutral-600">Report now:</span>
        <button
          type="button"
          disabled={busy}
          onClick={() => void submitReport("free")}
          className="min-h-[34px] rounded-lg border border-emerald-300 bg-white px-2.5 font-medium text-emerald-900 hover:bg-emerald-50"
        >
          Free
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => void submitReport("filling")}
          className="min-h-[34px] rounded-lg border border-amber-300 bg-white px-2.5 font-medium text-amber-900 hover:bg-amber-50"
        >
          Filling up
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => void submitReport("full")}
          className="min-h-[34px] rounded-lg border border-rose-300 bg-white px-2.5 font-medium text-rose-900 hover:bg-rose-50"
        >
          Full
        </button>
        <input
          type="number"
          min={0}
          max={100}
          value={freeCount}
          onChange={(e) => setFreeCount(e.target.value)}
          placeholder="Slots?"
          className="h-[34px] w-16 rounded-lg border border-neutral-300 bg-white px-2 text-xs"
        />
      </div>

      {msg && <p className="font-medium text-neutral-800">{msg}</p>}
    </div>
  );
}
