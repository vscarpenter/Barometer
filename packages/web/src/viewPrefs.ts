import type { ReadingScope } from "@barometer/types";

const STORAGE_KEY = "barometer:view";

export interface ViewPrefs {
  scope: ReadingScope;
  stackMode: "all" | "stack";
  stack: string[];
}

export const DEFAULT_VIEW_PREFS: ViewPrefs = {
  scope: "us",
  stackMode: "all",
  stack: [],
};

function normalizeIds(ids: string[]): string[] {
  return [...new Set(ids.map((id) => id.trim()).filter(Boolean))].sort();
}

function parseScope(value: string | null): ReadingScope | null {
  return value === "global" || value === "us" ? value : null;
}

function safeStored(storage: Storage | null): Partial<ViewPrefs> {
  if (!storage) return {};
  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Partial<ViewPrefs>;
    return {
      ...(parseScope(parsed.scope ?? null) ? { scope: parsed.scope as ReadingScope } : {}),
      ...(parsed.stackMode === "stack" ? { stackMode: "stack" as const } : {}),
      ...(Array.isArray(parsed.stack) ? { stack: normalizeIds(parsed.stack) } : {}),
    };
  } catch {
    return {};
  }
}

export function readViewPrefs(
  search: string = window.location.search,
  storage: Storage | null = window.localStorage,
): ViewPrefs {
  const params = new URLSearchParams(search);
  const stored = safeStored(storage);
  const scope = parseScope(params.get("scope")) ?? stored.scope ?? DEFAULT_VIEW_PREFS.scope;
  const stackParam = params.get("stack");
  const stack =
    stackParam !== null
      ? normalizeIds(stackParam.split(","))
      : stored.stack ?? DEFAULT_VIEW_PREFS.stack;
  const stackMode =
    stackParam !== null
      ? "stack"
      : stored.stackMode === "stack"
        ? "stack"
        : DEFAULT_VIEW_PREFS.stackMode;
  return { scope, stackMode, stack };
}

export function writeViewPrefs(prefs: ViewPrefs, storage: Storage | null = window.localStorage): void {
  if (!storage) return;
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // Storage can be unavailable in private contexts; URL state still works.
  }
}

export function viewPrefsSearch(prefs: ViewPrefs): string {
  const params = new URLSearchParams();
  if (prefs.scope !== DEFAULT_VIEW_PREFS.scope) params.set("scope", prefs.scope);
  if (prefs.stackMode === "stack") params.set("stack", normalizeIds(prefs.stack).join(","));
  const text = params.toString();
  return text ? `?${text}` : "";
}

export function syncViewPrefsUrl(
  prefs: ViewPrefs,
  loc: Location = window.location,
  history: History = window.history,
): void {
  const next = `${loc.pathname}${viewPrefsSearch(prefs)}${loc.hash}`;
  history.replaceState(null, "", next);
}
