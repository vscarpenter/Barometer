import type { IncidentRecord, IncidentsFile } from "@barometer/types";
import { el } from "./dom.js";
import { incidentTitle } from "./incident.js";

type ArchiveFilter = "all" | "active" | "resolved";

export interface ArchivePage {
  element: HTMLElement;
  update(data: IncidentsFile | null, failed: boolean): void;
}

function formatDate(iso: string | null): string {
  if (!iso) return "Active";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "America/Chicago",
  }).format(date);
}

function matches(record: IncidentRecord, query: string, filter: ArchiveFilter): boolean {
  if (filter === "active" && record.resolvedAt !== null) return false;
  if (filter === "resolved" && record.resolvedAt === null) return false;
  if (!query) return true;
  const haystack = [
    record.title,
    record.providerName,
    record.impact,
    record.relevance,
    record.relevanceReason,
    ...(record.regions ?? []),
    ...(record.components ?? []),
  ]
    .join(" ")
    .toLowerCase();
  return haystack.includes(query.toLowerCase());
}

function sorted(records: IncidentRecord[]): IncidentRecord[] {
  return [...records].sort((a, b) => {
    if (a.resolvedAt === null && b.resolvedAt !== null) return -1;
    if (a.resolvedAt !== null && b.resolvedAt === null) return 1;
    const aDate = a.resolvedAt ?? a.lastSeen;
    const bDate = b.resolvedAt ?? b.lastSeen;
    return aDate < bDate ? 1 : aDate > bDate ? -1 : a.providerName.localeCompare(b.providerName);
  });
}

function row(record: IncidentRecord): HTMLElement {
  const item = el("article", "archive-row");
  item.dataset.state = record.resolvedAt === null ? "active" : "resolved";

  const top = el("div", "archive-row__top");
  const title = el("h2", "archive-row__title");
  title.appendChild(incidentTitle(record.title, record.url));
  const state = el("span", "archive-row__state");
  state.textContent = record.resolvedAt === null ? "Active" : "Resolved";
  top.append(title, state);

  const meta = el("p", "archive-row__meta");
  const bits = [
    record.providerName,
    record.impact,
    record.relevance === "limited" ? "limited scope — not counted" : "counted in reading",
    `first seen ${formatDate(record.firstSeen)}`,
    record.resolvedAt ? `resolved ${formatDate(record.resolvedAt)}` : "ongoing",
  ];
  meta.textContent = bits.join(" · ");

  const tags = el("div", "archive-row__tags");
  for (const value of [...(record.regions ?? []), ...(record.components ?? [])]) {
    const tag = el("span", "archive-row__tag");
    tag.textContent = value;
    tags.appendChild(tag);
  }

  item.append(top, meta);
  if (record.relevanceReason) {
    const reason = el("p", "archive-row__reason");
    reason.textContent = record.relevanceReason;
    item.appendChild(reason);
  }
  if (tags.childElementCount > 0) item.appendChild(tags);
  return item;
}

export function createArchivePage(): ArchivePage {
  const root = el("div", "archive");
  const nav = el("nav", "archive__nav");
  const back = el("a", "about__back");
  back.href = "/";
  back.textContent = "← Dashboard";
  nav.appendChild(back);

  const header = el("header", "archive__header");
  const h1 = el("h1", "archive__title");
  h1.textContent = "Incident archive";
  const lede = el("p", "archive__lede");
  lede.textContent = "Active and resolved incidents Barometer has seen across the monitored providers.";
  header.append(h1, lede);

  const toolbar = el("div", "archive__toolbar");
  const label = el("label", "archive__search-label");
  label.textContent = "Search";
  const search = document.createElement("input");
  search.className = "archive__search";
  search.type = "search";
  search.placeholder = "Provider, incident, region";
  label.appendChild(search);
  const filters = el("div", "archive__filters");
  filters.setAttribute("aria-label", "Incident state");
  const filterButtons: Record<ArchiveFilter, HTMLButtonElement> = {
    all: filterButton("All"),
    active: filterButton("Active"),
    resolved: filterButton("Resolved"),
  };
  filters.append(filterButtons.all, filterButtons.active, filterButtons.resolved);
  toolbar.append(label, filters);

  const list = el("div", "archive__list");
  const state = el("p", "archive__state");
  // Persistent status region from build time (same pattern as the stale banner):
  // filter/search result counts are announced in place, never silently swapped.
  state.setAttribute("role", "status");

  root.append(nav, header, toolbar, state, list);

  let data: IncidentsFile | null = null;
  let filter: ArchiveFilter = "all";

  function filterButton(text: string): HTMLButtonElement {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "archive__filter";
    button.textContent = text;
    return button;
  }

  function setFilter(next: ArchiveFilter): void {
    filter = next;
    render();
  }

  filterButtons.all.addEventListener("click", () => setFilter("all"));
  filterButtons.active.addEventListener("click", () => setFilter("active"));
  filterButtons.resolved.addEventListener("click", () => setFilter("resolved"));
  search.addEventListener("input", render);

  function render(): void {
    for (const [key, button] of Object.entries(filterButtons) as Array<[ArchiveFilter, HTMLButtonElement]>) {
      button.classList.toggle("is-active", key === filter);
      button.setAttribute("aria-pressed", key === filter ? "true" : "false");
    }

    list.replaceChildren();
    if (!data) {
      state.textContent = "Loading incidents…";
      return;
    }
    const visible = sorted(data.incidents).filter((record) => matches(record, search.value.trim(), filter));
    state.textContent = visible.length === 1 ? "1 incident" : `${visible.length} incidents`;
    list.replaceChildren(...visible.map(row));
    if (visible.length === 0) list.appendChild(emptyState("No incidents match this view."));
  }

  function update(next: IncidentsFile | null, failed: boolean): void {
    if (!next) {
      data = null;
      list.replaceChildren();
      state.textContent = failed ? "Could not load the incident archive." : "Loading incidents…";
      return;
    }
    data = next;
    render();
  }

  render();
  return { element: root, update };
}

function emptyState(text: string): HTMLElement {
  const node = el("p", "archive__empty");
  node.textContent = text;
  return node;
}
