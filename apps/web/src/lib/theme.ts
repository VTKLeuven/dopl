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
 * What a page shows given its URL and this browser's choice. `?theme=` wins: a
 * site that links to or embeds a public form passes on the theme it shows
 * itself (D-162). Without it an embedded form (`?embed=…`) stays light, since
 * the page around it is light more often than not.
 */
export function pageTheme(search: string, stored: ThemePreference): ThemePreference {
  const params = new URLSearchParams(search);
  const asked = params.get("theme");
  if (asked === "light" || asked === "dark" || asked === "system") return asked;
  return params.has("embed") ? "light" : stored;
}

/**
 * Runs in <head> before the first paint, so a dark page never flashes white.
 * Kept in step with `pageTheme` and `resolveDark` by hand: it can't import anything.
 */
export const THEME_SCRIPT = `(function(){try{var s=location.search,m=/[?&]theme=(light|dark|system)(?:&|$)/.exec(s),p=m?m[1]:/[?&]embed=/.test(s)?"light":localStorage.getItem(${JSON.stringify(THEME_STORAGE_KEY)}),d=p==="dark"||(p!=="light"&&matchMedia("(prefers-color-scheme: dark)").matches);document.documentElement.classList.toggle("dark",d);}catch(e){}})();`;

export function resolveDark(preference: ThemePreference, systemDark: boolean): boolean {
  return preference === "dark" || (preference === "system" && systemDark);
}
