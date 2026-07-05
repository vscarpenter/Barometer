import { describe, expect, it } from "vitest";
import { createSubscribePage } from "../src/render/subscribePage.js";

describe("createSubscribePage", () => {
  it("renders the Telegram CTA when public subscriptions are enabled", () => {
    const page = createSubscribePage();

    page.update(
      {
        enabled: true,
        botUsername: "Barometer_vinny_dev_bot",
        subscriberCount: 12,
        updatedAt: "2026-07-05T12:00:00.000Z",
      },
      false,
    );

    const cta = page.element.querySelector<HTMLAnchorElement>(".subscribe-button--primary");
    expect(cta?.textContent).toBe("Open Telegram");
    expect(cta?.href).toBe("https://t.me/Barometer_vinny_dev_bot?start=barometer");
    expect(page.element.querySelector(".subscribe-panel__count")?.textContent).toBe("12 active subscribers");
  });

  it("falls back to the dashboard link when subscriptions are disabled", () => {
    const page = createSubscribePage();

    page.update(
      {
        enabled: false,
        botUsername: null,
        subscriberCount: 0,
        updatedAt: "2026-07-05T12:00:00.000Z",
      },
      false,
    );

    expect(page.element.querySelector(".subscribe-button--primary")).toBeNull();
    expect(page.element.querySelector<HTMLAnchorElement>(".subscribe-button--secondary")?.textContent).toBe(
      "View dashboard",
    );
    expect(page.element.querySelector(".subscribe-panel__status")?.textContent).toContain("not open");
  });
});
