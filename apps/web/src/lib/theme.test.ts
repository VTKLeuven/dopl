import { describe, expect, it } from "vitest";
import { THEME_SCRIPT, pageTheme, parseThemePreference, resolveDark } from "./theme";

describe("theme preference (D-147)", () => {
  it("falls back to system for anything but light or dark", () => {
    expect(parseThemePreference("light")).toBe("light");
    expect(parseThemePreference("dark")).toBe("dark");
    expect(parseThemePreference(null)).toBe("system");
    expect(parseThemePreference("blue")).toBe("system");
  });

  it("follows the OS only on system", () => {
    expect(resolveDark("dark", false)).toBe(true);
    expect(resolveDark("light", true)).toBe(false);
    expect(resolveDark("system", true)).toBe(true);
    expect(resolveDark("system", false)).toBe(false);
  });

  it("keeps embedded forms light unless the page around them says otherwise", () => {
    expect(pageTheme("?embed=1", "dark")).toBe("light");
    expect(pageTheme("?lang=nl&embed=modal", "system")).toBe("light");
    expect(pageTheme("?embed=1&theme=dark", "light")).toBe("dark");
    expect(pageTheme("?embed=1&theme=system", "light")).toBe("system");
    expect(pageTheme("?embed=1&theme=blue", "dark")).toBe("light");
  });

  it("lets a link choose the theme, else this browser's choice", () => {
    expect(pageTheme("?theme=light", "dark")).toBe("light");
    expect(pageTheme("?lang=nl", "dark")).toBe("dark");
    expect(pageTheme("", "system")).toBe("system");
  });

  it("the head script agrees with pageTheme and resolveDark", () => {
    const run = (stored: string | null, systemDark: boolean, search = "") => {
      const classes = new Set<string>();
      const fn = new Function("localStorage", "matchMedia", "location", "document", THEME_SCRIPT);
      fn(
        { getItem: () => stored },
        () => ({ matches: systemDark }),
        { search },
        {
          documentElement: {
            classList: {
              toggle: (c: string, on: boolean) => (on ? classes.add(c) : classes.delete(c)),
            },
          },
        },
      );
      return classes.has("dark");
    };
    for (const stored of ["light", "dark", null, "junk"]) {
      for (const systemDark of [true, false]) {
        for (const search of [
          "",
          "?embed=1",
          "?theme=dark",
          "?theme=light&embed=1",
          "?embed=1&theme=system&lang=nl",
          "?embed=1&theme=darker",
        ]) {
          expect(run(stored, systemDark, search)).toBe(
            resolveDark(pageTheme(search, parseThemePreference(stored)), systemDark),
          );
        }
      }
    }
  });
});
