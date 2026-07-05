import type { ReadingScope, SummaryProvider } from "@barometer/types";
import { el } from "./dom.js";
import type { ViewPrefs } from "../viewPrefs.js";

export interface ViewControls {
  element: HTMLElement;
  update(providers: SummaryProvider[], prefs: ViewPrefs): void;
}

interface Options {
  prefs: ViewPrefs;
  onChange: (prefs: ViewPrefs) => void;
}

function segmentButton(label: string): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "viewbar__seg";
  button.textContent = label;
  return button;
}

function setPressed(button: HTMLButtonElement, pressed: boolean): void {
  button.setAttribute("aria-pressed", pressed ? "true" : "false");
  button.classList.toggle("is-active", pressed);
}

function selectedSet(prefs: ViewPrefs): Set<string> {
  return new Set(prefs.stack);
}

export function createViewControls({ prefs: initial, onChange }: Options): ViewControls {
  let prefs = initial;
  let providers: SummaryProvider[] = [];

  const bar = el("div", "viewbar");

  const scopeGroup = el("div", "viewbar__group");
  scopeGroup.setAttribute("aria-label", "Reading scope");
  const us = segmentButton("US");
  const global = segmentButton("Global");
  scopeGroup.append(us, global);

  const stackGroup = el("div", "viewbar__group");
  stackGroup.setAttribute("aria-label", "Provider set");
  const all = segmentButton("All sources");
  const stack = segmentButton("My stack");
  stackGroup.append(all, stack);

  const customize = document.createElement("button");
  customize.type = "button";
  customize.className = "viewbar__customize";
  customize.textContent = "Customize";

  bar.append(scopeGroup, stackGroup, customize);

  us.addEventListener("click", () => commit({ ...prefs, scope: "us" }));
  global.addEventListener("click", () => commit({ ...prefs, scope: "global" }));
  all.addEventListener("click", () => commit({ ...prefs, stackMode: "all" }));
  stack.addEventListener("click", () => commit({ ...prefs, stackMode: "stack" }));
  customize.addEventListener("click", openStackDialog);

  function commit(next: ViewPrefs): void {
    prefs = next;
    paint();
    onChange(next);
  }

  function paint(): void {
    setPressed(us, prefs.scope === "us");
    setPressed(global, prefs.scope === "global");
    setPressed(all, prefs.stackMode === "all");
    setPressed(stack, prefs.stackMode === "stack");
    const noun = prefs.stack.length === 1 ? "source" : "sources";
    stack.textContent = prefs.stack.length ? `My stack ${prefs.stack.length}` : "My stack";
    customize.setAttribute("aria-label", `Customize my stack, ${prefs.stack.length} ${noun} selected`);
  }

  function openStackDialog(): void {
    const dialog = document.createElement("dialog");
    dialog.className = "stack-dialog";
    dialog.setAttribute("aria-label", "Customize my stack");

    const body = el("div", "stack-dialog__body");
    const title = el("h2", "stack-dialog__title");
    title.textContent = "My stack";
    const form = document.createElement("form");
    form.method = "dialog";
    form.className = "stack-dialog__list";
    const checked = selectedSet(prefs);

    for (const provider of providers) {
      const label = el("label", "stack-dialog__row");
      const input = document.createElement("input");
      input.type = "checkbox";
      input.name = "provider";
      input.value = provider.id;
      input.checked = checked.has(provider.id);
      const name = el("span");
      name.textContent = provider.displayName;
      label.append(input, name);
      form.appendChild(label);
    }

    const actions = el("div", "stack-dialog__actions");
    const cancel = document.createElement("button");
    cancel.type = "button";
    cancel.textContent = "Cancel";
    cancel.addEventListener("click", () => dialog.close());
    const save = document.createElement("button");
    save.type = "submit";
    save.textContent = "Save";
    actions.append(cancel, save);
    form.appendChild(actions);
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const selected = [...form.querySelectorAll<HTMLInputElement>('input[name="provider"]:checked')].map((input) => input.value);
      commit({ ...prefs, stackMode: "stack", stack: selected });
      dialog.close();
    });

    body.append(title, form);
    dialog.appendChild(body);
    document.body.appendChild(dialog);
    dialog.addEventListener("close", () => dialog.remove(), { once: true });
    if (typeof dialog.showModal === "function") dialog.showModal();
    else dialog.setAttribute("open", "");
  }

  paint();

  return {
    element: bar,
    update(nextProviders: SummaryProvider[], nextPrefs: ViewPrefs): void {
      providers = nextProviders;
      prefs = nextPrefs;
      paint();
    },
  };
}
