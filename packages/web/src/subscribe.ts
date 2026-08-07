import "@fontsource/space-grotesk/600.css";
import "@fontsource/hanken-grotesk/400.css";
import "@fontsource/hanken-grotesk/500.css";
import "@fontsource/hanken-grotesk/600.css";
import "@fontsource/jetbrains-mono/500.css";
import "./styles.css";
import { SlackSubscribeConfigSchema, TelegramSubscribeConfigSchema } from "@barometer/types";
import { buildThemeToggle } from "./render/theme.js";
import { buildFooter } from "./render/footer.js";
import { createSubscribePage } from "./render/subscribePage.js";

const TELEGRAM_CONFIG_URL = "/status/telegram-subscribe.json";
const SLACK_CONFIG_URL = "/api/slack/config";

const root = document.querySelector<HTMLDivElement>("#subscribe")!;
root.replaceChildren();

const page = createSubscribePage();
page.element.querySelector(".subscribe__nav")?.appendChild(buildThemeToggle());
root.append(page.element, buildFooter("subscribe"));

const callback = new URLSearchParams(window.location.search);
if (callback.get("slack") === "success") {
  page.showSlackResult({ kind: "success" });
} else if (callback.get("slack") === "error") {
  page.showSlackResult({ kind: "error", code: callback.get("code") ?? "unknown" });
}

async function loadTelegram(): Promise<void> {
  try {
    const res = await fetch(TELEGRAM_CONFIG_URL, { cache: "no-store" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    page.updateTelegram(TelegramSubscribeConfigSchema.parse(await res.json()), false);
  } catch {
    page.updateTelegram(null, true);
  }
}

async function loadSlack(): Promise<void> {
  try {
    const res = await fetch(SLACK_CONFIG_URL, { cache: "no-store" });
    if (res.status === 404) {
      page.updateSlack({ enabled: false, installPath: "/api/slack/install", providers: [] }, false);
      return;
    }
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    page.updateSlack(SlackSubscribeConfigSchema.parse(await res.json()), false);
  } catch {
    page.updateSlack(null, true);
  }
}

void Promise.all([loadTelegram(), loadSlack()]);
