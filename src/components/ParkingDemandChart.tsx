"use client";

import { useState } from "react";
import type { StationParkingDemand } from "@/lib/parking-availability";

function fmtHour(h: number): string {
  return `${String(h).padStart(2, "0")}:00`;
}

export function ParkingDemandChart({
  demand,
  stationName,
}: {
  demand: StationParkingDemand | null;
  stationName: string;
}) {
  const [tableView, setTableView] = useState(false);

  if (!demand) return null;

  return (
    <div className="rounded-squircle border border-neutral-200 bg-white p-5 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-base font-medium tracking-brand">
            Usual Station Parking Occupancy · {stationName}
          </h3>
          <p className="text-xs text-neutral-600">
            Peak <strong>{fmtHour(demand.peakHour)}</strong> ({demand.peakPct}%) · Quiet{" "}
            <strong>{fmtHour(demand.quietHour)}</strong> ({demand.quietPct}%) · Next 3 hrs:{" "}
            {demand.next3Hours
              .map((x) => `${fmtHour(x.hour)} (${x.pct}%)`)
              .join(", ")}
          </p>
        </div>

        <button
          type="button"
          onClick={() => setTableView((v) => !v)}
          className="min-h-[36px] rounded-xl border border-neutral-300 bg-neutral-50 px-3 text-xs font-medium text-neutral-800 hover:border-neutral-950"
        >
          {tableView ? "Chart view" : "Table view"}
        </button>
      </div>

      {tableView ? (
        <div className="mt-4 max-h-60 overflow-y-auto rounded-xl border border-neutral-200">
          <table className="w-full text-left text-xs">
            <thead className="bg-neutral-50 text-neutral-600">
              <tr>
                <th className="px-3 py-2">Hour (IST)</th>
                <th className="px-3 py-2">Usual Occupancy</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-100">
              {demand.hourlyPct.map((pct, h) => (
                <tr key={h}>
                  <td className="px-3 py-1.5 font-mono">{fmtHour(h)}</td>
                  <td className="px-3 py-1.5 font-medium">{pct}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        /* Chart design (§4.4): single series #2a78d6, soft step #a9c8ee, columns <= 24 px wide with 4 px rounded tops, hover tooltips */
        <div className="mt-5 flex h-40 items-end justify-between gap-1 pt-4">
          {demand.hourlyPct.map((pct, h) => {
            const isNext3 = demand.next3Hours.some((x) => x.hour === h);
            return (
              <div
                key={h}
                className="group relative flex h-full flex-1 flex-col items-center justify-end"
              >
                <div className="pointer-events-none absolute -top-7 z-10 hidden whitespace-nowrap rounded bg-neutral-950 px-1.5 py-0.5 text-[10px] font-medium text-white group-hover:block">
                  {fmtHour(h)} · {pct}%
                </div>
                <div
                  className="w-full max-w-[20px] rounded-t-[4px] transition-all"
                  style={{
                    height: `${Math.max(4, pct)}%`,
                    backgroundColor: isNext3 ? "#2a78d6" : "#a9c8ee",
                  }}
                  title={`${fmtHour(h)}: ${pct}% full`}
                />
                {h % 3 === 0 && (
                  <span className="mt-1 font-mono text-[10px] text-neutral-500">
                    {String(h).padStart(2, "0")}
                  </span>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
