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
});
