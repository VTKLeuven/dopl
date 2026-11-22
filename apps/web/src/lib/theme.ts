/**
 * Light, dark, or whatever the operating system says (D-147). The choice lives
 * in this browser's localStorage, not on the server: the root layout is part of
 * the static shell (D-005), so it can't read a cookie, and a theme is a
 * per-device taste anyway. The script below settles it before the first paint.
 */
export type ThemePreference = "light" | "dark" | "system";

export const THEME_PREFERENCES: readonly ThemePreference[] = ["light", "dark", "system"];

export const THEME_STORAGE_KEY = "dopl-theme";

export function parseThemePreference(value: unknown): ThemePreference {
  return value === "light" || value === "dark" ? value : "system";
}

/**
 * An embedded public form (`?embed=…`) sits inside someone else's page, which
 * is light more often than not, so it stays light whatever this browser chose.
 */
export function isEmbedded(search: string): boolean {
  return new URLSearchParams(search).has("embed");
}

/**
 * Runs in <head> before the first paint, so a dark page never flashes white.
 * Kept in step with `resolveDark` below by hand: it can't import anything.
 */
export const THEME_SCRIPT = `(function(){try{var d=false;if(!/[?&]embed=/.test(location.search)){var p=localStorage.getItem(${JSON.stringify(THEME_STORAGE_KEY)});d=p==="dark"||(p!=="light"&&matchMedia("(prefers-color-scheme: dark)").matches);}document.documentElement.classList.toggle("dark",d);}catch(e){}})();`;

export function resolveDark(preference: ThemePreference, systemDark: boolean): boolean {
  return preference === "dark" || (preference === "system" && systemDark);
}
