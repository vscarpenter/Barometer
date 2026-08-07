import type { TelegramSubscribeConfig } from "@barometer/types";
import { el } from "./dom.js";

const DASHBOARD_URL = "/";

export interface SubscribePage {
  element: HTMLElement;
  update(config: TelegramSubscribeConfig | null, failed: boolean): void;
}

export function createSubscribePage(): SubscribePage {
  const root = el("div", "subscribe");

  const nav = el("nav", "subscribe__nav");
  const back = el("a", "about__back");
  back.href = DASHBOARD_URL;
  back.textContent = "← Dashboard";
  nav.appendChild(back);

  const hero = el("header", "subscribe__hero");
  const text = el("div", "subscribe__intro");
  const h1 = el("h1", "subscribe__title");
  h1.textContent = "Telegram alerts";
  const lede = el("p", "subscribe__lede");
  lede.textContent =
    "Get Barometer outage and recovery notices in Telegram after the monitor confirms a provider transition.";
  text.append(h1, lede);

  const panel = el("section", "subscribe-panel");
  panel.setAttribute("aria-labelledby", "telegram-subscribe-title");
  const kicker = el("p", "subscribe-panel__kicker");
  kicker.textContent = "Public beta";
  const panelTitle = el("h2", "subscribe-panel__title");
  panelTitle.id = "telegram-subscribe-title";
  panelTitle.textContent = "Subscribe in Telegram";
  const status = el("p", "subscribe-panel__status");
  status.setAttribute("role", "status");
  status.setAttribute("aria-live", "polite");
  const actions = el("div", "subscribe-panel__actions");
  const count = el("p", "subscribe-panel__count");
  const privacy = el("p", "subscribe-panel__privacy");
  privacy.textContent =
    "Barometer stores your Telegram chat id and display fields so alerts can be delivered. It does not receive your phone number.";
  panel.append(kicker, panelTitle, status, actions, count, privacy);

  hero.append(text, panel);

  const notes = el("section", "subscribe__section");
  const notesTitle = el("h2", "subscribe__h2");
  notesTitle.textContent = "What you will receive";
  const list = el("ul", "subscribe__list");
  for (const item of [
    "Outage alerts after two consecutive down readings.",
    "Recovery notices after two consecutive operational readings.",
    "Storm-front notices when several providers go down at once.",
    "Provider name, status, incident title, and vendor incident link when available.",
    "Optional per-provider scope: send /subscribe aws cloudflare to only follow your stack (bare /subscribe restores everything).",
  ]) {
    const li = el("li");
    li.textContent = item;
    list.appendChild(li);
  }
  notes.append(notesTitle, list);

  root.append(nav, hero, notes);

  function update(config: TelegramSubscribeConfig | null, failed: boolean): void {
    actions.replaceChildren();
    count.textContent = "";
    panel.dataset.state = "loading";

    if (!config) {
      status.textContent = failed
        ? "Telegram subscriptions are unavailable right now."
        : "Checking Telegram subscription status…";
      actions.appendChild(dashboardLink());
      return;
    }

    if (!config.enabled || !config.botUsername) {
      panel.dataset.state = "disabled";
      status.textContent = "Telegram subscriptions are not open yet.";
      actions.appendChild(dashboardLink());
      return;
    }

    panel.dataset.state = "enabled";
    status.textContent = "Open the bot and press Start to subscribe.";
    const primary = el("a", "subscribe-button subscribe-button--primary");
    primary.href = `https://t.me/${encodeURIComponent(config.botUsername)}?start=barometer`;
    primary.target = "_blank";
    primary.rel = "noopener noreferrer";
    primary.textContent = "Open Telegram";
    actions.append(primary, dashboardLink());

    count.textContent =
      config.subscriberCount === 1
        ? "1 active subscriber"
        : `${config.subscriberCount.toLocaleString()} active subscribers`;
  }

  update(null, false);
  return { element: root, update };
}

function dashboardLink(): HTMLAnchorElement {
  const link = el("a", "subscribe-button subscribe-button--secondary");
  link.href = DASHBOARD_URL;
  link.textContent = "View dashboard";
  return link;
}
