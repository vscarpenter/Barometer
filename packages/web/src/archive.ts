import "@fontsource/space-grotesk/600.css";
import "@fontsource/hanken-grotesk/400.css";
import "@fontsource/hanken-grotesk/500.css";
import "@fontsource/hanken-grotesk/600.css";
import "@fontsource/jetbrains-mono/500.css";
import "./styles.css";
import { IncidentsFileSchema } from "@barometer/types";
import { buildThemeToggle } from "./render/theme.js";
import { buildFooter } from "./render/footer.js";
import { createArchivePage } from "./render/archivePage.js";

const ARCHIVE_URL = "/history/incidents.json";

const root = document.querySelector<HTMLDivElement>("#archive")!;
root.replaceChildren();

const page = createArchivePage();
page.element.querySelector(".archive__nav")?.appendChild(buildThemeToggle());
root.append(page.element, buildFooter("archive"));

async function load(): Promise<void> {
  try {
    const res = await fetch(ARCHIVE_URL, { cache: "no-store" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = IncidentsFileSchema.parse(await res.json());
    page.update(data, false);
  } catch {
    page.update(null, true);
  }
}

void load();
