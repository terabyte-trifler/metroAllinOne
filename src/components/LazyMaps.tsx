"use client";

import dynamic from "next/dynamic";

/**
 * MapLibre (~1 MB of JS) loads after the page is interactive instead of blocking
 * hydration. Each placeholder reserves the map's height so nothing shifts when it mounts.
 */
function MapPlaceholder({ height }: { height: number }) {
  return (
    <div
      className="w-full animate-pulse rounded-squircle border border-neutral-200 bg-neutral-100"
      style={{ height }}
      aria-label="Loading map"
    />
  );
}

export const BusMap = dynamic(() => import("./BusMap").then((m) => m.BusMap), {
  ssr: false,
  loading: () => <MapPlaceholder height={440} />,
});

export const PoolMap = dynamic(() => import("./PoolMap").then((m) => m.PoolMap), {
  ssr: false,
  loading: () => <MapPlaceholder height={340} />,
});

export const ParkingSpotPicker = dynamic(
  () => import("./ParkingSpotPicker").then((m) => m.ParkingSpotPicker),
  { ssr: false, loading: () => <MapPlaceholder height={400} /> }
);
