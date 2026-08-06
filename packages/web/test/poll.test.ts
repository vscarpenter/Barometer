import { describe, it, expect, vi } from "vitest";
import { z } from "zod";
import { secondsAgo, isStale, formatAgo, formatDateShort, createPoller } from "../src/poll.js";

const NOW = Date.parse("2026-06-25T12:00:00.000Z");

describe("formatAgo day tier", () => {
  it("rolls hours into days past 48h instead of a runaway hour count", () => {
    expect(formatAgo(983 * 3600 + 56 * 60)).toBe("40d 23h");
    expect(formatAgo(48 * 3600)).toBe("2d 0h");
    expect(formatAgo(47 * 3600 + 30 * 60)).toBe("47h 30m");
  });
});

describe("formatDateShort", () => {
  it("renders a same-year date as month + day in Central time", () => {
    expect(formatDateShort("2026-06-27T18:00:00Z", NOW)).toBe("Jun 27");
  });
  it("appends the year when it differs from the current year", () => {
    expect(formatDateShort("2025-12-30T18:00:00Z", NOW)).toBe("Dec 30, 2025");
  });
  it("falls back to the raw string when unparseable (fail safe)", () => {
    expect(formatDateShort("garbage", NOW)).toBe("garbage");
  });
});

describe("secondsAgo", () => {
  it("returns whole seconds since the timestamp", () => {
    expect(secondsAgo("2026-06-25T11:59:30.000Z", NOW)).toBe(30);
  });
  it("clamps future timestamps to 0", () => {
    expect(secondsAgo("2026-06-25T12:00:30.000Z", NOW)).toBe(0);
  });
  it("treats an unparseable timestamp as infinitely old", () => {
    expect(secondsAgo("not-a-date", NOW)).toBe(Infinity);
  });
});

describe("isStale", () => {
  it("is false within the threshold", () => {
    expect(isStale("2026-06-25T11:50:00.000Z", NOW, 15)).toBe(false); // 10 min
  });
  it("is true past the threshold", () => {
    expect(isStale("2026-06-25T11:40:00.000Z", NOW, 15)).toBe(true); // 20 min
  });
  it("fails safe to stale when the timestamp is unparseable", () => {
    expect(isStale("garbage", NOW, 15)).toBe(true);
  });
});

describe("formatAgo", () => {
  it("renders compact durations", () => {
    expect(formatAgo(45)).toBe("45s");
    expect(formatAgo(125)).toBe("2m");
    expect(formatAgo(3900)).toBe("1h 5m");
  });
  it("renders a non-finite duration as 'unknown' (never NaN)", () => {
    expect(formatAgo(Infinity)).toBe("unknown");
    expect(formatAgo(NaN)).toBe("unknown");
  });
});

describe("createPoller", () => {
  it("refresh delivers parsed JSON to onData", async () => {
    const onData = vi.fn();
    const onError = vi.fn();
    const fetchImpl = (async () => new Response(JSON.stringify({ hello: "world" }), { status: 200 })) as typeof fetch;
    const poller = createPoller<{ hello: string }>({ url: "/status/summary.json", intervalMs: 1000, fetchImpl, onData, onError });

    await poller.refresh();

    expect(onData).toHaveBeenCalledWith({ hello: "world" });
    expect(onError).not.toHaveBeenCalled();
  });

  it("refresh routes a non-ok response to onError", async () => {
    const onData = vi.fn();
    const onError = vi.fn();
    const fetchImpl = (async () => new Response("nope", { status: 503 })) as typeof fetch;
    const poller = createPoller({ url: "/x", intervalMs: 1000, fetchImpl, onData, onError });

    await poller.refresh();

    expect(onData).not.toHaveBeenCalled();
    expect(onError).toHaveBeenCalledOnce();
  });

  it("refresh routes a thrown fetch to onError", async () => {
    const onError = vi.fn();
    const fetchImpl = (async () => {
      throw new Error("network down");
    }) as typeof fetch;
    const poller = createPoller({ url: "/x", intervalMs: 1000, fetchImpl, onData: vi.fn(), onError });

    await poller.refresh();

    expect(onError).toHaveBeenCalledOnce();
  });

  it("validates the response against the schema and routes a wrong shape to onError", async () => {
    const schema = z.object({ hello: z.string() });
    const onData = vi.fn();
    const onError = vi.fn();
    // Valid JSON, wrong shape (hello should be a string). Without validation this
    // would reach onData and could throw deep in render(); with it, fail closed.
    const fetchImpl = (async () => new Response(JSON.stringify({ hello: 42 }), { status: 200 })) as typeof fetch;
    const poller = createPoller<{ hello: string }>({ url: "/x", intervalMs: 1000, fetchImpl, onData, onError, schema });

    await poller.refresh();

    expect(onData).not.toHaveBeenCalled();
    expect(onError).toHaveBeenCalledOnce();
  });

  it("delivers a schema-valid response to onData", async () => {
    const schema = z.object({ hello: z.string() });
    const onData = vi.fn();
    const onError = vi.fn();
    const fetchImpl = (async () => new Response(JSON.stringify({ hello: "world" }), { status: 200 })) as typeof fetch;
    const poller = createPoller<{ hello: string }>({ url: "/x", intervalMs: 1000, fetchImpl, onData, onError, schema });

    await poller.refresh();

    expect(onData).toHaveBeenCalledWith({ hello: "world" });
    expect(onError).not.toHaveBeenCalled();
  });
});
