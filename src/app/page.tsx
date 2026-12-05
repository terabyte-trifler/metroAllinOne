"use client";

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ArrowUpRight, Loader2 } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { BusMap } from "@/components/LazyMaps";
import { JourneyPanel } from "@/components/JourneyPanel";
import { NetworkGraph } from "@/components/NetworkGraph";
import { StageArtwork } from "@/components/StageArtwork";
import { useStationId, useUiLocale } from "@/lib/client-session";
import { t } from "@/lib/i18n";
import { PRESET_DESTINATIONS } from "@/lib/metro-stations";
import type { PlanItinerary } from "@/lib/planner";
import { fetchStationsClient } from "@/lib/seed-client";
import type { LatLng } from "@/lib/types";

type HomeViewMode = "map" | "cards" | "network";

function HomeContent() {
  const searchParams = useSearchParams();
  const [stationId, setStationId] = useStationId();
  const [locale] = useUiLocale();

  const [viewMode, setViewMode] = useState<HomeViewMode>("map");
  const [activeItinerary, setActiveItinerary] = useState<PlanItinerary | null>(
    null
  );
  const [pickMode, setPickMode] = useState<"from" | "to" | null>(null);
  const [pickedPoint, setPickedPoint] = useState<{
    target: "from" | "to";
    pt: LatLng;
  } | null>(null);
  const [totals, setTotals] = useState({ poolsCount: 0, rupeesSaved: 0 });
  const [deepTo, setDeepTo] = useState<string | null>(
    searchParams.get("to")
  );

  useEffect(() => {
    setDeepTo(searchParams.get("to"));
  }, [searchParams]);

  useEffect(() => {
    fetchStationsClient()
      .then((res) => setTotals(res.totals))
      .catch(() => {});
  }, []);

  return (
    <div className="space-y-8">
      {/* Hero Header + Savings Counter + View Switcher */}
      <section className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="inline-flex flex-wrap items-center gap-2 rounded-full border border-neutral-950 bg-acid px-3.5 py-1 text-xs font-semibold text-neutral-950">
            <span>46 Open Pune Metro Stations</span>
            <span>·</span>
            <span>
              {totals.poolsCount} {t(locale, "poolsFormed")}
            </span>
            <span>·</span>
            <span>₹{totals.rupeesSaved} saved</span>
          </div>
          <h1 className="mt-3 text-3xl font-medium tracking-brand sm:text-4xl">
            {t(locale, "tagline")}
          </h1>
        </div>

        <div className="inline-flex rounded-full border border-neutral-200 bg-neutral-50 p-1 text-xs font-medium">
          {(
            [
              ["map", "Planner & Live Map"],
              ["cards", "Modules"],
              ["network", "Metro Graph"],
            ] as const
          ).map(([mode, label]) => (
            <button
              key={mode}
              type="button"
              onClick={() => setViewMode(mode)}
              className={`min-h-[38px] rounded-full px-3.5 transition ${
                viewMode === mode
                  ? "bg-neutral-950 text-acid"
                  : "text-neutral-600 hover:text-neutral-950"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </section>

      {/* Main View: Planner + Live Bus Map */}
      {viewMode === "map" && (
        <section className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <div className="lg:col-span-5">
            <JourneyPanel
              initialToQuery={deepTo}
              pickedPoint={pickedPoint}
              pickMode={pickMode}
              onRequestMapPick={setPickMode}
              onActiveItineraryChange={setActiveItinerary}
            />
          </div>
          <div className="lg:col-span-7">
            <BusMap
              selectedStationId={stationId}
              onSelectStation={setStationId}
              activeItinerary={activeItinerary}
              pickMode={pickMode}
              onMapPick={(pt) => {
                if (pickMode) {
                  setPickedPoint({ target: pickMode, pt });
                }
              }}
            />
          </div>
        </section>
      )}

      {/* Network Schematic View (FR-J9) */}
      {viewMode === "network" && (
        <NetworkGraph
          selectedStationId={stationId}
          onSelectStation={(id) => {
            setStationId(id);
            setViewMode("map");
          }}
        />
      )}

      {/* Stage Cards (always accessible below map, or standalone in "cards" view) */}
      {(viewMode === "cards" || viewMode === "map") && (
        <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Link
            href="/pool"
            className="group flex flex-col justify-between rounded-squircle border border-neutral-200 bg-white p-5 transition hover:border-neutral-950 hover:shadow-sm"
          >
            <div>
              <StageArtwork variant="pool" />
              <h3 className="mt-3 flex items-center justify-between text-lg font-medium tracking-brand">
                <span>{t(locale, "poolAuto")}</span>
                <ArrowUpRight className="h-4 w-4 transition group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
              </h3>
              <p className="mt-1 text-xs text-neutral-600">
                {t(locale, "poolAutoSub")}
              </p>
            </div>
          </Link>

          <Link
            href="/park/find"
            className="group flex flex-col justify-between rounded-squircle border border-neutral-200 bg-white p-5 transition hover:border-neutral-950 hover:shadow-sm"
          >
            <div>
              <StageArtwork variant="park" />
              <h3 className="mt-3 flex items-center justify-between text-lg font-medium tracking-brand">
                <span>{t(locale, "parkNearMetro")}</span>
                <ArrowUpRight className="h-4 w-4 transition group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
              </h3>
              <p className="mt-1 text-xs text-neutral-600">
                {t(locale, "parkNearMetroSub")}
              </p>
            </div>
          </Link>

          <Link
            href="/park/list"
            className="group flex flex-col justify-between rounded-squircle border border-neutral-200 bg-white p-5 transition hover:border-neutral-950 hover:shadow-sm"
          >
            <div>
              <StageArtwork variant="list" />
              <h3 className="mt-3 flex items-center justify-between text-lg font-medium tracking-brand">
                <span>{t(locale, "listSpace")}</span>
                <ArrowUpRight className="h-4 w-4 transition group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
              </h3>
              <p className="mt-1 text-xs text-neutral-600">
                Rent your driveway or society slot within 500 m of Metro
              </p>
            </div>
          </Link>

          <Link
            href="/control"
            className="group flex flex-col justify-between rounded-squircle border border-neutral-200 bg-white p-5 transition hover:border-neutral-950 hover:shadow-sm"
          >
            <div>
              <StageArtwork variant="control" />
              <h3 className="mt-3 flex items-center justify-between text-lg font-medium tracking-brand">
                <span>{t(locale, "stationControl")}</span>
                <ArrowUpRight className="h-4 w-4 transition group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
              </h3>
              <p className="mt-1 text-xs text-neutral-600">
                Live pooling ops, platform safety & exit-gate demand counter
              </p>
            </div>
          </Link>
        </section>
      )}

      {/* Popular Stops Deep Links */}
      <section className="rounded-squircle border border-neutral-200 bg-neutral-50 p-4">
        <div className="text-xs font-semibold uppercase tracking-wider text-neutral-500">
          Popular Pune Destinations
        </div>
        <div className="mt-2.5 flex flex-wrap gap-2">
          {PRESET_DESTINATIONS.map((dest) => (
            <button
              key={dest.name}
              type="button"
              onClick={() => {
                setViewMode("map");
                setDeepTo(dest.name);
              }}
              className="rounded-full border border-neutral-200 bg-white px-3 py-1.5 text-xs font-medium text-neutral-800 transition hover:border-neutral-950 hover:bg-acid"
            >
              → {dest.name}
            </button>
          ))}
        </div>
      </section>
    </div>
  );
}

export default function HomePage() {
  return (
    <AppShell wide>
      <Suspense
        fallback={
          <div className="flex items-center justify-center py-20">
            <Loader2 className="h-6 w-6 animate-spin text-neutral-400" />
          </div>
        }
      >
        <HomeContent />
      </Suspense>
    </AppShell>
  );
}
