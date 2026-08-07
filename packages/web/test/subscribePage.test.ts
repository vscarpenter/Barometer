import { describe, expect, it } from "vitest";
import { createSubscribePage } from "../src/render/subscribePage.js";

describe("createSubscribePage", () => {
  it("renders the Telegram CTA when public subscriptions are enabled", () => {
    const page = createSubscribePage();

    page.updateTelegram(
      {
        enabled: true,
        botUsername: "Barometer_vinny_dev_bot",
        subscriberCount: 12,
        updatedAt: "2026-07-05T12:00:00.000Z",
      },
      false,
    );

    const cta = page.element.querySelector<HTMLAnchorElement>(".telegram-subscribe-button");
    expect(cta?.textContent).toBe("Open Telegram");
    expect(cta?.href).toBe("https://t.me/Barometer_vinny_dev_bot?start=barometer");
    expect(page.element.querySelector(".subscribe-panel__count")?.textContent).toBe("12 active subscribers");
  });

  it("renders a semantic native Slack install form from server configuration", () => {
    const page = createSubscribePage();

    page.updateSlack(
      {
        enabled: true,
        installPath: "/api/slack/install",
        providers: [
          { id: "aws", displayName: "AWS" },
          { id: "github", displayName: "GitHub" },
        ],
      },
      false,
    );

    const form = page.element.querySelector<HTMLFormElement>(".slack-form");
    expect(form?.method).toBe("post");
    expect(form?.getAttribute("action")).toBe("/api/slack/install");
    expect(form?.querySelectorAll("fieldset")).toHaveLength(2);
    expect(form?.querySelectorAll('input[name="scope"]')).toHaveLength(2);
    expect(form?.querySelectorAll('input[name="provider"]')).toHaveLength(2);
    expect(form?.querySelector<HTMLButtonElement>('button[type="submit"]')?.textContent).toBe("Add to Slack");
  });

  it("progressively enables provider choices only for custom scope", () => {
    const page = createSubscribePage();
    page.updateSlack(
      {
        enabled: true,
        installPath: "/api/slack/install",
        providers: [{ id: "aws", displayName: "AWS" }],
      },
      false,
    );
    const providers = page.element.querySelector<HTMLFieldSetElement>(".slack-form__providers")!;
    const custom = page.element.querySelector<HTMLInputElement>('#slack-scope-custom')!;

    expect(providers.disabled).toBe(true);
    expect(providers.hidden).toBe(true);
    custom.checked = true;
    custom.dispatchEvent(new Event("change"));
    expect(providers.disabled).toBe(false);
    expect(providers.hidden).toBe(false);
  });

  it("keeps callback feedback in a persistent live region and never reflects unknown error data", () => {
    const page = createSubscribePage();
    const feedback = page.element.querySelector<HTMLElement>(".subscribe__feedback")!;

    expect(feedback.getAttribute("role")).toBe("status");
    expect(feedback.getAttribute("aria-live")).toBe("polite");
    page.showSlackResult({ kind: "error", code: '<img src=x onerror="attack()">' });

    expect(feedback.hidden).toBe(false);
    expect(feedback.textContent).toBe("Slack installation did not complete. Please start again.");
    expect(feedback.innerHTML).not.toContain("img");
    expect(feedback.textContent).not.toContain("attack");
  });

  it("removes install actions when either channel is disabled", () => {
    const page = createSubscribePage();
    page.updateTelegram(
      {
        enabled: false,
        botUsername: null,
        subscriberCount: 0,
        updatedAt: "2026-07-05T12:00:00.000Z",
      },
      false,
    );
    page.updateSlack(
      { enabled: false, installPath: "/api/slack/install", providers: [] },
      false,
    );

    expect(page.element.querySelector(".telegram-subscribe-button")).toBeNull();
    expect(page.element.querySelector<HTMLFormElement>(".slack-form")?.hidden).toBe(true);
    expect(page.element.querySelector(".slack-install__status")?.textContent).toContain("not open");
  });
});
