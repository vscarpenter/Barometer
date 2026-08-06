import { describe, it, expect, beforeEach } from "vitest";
import { createToggletip } from "../src/render/toggletip.js";

function build() {
  const tip = createToggletip("chip");
  tip.trigger.append("US scope");
  tip.panel.append("Only US incidents count.");
  document.body.replaceChildren(tip.element);
  return tip;
}

beforeEach(() => {
  document.body.replaceChildren();
});

describe("createToggletip", () => {
  it("starts closed: a real button wired to a hidden panel", () => {
    const tip = build();
    expect(tip.trigger.tagName.toLowerCase()).toBe("button");
    expect(tip.trigger.type).toBe("button");
    expect(tip.trigger.getAttribute("aria-expanded")).toBe("false");
    expect(tip.panel.hidden).toBe(true);
    expect(tip.trigger.getAttribute("aria-controls")).toBe(tip.panel.id);
    expect(tip.panel.id.length).toBeGreaterThan(0);
  });

  it("keeps the panel outside the trigger so the trigger's visible text stays clean", () => {
    const tip = build();
    expect(tip.trigger.textContent).toBe("US scope");
    expect(tip.trigger.contains(tip.panel)).toBe(false);
    expect(tip.element.contains(tip.panel)).toBe(true);
  });

  it("opens on click and closes on a second click", () => {
    const tip = build();
    tip.trigger.click();
    expect(tip.trigger.getAttribute("aria-expanded")).toBe("true");
    expect(tip.panel.hidden).toBe(false);
    tip.trigger.click();
    expect(tip.trigger.getAttribute("aria-expanded")).toBe("false");
    expect(tip.panel.hidden).toBe(true);
  });

  it("closes on Escape and returns focus to the trigger", () => {
    const tip = build();
    tip.trigger.click();
    tip.element.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(tip.panel.hidden).toBe(true);
    expect(document.activeElement).toBe(tip.trigger);
  });

  it("closes when the user clicks anywhere outside", () => {
    const tip = build();
    const outside = document.createElement("div");
    document.body.appendChild(outside);
    tip.trigger.click();
    outside.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    expect(tip.panel.hidden).toBe(true);
    // ...but a click inside the open panel does not dismiss it.
    tip.trigger.click();
    tip.panel.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    expect(tip.panel.hidden).toBe(false);
  });
});
