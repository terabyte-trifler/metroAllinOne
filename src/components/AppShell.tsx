"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Car,
  Compass,
  DoorOpen,
  ParkingSquare,
  PlusSquare,
  Radio,
  ShieldAlert,
  Users,
  Volume2,
  VolumeX,
} from "lucide-react";
import {
  useSoundEnabled,
  useStationId,
  useUiLocale,
} from "@/lib/client-session";
import { t } from "@/lib/i18n";
import type { UiLocale } from "@/lib/types";
import { StationPicker } from "./StationPicker";

interface AppShellProps {
  children: React.ReactNode;
  wide?: boolean;
  hideStationPicker?: boolean;
}

const LOCALES: Array<{ code: UiLocale; label: string }> = [
  { code: "en", label: "EN" },
  { code: "hi", label: "हिं" },
  { code: "mr", label: "मरा" },
];

export function AppShell({
  children,
  wide = false,
  hideStationPicker = false,
}: AppShellProps) {
  const pathname = usePathname();
  const [stationId, setStationId] = useStationId();
  const [locale, setLocale] = useUiLocale();
  const [sound, setSound] = useSoundEnabled();

  const navItems = [
    { href: "/", label: "Plan", icon: Compass, match: (p: string) => p === "/" },
    {
      href: "/pool",
      label: "Pool",
      icon: Users,
      match: (p: string) => p.startsWith("/pool"),
    },
    {
      href: "/park/find",
      label: "Park",
      icon: ParkingSquare,
      match: (p: string) => p.startsWith("/park/find") || p.startsWith("/park/booking"),
    },
    {
      href: "/park/list",
      label: "List",
      icon: PlusSquare,
      match: (p: string) => p.startsWith("/park/list"),
    },
    {
      href: "/driver",
      label: "Driver",
      icon: Car,
      match: (p: string) => p.startsWith("/driver"),
    },
    {
      href: "/control",
      label: "Control",
      icon: Radio,
      match: (p: string) => p.startsWith("/control"),
    },
    {
      href: "/safety",
      label: "Safety",
      icon: ShieldAlert,
      match: (p: string) => p.startsWith("/safety"),
    },
    {
      href: "/gate",
      label: "Gate",
      icon: DoorOpen,
      match: (p: string) => p.startsWith("/gate"),
    },
  ];

  return (
    <div className="min-h-screen bg-white pb-24 text-neutral-950">
      <header className="sticky top-0 z-30 border-b border-neutral-200 bg-white/90 backdrop-blur-md">
        <div
          className={`mx-auto flex flex-wrap items-center justify-between gap-2 px-4 py-3 ${
            wide ? "max-w-[1440px]" : "max-w-5xl"
          }`}
        >
          <div className="flex items-center gap-3">
            <Link
              href="/"
              className="inline-flex items-center gap-2 text-lg font-medium tracking-brand text-neutral-950"
            >
              <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-neutral-950 bg-acid text-xs font-bold">
                LM
              </span>
              <span>{t(locale, "brand")}</span>
            </Link>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {!hideStationPicker && (
              <StationPicker value={stationId} onChange={setStationId} />
            )}

            <div
              className="inline-flex rounded-full border border-neutral-200 bg-neutral-50 p-0.5"
              role="group"
              aria-label="Language selector"
            >
              {LOCALES.map((item) => {
                const active = locale === item.code;
                return (
                  <button
                    key={item.code}
                    type="button"
                    onClick={() => setLocale(item.code)}
                    className={`min-h-[34px] min-w-[36px] rounded-full px-2.5 text-xs font-medium transition ${
                      active
                        ? "bg-neutral-950 text-acid"
                        : "text-neutral-600 hover:text-neutral-950"
                    }`}
                  >
                    {item.label}
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              onClick={() => setSound(!sound)}
              aria-label={sound ? "Mute spoken alerts" : "Enable spoken alerts"}
              title={sound ? "Spoken confirmations ON" : "Spoken confirmations OFF"}
              className={`inline-flex h-9 w-9 items-center justify-center rounded-full border transition ${
                sound
                  ? "border-neutral-900 bg-acid text-neutral-950"
                  : "border-neutral-200 bg-neutral-50 text-neutral-500"
              }`}
            >
              {sound ? (
                <Volume2 className="h-4 w-4" />
              ) : (
                <VolumeX className="h-4 w-4" />
              )}
            </button>
          </div>
        </div>
      </header>

      <main
        className={`mx-auto px-4 py-6 ${
          wide ? "max-w-[1440px]" : "max-w-5xl"
        }`}
      >
        {children}
      </main>

      <footer
        className={`mx-auto border-t border-neutral-100 px-4 py-4 text-[11px] text-neutral-500 ${
          wide ? "max-w-[1440px]" : "max-w-5xl"
        }`}
      >
        Map data © OpenStreetMap contributors (ODbL) · Bus data: PMPML GTFS via croyla/pmpml-gtfs (MIT-0), published by BLRTransit · Live positions &amp; traffic: Apli PMPML / Pune City Traffic Police via reclaim.city.
      </footer>

      <nav
        aria-label="Primary navigation"
        className="frosted-dock fixed inset-x-0 bottom-0 z-40 border-t border-neutral-200/80 px-2 py-1.5"
      >
        <div className="mx-auto flex max-w-3xl items-center justify-around gap-1 overflow-x-auto">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = item.match(pathname || "/");
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`flex min-h-[48px] min-w-[56px] flex-col items-center justify-center gap-0.5 rounded-2xl px-2.5 py-1 text-xs font-medium transition ${
                  active
                    ? "bg-neutral-950 text-acid shadow-sm"
                    : "text-neutral-600 hover:bg-neutral-100 hover:text-neutral-950"
                }`}
              >
                <Icon className="h-4 w-4" />
                <span>{item.label}</span>
              </Link>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
