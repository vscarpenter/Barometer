import { describe, it, expect, vi } from "vitest";
import type { SummaryProvider } from "@barometer/types";
import { createViewControls } from "../src/render/viewControls.js";

const providers: SummaryProvider[] = [
  {
    id: "github",
    displayName: "GitHub",
    status: "operational",
    activeIncidents: [],
    checkedAt: "t",
    sourceUrl: "https://x",
    uptime: { "24h": null, "7d": null, "30d": null, "90d": null },
  },
  {
    id: "openai",
    displayName: "OpenAI",
    status: "operational",
    activeIncidents: [],
    checkedAt: "t",
    sourceUrl: "https://x",
    uptime: { "24h": null, "7d": null, "30d": null, "90d": null },
  },
];

describe("createViewControls", () => {
  it("reflects scope and stack mode as pressed buttons", () => {
    const controls = createViewControls({
      prefs: { scope: "global", stackMode: "stack", stack: ["github"] },
      onChange: () => {},
    });
    controls.update(providers, { scope: "global", stackMode: "stack", stack: ["github"] });
    const pressed = [...controls.element.querySelectorAll<HTMLButtonElement>('[aria-pressed="true"]')].map((b) => b.textContent);
    expect(pressed).toEqual(["Global", "My stack 1"]);
  });

  it("emits changes when a segment is clicked", () => {
    const onChange = vi.fn();
    const controls = createViewControls({
      prefs: { scope: "us", stackMode: "all", stack: [] },
      onChange,
    });
    controls.element.querySelectorAll<HTMLButtonElement>(".viewbar__seg")[1]!.click();
    expect(onChange).toHaveBeenLastCalledWith({ scope: "global", stackMode: "all", stack: [] });
  });

  it("opens a provider checkbox dialog and saves a selected stack", () => {
    const onChange = vi.fn();
    const controls = createViewControls({
      prefs: { scope: "us", stackMode: "all", stack: [] },
      onChange,
    });
    controls.update(providers, { scope: "us", stackMode: "all", stack: [] });
    controls.element.querySelector<HTMLButtonElement>(".viewbar__customize")!.click();
    const dialog = document.querySelector<HTMLDialogElement>(".stack-dialog")!;
    expect(dialog).not.toBeNull();
    dialog.querySelector<HTMLInputElement>('input[value="openai"]')!.checked = true;
    dialog.querySelector<HTMLFormElement>("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    expect(onChange).toHaveBeenLastCalledWith({ scope: "us", stackMode: "stack", stack: ["openai"] });
  });
});
