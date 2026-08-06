import { el } from "./dom.js";

export interface Toggletip {
  element: HTMLElement;
  trigger: HTMLButtonElement;
  panel: HTMLDivElement;
  close(): void;
}

let tipSeq = 0;

/**
 * A toggletip: a real <button> that discloses a small inline panel. Replaces
 * `title`-only hints, which never reach keyboard, touch, or screen-reader
 * users. Closes on a second activation, on Escape (refocusing the trigger),
 * or on any pointer press outside. The panel is a sibling of the trigger, so
 * the trigger's visible text stays clean and existing text assertions hold.
 */
export function createToggletip(triggerClass: string): Toggletip {
  const element = el("span", "tip");
  const trigger = document.createElement("button");
  trigger.type = "button";
  trigger.className = triggerClass;
  trigger.setAttribute("aria-expanded", "false");

  const panel = el("div", "tip__panel") as HTMLDivElement;
  panel.id = `tip-${++tipSeq}`;
  panel.hidden = true;
  trigger.setAttribute("aria-controls", panel.id);

  function onOutsidePress(event: Event): void {
    if (!(event.target instanceof Node) || !element.contains(event.target)) close();
  }
  function open(): void {
    panel.hidden = false;
    trigger.setAttribute("aria-expanded", "true");
    document.addEventListener("pointerdown", onOutsidePress);
  }
  function close(): void {
    panel.hidden = true;
    trigger.setAttribute("aria-expanded", "false");
    document.removeEventListener("pointerdown", onOutsidePress);
  }

  trigger.addEventListener("click", () => (panel.hidden ? open() : close()));
  element.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !panel.hidden) {
      // Esc closes just the tip — not an enclosing <dialog> in the same press.
      event.preventDefault();
      event.stopPropagation();
      close();
      trigger.focus();
    }
  });

  element.append(trigger, panel);
  return { element, trigger, panel, close };
}
