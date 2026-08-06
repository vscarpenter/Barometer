import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

describe("archive.ts entrypoint", () => {
  beforeEach(() => {
    document.body.innerHTML = '<div id="archive"></div>';
    vi.stubGlobal("fetch", vi.fn(() => Promise.reject(new Error("offline"))));
    vi.resetModules();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("evaluates without crashing and mounts the archive shell", async () => {
    await expect(import("../src/archive.js")).resolves.toBeDefined();
    expect(document.querySelector(".archive")).not.toBeNull();
    expect(document.querySelector("footer.footer")).not.toBeNull();
  });

  it("mounts the almanac calendar under the header, hidden until rollups arrive", async () => {
    await import("../src/archive.js");
    const almanac = document.querySelector<HTMLElement>(".almanac");
    expect(almanac).not.toBeNull();
    expect(almanac!.hidden).toBe(true); // offline fetch → no rollups → stays quiet
    // Sits between the archive header and the toolbar.
    expect(almanac!.previousElementSibling?.classList.contains("archive__header")).toBe(true);
  });
});
