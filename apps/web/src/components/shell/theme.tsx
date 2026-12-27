"use client";

import { useEffect, useSyncExternalStore } from "react";
import {
  THEME_STORAGE_KEY,
  pageTheme,
  parseThemePreference,
  resolveDark,
  type ThemePreference,
} from "@/lib/theme";

/*
 * The theme preference as a tiny external store over localStorage (D-147).
 * The script in the root layout already put `.dark` on <html> before the first
 * paint; this keeps it right afterwards: when the person picks another theme,
 * when another tab does, and while on "system" when the OS turns dark.
 */
const CHANGE_EVENT = "dopl:theme";

function read(): ThemePreference {
  try {
    return parseThemePreference(window.localStorage.getItem(THEME_STORAGE_KEY));
  } catch {
    return "system";
  }
}

function subscribe(onChange: () => void) {
  const onStorage = (e: StorageEvent) => {
    if (e.key === THEME_STORAGE_KEY) onChange();
  };
  window.addEventListener(CHANGE_EVENT, onChange);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(CHANGE_EVENT, onChange);
    window.removeEventListener("storage", onStorage);
  };
}

export function useThemePreference(): ThemePreference {
  return useSyncExternalStore(subscribe, read, () => "system");
}

export function setThemePreference(preference: ThemePreference) {
  try {
    if (preference === "system") window.localStorage.removeItem(THEME_STORAGE_KEY);
    else window.localStorage.setItem(THEME_STORAGE_KEY, preference);
  } catch {
    // Storage blocked (private window): the theme still changes for this page.
  }
  // Applied here too, not only by ThemeSync: with storage blocked the store
  // can't hold the new value, and the switch should still work on this page.
  applyTheme(resolveDark(preference, systemDark()));
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

function systemDark(): boolean {
  return window.matchMedia("(prefers-color-scheme: dark)").matches;
}

/**
 * Puts `.dark` on <html> or takes it off. Transitions are off for that one
 * frame: buttons, rows and fields each fade their colours on their own timing,
 * and a theme switch would otherwise ripple across the page.
 */
function applyTheme(dark: boolean) {
  const root = document.documentElement;
  if (root.classList.contains("dark") === dark) return;
  const style = document.createElement("style");
  style.textContent = "*,*::before,*::after{transition:none!important}";
  document.head.appendChild(style);
  root.classList.toggle("dark", dark);
  // Reading a computed style applies the new colours before transitions return.
  void window.getComputedStyle(root).color;
  window.requestAnimationFrame(() => style.remove());
}

/** Mounted once in the root providers. */
export function ThemeSync() {
  const preference = useThemePreference();
  useEffect(() => {
    const theme = pageTheme(window.location.search, preference);
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const sync = () => applyTheme(resolveDark(theme, media.matches));
    sync();
    if (theme !== "system") return;
    media.addEventListener("change", sync);
    return () => media.removeEventListener("change", sync);
  }, [preference]);
  return null;
}
