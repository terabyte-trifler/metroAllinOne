"use client";

import {
  LINE_COLORS,
  LINE_SEQUENCE,
  STATION_BY_ID,
} from "@/lib/metro-stations";
import type { MetroLine } from "@/lib/types";

interface NetworkGraphProps {
  selectedStationId: string;
  onSelectStation: (stationId: string) => void;
}

const LINES: Array<{ line: MetroLine; label: string }> = [
  { line: "Pink", label: "Pink Line 3 (Maan – District Court)" },
  { line: "Purple", label: "Purple Line 1 (Bhakti Shakti – Katraj)" },
  { line: "Aqua", label: "Aqua Line 2 (Chandani Chowk – Ramwadi)" },
];

export function NetworkGraph({
  selectedStationId,
  onSelectStation,
}: NetworkGraphProps) {
  return (
    <div className="space-y-5 rounded-squircle border border-neutral-200 bg-white p-5 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-lg font-medium tracking-brand">
            Pune Metro Network Schematic (61 Stations · 46 Open)
          </h2>
          <p className="text-xs text-neutral-600">
            All three lines interchange at <strong>District Court</strong>. Solid nodes are open; dashed nodes are under construction.
          </p>
        </div>
        <div className="flex items-center gap-3 text-xs text-neutral-600">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-3 w-3 rounded-full bg-neutral-900" /> Open
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-3 w-3 rounded-full border-2 border-dashed border-neutral-400 bg-white" />{" "}
            Under construction
          </span>
        </div>
      </div>

      <div className="space-y-6">
        {LINES.map(({ line, label }) => {
          const color = LINE_COLORS[line];
          const seq = LINE_SEQUENCE[line];
          return (
            <div key={line} className="space-y-2">
              <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider">
                <span
                  className="h-3 w-3 rounded-full"
                  style={{ backgroundColor: color }}
                />
                <span>{label}</span>
              </div>

              <div className="overflow-x-auto rounded-2xl border border-neutral-100 bg-neutral-50/70 p-4">
                <div className="flex min-w-max items-start gap-0">
                  {seq.map((stId, idx) => {
                    const st = STATION_BY_ID.get(stId);
                    if (!st) return null;
                    const isOpen = st.status === "open";
                    const isInterchange = st.id === "district-court";
                    const isSelected = st.id === selectedStationId;

                    return (
                      <div key={`${line}-${stId}`} className="flex items-center">
                        <button
                          type="button"
                          disabled={!isOpen}
                          onClick={() => isOpen && onSelectStation(st.id)}
                          className={`group flex w-24 flex-col items-center text-center ${
                            isOpen ? "cursor-pointer" : "cursor-default opacity-60"
                          }`}
                          title={`${st.name}${isOpen ? "" : " (Under construction)"}`}
                        >
                          <div className="relative flex h-7 w-full items-center justify-center">
                            {idx > 0 && (
                              <span
                                className="absolute left-0 right-1/2 h-1"
                                style={{ backgroundColor: color }}
                              />
                            )}
                            {idx < seq.length - 1 && (
                              <span
                                className="absolute left-1/2 right-0 h-1"
                                style={{ backgroundColor: color }}
                              />
                            )}
                            <span
                              className={`relative z-10 inline-block rounded-full transition ${
                                isSelected
                                  ? "h-5 w-5 ring-4 ring-acid"
                                  : isInterchange
                                    ? "h-4 w-4 ring-2 ring-neutral-950"
                                    : "h-3.5 w-3.5"
                              }`}
                              style={{
                                backgroundColor: isOpen ? color : "#ffffff",
                                border: isOpen
                                  ? "2px solid #ffffff"
                                  : `2px dashed ${color}`,
                              }}
                            />
                          </div>
                          <span
                            className={`mt-1.5 line-clamp-2 px-1 text-[10px] leading-tight ${
                              isSelected || isInterchange
                                ? "font-bold text-neutral-950"
                                : "font-medium text-neutral-700"
                            }`}
                          >
                            {st.name}
                          </span>
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
