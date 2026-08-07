import { describe, expect, it, vi } from "vitest";
import type { SlackSubscription } from "@barometer/types";
import type { Notification } from "../src/alerting/machine.js";
import {
  SlackSubscribersNotifier,
  type SlackSubscriberFetchLike,
} from "../src/slackSubscribers.js";
import type { SlackWebhookCipher } from "../src/slackSecrets.js";
import { MemorySlackSubscriptionStore } from "../src/slackSubscriptionStore.js";

const NOW = "2026-08-07T12:00:00.000Z";
const outage: Notification = {
  kind: "outage",
  providerId: "aws",
  displayName: "AWS",
  status: "major_outage",
  incidentTitle: "Elevated errors",
};

function subscription(
  channelId: string,
  providers?: string[],
): SlackSubscription {
  return {
    teamId: "T123",
    teamName: "Example",
    channelId,
    channelName: channelId.toLowerCase(),
    webhookCiphertext: `encrypted-webhook-${channelId}`,
    ...(providers ? { providers } : {}),
    status: "active",
    installedAt: NOW,
    updatedAt: NOW,
  };
}

function response(status = 200, retryAfter?: string) {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => (status === 200 ? "ok" : "delivery failed"),
    headers: { get: (name: string) => (name.toLowerCase() === "retry-after" ? retryAfter ?? null : null) },
  };
}

function setup(fetch: SlackSubscriberFetchLike, options: { concurrency?: number; sleep?: (ms: number) => Promise<void> } = {}) {
  const store = new MemorySlackSubscriptionStore();
  const cipher: SlackWebhookCipher = {
    encrypt: async () => "not-used",
    decrypt: async (_ciphertext, _teamId, channelId) =>
      `https://hooks.slack.com/services/T123/${channelId}/secret`,
  };
  const notifier = new SlackSubscribersNotifier({
    store,
    cipher,
    fetch,
    now: () => new Date(NOW),
    ...(options.concurrency ? { concurrency: options.concurrency } : {}),
    ...(options.sleep ? { sleep: options.sleep } : {}),
  });
  return { store, notifier };
}

describe("SlackSubscribersNotifier", () => {
  it("delivers provider alerts only to all-provider and matching subscriptions", async () => {
    const fetch = vi.fn<SlackSubscriberFetchLike>(async () => response());
    const { store, notifier } = setup(fetch);
    await store.putSubscription(subscription("CALL"));
    await store.putSubscription(subscription("CAWS", ["aws"]));
    await store.putSubscription(subscription("CGITHUB", ["github"]));

    await notifier.send(outage);

    const urls = fetch.mock.calls.map(([url]) => url).sort();
    expect(urls).toEqual([
      "https://hooks.slack.com/services/T123/CALL/secret",
      "https://hooks.slack.com/services/T123/CAWS/secret",
    ]);
    expect(JSON.parse(fetch.mock.calls[0]?.[1].body ?? "")).toEqual({
      text: "AWS is reporting major_outage.\nIncident: Elevated errors",
    });
  });

  it("reads the subscription list once per run, not once per notification", async () => {
    const fetch = vi.fn<SlackSubscriberFetchLike>(async () => response());
    const { store, notifier } = setup(fetch);
    await store.putSubscription(subscription("CALL"));
    const listSpy = vi.spyOn(store, "listActiveSubscriptions");

    await notifier.send(outage);
    await notifier.send({ ...outage, providerId: "github", displayName: "GitHub" });
    await notifier.send({ ...outage, providerId: "azure", displayName: "Azure" });

    expect(listSpy).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it("sends storm notices to every active subscription regardless of provider filters", async () => {
    const fetch = vi.fn<SlackSubscriberFetchLike>(async () => response());
    const { store, notifier } = setup(fetch);
    await store.putSubscription(subscription("CAWS", ["aws"]));
    await store.putSubscription(subscription("CGITHUB", ["github"]));
    const storm: Notification = {
      kind: "storm-front",
      providerId: "storm-front",
      displayName: "Storm front",
      status: "major_outage",
      providers: ["AWS", "GitHub", "Cloudflare"],
    };

    await notifier.send(storm);

    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("retries a rate-limited delivery once using a bounded Retry-After delay", async () => {
    const fetch = vi
      .fn<SlackSubscriberFetchLike>()
      .mockResolvedValueOnce(response(429, "30"))
      .mockResolvedValueOnce(response(200));
    const sleep = vi.fn(async () => {});
    const { store, notifier } = setup(fetch, { sleep });
    await store.putSubscription(subscription("C1"));

    await notifier.send(outage);

    expect(fetch).toHaveBeenCalledTimes(2);
    expect(sleep).toHaveBeenCalledWith(5_000);
    expect(await store.listActiveSubscriptions()).toHaveLength(1);
  });

  it("retries a transient server failure once", async () => {
    const fetch = vi
      .fn<SlackSubscriberFetchLike>()
      .mockResolvedValueOnce(response(503))
      .mockResolvedValueOnce(response(200));
    const sleep = vi.fn(async () => {});
    const { store, notifier } = setup(fetch, { sleep });
    await store.putSubscription(subscription("C1"));

    await notifier.send(outage);

    expect(fetch).toHaveBeenCalledTimes(2);
    expect(sleep).toHaveBeenCalledWith(250);
  });

  it.each([403, 404, 410])("marks terminal status %i inactive without throwing", async (status) => {
    const fetch = vi.fn<SlackSubscriberFetchLike>(async () => response(status));
    const { store, notifier } = setup(fetch);
    await store.putSubscription(subscription("C1"));

    await expect(notifier.send(outage)).resolves.toBeUndefined();

    expect(await store.listActiveSubscriptions()).toEqual([]);
  });

  // The per-run cache must not outlive what the run itself learns: once a webhook
  // answers with a terminal status we know it is dead, so later notifications in the
  // same run must skip it rather than re-POST to it N times.
  it("stops delivering to a subscription deactivated earlier in the same run", async () => {
    const fetch = vi.fn<SlackSubscriberFetchLike>(async (url) =>
      url.includes("/CDEAD/") ? response(410) : response(200),
    );
    const { store, notifier } = setup(fetch);
    await store.putSubscription(subscription("CDEAD"));
    await store.putSubscription(subscription("COK"));

    await notifier.send(outage);
    await notifier.send({ ...outage, providerId: "github", displayName: "GitHub" });

    const dead = fetch.mock.calls.filter(([url]) => url.includes("/CDEAD/"));
    expect(dead).toHaveLength(1);
    expect(fetch.mock.calls.filter(([url]) => url.includes("/COK/"))).toHaveLength(2);
  });

  it("continues healthy deliveries and logs identifiers without leaking a webhook URL", async () => {
    const fetch = vi.fn<SlackSubscriberFetchLike>(async (url) =>
      url.includes("/CFAIL/") ? response(400) : response(200),
    );
    const spy = vi.spyOn(console, "log").mockImplementation(() => {});
    const { store, notifier } = setup(fetch);
    await store.putSubscription(subscription("CFAIL"));
    await store.putSubscription(subscription("COK"));

    await expect(notifier.send(outage)).resolves.toBeUndefined();

    expect(fetch).toHaveBeenCalledTimes(2);
    const logs = spy.mock.calls.flat().join("\n");
    expect(logs).toContain("slack_subscriber_send_failed");
    expect(logs).toContain("CFAIL");
    expect(logs).not.toContain("hooks.slack.com");
    spy.mockRestore();
  });

  it("fails loudly when the active-subscription query fails", async () => {
    const fetch = vi.fn<SlackSubscriberFetchLike>(async () => response());
    const { store, notifier } = setup(fetch);
    store.listActiveSubscriptions = async () => {
      throw new Error("DynamoDB throttled");
    };

    await expect(notifier.send(outage)).rejects.toThrow("DynamoDB throttled");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("never exceeds the configured delivery concurrency", async () => {
    let active = 0;
    let maximum = 0;
    const releases: Array<() => void> = [];
    const fetch = vi.fn<SlackSubscriberFetchLike>(async () => {
      active += 1;
      maximum = Math.max(maximum, active);
      await new Promise<void>((resolve) => releases.push(resolve));
      active -= 1;
      return response();
    });
    const { store, notifier } = setup(fetch, { concurrency: 2 });
    await Promise.all(["C1", "C2", "C3", "C4"].map((channelId) => store.putSubscription(subscription(channelId))));

    const sending = notifier.send(outage);
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
    releases.splice(0).forEach((release) => release());
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(4));
    releases.splice(0).forEach((release) => release());
    await sending;

    expect(maximum).toBe(2);
  });
});
