"use client";

import { useEffect, useRef, useState } from "react";
import maplibregl from "maplibre-gl";
import { Crosshair, Link2, Loader2 } from "lucide-react";
import { attachMapAttribution, resolveBaseMapStyle } from "@/lib/base-map";
import { CONFIG } from "@/lib/config";
import { destinationPoint, haversineM } from "@/lib/geo";
import { coordsFromText, googleMapsPlaceUrl } from "@/lib/maps-links";
import type { LatLng, Station } from "@/lib/types";

interface ParkingSpotPickerProps {
  station: Station;
  value: LatLng | null;
  onChange: (pos: LatLng, mapsUrl: string) => void;
}

function buildCirclePolygon(center: LatLng, radiusM: number): [number, number][] {
  const ring: [number, number][] = [];
  const steps = 64;
  for (let i = 0; i <= steps; i++) {
    const pt = destinationPoint(center, radiusM, (360 * i) / steps);
    ring.push([pt.lng, pt.lat]);
  }
  return ring;
}

export function ParkingSpotPicker({
  station,
  value,
  onChange,
}: ParkingSpotPickerProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const pinMarkerRef = useRef<maplibregl.Marker | null>(null);
  const stationMarkerRef = useRef<maplibregl.Marker | null>(null);

  const [linkInput, setLinkInput] = useState("");
  const [resolving, setResolving] = useState(false);
  const [linkErr, setLinkErr] = useState<string | null>(null);

  const distanceM = value ? Math.round(haversineM(station, value)) : null;
  const isInside = distanceM !== null && distanceM <= CONFIG.PARK_RADIUS_M;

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
        zoom: 15.1,
        attributionControl: false,
      });
      map.addControl(
        new maplibregl.NavigationControl({ showCompass: false }),
        "top-right"
      );
      cleanupAttr = attachMapAttribution(map, setup);
      mapRef.current = map;

      map.on("click", (e) => {
        const pt = {
          lat: Number(e.lngLat.lat.toFixed(6)),
          lng: Number(e.lngLat.lng.toFixed(6)),
        };
        onChange(pt, googleMapsPlaceUrl(pt));
      });
    });

    return () => {
      disposed = true;
      pinMarkerRef.current?.remove();
      stationMarkerRef.current?.remove();
      if (cleanupAttr) cleanupAttr();
      mapRef.current?.remove();
      mapRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Update 500 m radius circle & station marker when station changes
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const drawStation = () => {
      if (!map.isStyleLoaded()) {
        map.once("load", drawStation);
        return;
      }

      stationMarkerRef.current?.remove();
      const stEl = document.createElement("div");
      stEl.className =
        "flex h-7 w-7 items-center justify-center rounded-full border-2 border-neutral-950 bg-[#fffb00] text-xs font-bold text-neutral-950 shadow";
      stEl.textContent = "M";
      stationMarkerRef.current = new maplibregl.Marker({ element: stEl })
        .setLngLat([station.lng, station.lat])
        .addTo(map);

      const circleGeo: GeoJSON.FeatureCollection = {
        type: "FeatureCollection",
        features: [
          {
            type: "Feature",
            properties: {},
            geometry: {
              type: "Polygon",
              coordinates: [buildCirclePolygon(station, CONFIG.PARK_RADIUS_M)],
            },
          },
        ],
      };

      const existing = map.getSource("park-radius") as
        | maplibregl.GeoJSONSource
        | undefined;
      if (existing) {
        existing.setData(circleGeo);
      } else {
        map.addSource("park-radius", { type: "geojson", data: circleGeo });
        map.addLayer({
          id: "park-radius-fill",
          type: "fill",
          source: "park-radius",
          paint: {
            "fill-color": "#16a34a",
            "fill-opacity": 0.08,
          },
        });
        map.addLayer({
          id: "park-radius-stroke",
          type: "line",
          source: "park-radius",
          paint: {
            "line-color": "#16a34a",
            "line-width": 2,
            "line-dasharray": [3, 2],
          },
        });
      }

      map.easeTo({ center: [station.lng, station.lat], zoom: 15.1, duration: 400 });
    };

    drawStation();
  }, [station]);

  // Update draggable "P" pin (green inside 500 m, red outside per FR-K4)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    pinMarkerRef.current?.remove();
    pinMarkerRef.current = null;

    if (!value) return;

    const el = document.createElement("div");
    el.className = `flex h-9 w-9 cursor-grab items-center justify-center rounded-full border-2 border-white text-sm font-bold text-white shadow-lg ${
      isInside ? "bg-emerald-600" : "bg-rose-600"
    }`;
    el.textContent = "P";

    const marker = new maplibregl.Marker({ element: el, draggable: true })
      .setLngLat([value.lng, value.lat])
      .addTo(map);

    marker.on("dragend", () => {
      const ll = marker.getLngLat();
      const pt = {
        lat: Number(ll.lat.toFixed(6)),
        lng: Number(ll.lng.toFixed(6)),
      };
      onChange(pt, googleMapsPlaceUrl(pt));
    });

    pinMarkerRef.current = marker;
  }, [value, isInside, onChange]);

  const handleUseMyLocation = () => {
    setLinkErr(null);
    if (!navigator.geolocation) {
      setLinkErr("Geolocation not supported in this browser.");
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const pt = {
          lat: Number(pos.coords.latitude.toFixed(6)),
          lng: Number(pos.coords.longitude.toFixed(6)),
        };
        onChange(pt, googleMapsPlaceUrl(pt));
        mapRef.current?.easeTo({ center: [pt.lng, pt.lat], zoom: 16 });
      },
      () => {
        setLinkErr("Location permission denied — tap directly on the map instead.");
      }
    );
  };

  const handleResolveLink = async () => {
    const raw = linkInput.trim();
    if (!raw) return;
    setLinkErr(null);

    const local = coordsFromText(raw);
    if (local) {
      onChange(local, raw.startsWith("http") ? raw : googleMapsPlaceUrl(local));
      mapRef.current?.easeTo({ center: [local.lng, local.lat], zoom: 16 });
      return;
    }

    setResolving(true);
    try {
      const res = await fetch(`/api/maps/resolve?url=${encodeURIComponent(raw)}`);
      const data = await res.json();
      if (!res.ok) {
        setLinkErr(data.error || "Could not extract coordinates from link.");
        return;
      }
      const pt = { lat: Number(data.lat), lng: Number(data.lng) };
      onChange(pt, raw);
      mapRef.current?.easeTo({ center: [pt.lng, pt.lat], zoom: 16 });
    } catch {
      setLinkErr("Failed to resolve link.");
    } finally {
      setResolving(false);
    }
  };

  return (
    <div className="space-y-3">
      <div className="relative h-[300px] w-full overflow-hidden rounded-squircle border border-neutral-200">
        <div ref={containerRef} className="h-full w-full" />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div>
          {distanceM === null ? (
            <span className="font-medium text-neutral-600">
              Tap inside the green 500 m circle or drag the &ldquo;P&rdquo; pin.
            </span>
          ) : isInside ? (
            <span className="font-semibold text-emerald-700">
              ✓ {distanceM} m from {station.name} Metro (within 500 m limit)
            </span>
          ) : (
            <span className="font-semibold text-rose-600">
              ✕ {distanceM} m from {station.name} Metro — must be within 500 m!
            </span>
          )}
        </div>

        <button
          type="button"
          onClick={handleUseMyLocation}
          className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-neutral-300 bg-white px-3 font-medium text-neutral-800 hover:border-neutral-950"
        >
          <Crosshair className="h-3.5 w-3.5" />
          <span>Use current location</span>
        </button>
      </div>

      <div className="flex gap-2">
        <div className="relative flex-1">
          <Link2 className="pointer-events-none absolute left-3 top-3.5 h-4 w-4 text-neutral-400" />
          <input
            type="text"
            value={linkInput}
            onChange={(e) => setLinkInput(e.target.value)}
            placeholder="Paste Google Maps link (maps.app.goo.gl/…) or lat, lng"
            className="min-h-[44px] w-full rounded-xl border border-neutral-300 pl-9 pr-3 text-xs focus:border-neutral-950 focus:outline-none"
          />
        </div>
        <button
          type="button"
          disabled={resolving || !linkInput.trim()}
          onClick={() => void handleResolveLink()}
          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-neutral-950 px-4 text-xs font-semibold text-acid disabled:opacity-50"
        >
          {resolving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : "Pin Link"}
        </button>
      </div>

      {linkErr && <p className="text-xs font-medium text-rose-600">{linkErr}</p>}
    </div>
  );
}
