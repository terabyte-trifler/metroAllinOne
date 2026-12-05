"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowRight,
  Crosshair,
  Loader2,
  MapPin,
  Navigation,
} from "lucide-react";
import { istHm } from "@/lib/geo";
import type { PlaceHit } from "@/lib/places";
import type { JourneyPlanOutput, PlanItinerary } from "@/lib/planner";
import type { LatLng } from "@/lib/types";
import { setVisibleInterval } from "@/lib/visible-interval";

interface SelectedPlace extends LatLng {
  name: string;
}

interface JourneyPanelProps {
  initialToQuery?: string | null;
  pickedPoint: { target: "from" | "to"; pt: LatLng } | null;
  pickMode: "from" | "to" | null;
  onRequestMapPick: (mode: "from" | "to" | null) => void;
  onActiveItineraryChange: (it: PlanItinerary | null) => void;
}

export function JourneyPanel({
  initialToQuery,
  pickedPoint,
  pickMode,
  onRequestMapPick,
  onActiveItineraryChange,
}: JourneyPanelProps) {
  const [fromQuery, setFromQuery] = useState("Shivaji Chowk Hinjawadi Metro");
  const [toQuery, setToQuery] = useState("Vanaz Metro");

  const [fromPlace, setFromPlace] = useState<SelectedPlace | null>({
    name: "Shivaji Chowk Hinjawadi Metro",
    lat: 18.59239,
    lng: 73.73736,
  });
  const [toPlace, setToPlace] = useState<SelectedPlace | null>({
    name: "Vanaz Metro",
    lat: 18.50719,
    lng: 73.80519,
  });

  const [fromHits, setFromHits] = useState<PlaceHit[]>([]);
  const [toHits, setToHits] = useState<PlaceHit[]>([]);
  const [activeDropdown, setActiveDropdown] = useState<"from" | "to" | null>(
    null
  );

  const [plan, setPlan] = useState<JourneyPlanOutput | null>(null);
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Handle deep link /?to=Vanaz (FR-J1)
  useEffect(() => {
    if (!initialToQuery) return;
    setToQuery(initialToQuery);
    fetch(`/api/places?q=${encodeURIComponent(initialToQuery)}`)
      .then(async (res) => {
        if (!res.ok) return;
        const data = (await res.json()) as { results?: PlaceHit[] };
        const top = data.results?.[0];
        if (top) {
          setToPlace({ name: top.name, lat: top.lat, lng: top.lng });
          setToQuery(top.name);
        }
      })
      .catch(() => {});
  }, [initialToQuery]);

  // Handle map tap coordinate selection
  useEffect(() => {
    if (!pickedPoint) return;
    const label = `Map pin (${pickedPoint.pt.lat.toFixed(4)}, ${pickedPoint.pt.lng.toFixed(4)})`;
    if (pickedPoint.target === "from") {
      setFromPlace({ ...pickedPoint.pt, name: label });
      setFromQuery(label);
    } else {
      setToPlace({ ...pickedPoint.pt, name: label });
      setToQuery(label);
    }
    onRequestMapPick(null);
  }, [pickedPoint, onRequestMapPick]);

  const searchGazetteer = async (q: string, which: "from" | "to") => {
    if (q.trim().length < 2) {
      if (which === "from") setFromHits([]);
      else setToHits([]);
      return;
    }
    try {
      const res = await fetch(`/api/places?q=${encodeURIComponent(q.trim())}`);
      if (!res.ok) return;
      const data = (await res.json()) as { results?: PlaceHit[] };
      if (which === "from") setFromHits(data.results || []);
      else setToHits(data.results || []);
    } catch {
      // ignore
    }
  };

  const runPlan = useCallback(async () => {
    if (!fromPlace || !toPlace) return;
    setLoading(true);
    setError(null);
    try {
      // Device coordinates always sent via POST body, never in URL (FR-J1 & NFR-13)
      const res = await fetch("/api/plan", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          from: fromPlace,
          to: toPlace,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Could not compute route");
        setPlan(null);
        onActiveItineraryChange(null);
        return;
      }
      const planOut = data as JourneyPlanOutput;
      setPlan(planOut);
      setSelectedIdx(0);
      onActiveItineraryChange(planOut.itineraries[0] || null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Planner request failed");
    } finally {
      setLoading(false);
    }
  }, [fromPlace, toPlace, onActiveItineraryChange]);

  useEffect(() => {
    void runPlan();
  }, [runPlan]);

  // Re-run every 60 s while tab is visible (§10.2)
  useEffect(() => {
    const stop = setVisibleInterval(() => {
      if (document.visibilityState === "visible") {
        void runPlan();
      }
    }, 60_000);
    return stop;
  }, [runPlan]);

  const handleUseMyLocation = () => {
    if (!navigator.geolocation) {
      setError("Geolocation is not available in this browser.");
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const pt = {
          name: "My Location",
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
        };
        setFromPlace(pt);
        setFromQuery("My Location");
      },
      () => {
        setError("Location access declined — search a place or tap on the map.");
      }
    );
  };

  return (
    <div className="space-y-4">
      <div className="rounded-squircle border-2 border-neutral-950 bg-white p-5 shadow-sm">
        <h2 className="text-lg font-medium tracking-brand">
          Door-to-Door Pune Journey Planner
        </h2>
        <p className="text-xs text-neutral-600">
          Walk + PMPML Bus + Pune Metro + Shared Auto Pool. Place search stays 100% local on the server.
        </p>

        <div className="mt-4 space-y-3">
          {/* FROM */}
          <div className="relative">
            <label className="block text-[11px] font-semibold uppercase tracking-wider text-neutral-500">
              From
            </label>
            <div className="mt-1 flex gap-1.5">
              <input
                type="text"
                value={fromQuery}
                onFocus={() => setActiveDropdown("from")}
                onChange={(e) => {
                  setFromQuery(e.target.value);
                  void searchGazetteer(e.target.value, "from");
                }}
                placeholder="Search origin, bus stop, or metro…"
                className="min-h-[46px] flex-1 rounded-xl border border-neutral-300 px-3 text-sm focus:border-neutral-950 focus:outline-none"
              />
              <button
                type="button"
                onClick={handleUseMyLocation}
                title="Use my current location"
                className="inline-flex h-[46px] w-[46px] shrink-0 items-center justify-center rounded-xl border border-neutral-300 bg-neutral-50 hover:border-neutral-950"
              >
                <Crosshair className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() =>
                  onRequestMapPick(pickMode === "from" ? null : "from")
                }
                title="Tap on map"
                className={`inline-flex h-[46px] w-[46px] shrink-0 items-center justify-center rounded-xl border ${
                  pickMode === "from"
                    ? "border-neutral-950 bg-acid"
                    : "border-neutral-300 bg-neutral-50 hover:border-neutral-950"
                }`}
              >
                <MapPin className="h-4 w-4" />
              </button>
            </div>

            {activeDropdown === "from" && fromHits.length > 0 && (
              <div className="absolute inset-x-0 top-full z-20 mt-1 max-h-56 overflow-y-auto rounded-xl border border-neutral-200 bg-white shadow-lg">
                {fromHits.map((hit, idx) => (
                  <button
                    key={`${hit.name}-${idx}`}
                    type="button"
                    onClick={() => {
                      setFromPlace({ name: hit.name, lat: hit.lat, lng: hit.lng });
                      setFromQuery(hit.name);
                      setFromHits([]);
                      setActiveDropdown(null);
                    }}
                    className="flex w-full items-center justify-between px-3.5 py-2.5 text-left text-xs hover:bg-neutral-50"
                  >
                    <span className="font-medium text-neutral-900">
                      {hit.name}
                    </span>
                    <span className="text-neutral-500">{hit.sub}</span>
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* TO */}
          <div className="relative">
            <label className="block text-[11px] font-semibold uppercase tracking-wider text-neutral-500">
              To
            </label>
            <div className="mt-1 flex gap-1.5">
              <input
                type="text"
                value={toQuery}
                onFocus={() => setActiveDropdown("to")}
                onChange={(e) => {
                  setToQuery(e.target.value);
                  void searchGazetteer(e.target.value, "to");
                }}
                placeholder="Search destination in Pune / PCMC…"
                className="min-h-[46px] flex-1 rounded-xl border border-neutral-300 px-3 text-sm focus:border-neutral-950 focus:outline-none"
              />
              <button
                type="button"
                onClick={() =>
                  onRequestMapPick(pickMode === "to" ? null : "to")
                }
                title="Tap on map"
                className={`inline-flex h-[46px] w-[46px] shrink-0 items-center justify-center rounded-xl border ${
                  pickMode === "to"
                    ? "border-neutral-950 bg-acid"
                    : "border-neutral-300 bg-neutral-50 hover:border-neutral-950"
                }`}
              >
                <MapPin className="h-4 w-4" />
              </button>
            </div>

            {activeDropdown === "to" && toHits.length > 0 && (
              <div className="absolute inset-x-0 top-full z-20 mt-1 max-h-56 overflow-y-auto rounded-xl border border-neutral-200 bg-white shadow-lg">
                {toHits.map((hit, idx) => (
                  <button
                    key={`${hit.name}-${idx}`}
                    type="button"
                    onClick={() => {
                      setToPlace({ name: hit.name, lat: hit.lat, lng: hit.lng });
                      setToQuery(hit.name);
                      setToHits([]);
                      setActiveDropdown(null);
                    }}
                    className="flex w-full items-center justify-between px-3.5 py-2.5 text-left text-xs hover:bg-neutral-50"
                  >
                    <span className="font-medium text-neutral-900">
                      {hit.name}
                    </span>
                    <span className="text-neutral-500">{hit.sub}</span>
                  </button>
                ))}
              </div>
            )}
          </div>

          <button
            type="button"
            disabled={loading || !fromPlace || !toPlace}
            onClick={() => void runPlan()}
            className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-2xl border-2 border-neutral-950 bg-acid text-sm font-semibold text-neutral-950 disabled:opacity-50"
          >
            {loading ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Navigation className="h-4 w-4" />
            )}
            <span>Plan Trip</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-300 bg-rose-50 p-3.5 text-xs font-medium text-rose-900">
          {error}
        </div>
      )}

      {/* Itineraries */}
      {plan && (
        <div className="space-y-3">
          {plan.itineraries.length === 0 ? (
            <div className="rounded-squircle border border-neutral-200 bg-neutral-50 p-5 text-center text-xs text-neutral-600">
              No transit path found within walking/auto limits at this hour. Check notes below.
            </div>
          ) : (
            plan.itineraries.map((it, idx) => {
              const selected = idx === selectedIdx;
              const mins = Math.max(1, Math.round(it.durationSec / 60));

              return (
                <div
                  key={`${it.label}-${idx}`}
                  onClick={() => {
                    setSelectedIdx(idx);
                    onActiveItineraryChange(it);
                  }}
                  className={`cursor-pointer rounded-squircle border p-4 transition ${
                    selected
                      ? "border-2 border-neutral-950 bg-white shadow-sm"
                      : "border-neutral-200 bg-neutral-50/70 hover:bg-white"
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="rounded-full bg-acid px-2.5 py-0.5 text-xs font-bold text-neutral-950">
                      {it.label}
                    </span>
                    <span className="text-sm font-semibold">
                      {mins} min · Arrives {istHm(it.arrivalTime * 1000)}
                    </span>
                  </div>

                  {/* Mode chain summary */}
                  <div className="mt-2.5 flex flex-wrap items-center gap-1.5 text-xs">
                    {it.legs.map((leg, lIdx) => (
                      <span key={lIdx} className="inline-flex items-center gap-1">
                        {lIdx > 0 && <span className="text-neutral-400">›</span>}
                        <span
                          className="rounded-md px-2 py-0.5 font-semibold text-white"
                          style={{
                            backgroundColor:
                              leg.mode === "metro"
                                ? leg.lineColor || "#7b2d8e"
                                : leg.mode === "bus"
                                  ? "#e11d48"
                                  : leg.mode === "auto"
                                    ? "#d4a106"
                                    : "#6b7280",
                          }}
                        >
                          {leg.mode === "bus"
                            ? `Bus ${leg.routeShortName}`
                            : leg.mode === "metro"
                              ? `${leg.metroLine} Metro`
                              : leg.mode === "auto"
                                ? "Auto Pool"
                                : `Walk ${Math.round(leg.distanceM)}m`}
                        </span>
                      </span>
                    ))}
                  </div>

                  {/* Detailed Legs when selected (FR-J4) */}
                  {selected && (
                    <div className="mt-3.5 space-y-2 border-t border-neutral-100 pt-3 text-xs">
                      {it.legs.map((leg, lIdx) => (
                        <div
                          key={lIdx}
                          className="rounded-xl bg-neutral-50 p-2.5 text-neutral-800"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-1 font-medium">
                            <span>
                              {istHm(leg.startTime * 1000)} –{" "}
                              {istHm(leg.endTime * 1000)} · {leg.fromName} →{" "}
                              {leg.toName}
                            </span>
                            <span
                              className={`rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase ${
                                leg.timingSource === "live"
                                  ? "bg-emerald-100 text-emerald-900"
                                  : leg.timingSource === "timetable"
                                    ? "bg-sky-100 text-sky-900"
                                    : "bg-neutral-200 text-neutral-700"
                              }`}
                            >
                              {leg.timingSource}
                            </span>
                          </div>

                          {leg.mode === "bus" && (
                            <p className="mt-1 text-[11px] text-neutral-600">
                              Route {leg.routeShortName} towards {leg.towards} ·{" "}
                              {leg.stopsCount} stops · wait{" "}
                              {Math.round(leg.waitSec / 60)}m (every ~
                              {leg.headwayMin}m)
                              {leg.busReg ? ` · Bus ${leg.busReg}` : ""}
                              {leg.ac ? " · AC" : ""}
                            </p>
                          )}

                          {leg.mode === "metro" && (
                            <p className="mt-1 text-[11px] text-neutral-600">
                              {leg.metroLine} Line towards {leg.towards} ·{" "}
                              {leg.stationsCount} stations · every{" "}
                              {leg.headwayMin} min
                            </p>
                          )}

                          {leg.mode === "auto" && (
                            <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                              <span className="text-neutral-700">
                                {leg.km} km road · Pool share{" "}
                                <strong>₹{leg.poolShare}</strong> (vs ₹
                                {leg.soloFare} solo)
                              </span>
                              {leg.poolUrl && (
                                <Link
                                  href={leg.poolUrl}
                                  onClick={(e) => e.stopPropagation()}
                                  className="inline-flex items-center gap-1 rounded-lg border border-neutral-950 bg-acid px-2.5 py-1 font-semibold text-neutral-950"
                                >
                                  <span>Book Pool</span>
                                  <ArrowRight className="h-3 w-3" />
                                </Link>
                              )}
                            </div>
                          )}

                          {leg.alerts && leg.alerts.length > 0 && (
                            <div className="mt-1.5 space-y-1">
                              {leg.alerts.map((al) => (
                                <div
                                  key={al.id}
                                  className="flex items-start gap-1.5 rounded bg-amber-100/80 px-2 py-1 text-[11px] text-amber-950"
                                >
                                  <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />
                                  <span>{al.text}</span>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })
          )}

          {/* Plan Notes (FR-J7) */}
          {plan.notes.length > 0 && (
            <div className="rounded-squircle border border-neutral-200 bg-neutral-50 p-3.5 text-[11px] text-neutral-600">
              <ul className="list-disc space-y-1 pl-4">
                {plan.notes.map((n, i) => (
                  <li key={i}>{n}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
