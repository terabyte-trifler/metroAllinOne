"use client";

import { CheckCircle2, XCircle } from "lucide-react";
import { SimulatedBadge } from "./SimulatedBadge";
import type { DecisionLog, Pool } from "@/lib/types";

interface PoolExplainerProps {
  pool: Pool | null;
  decisions: DecisionLog[];
}

export function PoolExplainer({ pool, decisions }: PoolExplainerProps) {
  const recentRejections = decisions
    .filter((d) => d.kind === "rejected")
    .slice(0, 4);

  return (
    <div className="space-y-4 rounded-squircle border border-neutral-200 bg-white p-4">
      <h3 className="text-sm font-semibold uppercase tracking-wider text-neutral-600">
        How this pool was made
      </h3>

      {pool ? (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="rounded-md bg-neutral-950 px-2 py-0.5 font-mono text-xs text-acid">
                {pool.id.slice(0, 8)}
              </span>
              <span className="text-sm font-medium capitalize">
                {pool.status.replace("_", " ")} · {pool.members.length} riders
              </span>
              {pool.isSimulated && <SimulatedBadge />}
            </div>
            <span className="text-sm font-semibold">
              {pool.routeKm} km · ₹{pool.meterFare ?? pool.estFare}
            </span>
          </div>

          {/* Deterministic Win Conditions */}
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-2.5 text-xs">
              <div className="flex items-center gap-1 font-semibold text-emerald-900">
                <CheckCircle2 className="h-3.5 w-3.5" /> Detour ≤ 1.30×
              </div>
              <div className="mt-1 text-emerald-800">
                Max{" "}
                {Math.max(...pool.members.map((m) => m.detourRatio)).toFixed(2)}×
              </div>
            </div>
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-2.5 text-xs">
              <div className="flex items-center gap-1 font-semibold text-emerald-900">
                <CheckCircle2 className="h-3.5 w-3.5" /> Savings ≥ 15%
              </div>
              <div className="mt-1 text-emerald-800">
                Min {Math.min(...pool.members.map((m) => m.savingPct))}% saved
              </div>
            </div>
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-2.5 text-xs">
              <div className="flex items-center gap-1 font-semibold text-emerald-900">
                <CheckCircle2 className="h-3.5 w-3.5" /> Driver ₹/km win
              </div>
              <div className="mt-1 text-emerald-800">
                ₹{(pool.estFare / Math.max(0.2, pool.routeKm)).toFixed(1)}/km
              </div>
            </div>
          </div>

          <p className="rounded-xl bg-neutral-50 px-3 py-2 text-xs text-neutral-700">
            <span className="font-medium">Review note:</span> {pool.reviewReason}
          </p>
        </div>
      ) : (
        <p className="text-sm text-neutral-500">
          Select a pool on the map or board to inspect its detour, savings, and driver ₹/km checks.
        </p>
      )}

      {recentRejections.length > 0 && (
        <div className="border-t border-neutral-100 pt-3">
          <p className="text-xs font-semibold uppercase tracking-wider text-neutral-500">
            Recent candidate rejections
          </p>
          <ul className="mt-2 space-y-1.5">
            {recentRejections.map((rej) => (
              <li
                key={rej.id}
                className="flex items-start gap-2 rounded-lg bg-rose-50/60 px-2.5 py-1.5 text-xs text-rose-950"
              >
                <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-600" />
                <div>
                  <span className="font-medium">
                    {rej.riderNames?.join(" + ") || "Candidate"}:
                  </span>{" "}
                  <span>{rej.reason}</span>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
