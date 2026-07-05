import { describe, it, expect } from "vitest";
import { readViewPrefs, viewPrefsSearch } from "../src/viewPrefs.js";

function storage(seed?: unknown): Storage {
  const data = new Map<string, string>();
  if (seed !== undefined) data.set("barometer:view", JSON.stringify(seed));
  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => { data.set(key, value); },
    removeItem: (key) => { data.delete(key); },
    clear: () => { data.clear(); },
    key: (index) => [...data.keys()][index] ?? null,
    get length() { return data.size; },
  };
}

describe("view preferences", () => {
  it("uses defaults with no URL or storage", () => {
    expect(readViewPrefs("", storage())).toEqual({ scope: "us", stackMode: "all", stack: [] });
  });

  it("lets URL scope and stack override storage", () => {
    const prefs = readViewPrefs("?scope=global&stack=openai,github,openai", storage({ scope: "us", stack: ["aws"] }));
    expect(prefs).toEqual({ scope: "global", stackMode: "stack", stack: ["github", "openai"] });
  });

  it("falls back to stored preferences when URL is quiet", () => {
    expect(readViewPrefs("", storage({ scope: "global", stackMode: "stack", stack: ["gcp"] }))).toEqual({
      scope: "global",
      stackMode: "stack",
      stack: ["gcp"],
    });
  });

  it("serializes only shareable non-default values", () => {
    expect(viewPrefsSearch({ scope: "us", stackMode: "all", stack: [] })).toBe("");
    expect(viewPrefsSearch({ scope: "global", stackMode: "stack", stack: ["openai", "github"] })).toBe("?scope=global&stack=github%2Copenai");
  });
});
