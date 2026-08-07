import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildFooter, formatBuildTime } from "../src/render/footer.js";

const here = dirname(fileURLToPath(import.meta.url));
const stylesCss = readFileSync(join(here, "../src/styles.css"), "utf8");

/** Read one real CSS rule so the approved Signal Rail cannot drift back to fine print. */
function rule(selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = stylesCss.match(new RegExp(`${escaped}\\s*\\{([^}]*)\\}`));
  expect(match, `CSS rule ${selector} is present`).not.toBeNull();
  return match?.[1] ?? "";
}

/**
 * The footer is shared chrome rendered on every page, so its
 * contract is tested once here rather than per entry point. The smoke tests then
 * only assert each page actually mounts it.
 */
describe("buildFooter", () => {
  it("renders Home, Archive, Subscribe, and About as footer navigation links", () => {
    const footer = buildFooter("home");
    const nav = footer.querySelector("nav.footer__nav");
    expect(nav?.getAttribute("aria-label")).toBe("Footer");

    const home = footer.querySelector<HTMLAnchorElement>('a[href="/"]');
    const archive = footer.querySelector<HTMLAnchorElement>('a[href="/archive.html"]');
    const subscribe = footer.querySelector<HTMLAnchorElement>('a[href="/subscribe.html"]');
    const about = footer.querySelector<HTMLAnchorElement>('a[href="/about.html"]');
    expect(home?.textContent).toBe("Home");
    expect(archive?.textContent).toBe("Archive");
    expect(subscribe?.textContent).toBe("Subscribe");
    expect(about?.textContent).toBe("About");
    // The Overview/landing page has been retired; the footer no longer links it.
    expect(footer.querySelector('a[href="/landing.html"]')).toBeNull();
  });

  it("marks the current page with aria-current=page (home)", () => {
    const footer = buildFooter("home");
    expect(footer.querySelector('a[href="/"]')?.getAttribute("aria-current")).toBe("page");
    expect(footer.querySelector('a[href="/about.html"]')?.getAttribute("aria-current")).toBeNull();
  });

  it("marks the current page with aria-current=page (about)", () => {
    const footer = buildFooter("about");
    expect(footer.querySelector('a[href="/about.html"]')?.getAttribute("aria-current")).toBe("page");
    expect(footer.querySelector('a[href="/"]')?.getAttribute("aria-current")).toBeNull();
  });

  it("marks the current page with aria-current=page (archive)", () => {
    const footer = buildFooter("archive");
    expect(footer.querySelector('a[href="/archive.html"]')?.getAttribute("aria-current")).toBe("page");
    expect(footer.querySelector('a[href="/"]')?.getAttribute("aria-current")).toBeNull();
  });

  it("marks the current page with aria-current=page (subscribe)", () => {
    const footer = buildFooter("subscribe");
    expect(footer.querySelector('a[href="/subscribe.html"]')?.getAttribute("aria-current")).toBe("page");
    expect(footer.querySelector('a[href="/"]')?.getAttribute("aria-current")).toBeNull();
  });

  it("shows the version baked in at build time", () => {
    const version = buildFooter("home").querySelector(".footer__version");
    expect(version?.textContent).toMatch(/^v\d+\.\d+\.\d+/);
  });

  it("links to vinny.dev safely in a new tab", () => {
    const link = buildFooter("home").querySelector<HTMLAnchorElement>('a[href="https://vinny.dev/"]');
    expect(link).not.toBeNull();
    expect(link!.target).toBe("_blank");
    expect(link!.rel).toContain("noopener");
  });

  it("renders the build time in a <time> carrying the machine-readable ISO", () => {
    const time = buildFooter("home").querySelector<HTMLTimeElement>("time.footer__time");
    expect(time).not.toBeNull();
    expect(time!.getAttribute("datetime")).toBeTruthy();
    // Visible text is the human Central-time string; abbreviation is CST or CDT.
    expect(time!.textContent).toMatch(/Built .*(CST|CDT)/);
  });
});

describe("formatBuildTime (Central time)", () => {
  it("formats a winter build as CST (UTC-6)", () => {
    // 2026-01-15 20:15 UTC → 2:15 PM in Chicago, standard time.
    const out = formatBuildTime("2026-01-15T20:15:00Z");
    expect(out).toContain("CST");
    expect(out).toContain("Jan");
    expect(out).toContain("2:15");
  });

  it("formats a summer build as CDT (UTC-5)", () => {
    // 2026-06-26 20:15 UTC → 3:15 PM in Chicago, daylight time.
    const out = formatBuildTime("2026-06-26T20:15:00Z");
    expect(out).toContain("CDT");
    expect(out).toContain("3:15");
  });

  it("falls back to the raw string when the timestamp is unparseable", () => {
    expect(formatBuildTime("not-a-date")).toBe("not-a-date");
  });
});

describe("Signal Rail styling contract", () => {
  it("separates the footer on surface-2 and makes navigation links readable touch targets", () => {
    expect(rule(".footer")).toContain("background: var(--surface-2)");

    const link = rule(".footer__link");
    expect(link).toContain("min-block-size: 44px");
    expect(link).toContain("min-inline-size: 44px");
    expect(link).toContain("font-size: 0.95rem");
    expect(link).toContain("font-weight: 500");
  });

  it("reinforces the current page with the approved ember rule", () => {
    const current = rule(".footer__link--current::after");
    expect(current).toContain("block-size: 2px");
    expect(current).toContain("background: var(--accent)");
  });

  it("closes the page cleanly and drops decorative separators when metadata wraps", () => {
    expect(rule(".footer")).toContain("margin-block-end: calc(var(--space-8) * -1)");
    expect(stylesCss).toMatch(
      /@media \(max-width: 32rem\)[\s\S]*?\.footer__sep\s*\{[^}]*display:\s*none/,
    );
  });
});
