"use client";

import { useCallback, useEffect, useState } from "react";
import { DEFAULT_STATION_ID } from "./config";
import type { UiLocale } from "./types";

const STATION_KEY = "lm_station";
const LOCALE_KEY = "lm_locale";
const SOUND_KEY = "lm_sound";

const STATION_EVENT = "lm_station_change";
const LOCALE_EVENT = "lm_locale_change";
const SOUND_EVENT = "lm_sound_change";

export function getStoredStation(): string {
  if (typeof window === "undefined") return DEFAULT_STATION_ID;
  return window.localStorage.getItem(STATION_KEY) || DEFAULT_STATION_ID;
}

export function setStoredStation(stationId: string): void {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(STATION_KEY, stationId);
  window.dispatchEvent(new CustomEvent(STATION_EVENT, { detail: stationId }));
}

export function getStoredLocale(): UiLocale {
  if (typeof window === "undefined") return "en";
  const val = window.localStorage.getItem(LOCALE_KEY);
  if (val === "hi" || val === "mr" || val === "en") return val;
  return "en";
}

export function setStoredLocale(locale: UiLocale): void {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(LOCALE_KEY, locale);
  window.dispatchEvent(new CustomEvent(LOCALE_EVENT, { detail: locale }));
}

export function getStoredSound(): boolean {
  if (typeof window === "undefined") return true;
  const val = window.localStorage.getItem(SOUND_KEY);
  return val !== "false";
}

export function setStoredSound(enabled: boolean): void {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(SOUND_KEY, enabled ? "true" : "false");
  window.dispatchEvent(new CustomEvent(SOUND_EVENT, { detail: enabled }));
}

export function useStationId(): [string, (next: string) => void] {
  const [stationId, setStationId] = useState<string>(DEFAULT_STATION_ID);

  useEffect(() => {
    setStationId(getStoredStation());
    const onChange = (e: Event) => {
      const detail = (e as CustomEvent<string>).detail;
      setStationId(detail || getStoredStation());
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key === STATION_KEY) {
        setStationId(getStoredStation());
      }
    };
    window.addEventListener(STATION_EVENT, onChange);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(STATION_EVENT, onChange);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  const update = useCallback((next: string) => {
    setStationId(next);
    setStoredStation(next);
  }, []);

  return [stationId, update];
}

export function useUiLocale(): [UiLocale, (next: UiLocale) => void] {
  const [locale, setLocale] = useState<UiLocale>("en");

  useEffect(() => {
    setLocale(getStoredLocale());
    const onChange = (e: Event) => {
      const detail = (e as CustomEvent<UiLocale>).detail;
      setLocale(detail || getStoredLocale());
    };
    window.addEventListener(LOCALE_EVENT, onChange);
    return () => window.removeEventListener(LOCALE_EVENT, onChange);
  }, []);

  const update = useCallback((next: UiLocale) => {
    setLocale(next);
    setStoredLocale(next);
  }, []);

  return [locale, update];
}

export function useSoundEnabled(): [boolean, (next: boolean) => void] {
  const [sound, setSound] = useState<boolean>(true);

  useEffect(() => {
    setSound(getStoredSound());
    const onChange = (e: Event) => {
      const detail = (e as CustomEvent<boolean>).detail;
      setSound(typeof detail === "boolean" ? detail : getStoredSound());
    };
    window.addEventListener(SOUND_EVENT, onChange);
    return () => window.removeEventListener(SOUND_EVENT, onChange);
  }, []);

  const update = useCallback((next: boolean) => {
    setSound(next);
    setStoredSound(next);
  }, []);

  return [sound, update];
}
