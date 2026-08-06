import type { OverallReading, ProviderStatus } from "@barometer/types";
import { classify } from "@barometer/types";
import { needleAngleFor } from "./dial.js";

/**
 * Ambient presence: the glance extends to the browser chrome. The tab title
 * gains the weather word only while the reading is down (calm by default),
 * and the favicon is redrawn as a live instrument — the needle swings to the
 * reading, and a status dot appears only when something is really wrong.
 *
 * Colors are read from the computed CSS tokens (the --c rule's spirit: no
 * hardcoded status hex here). If tokens or a 2D canvas are unavailable, the
 * drawing fails closed and the static icon persists.
 */

const TITLE_SUFFIX = "Barometer";

function token(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

/** Draw the 32px instrument favicon for a status, or null when it can't be drawn safely. */
export function drawFaviconDataUrl(status: ProviderStatus): string | null {
  const ring = token("--brand");
  const needle = token("--accent");
  const dot = token(`--status-${status}`);
  if (!ring || !needle || !dot) return null;

  const canvas = document.createElement("canvas");
  canvas.width = 32;
  canvas.height = 32;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;

  // The masthead mark, redrawn: ring + swung needle + hub.
  ctx.lineCap = "round";
  ctx.strokeStyle = ring;
  ctx.lineWidth = 2.6;
  ctx.beginPath();
  ctx.arc(16, 16, 11, 0, Math.PI * 2);
  ctx.stroke();

  const angle = (needleAngleFor(status) * Math.PI) / 180;
  ctx.strokeStyle = needle;
  ctx.lineWidth = 2.8;
  ctx.beginPath();
  ctx.moveTo(16, 16);
  ctx.lineTo(16 + Math.sin(angle) * 9.5, 16 - Math.cos(angle) * 9.5);
  ctx.stroke();

  ctx.fillStyle = ring;
  ctx.beginPath();
  ctx.arc(16, 16, 2.4, 0, Math.PI * 2);
  ctx.fill();

  // A status badge only when the reading is down — punch a hole first so the
  // dot separates from the ring on any tab-bar background.
  if (classify(status) === "down") {
    ctx.globalCompositeOperation = "destination-out";
    ctx.beginPath();
    ctx.arc(24, 24, 8.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalCompositeOperation = "source-over";
    ctx.fillStyle = dot;
    ctx.beginPath();
    ctx.arc(24, 24, 6.5, 0, Math.PI * 2);
    ctx.fill();
  }

  try {
    return canvas.toDataURL("image/png");
  } catch {
    return null; // e.g. a tainted or unsupported canvas — keep the static icon
  }
}

export interface Ambient {
  update(overall: OverallReading | null): void;
}

export function createAmbient(): Ambient {
  const defaultTitle = document.title;
  const link = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
  const defaultHref = link?.getAttribute("href") ?? null;
  let lastDrawn: ProviderStatus | null = null;

  function update(overall: OverallReading | null): void {
    const down = overall !== null && classify(overall.status) === "down";
    document.title = down ? `${overall.label} — ${TITLE_SUFFIX}` : defaultTitle;

    if (!link) return;
    const status = overall?.status ?? null;
    if (status === lastDrawn) return; // no churn on the 60s poll
    const url = status === null ? null : drawFaviconDataUrl(status);
    if (url) {
      link.href = url;
      lastDrawn = status;
    } else if (status === null && defaultHref !== null) {
      link.setAttribute("href", defaultHref);
      lastDrawn = null;
    }
    // Drawing unavailable (no canvas/tokens): leave the current icon alone.
  }

  return { update };
}
