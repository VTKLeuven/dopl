import { describe, expect, it } from "vitest";
import { THEME_SCRIPT, isEmbedded, parseThemePreference, resolveDark } from "./theme";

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

  it("keeps embedded forms light", () => {
    expect(isEmbedded("?embed=1")).toBe(true);
    expect(isEmbedded("?lang=nl&embed=modal")).toBe(true);
    expect(isEmbedded("?lang=nl")).toBe(false);
    expect(isEmbedded("")).toBe(false);
  });

  it("the head script agrees with resolveDark", () => {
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
        expect(run(stored, systemDark)).toBe(resolveDark(parseThemePreference(stored), systemDark));
      }
    }
    expect(run("dark", true, "?embed=1")).toBe(false);
  });
});
