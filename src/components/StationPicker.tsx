"use client";

import { MapPin } from "lucide-react";
import { LINE_COLORS, OPEN_STATIONS } from "@/lib/metro-stations";
import type { MetroLine, Station } from "@/lib/types";

interface StationPickerProps {
  value: string;
  onChange: (stationId: string) => void;
  stations?: Station[];
  className?: string;
}

const LINE_ORDER: MetroLine[] = ["Pink", "Purple", "Aqua"];

export function StationPicker({
  value,
  onChange,
  stations = OPEN_STATIONS,
  className = "",
}: StationPickerProps) {
  const current = stations.find((s) => s.id === value) || stations[0];
  const dotColor = current ? LINE_COLORS[current.line] : LINE_COLORS.Pink;

  return (
    <label
      className={`inline-flex min-h-[44px] items-center gap-2 rounded-full border border-neutral-200 bg-neutral-50 px-3 py-1.5 text-sm font-medium text-neutral-900 transition hover:border-neutral-400 ${className}`}
    >
      <span
        className="h-2.5 w-2.5 shrink-0 rounded-full"
        style={{ backgroundColor: dotColor }}
        aria-hidden="true"
      />
      <MapPin className="h-3.5 w-3.5 shrink-0 text-neutral-500" />
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-label="Select Pune Metro station"
        className="max-w-[200px] truncate bg-transparent pr-1 text-sm font-medium text-neutral-900 focus:outline-none sm:max-w-[260px]"
      >
        {LINE_ORDER.map((line) => {
          const group = stations.filter((s) => s.line === line);
          if (group.length === 0) return null;
          return (
            <optgroup key={line} label={`${line} Line (${group.length})`}>
              {group.map((st) => (
                <option key={st.id} value={st.id}>
                  {st.name}
                </option>
              ))}
            </optgroup>
          );
        })}
      </select>
    </label>
  );
}
