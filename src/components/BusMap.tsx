"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import maplibregl from "maplibre-gl";
import { Bus, Layers } from "lucide-react";
import { attachMapAttribution, resolveBaseMapStyle } from "@/lib/base-map";
import type { StationArrival } from "@/lib/buses";
import { destinationPoint } from "@/lib/geo";
import {
  ALL_STATIONS,
  getStationById,
  LINE_COLORS,
  LINE_SEQUENCE,
  STATION_BY_ID,
} from "@/lib/metro-stations";
import type { PlanItinerary } from "@/lib/planner";
import type { LatLng, MetroLine } from "@/lib/types";
import { setVisibleInterval } from "@/lib/visible-interval";

interface BusMapProps {
  selectedStationId: string;
  onSelectStation: (stationId: string) => void;
  activeItinerary: PlanItinerary | null;
  pickMode: "from" | "to" | null;
  onMapPick: (pt: LatLng) => void;
}

const MODE_COLORS: Record<string, string> = {
  walk: "#6b7280",
  bus: "#e11d48",
  auto: "#d4a106",
  metro: "#7b2d8e",
};

function makeCircleRing(center: LatLng, radiusM: number): [number, number][] {
  const pts: [number, number][] = [];
  for (let i = 0; i <= 48; i++) {
    const p = destinationPoint(center, radiusM, (360 * i) / 48);
    pts.push([p.lng, p.lat]);
  }
  return pts;
}

export function BusMap({
  selectedStationId,
  onSelectStation,
  activeItinerary,
  pickMode,
  onMapPick,
}: BusMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  // True once the "load" handler has added every source/layer. Effects key off this
  // instead of map.isStyleLoaded(), which is also false while any source is busy
  // (and map.once("load") never fires a second time).
  const [mapReady, setMapReady] = useState(false);
  const mapReadyRef = useRef(false);
  const pickModeRef = useRef(pickMode);
  pickModeRef.current = pickMode;
  // Map handlers are bound once in the "load" event; read the latest props through
  // refs, or they keep the first render's closures (pickMode === null → taps ignored).
  const onMapPickRef = useRef(onMapPick);
  onMapPickRef.current = onMapPick;
  const onSelectStationRef = useRef(onSelectStation);
  onSelectStationRef.current = onSelectStation;

  const [showBusNetwork, setShowBusNetwork] = useState(false);
  const [liveCount, setLiveCount] = useState<number>(0);
  const [stationFeed, setStationFeed] = useState<{
    routes: string[];
    arrivals: StationArrival[];
  } | null>(null);

  const selectedStation = getStationById(selectedStationId);

  // Build static Metro GeoJSON
  const buildMetroGeoJson = useCallback((): {
    lines: GeoJSON.FeatureCollection;
    stations: GeoJSON.FeatureCollection;
  } => {
    const lineFeatures: GeoJSON.Feature[] = [];
    for (const line of ["Purple", "Aqua", "Pink"] as MetroLine[]) {
      const coords: [number, number][] = [];
      for (const sid of LINE_SEQUENCE[line]) {
        const st = STATION_BY_ID.get(sid);
        if (st) coords.push([st.lng, st.lat]);
      }
      lineFeatures.push({
        type: "Feature",
        properties: { line, color: LINE_COLORS[line] },
        geometry: { type: "LineString", coordinates: coords },
      });
    }

    const stationFeatures: GeoJSON.Feature[] = ALL_STATIONS.map((st) => ({
      type: "Feature",
      properties: {
        id: st.id,
        name: st.name,
        open: st.status === "open" ? 1 : 0,
        color: LINE_COLORS[st.line],
      },
      geometry: { type: "Point", coordinates: [st.lng, st.lat] },
    }));

    return {
      lines: { type: "FeatureCollection", features: lineFeatures },
      stations: { type: "FeatureCollection", features: stationFeatures },
    };
  }, []);

  useEffect(() => {
    if (!containerRef.current) return;
    let disposed = false;
    let cleanupAttr: (() => void) | null = null;

    resolveBaseMapStyle().then((setup) => {
      if (disposed || !containerRef.current) return;
      const center = selectedStation || { lat: 18.53217, lng: 73.84966 };
      const map = new maplibregl.Map({
        container: containerRef.current,
        style: setup.style,
        center: [center.lng, center.lat],
        zoom: 12.2,
        attributionControl: false,
      });

      map.addControl(
        new maplibregl.NavigationControl({ showCompass: false }),
        "top-right"
      );
      cleanupAttr = attachMapAttribution(map, setup);
      mapRef.current = map;

      map.on("load", () => {
        if (disposed) return;
        const metro = buildMetroGeoJson();

        // Optional PMPML static layers
        map.addSource("pmpml-routes", {
          type: "geojson",
          data: { type: "FeatureCollection", features: [] },
        });
        map.addLayer({
          id: "pmpml-routes-line",
          type: "line",
          source: "pmpml-routes",
          paint: {
            "line-color": "#e11d48",
            "line-width": 1.2,
            "line-opacity": 0.25,
          },
        });

        map.addSource("pmpml-stops", {
          type: "geojson",
          data: { type: "FeatureCollection", features: [] },
        });
        map.addLayer({
          id: "pmpml-stops-circle",
          type: "circle",
          source: "pmpml-stops",
          minzoom: 13,
          paint: {
            "circle-radius": 2.5,
            "circle-color": "#e11d48",
            "circle-opacity": 0.55,
          },
        });

        // Station 500m catchment
        map.addSource("station-catchment", {
          type: "geojson",
          data: { type: "FeatureCollection", features: [] },
        });
        map.addLayer({
          id: "station-catchment-fill",
          type: "fill",
          source: "station-catchment",
          paint: {
            "fill-color": "#fffb00",
            "fill-opacity": 0.2,
          },
        });
        map.addLayer({
          id: "station-catchment-line",
          type: "line",
          source: "station-catchment",
          paint: {
            "line-color": "#0a0a0a",
            "line-width": 1.5,
            "line-dasharray": [3, 2],
          },
        });

        // Metro lines & stations
        map.addSource("metro-lines", { type: "geojson", data: metro.lines });
        map.addLayer({
          id: "metro-lines-layer",
          type: "line",
          source: "metro-lines",
          paint: {
            "line-color": ["get", "color"],
            "line-width": 3.5,
          },
        });

        map.addSource("metro-stations", {
          type: "geojson",
          data: metro.stations,
        });
        map.addLayer({
          id: "metro-stations-layer",
          type: "circle",
          source: "metro-stations",
          paint: {
            "circle-radius": ["case", ["==", ["get", "open"], 1], 5.5, 4],
            "circle-color": [
              "case",
              ["==", ["get", "open"], 1],
              ["get", "color"],
              "#ffffff",
            ],
            "circle-stroke-width": 2,
            "circle-stroke-color": ["get", "color"],
          },
        });

        // Live buses layer
        map.addSource("live-buses", {
          type: "geojson",
          data: { type: "FeatureCollection", features: [] },
        });
        map.addLayer({
          id: "live-buses-layer",
          type: "circle",
          source: "live-buses",
          paint: {
            "circle-radius": 4.5,
            "circle-color": "#e11d48",
            "circle-stroke-width": 1.5,
            "circle-stroke-color": "#ffffff",
          },
        });

        // Active Journey Itinerary legs
        map.addSource("plan-legs", {
          type: "geojson",
          data: { type: "FeatureCollection", features: [] },
        });
        map.addLayer({
          id: "plan-legs-layer",
          type: "line",
          source: "plan-legs",
          layout: { "line-cap": "round", "line-join": "round" },
          paint: {
            "line-color": ["get", "color"],
            "line-width": 5,
          },
        });

        // Traffic alerts layer
        map.addSource("plan-alerts", {
          type: "geojson",
          data: { type: "FeatureCollection", features: [] },
        });
        map.addLayer({
          id: "plan-alerts-layer",
          type: "circle",
          source: "plan-alerts",
          paint: {
            "circle-radius": 7,
            "circle-color": "#f59e0b",
            "circle-stroke-width": 2,
            "circle-stroke-color": "#0a0a0a",
          },
        });

        map.on("click", "metro-stations-layer", (e) => {
          if (pickModeRef.current) return;
          const feat = e.features?.[0];
          const stId = feat?.properties?.id;
          const isOpen = Number(feat?.properties?.open) === 1;
          if (stId && isOpen) {
            onSelectStationRef.current(String(stId));
          }
        });

        map.on("click", (e) => {
          if (!pickModeRef.current) return;
          onMapPickRef.current({
            lat: Number(e.lngLat.lat.toFixed(6)),
            lng: Number(e.lngLat.lng.toFixed(6)),
          });
        });

        mapReadyRef.current = true;
        setMapReady(true);
      });
    });

    return () => {
      disposed = true;
      if (cleanupAttr) cleanupAttr();
      mapReadyRef.current = false;
      mapRef.current?.remove();
      mapRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Load static PMPML routes & stops when toggled on
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;

    const updateBusLayers = async () => {
      const rSrc = map.getSource("pmpml-routes") as
        | maplibregl.GeoJSONSource
        | undefined;
      const sSrc = map.getSource("pmpml-stops") as
        | maplibregl.GeoJSONSource
        | undefined;
      if (!rSrc || !sSrc) return;

      if (!showBusNetwork) {
        rSrc.setData({ type: "FeatureCollection", features: [] });
        sSrc.setData({ type: "FeatureCollection", features: [] });
        return;
      }

      try {
        const [rRes, sRes] = await Promise.all([
          fetch("/data/pmpml/routes.geojson"),
          fetch("/data/pmpml/stops.geojson"),
        ]);
        if (rRes.ok) rSrc.setData(await rRes.json());
        if (sRes.ok) sSrc.setData(await sRes.json());
      } catch {
        // ignore
      }
    };

    void updateBusLayers();
  }, [showBusNetwork, mapReady]);

  // Poll live buses every 15 s (FR-J8)
  useEffect(() => {
    let active = true;

    const loadLive = async () => {
      try {
        const res = await fetch("/api/buses/live?view=map");
        if (!res.ok) return;
        const data = (await res.json()) as {
          count?: number;
          v?: Array<[string, string, string, number, number]>;
        };
        if (!active) return;
        setLiveCount(data.count || 0);

        const map = mapRef.current;
        if (!map || !mapReadyRef.current) return;
        const src = map.getSource("live-buses") as
          | maplibregl.GeoJSONSource
          | undefined;
        if (!src) return;

        const features: GeoJSON.Feature[] = (data.v || []).map(([reg, sn, to, lat, lng]) => ({
          type: "Feature",
          properties: { reg, sn, to },
          geometry: { type: "Point", coordinates: [lng, lat] },
        }));
        src.setData({ type: "FeatureCollection", features });
      } catch {
        // keep last markers
      }
    };

    void loadLive();
    const stopTimer = setVisibleInterval(() => void loadLive(), 15_000);
    return () => {
      active = false;
      stopTimer();
    };
  }, []);

  // Selected station catchment + 30-min arrivals (FR-J8)
  useEffect(() => {
    if (!selectedStation) return;
    let active = true;

    const updateCatchment = () => {
      const map = mapRef.current;
      if (!map || !mapReadyRef.current) return;
      const src = map.getSource("station-catchment") as
        | maplibregl.GeoJSONSource
        | undefined;
      if (src) {
        src.setData({
          type: "FeatureCollection",
          features: [
            {
              type: "Feature",
              properties: {},
              geometry: {
                type: "Polygon",
                coordinates: [makeCircleRing(selectedStation, 500)],
              },
            },
          ],
        });
      }
      if (!activeItinerary) {
        map.easeTo({
          center: [selectedStation.lng, selectedStation.lat],
          zoom: 13.6,
          duration: 500,
        });
      }
    };

    updateCatchment();

    fetch(`/api/buses/station/${encodeURIComponent(selectedStation.id)}?window=30`)
      .then(async (res) => {
        if (!res.ok) return;
        const data = (await res.json()) as {
          routes: string[];
          arrivals: StationArrival[];
        };
        if (active) setStationFeed(data);
      })
      .catch(() => {});

    return () => {
      active = false;
    };
  }, [selectedStation, activeItinerary, mapReady]);

  // Draw active Journey Itinerary legs & traffic alerts (FR-J5 & FR-J6)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;

    const drawPlan = () => {
      const legSrc = map.getSource("plan-legs") as
        | maplibregl.GeoJSONSource
        | undefined;
      const alertSrc = map.getSource("plan-alerts") as
        | maplibregl.GeoJSONSource
        | undefined;
      if (!legSrc || !alertSrc) return;

      if (!activeItinerary) {
        legSrc.setData({ type: "FeatureCollection", features: [] });
        alertSrc.setData({ type: "FeatureCollection", features: [] });
        return;
      }

      const legFeatures: GeoJSON.Feature[] = [];
      const alertFeatures: GeoJSON.Feature[] = [];
      const bounds = new maplibregl.LngLatBounds();

      for (const leg of activeItinerary.legs) {
        const color =
          leg.mode === "metro"
            ? leg.lineColor || MODE_COLORS.metro
            : MODE_COLORS[leg.mode] || "#0a0a0a";

        for (const c of leg.geometry) bounds.extend(c);
        legFeatures.push({
          type: "Feature",
          properties: { mode: leg.mode, color },
          geometry: { type: "LineString", coordinates: leg.geometry },
        });

        for (const al of leg.alerts || []) {
          if (al.point) {
            alertFeatures.push({
              type: "Feature",
              properties: { text: al.text },
              geometry: {
                type: "Point",
                coordinates: [al.point.lng, al.point.lat],
              },
            });
          }
        }
      }

      legSrc.setData({ type: "FeatureCollection", features: legFeatures });
      alertSrc.setData({ type: "FeatureCollection", features: alertFeatures });

      if (!bounds.isEmpty()) {
        // Top/right padding clears the overlay pills and zoom control.
        map.fitBounds(bounds, {
          padding: { top: 72, right: 60, bottom: 40, left: 40 },
          maxZoom: 15,
          duration: 550,
        });
      }
    };

    drawPlan();
  }, [activeItinerary, mapReady]);

  return (
    <div className="space-y-3">
      <div className="relative h-[440px] w-full overflow-hidden rounded-squircle border border-neutral-200 shadow-sm">
        <div ref={containerRef} className="h-full w-full" />

        {/* Top-left floating controls */}
        <div className="absolute left-3 top-3 z-10 flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowBusNetwork((v) => !v)}
            className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-full border px-3 text-xs font-medium shadow-sm transition ${
              showBusNetwork
                ? "border-neutral-950 bg-neutral-950 text-acid"
                : "border-neutral-200 bg-white/95 text-neutral-900 hover:border-neutral-950"
            }`}
          >
            <Layers className="h-3.5 w-3.5" />
            <span>{showBusNetwork ? "Hide 689 Bus Routes" : "Show 689 Bus Routes"}</span>
          </button>

          <span className="inline-flex min-h-[38px] items-center gap-1.5 rounded-full border border-neutral-200 bg-white/95 px-3 text-xs font-medium text-neutral-800 shadow-sm">
            <Bus className="h-3.5 w-3.5 text-rose-600" />
            <span>{liveCount} live PMPML buses</span>
          </span>
        </div>

        {pickMode && (
          <div className="absolute inset-x-4 top-14 z-10 rounded-xl border-2 border-neutral-950 bg-acid px-4 py-2 text-center text-xs font-semibold text-neutral-950 shadow">
            Tap anywhere on the map to set{" "}
            {pickMode === "from" ? "Origin (From)" : "Destination (To)"}
          </div>
        )}
      </div>

      {/* Station Bus Catchment Strip */}
      {selectedStation && stationFeed && (
        <div className="rounded-squircle border border-neutral-200 bg-neutral-50 p-3.5 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold text-neutral-900">
              PMPML Feeder Buses within 500 m of {selectedStation.name} (
              {stationFeed.routes.length} routes)
            </span>
            <span className="text-neutral-500">
              {stationFeed.routes.slice(0, 12).join(", ")}
              {stationFeed.routes.length > 12 ? "…" : ""}
            </span>
          </div>

          {stationFeed.arrivals.length > 0 && (
            <div className="mt-2.5 flex gap-2 overflow-x-auto pb-1">
              {stationFeed.arrivals.slice(0, 8).map((arr, idx) => (
                <div
                  key={`${arr.reg}-${idx}`}
                  className="shrink-0 rounded-xl border border-neutral-200 bg-white px-3 py-2"
                >
                  <div className="flex items-center gap-1.5 font-semibold">
                    <span className="rounded bg-rose-600 px-1.5 py-0.5 text-[10px] text-white">
                      {arr.routeShortName}
                    </span>
                    <span>{arr.etaMinutes} min</span>
                    {arr.ac && (
                      <span className="rounded bg-sky-100 px-1 text-[10px] text-sky-800">
                        AC
                      </span>
                    )}
                  </div>
                  <div className="mt-0.5 max-w-[160px] truncate text-[11px] text-neutral-600">
                    → {arr.towards || arr.stopName}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
