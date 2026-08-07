import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

describe("subscribe.ts entrypoint", () => {
  beforeEach(() => {
    window.history.replaceState({}, "", "/subscribe.html");
    document.body.innerHTML = '<div id="subscribe"></div>';
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) =>
        url.includes("telegram")
          ? {
              ok: true,
              status: 200,
              json: async () => ({
                enabled: true,
                botUsername: "Barometer_vinny_dev_bot",
                subscriberCount: 1,
                updatedAt: "2026-07-05T12:00:00.000Z",
              }),
            }
          : {
              ok: true,
              status: 200,
              json: async () => ({
                enabled: true,
                installPath: "/api/slack/install",
                providers: [{ id: "aws", displayName: "AWS" }],
              }),
            },
      ),
    );
    vi.resetModules();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("mounts the subscribe shell with theme toggle and shared footer", async () => {
    await expect(import("../src/subscribe.js")).resolves.toBeDefined();
    expect(document.querySelector(".subscribe__title")?.textContent).toBe("Alert subscriptions");
    expect(document.querySelector(".subscribe__nav .theme-toggle")).not.toBeNull();
    expect(document.querySelector<HTMLAnchorElement>(".telegram-subscribe-button")?.href).toBe(
      "https://t.me/Barometer_vinny_dev_bot?start=barometer",
    );
    expect(document.querySelector<HTMLFormElement>(".slack-form")?.getAttribute("action")).toBe(
      "/api/slack/install",
    );
    const footer = document.querySelector("footer.footer");
    expect(footer).not.toBeNull();
    expect(footer!.querySelector('a[href="/subscribe.html"]')?.getAttribute("aria-current")).toBe("page");
  });

  it("maps OAuth callback query values to fixed local feedback", async () => {
    window.history.replaceState({}, "", "/subscribe.html?slack=error&code=state_invalid");
    await import("../src/subscribe.js");
    expect(document.querySelector(".subscribe__feedback")?.textContent).toContain("expired");
  });

  // With slack_subscriptions_enabled = false there is no api/* CloudFront behavior, so
  // /api/slack/config falls through to the S3 app origin. The OAC bucket policy grants
  // s3:GetObject but not s3:ListBucket, so a missing key answers 403 AccessDenied — not
  // 404. Reading that as an outage would show a false error on every default deployment.
  it.each([403, 404])("reads HTTP %i from the config route as Slack not being open yet", async (status) => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) =>
        url.includes("telegram")
          ? { ok: true, status: 200, json: async () => ({ enabled: false, subscriberCount: 0 }) }
          : { ok: false, status, json: async () => ({}) },
      ),
    );

    await import("../src/subscribe.js");
    await vi.waitFor(() =>
      expect(document.querySelector<HTMLElement>(".slack-install")?.dataset.state).toBe("disabled"),
    );
    expect(document.querySelector(".slack-install__status")?.textContent).toBe(
      "Public Slack installation is not open yet.",
    );
  });
});
