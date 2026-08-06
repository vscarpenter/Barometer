import "@fontsource/space-grotesk/600.css";
import "@fontsource/hanken-grotesk/400.css";
import "@fontsource/hanken-grotesk/500.css";
import "@fontsource/hanken-grotesk/600.css";
import "@fontsource/jetbrains-mono/500.css";
import "./styles.css";
import { IncidentsFileSchema, RollupsFileSchema, type IncidentsFile, type RollupsFile } from "@barometer/types";
import { buildThemeToggle } from "./render/theme.js";
import { buildFooter } from "./render/footer.js";
import { createArchivePage } from "./render/archivePage.js";
import { createAlmanac } from "./render/almanacCalendar.js";

const ARCHIVE_URL = "/history/incidents.json";
const ROLLUPS_URL = "/history/rollups.json";

const root = document.querySelector<HTMLDivElement>("#archive")!;
root.replaceChildren();

const page = createArchivePage();
page.element.querySelector(".archive__nav")?.appendChild(buildThemeToggle());
// The almanac calendar sits between the header and the incident toolbar —
// the 90-day answer before the item-by-item list.
const almanac = createAlmanac();
page.element.querySelector(".archive__header")?.after(almanac.element);
root.append(page.element, buildFooter("archive"));

// Provider display names come from the incident records (rollups carry only
// ids); either feed may land first or fail alone, so each update re-renders
// the almanac with whatever is known.
let names: Record<string, string> = {};
let rollups: RollupsFile | null = null;

function namesFrom(data: IncidentsFile): Record<string, string> {
  return Object.fromEntries(data.incidents.map((record) => [record.providerId, record.providerName]));
}

async function loadIncidents(): Promise<void> {
  try {
    const res = await fetch(ARCHIVE_URL, { cache: "no-store" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = IncidentsFileSchema.parse(await res.json());
    page.update(data, false);
    names = namesFrom(data);
    almanac.update(rollups, names);
  } catch {
    page.update(null, true);
  }
}

async function loadRollups(): Promise<void> {
  try {
    const res = await fetch(ROLLUPS_URL, { cache: "no-store" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    rollups = RollupsFileSchema.parse(await res.json());
  } catch {
    rollups = null; // the almanac hides itself; the incident list still works
  }
  almanac.update(rollups, names);
}

void loadIncidents();
void loadRollups();
