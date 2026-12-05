"use client";

import { useEffect, useRef } from "react";
import maplibregl from "maplibre-gl";
import { attachMapAttribution, resolveBaseMapStyle } from "@/lib/base-map";
import { CONFIG } from "@/lib/config";
import { bearingDeg, destinationPoint } from "@/lib/geo";
import type { Pool, Station, TripRequest } from "@/lib/types";

interface PoolMapProps {
  station: Station;
  pools: Pool[];
  waitingRequests?: TripRequest[];
  highlightRequestId?: string;
  selectedPoolId?: string | null;
  onSelectPool?: (poolId: string) => void;
  className?: string;
}

const POOL_COLORS = ["#0a0a0a", "#e4007c", "#00a3b4", "#7b2d8e", "#d4a106"];

function buildWedgePolygon(
  origin: { lat: number; lng: number },
  centerBearing: number,
  halfAngleDeg: number,
  radiusM: number
): [number, number][] {
  const coords: [number, number][] = [[origin.lng, origin.lat]];
  const steps = 16;
  for (let i = 0; i <= steps; i++) {
    const deg =
      centerBearing - halfAngleDeg + (2 * halfAngleDeg * i) / steps;
    const pt = destinationPoint(origin, radiusM, (deg + 360) % 360);
    coords.push([pt.lng, pt.lat]);
  }
  coords.push([origin.lng, origin.lat]);
  return coords;
}

export function PoolMap({
  station,
  pools,
  waitingRequests = [],
  highlightRequestId,
  selectedPoolId,
  onSelectPool,
  className = "h-[340px]",
}: PoolMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const markersRef = useRef<maplibregl.Marker[]>([]);

  useEffect(() => {
    if (!containerRef.current) return;
    let disposed = false;
    let cleanupAttr: (() => void) | null = null;

    resolveBaseMapStyle().then((setup) => {
      if (disposed || !containerRef.current) return;
      const map = new maplibregl.Map({
        container: containerRef.current,
        style: setup.style,
        center: [station.lng, station.lat],
        zoom: 13.3,
        attributionControl: false,
      });
      map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
      cleanupAttr = attachMapAttribution(map, setup);
      mapRef.current = map;
    });

    return () => {
      disposed = true;
      for (const m of markersRef.current) m.remove();
      markersRef.current = [];
      if (cleanupAttr) cleanupAttr();
      if (mapRef.current) {
        mapRef.current.remove();
        mapRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    let cancelled = false;

    const renderOverlays = async () => {
      if (!map.isStyleLoaded()) {
        map.once("load", () => {
          if (!cancelled) void renderOverlays();
        });
        return;
      }

      // Clear previous markers
      for (const m of markersRef.current) m.remove();
      markersRef.current = [];

      // Station marker
      const stEl = document.createElement("div");
      stEl.className =
        "flex h-8 w-8 items-center justify-center rounded-full border-2 border-neutral-950 bg-[#fffb00] text-xs font-bold text-neutral-950 shadow-md";
      stEl.textContent = "M";
      stEl.title = `${station.name} Metro`;
      markersRef.current.push(
        new maplibregl.Marker({ element: stEl })
          .setLngLat([station.lng, station.lat])
          .addTo(map)
      );

      // Waiting riders markers
      for (const req of waitingRequests) {
        const el = document.createElement("div");
        el.className =
          "flex h-6 w-6 items-center justify-center rounded-full border border-neutral-900 bg-white text-[10px] font-semibold text-neutral-900 shadow";
        el.textContent = req.firstName.slice(0, 1).toUpperCase();
        el.title = `${req.firstName} → ${req.destinationName}`;
        markersRef.current.push(
          new maplibregl.Marker({ element: el })
            .setLngLat([req.lng, req.lat])
            .addTo(map)
        );
      }

      // Fetch road routes for displayed pools (up to 8)
      const activePools = pools.slice(0, 8);
      const routeFeatures: GeoJSON.Feature[] = [];
      const wedgeFeatures: GeoJSON.Feature[] = [];
      const bounds = new maplibregl.LngLatBounds(
        [station.lng, station.lat],
        [station.lng, station.lat]
      );

      for (const req of waitingRequests) {
        bounds.extend([req.lng, req.lat]);
      }

      await Promise.all(
        activePools.map(async (pool, idx) => {
          const ordered = [...pool.members].sort(
            (a, b) => a.dropOrder - b.dropOrder
          );
          if (ordered.length === 0) return;

          const color = POOL_COLORS[idx % POOL_COLORS.length]!;
          const isSelected = !selectedPoolId || selectedPoolId === pool.id;

          // Same-direction wedge zone (§5.5 FR-S5)
          const bearings = ordered.map((m) => bearingDeg(station, m));
          const meanSin =
            bearings.reduce((s, b) => s + Math.sin((b * Math.PI) / 180), 0) /
            bearings.length;
          const meanCos =
            bearings.reduce((s, b) => s + Math.cos((b * Math.PI) / 180), 0) /
            bearings.length;
          const meanBearing =
            (((Math.atan2(meanSin, meanCos) * 180) / Math.PI) + 360) % 360;
          const maxDistM = Math.max(
            1200,
            ...ordered.map((m) => (m.directKm / CONFIG.ROAD_FACTOR) * 1100)
          );
          wedgeFeatures.push({
            type: "Feature",
            properties: { color, opacity: isSelected ? 0.1 : 0.04 },
            geometry: {
              type: "Polygon",
              coordinates: [
                buildWedgePolygon(
                  station,
                  meanBearing,
                  CONFIG.BEARING_MAX_DEG / 2,
                  maxDistM
                ),
              ],
            },
          });

          const pts =
            pool.direction === "from_station"
              ? [station, ...ordered]
              : [...ordered, station];

          let lineCoords: [number, number][] = pts.map((p) => [p.lng, p.lat]);
          try {
            const res = await fetch("/api/route", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                points: pts.map((p) => ({ lat: p.lat, lng: p.lng })),
              }),
            });
            if (res.ok) {
              const data = (await res.json()) as {
                legs?: [number, number][][];
              };
              if (Array.isArray(data.legs) && data.legs.length > 0) {
                lineCoords = data.legs.flat();
              }
            }
          } catch {
            // Keep straight polyline fallback
          }

          if (cancelled) return;

          for (const c of lineCoords) bounds.extend(c);

          routeFeatures.push({
            type: "Feature",
            properties: {
              poolId: pool.id,
              color,
              width: isSelected ? 4 : 2.5,
              opacity: isSelected ? 0.95 : 0.45,
            },
            geometry: {
              type: "LineString",
              coordinates: lineCoords,
            },
          });

          for (const m of ordered) {
            const isOwnStop = highlightRequestId === m.requestId;
            const stopEl = document.createElement("button");
            stopEl.type = "button";
            stopEl.className = isOwnStop
              ? "flex items-center gap-1 rounded-full border-2 border-neutral-950 bg-[#fffb00] px-2 py-0.5 text-xs font-bold text-neutral-950 shadow-md"
              : "flex items-center gap-1 rounded-full border border-neutral-900 bg-neutral-950 px-2 py-0.5 text-[11px] font-medium text-white shadow";
            stopEl.textContent = `${m.dropOrder}. ${m.firstName} · ₹${m.share}`;
            stopEl.onclick = () => onSelectPool?.(pool.id);
            markersRef.current.push(
              new maplibregl.Marker({ element: stopEl })
                .setLngLat([m.lng, m.lat])
                .addTo(map)
            );
          }
        })
      );

      if (cancelled) return;

      const wedgeSource = map.getSource("pool-wedges") as
        | maplibregl.GeoJSONSource
        | undefined;
      const wedgeData: GeoJSON.FeatureCollection = {
        type: "FeatureCollection",
        features: wedgeFeatures,
      };
      if (wedgeSource) {
        wedgeSource.setData(wedgeData);
      } else {
        map.addSource("pool-wedges", { type: "geojson", data: wedgeData });
        map.addLayer({
          id: "pool-wedges-fill",
          type: "fill",
          source: "pool-wedges",
          paint: {
            "fill-color": ["get", "color"],
            "fill-opacity": ["get", "opacity"],
          },
        });
      }

      const routeSource = map.getSource("pool-routes") as
        | maplibregl.GeoJSONSource
        | undefined;
      const routeData: GeoJSON.FeatureCollection = {
        type: "FeatureCollection",
        features: routeFeatures,
      };
      if (routeSource) {
        routeSource.setData(routeData);
      } else {
        map.addSource("pool-routes", { type: "geojson", data: routeData });
        map.addLayer({
          id: "pool-routes-line",
          type: "line",
          source: "pool-routes",
          layout: { "line-cap": "round", "line-join": "round" },
          paint: {
            "line-color": ["get", "color"],
            "line-width": ["get", "width"],
            "line-opacity": ["get", "opacity"],
          },
        });
      }

      if (!bounds.isEmpty() && (activePools.length > 0 || waitingRequests.length > 0)) {
        map.fitBounds(bounds, { padding: 48, maxZoom: 15, duration: 500 });
      } else {
        map.easeTo({ center: [station.lng, station.lat], zoom: 13.3, duration: 400 });
      }
    };

    void renderOverlays();
    return () => {
      cancelled = true;
    };
  }, [station, pools, waitingRequests, highlightRequestId, selectedPoolId, onSelectPool]);

  return (
    <div className={`relative w-full overflow-hidden rounded-squircle border border-neutral-200 ${className}`}>
      {/* MapLibre gotcha (§6.16): h-full w-full inside a sized parent */}
      <div ref={containerRef} className="h-full w-full" />
    </div>
  );
}
