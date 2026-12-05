"use client";

import { use, useCallback, useEffect, useState } from "react";
import {
  Camera,
  CheckCircle2,
  ExternalLink,
  Loader2,
  Smartphone,
} from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { SignedPhoto } from "@/components/SignedPhoto";
import { SimulatedBadge } from "@/components/SimulatedBadge";
import { authedFetch } from "@/lib/firebase-client";
import { istHm } from "@/lib/geo";
import { googleMapsWalkingUrl } from "@/lib/maps-links";
import { uploadPhoto } from "@/lib/media";
import { getStationById } from "@/lib/metro-stations";
import type { ParkingBooking, ParkingSpace } from "@/lib/types";

export default function ParkingBookingPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = use(params);
  const [booking, setBooking] = useState<ParkingBooking | null>(null);
  const [space, setSpace] = useState<ParkingSpace | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  const loadBooking = useCallback(async () => {
    try {
      const res = await authedFetch(`/api/parking/bookings/${id}`);
      if (res.ok) {
        const data = (await res.json()) as {
          booking: ParkingBooking;
          space: ParkingSpace | null;
        };
        setBooking(data.booking);
        setSpace(data.space);
      }
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    void loadBooking();
  }, [loadBooking]);

  const handleCheckinPhoto = async (file: File) => {
    setBusy(true);
    setFeedback(null);
    try {
      const up = await uploadPhoto("checkins", file);
      const res = await authedFetch(`/api/parking/bookings/${id}/checkin`, {
        method: "POST",
        body: JSON.stringify({ photo_path: up.path }),
      });
      const data = await res.json();
      if (res.ok) {
        setBooking(data.booking);
        setFeedback("Check-in photo verified & saved!");
      } else {
        setFeedback(data.error || "Check-in photo failed");
      }
    } catch {
      setFeedback("Storage upload unavailable — check-in photo skipped.");
    } finally {
      setBusy(false);
    }
  };

  const handleUpdateStatus = async (status: "paid" | "cancelled") => {
    setBusy(true);
    try {
      const res = await authedFetch(`/api/parking/bookings/${id}`, {
        method: "PATCH",
        body: JSON.stringify({ status }),
      });
      const data = await res.json();
      if (res.ok) {
        setBooking(data.booking);
      }
    } finally {
      setBusy(false);
    }
  };

  if (loading) {
    return (
      <AppShell>
        <div className="flex items-center justify-center py-20">
          <Loader2 className="h-6 w-6 animate-spin text-neutral-400" />
        </div>
      </AppShell>
    );
  }

  if (!booking) {
    return (
      <AppShell>
        <div className="mx-auto max-w-md rounded-squircle border border-neutral-200 p-8 text-center">
          Booking not found.
        </div>
      </AppShell>
    );
  }

  const station = getStationById(booking.stationId);

  return (
    <AppShell>
      <div className="mx-auto max-w-xl space-y-6">
        <div className="rounded-squircle border-2 border-neutral-950 bg-white p-6 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="rounded-full bg-acid px-3 py-1 text-xs font-bold uppercase text-neutral-950">
              {booking.status.replace("_", " ")}
            </span>
            <SimulatedBadge />
          </div>

          <h1 className="mt-3 text-2xl font-medium tracking-brand">
            {space?.listingTitle || "Reserved Parking Slot"}
          </h1>
          <p className="mt-1 text-sm text-neutral-600">
            {booking.vehicleType === "car" ? "Car" : "Two-wheeler"} ·{" "}
            {istHm(booking.startsAt)} – {istHm(booking.endsAt)} IST · Total{" "}
            <strong>₹{booking.total}</strong>
          </p>

          {space && station && (
            <div className="mt-4 flex flex-wrap gap-2">
              <a
                href={googleMapsWalkingUrl(space)}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-neutral-300 px-3.5 text-xs font-medium hover:border-neutral-950"
              >
                <span>Directions to parking</span>
                <ExternalLink className="h-3.5 w-3.5" />
              </a>
              <a
                href={googleMapsWalkingUrl(station, space)}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-neutral-300 px-3.5 text-xs font-medium hover:border-neutral-950"
              >
                <span>Walk from spot to {station.name} Metro</span>
                <ExternalLink className="h-3.5 w-3.5" />
              </a>
            </div>
          )}
        </div>

        {/* Optional Check-in Photo Inspection (FR-K6) */}
        {booking.status !== "cancelled" && (
          <div className="space-y-3 rounded-squircle border border-neutral-200 bg-white p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-medium">
                  Vehicle Check-in Proof (Skippable)
                </h2>
                <p className="text-xs text-neutral-500">
                  Gemini reads your plate, vehicle colour & notes pre-existing condition.
                </p>
              </div>
              <label className="inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-xl border border-neutral-950 bg-neutral-50 px-3.5 text-xs font-semibold hover:bg-acid">
                <Camera className="h-4 w-4" />
                <span>{busy ? "Checking…" : "Snap Parked Vehicle"}</span>
                <input
                  type="file"
                  accept="image/*"
                  capture="environment"
                  className="hidden"
                  disabled={busy}
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void handleCheckinPhoto(f);
                  }}
                />
              </label>
            </div>

            {feedback && (
              <p className="text-xs font-medium text-emerald-800">{feedback}</p>
            )}

            {booking.checkinSummary && (
              <div className="rounded-xl bg-neutral-50 p-3 text-xs text-neutral-800">
                {booking.plateRead && (
                  <div className="font-mono font-bold">
                    Plate: {booking.plateRead}
                  </div>
                )}
                <p className="mt-1">{booking.checkinSummary}</p>
              </div>
            )}

            {booking.checkinPhotoPath && (
              <SignedPhoto
                path={booking.checkinPhotoPath}
                alt="Parked vehicle check-in"
                className="h-32 w-auto"
              />
            )}
          </div>
        )}

        {/* Mock UPI Pay Screen — clearly badged Simulated (FR-K6 & NFR-16) */}
        {booking.status !== "cancelled" && (
          <div className="space-y-4 rounded-squircle border border-neutral-200 bg-neutral-50 p-5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-semibold">
                <Smartphone className="h-4 w-4" />
                <span>Mock UPI Checkout</span>
              </div>
              <SimulatedBadge />
            </div>

            {booking.status === "paid" ? (
              <div className="flex items-center gap-2 rounded-xl border border-emerald-300 bg-emerald-50 p-4 text-sm font-semibold text-emerald-950">
                <CheckCircle2 className="h-5 w-5 text-emerald-600" />
                <span>Mock UPI payment of ₹{booking.total} recorded (Simulated).</span>
              </div>
            ) : (
              <div className="flex flex-wrap gap-3">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleUpdateStatus("paid")}
                  className="min-h-[48px] flex-1 rounded-2xl border-2 border-neutral-950 bg-acid px-5 text-sm font-semibold text-neutral-950"
                >
                  Pay ₹{booking.total} via Mock UPI (Simulated)
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleUpdateStatus("cancelled")}
                  className="min-h-[48px] rounded-2xl border border-rose-300 bg-white px-4 text-xs font-medium text-rose-700"
                >
                  Cancel booking
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </AppShell>
  );
}
