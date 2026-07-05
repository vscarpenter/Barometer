import "@fontsource/space-grotesk/600.css";
import "@fontsource/hanken-grotesk/400.css";
import "@fontsource/hanken-grotesk/500.css";
import "@fontsource/hanken-grotesk/600.css";
import "@fontsource/jetbrains-mono/500.css";
import "./styles.css";
import { TelegramSubscribeConfigSchema } from "@barometer/types";
import { buildThemeToggle } from "./render/theme.js";
import { buildFooter } from "./render/footer.js";
import { createSubscribePage } from "./render/subscribePage.js";

const CONFIG_URL = "/status/telegram-subscribe.json";

const root = document.querySelector<HTMLDivElement>("#subscribe")!;
root.replaceChildren();

const page = createSubscribePage();
page.element.querySelector(".subscribe__nav")?.appendChild(buildThemeToggle());
root.append(page.element, buildFooter("subscribe"));

async function load(): Promise<void> {
  try {
    const res = await fetch(CONFIG_URL, { cache: "no-store" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    page.update(TelegramSubscribeConfigSchema.parse(await res.json()), false);
  } catch {
    page.update(null, true);
  }
}

void load();
