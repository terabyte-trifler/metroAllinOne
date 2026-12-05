"use client";

import { useState } from "react";
import { Camera, CheckCircle2, Loader2 } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { ParkingSpotPicker } from "@/components/ParkingSpotPicker";
import { SignedPhoto } from "@/components/SignedPhoto";
import { useStationId, useUiLocale } from "@/lib/client-session";
import { CONFIG, PRICE_BANDS } from "@/lib/config";
import { authedFetch } from "@/lib/firebase-client";
import { haversineM } from "@/lib/geo";
import { t } from "@/lib/i18n";
import { uploadPhoto } from "@/lib/media";
import { getStationById } from "@/lib/metro-stations";
import type { LatLng, ParkingSpace } from "@/lib/types";

export default function ListParkingSpacePage() {
  const [stationId] = useStationId();
  const [locale] = useUiLocale();
  const station = getStationById(stationId)!;

  const [pin, setPin] = useState<LatLng | null>(null);
  const [mapsUrl, setMapsUrl] = useState("");
  const [address, setAddress] = useState("");
  const [permission, setPermission] = useState(false);

  const [twoWSlots, setTwoWSlots] = useState(4);
  const [carSlots, setCarSlots] = useState(1);
  const [covered, setCovered] = useState(true);
  const [gated, setGated] = useState(true);
  const [price2w, setPrice2w] = useState(8);
  const [priceCar, setPriceCar] = useState(25);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [securityNotes, setSecurityNotes] = useState("");

  const [draftSpace, setDraftSpace] = useState<ParkingSpace | null>(null);
  const [busy, setBusy] = useState(false);
  const [publishedOk, setPublishedOk] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const distM = pin ? Math.round(haversineM(station, pin)) : null;
  const locationValid = distM !== null && distM <= CONFIG.PARK_RADIUS_M;

  const handleAssessPhoto = async (file: File) => {
    if (!locationValid || !pin) {
      setError("Drop a valid green pin within 500 m of the station first.");
      return;
    }
    if (!permission) {
      setError("Please tick the permission checkbox before assessing.");
      return;
    }

    setBusy(true);
    setError(null);
    try {
      const up = await uploadPhoto("spaces", file);
      const res = await authedFetch("/api/parking/spaces", {
        method: "POST",
        body: JSON.stringify({
          station_id: station.id,
          lat: pin.lat,
          lng: pin.lng,
          maps_url: mapsUrl,
          address,
          permission_confirmed: true,
          photo_path: up.path,
          published: false,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Complete the manual listing form below.");
        return;
      }
      const sp = data.space as ParkingSpace;
      setDraftSpace(sp);
      setTwoWSlots(sp.twoWheelerSlots);
      setCarSlots(sp.carSlots);
      setCovered(sp.covered);
      setGated(sp.gated);
      setPrice2w(sp.price2wHr);
      setPriceCar(sp.priceCarHr);
      setTitle(sp.listingTitle);
      setDescription(sp.listingText);
      setSecurityNotes(sp.securityNotes);
    } catch {
      setError("Photo upload unavailable — fill the manual form below and publish.");
    } finally {
      setBusy(false);
    }
  };

  const handlePublish = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!locationValid || !pin) {
      setError("Pin must be inside the 500 m green circle around the station.");
      return;
    }
    if (!permission) {
      setError("Permission confirmation is required.");
      return;
    }

    setBusy(true);
    setError(null);
    try {
      if (draftSpace) {
        const res = await authedFetch(`/api/parking/spaces/${draftSpace.id}`, {
          method: "PATCH",
          body: JSON.stringify({
            lat: pin.lat,
            lng: pin.lng,
            maps_url: mapsUrl,
            address,
            two_wheeler_slots: twoWSlots,
            car_slots: carSlots,
            covered,
            gated,
            price_2w_hr: price2w,
            price_car_hr: priceCar,
            listing_title: title,
            listing_text: description,
            security_notes: securityNotes,
            published: true,
          }),
        });
        const data = await res.json();
        if (!res.ok) {
          setError(data.error || "Failed to publish listing");
          return;
        }
        setDraftSpace(data.space);
        setPublishedOk(true);
      } else {
        const res = await authedFetch("/api/parking/spaces", {
          method: "POST",
          body: JSON.stringify({
            station_id: station.id,
            lat: pin.lat,
            lng: pin.lng,
            maps_url: mapsUrl,
            address,
            permission_confirmed: true,
            published: true,
            manual: {
              two_wheeler_slots: twoWSlots,
              car_slots: carSlots,
              covered,
              gated,
              price_2w_hr: price2w,
              price_car_hr: priceCar,
              listing_title:
                title.trim() || `Driveway Parking near ${station.name}`,
              listing_text:
                description.trim() ||
                `Verified spot ${distM} m from ${station.name} Metro.`,
              security_notes: securityNotes,
            },
          }),
        });
        const data = await res.json();
        if (!res.ok) {
          setError(data.error || "Failed to publish space");
          return;
        }
        setDraftSpace(data.space);
        setPublishedOk(true);
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <AppShell>
      <form onSubmit={handlePublish} className="mx-auto max-w-2xl space-y-6">
        <div>
          <span className="inline-flex rounded-full bg-acid px-3 py-1 text-xs font-semibold text-neutral-950">
            Earn from an empty driveway or society slot
          </span>
          <h1 className="mt-2 text-3xl font-medium tracking-brand">
            {t(locale, "listSpace")} · {station.name}
          </h1>
          <p className="mt-1 text-sm text-neutral-600">
            Spots must be within 500 m of {station.name} Metro. Prices are clamped to fair commuter bands (2W ₹{PRICE_BANDS.TWO_WHEELER_MIN_HR}–₹{PRICE_BANDS.TWO_WHEELER_MAX_HR}/hr, Car ₹{PRICE_BANDS.CAR_MIN_HR}–₹{PRICE_BANDS.CAR_MAX_HR}/hr).
          </p>
        </div>

        {/* Step 1: Exact Map Pin */}
        <div className="rounded-squircle border border-neutral-200 bg-white p-5 shadow-sm">
          <h2 className="text-base font-medium">1. Pin exact location (≤ 500 m)</h2>
          <div className="mt-3">
            <ParkingSpotPicker
              station={station}
              value={pin}
              onChange={(pt, url) => {
                setPin(pt);
                setMapsUrl(url);
                setPublishedOk(false);
              }}
            />
          </div>
          <div className="mt-3">
            <input
              type="text"
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              placeholder="Landmark / Society / Gate instructions"
              className="min-h-[46px] w-full rounded-xl border border-neutral-300 px-3.5 text-sm"
            />
          </div>
        </div>

        {/* Step 2: Permission + Optional AI Photo Assessment */}
        <div className="space-y-4 rounded-squircle border border-neutral-200 bg-white p-5 shadow-sm">
          <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-neutral-200 bg-neutral-50 p-3.5 text-sm font-medium">
            <input
              type="checkbox"
              checked={permission}
              onChange={(e) => setPermission(e.target.checked)}
              className="mt-1 h-4 w-4 accent-neutral-950"
            />
            <span>
              I have permission to rent this space (society / landlord approved) *
            </span>
          </label>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-medium">
                2. Photo Assessment (Gemini Vision) or Manual Details
              </h2>
              <p className="text-xs text-neutral-500">
                Upload one photo to auto-estimate slots, cover, gate & pricing.
              </p>
            </div>
            <label className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-xl border border-neutral-950 bg-neutral-50 px-4 text-xs font-semibold hover:bg-acid">
              <Camera className="h-4 w-4" />
              <span>{busy ? "Analyzing…" : "Assess with Photo"}</span>
              <input
                type="file"
                accept="image/*"
                className="hidden"
                disabled={busy}
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void handleAssessPhoto(f);
                }}
              />
            </label>
          </div>

          {draftSpace?.photoPath && (
            <SignedPhoto
              path={draftSpace.photoPath}
              alt="Parking space"
              className="h-36 w-auto"
            />
          )}

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div>
              <label className="block text-xs text-neutral-500">2-Wheeler slots</label>
              <input
                type="number"
                min={0}
                max={100}
                value={twoWSlots}
                onChange={(e) => setTwoWSlots(Number(e.target.value))}
                className="mt-1 min-h-[44px] w-full rounded-xl border border-neutral-300 px-3 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs text-neutral-500">Car slots</label>
              <input
                type="number"
                min={0}
                max={50}
                value={carSlots}
                onChange={(e) => setCarSlots(Number(e.target.value))}
                className="mt-1 min-h-[44px] w-full rounded-xl border border-neutral-300 px-3 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs text-neutral-500">2W ₹/hr (5–15)</label>
              <input
                type="number"
                min={5}
                max={15}
                value={price2w}
                onChange={(e) => setPrice2w(Number(e.target.value))}
                className="mt-1 min-h-[44px] w-full rounded-xl border border-neutral-300 px-3 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs text-neutral-500">Car ₹/hr (15–45)</label>
              <input
                type="number"
                min={15}
                max={45}
                value={priceCar}
                onChange={(e) => setPriceCar(Number(e.target.value))}
                className="mt-1 min-h-[44px] w-full rounded-xl border border-neutral-300 px-3 text-sm"
              />
            </div>
          </div>

          <div className="flex flex-wrap gap-4">
            <label className="inline-flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={covered}
                onChange={(e) => setCovered(e.target.checked)}
                className="h-4 w-4 accent-neutral-950"
              />
              <span>Covered roof / stilt</span>
            </label>
            <label className="inline-flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={gated}
                onChange={(e) => setGated(e.target.checked)}
                className="h-4 w-4 accent-neutral-950"
              />
              <span>Gated compound</span>
            </label>
          </div>

          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder={`Listing title (e.g. Covered Driveway near ${station.name})`}
            className="min-h-[46px] w-full rounded-xl border border-neutral-300 px-3.5 text-sm"
          />

          <textarea
            rows={2}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Short description & access notes"
            className="w-full rounded-xl border border-neutral-300 p-3.5 text-sm"
          />
        </div>

        {error && (
          <div className="rounded-xl border border-rose-300 bg-rose-50 p-3.5 text-sm text-rose-900">
            {error}
          </div>
        )}

        {publishedOk && (
          <div className="flex items-center gap-2 rounded-xl border border-emerald-300 bg-emerald-50 p-4 text-sm font-medium text-emerald-950">
            <CheckCircle2 className="h-5 w-5 text-emerald-600" />
            <span>Space published! Commuters searching near {station.name} can now book it.</span>
          </div>
        )}

        <button
          type="submit"
          disabled={busy || !locationValid || !permission}
          className="flex min-h-[52px] w-full items-center justify-center gap-2 rounded-2xl border-2 border-neutral-950 bg-acid text-base font-semibold text-neutral-950 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {busy ? <Loader2 className="h-5 w-5 animate-spin" /> : "Publish Parking Space"}
        </button>
      </form>
    </AppShell>
  );
}
