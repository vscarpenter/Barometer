import "@fontsource/space-grotesk/600.css";
import "@fontsource/hanken-grotesk/400.css";
import "@fontsource/hanken-grotesk/500.css";
import "@fontsource/hanken-grotesk/600.css";
import "@fontsource/jetbrains-mono/500.css";
import "./styles.css";
import {
  ArchiveIndexFileSchema,
  IncidentsFileSchema,
  MonthlyArchiveFileSchema,
  RollupsFileSchema,
  type IncidentsFile,
  type MonthlyArchiveFile,
  type RollupsFile,
} from "@barometer/types";
import { buildThemeToggle } from "./render/theme.js";
import { buildFooter } from "./render/footer.js";
import { createArchivePage } from "./render/archivePage.js";
import { createAlmanac } from "./render/almanacCalendar.js";
import { createClimatology } from "./render/climatology.js";

const ARCHIVE_URL = "/history/incidents.json";
const ROLLUPS_URL = "/history/rollups.json";
const ARCHIVE_INDEX_URL = "/history/archive/index.json";

const root = document.querySelector<HTMLDivElement>("#archive")!;
root.replaceChildren();

const page = createArchivePage();
page.element.querySelector(".archive__nav")?.appendChild(buildThemeToggle());
// The almanac calendar sits between the header and the incident toolbar —
// the 90-day answer before the item-by-item list. Climatology (the permanent
// monthly record) follows it: recent weather first, then the long book.
const almanac = createAlmanac();
page.element.querySelector(".archive__header")?.after(almanac.element);
const climatology = createClimatology();
almanac.element.after(climatology.element);
root.append(page.element, buildFooter("archive"));

// Provider display names come from the incident records (rollups carry only
// ids); any feed may land first or fail alone, so each update re-renders
// the almanac and climatology with whatever is known.
let names: Record<string, string> = {};
let rollups: RollupsFile | null = null;
let incidents: IncidentsFile | null = null;
let archiveMonths: MonthlyArchiveFile[] | null = null;

function namesFrom(data: IncidentsFile): Record<string, string> {
  return Object.fromEntries(data.incidents.map((record) => [record.providerId, record.providerName]));
}

async function loadIncidents(): Promise<void> {
  try {
    const res = await fetch(ARCHIVE_URL, { cache: "no-store" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = IncidentsFileSchema.parse(await res.json());
    page.update(data, false);
    incidents = data;
    names = namesFrom(data);
    almanac.update(rollups, names);
    climatology.update(archiveMonths, incidents, names);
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

async function loadClimatology(): Promise<void> {
  try {
    const res = await fetch(ARCHIVE_INDEX_URL, { cache: "no-store" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const index = ArchiveIndexFileSchema.parse(await res.json());
    // Month ids are validated (shape + pattern) before they become URLs.
    const months = index.months.filter((month) => /^\d{4}-\d{2}$/.test(month));
    archiveMonths = await Promise.all(
      months.map(async (month) => {
        const monthRes = await fetch(`/history/archive/${month}.json`, { cache: "no-store" });
        if (!monthRes.ok) throw new Error(`HTTP ${monthRes.status}`);
        return MonthlyArchiveFileSchema.parse(await monthRes.json());
      }),
    );
  } catch {
    archiveMonths = null; // climatology hides itself; the rest of the page still works
  }
  climatology.update(archiveMonths, incidents, names);
}

void loadIncidents();
void loadRollups();
void loadClimatology();
