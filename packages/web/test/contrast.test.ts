import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * WCAG-AA guard over the shipped design tokens and stylesheet (SPEC honesty
 * rules, applied to our own pixels). PRODUCT.md claims AA contrast on all text
 * and status colors in both themes; these tests make that claim executable:
 *  - every status hue must hold >=4.5:1 as pill text on its own 13% tinted
 *    fill (the tint renders as the hue at 13% alpha over the surface, i.e. a
 *    gamma-space alpha blend) and on the raw surface;
 *  - the faint ink tier must hold AA on bg and surface in both themes, because
 *    the fine print (region notes, muted incidents) is de-emphasized with it;
 *  - de-emphasis must come from color, never opacity (opacity multiplies a
 *    passing color into a failing one);
 *  - functional text never drops below the legibility floor (0.69rem ≈ 11px).
 */

const here = dirname(fileURLToPath(import.meta.url));
const tokensCss = readFileSync(join(here, "../src/tokens.css"), "utf8");
const stylesCss = readFileSync(join(here, "../src/styles.css"), "utf8");

function cssVar(block: string, name: string): string {
  const value = block.match(new RegExp(`${name}:\\s*(#[0-9a-fA-F]{6})`))?.[1];
  if (!value) throw new Error(`token ${name} not found`);
  return value.toLowerCase();
}

/** The :root light block and the [data-theme="dark"] block, split naively. */
const darkStart = tokensCss.indexOf('[data-theme="dark"]');
const lightBlock = tokensCss.slice(0, darkStart);
const darkBlock = tokensCss.slice(darkStart, tokensCss.indexOf("@media"));

function hexToRgb(hex: string): [number, number, number] {
  return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];
}

function luminance(hex: string): number {
  const channel = (c: number): number => {
    const v = c / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  const [r, g, b] = hexToRgb(hex);
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

function contrast(fg: string, bg: string): number {
  const a = luminance(fg);
  const b = luminance(bg);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

/** fg at `alpha` composited over bg — how the 13% color-mix fill actually paints. */
function blend(fg: string, bg: string, alpha: number): string {
  const f = hexToRgb(fg);
  const b = hexToRgb(bg);
  const mixed = f.map((c, i) => Math.round(alpha * c + (1 - alpha) * (b[i] ?? 0)));
  return "#" + mixed.map((c) => c.toString(16).padStart(2, "0")).join("");
}

const STATUS_HUES = ["operational", "degraded", "partial", "major", "maintenance", "unknown"] as const;

describe("status colors hold WCAG AA (4.5:1) as pill text", () => {
  const lightSurface = "#ffffff";
  for (const name of STATUS_HUES) {
    it(`light --hue-${name} on its 13% tint and on surface`, () => {
      const hue = cssVar(lightBlock, `--hue-${name}`);
      expect(contrast(hue, blend(hue, lightSurface, 0.13))).toBeGreaterThanOrEqual(4.5);
      expect(contrast(hue, lightSurface)).toBeGreaterThanOrEqual(4.5);
    });
  }
  const darkSurface = "#121925";
  for (const name of STATUS_HUES) {
    it(`dark --status-${name === "partial" ? "partial_outage" : name === "major" ? "major_outage" : name} on its 13% tint and on surface`, () => {
      const token = name === "partial" ? "--status-partial_outage" : name === "major" ? "--status-major_outage" : `--status-${name}`;
      const hue = cssVar(darkBlock, token);
      expect(contrast(hue, blend(hue, darkSurface, 0.13))).toBeGreaterThanOrEqual(4.5);
      expect(contrast(hue, darkSurface)).toBeGreaterThanOrEqual(4.5);
    });
  }
});

describe("the faint ink tier holds AA where the fine print uses it", () => {
  it("light --text-faint on bg and surface", () => {
    const faint = cssVar(lightBlock, "--text-faint");
    expect(contrast(faint, cssVar(lightBlock, "--bg"))).toBeGreaterThanOrEqual(4.5);
    expect(contrast(faint, "#ffffff")).toBeGreaterThanOrEqual(4.5);
  });
  it("dark --text-faint on bg and surface", () => {
    const faint = cssVar(darkBlock, "--text-faint");
    expect(contrast(faint, cssVar(darkBlock, "--bg"))).toBeGreaterThanOrEqual(4.5);
    expect(contrast(faint, cssVar(darkBlock, "--surface"))).toBeGreaterThanOrEqual(4.5);
  });
});

describe("de-emphasis comes from the ink tiers, never opacity", () => {
  /** The rule block for a selector, so the guard reads real declarations. */
  function block(selector: string): string {
    const start = stylesCss.indexOf(selector);
    expect(start, `selector ${selector} present`).toBeGreaterThan(-1);
    return stylesCss.slice(start, stylesCss.indexOf("}", start));
  }
  for (const selector of [".card__incident--muted", ".dlg-incident--muted", ".card__regions"]) {
    it(`${selector} does not use opacity`, () => {
      expect(block(selector)).not.toMatch(/opacity\s*:/);
    });
  }
});

describe("functional text never drops below the legibility floor", () => {
  it("every rem font-size in styles.css is at least 0.69rem (~11px)", () => {
    const sizes = [...stylesCss.matchAll(/font-size:\s*([\d.]+)rem/g)].map((m) => Number(m[1]));
    expect(sizes.length).toBeGreaterThan(10);
    expect(Math.min(...sizes)).toBeGreaterThanOrEqual(0.69);
  });
  it("no em-based font-size shrinks nested text below 90%", () => {
    const sizes = [...stylesCss.matchAll(/font-size:\s*([\d.]+)em(?![\w-])/g)].map((m) => Number(m[1]));
    for (const size of sizes) expect(size).toBeGreaterThanOrEqual(0.9);
  });
});
