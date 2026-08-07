import type { SlackSubscribeConfig, TelegramSubscribeConfig } from "@barometer/types";
import { el } from "./dom.js";

const DASHBOARD_URL = "/";

export type SlackCallbackResult =
  | { kind: "success" }
  | { kind: "error"; code: string };

export interface SubscribePage {
  element: HTMLElement;
  updateTelegram(config: TelegramSubscribeConfig | null, failed: boolean): void;
  updateSlack(config: SlackSubscribeConfig | null, failed: boolean): void;
  showSlackResult(result: SlackCallbackResult): void;
}

export function createSubscribePage(): SubscribePage {
  const root = el("div", "subscribe");

  const nav = el("nav", "subscribe__nav");
  nav.setAttribute("aria-label", "Subscription navigation");
  const back = el("a", "about__back");
  back.href = DASHBOARD_URL;
  back.textContent = "← Dashboard";
  nav.appendChild(back);

  // Persistent live region: callback state is written into this existing node,
  // never inserted already populated, so assistive technology announces it.
  const feedback = el("p", "subscribe__feedback");
  feedback.setAttribute("role", "status");
  feedback.setAttribute("aria-live", "polite");
  feedback.hidden = true;

  const hero = el("header", "subscribe__hero");
  const text = el("div", "subscribe__intro");
  const h1 = el("h1", "subscribe__title");
  h1.textContent = "Alert subscriptions";
  const lede = el("p", "subscribe__lede");
  lede.textContent =
    "Send confirmed internet-health outages, recoveries, and storm fronts to the channel where your team already works.";
  text.append(h1, lede);

  const telegramPanel = el("section", "subscribe-panel");
  telegramPanel.setAttribute("aria-labelledby", "telegram-subscribe-title");
  const telegramKicker = el("p", "subscribe-panel__kicker");
  telegramKicker.textContent = "Telegram";
  const telegramTitle = el("h2", "subscribe-panel__title");
  telegramTitle.id = "telegram-subscribe-title";
  telegramTitle.textContent = "Follow from your phone";
  const telegramStatus = el("p", "subscribe-panel__status");
  telegramStatus.setAttribute("role", "status");
  telegramStatus.setAttribute("aria-live", "polite");
  const telegramActions = el("div", "subscribe-panel__actions");
  const telegramCount = el("p", "subscribe-panel__count");
  const telegramPrivacy = el("p", "subscribe-panel__privacy");
  telegramPrivacy.textContent =
    "Barometer stores your Telegram chat id and display fields for delivery. It does not receive your phone number.";
  telegramPanel.append(
    telegramKicker,
    telegramTitle,
    telegramStatus,
    telegramActions,
    telegramCount,
    telegramPrivacy,
  );
  hero.append(text, telegramPanel);

  const slack = el("section", "slack-install");
  slack.setAttribute("aria-labelledby", "slack-subscribe-title");
  const slackHeader = el("div", "slack-install__header");
  const slackLabel = el("p", "slack-install__label");
  slackLabel.textContent = "Slack";
  const slackHeading = el("div");
  const slackTitle = el("h2", "slack-install__title");
  slackTitle.id = "slack-subscribe-title";
  slackTitle.textContent = "Install into a team channel";
  const slackLede = el("p", "slack-install__lede");
  slackLede.textContent =
    "Choose the signal you want here, then Slack will ask which workspace and channel Barometer may post to.";
  slackHeading.append(slackTitle, slackLede);
  slackHeader.append(slackLabel, slackHeading);

  const slackStatus = el("p", "slack-install__status");
  slackStatus.setAttribute("role", "status");
  slackStatus.setAttribute("aria-live", "polite");

  const form = el("form", "slack-form");
  form.method = "post";
  form.hidden = true;

  const scopeFieldset = el("fieldset", "slack-form__scope");
  const scopeLegend = el("legend", "slack-form__legend");
  scopeLegend.textContent = "Alert scope";
  const allChoice = radioChoice("slack-scope-all", "all", "All providers", "Every monitored provider and storm front.");
  allChoice.input.checked = true;
  const customChoice = radioChoice(
    "slack-scope-custom",
    "custom",
    "Choose providers",
    "Only selected providers; storm fronts still reach everyone.",
  );
  scopeFieldset.append(scopeLegend, allChoice.label, customChoice.label);

  const providerFieldset = el("fieldset", "slack-form__providers");
  providerFieldset.disabled = true;
  const providerLegend = el("legend", "slack-form__legend");
  providerLegend.textContent = "Providers";
  const providerGrid = el("div", "slack-form__provider-grid");
  providerFieldset.append(providerLegend, providerGrid);

  const submitRow = el("div", "slack-form__submit-row");
  const submit = el("button", "subscribe-button subscribe-button--primary slack-form__submit");
  submit.type = "submit";
  submit.textContent = "Add to Slack";
  const slackPrivacy = el("p", "slack-form__privacy");
  slackPrivacy.textContent =
    "Permission requested: post to the one channel you select. Barometer encrypts that channel webhook and stores no message history.";
  submitRow.append(submit, slackPrivacy);
  form.append(scopeFieldset, providerFieldset, submitRow);
  slack.append(slackHeader, slackStatus, form);

  const notes = el("section", "subscribe__section");
  const notesTitle = el("h2", "subscribe__h2");
  notesTitle.textContent = "What you will receive";
  const list = el("ul", "subscribe__list");
  for (const item of [
    "Outage alerts after two consecutive down readings.",
    "Recovery notices after two consecutive operational readings.",
    "Storm-front notices when several providers go down at once.",
    "Provider name, status, incident title, and vendor incident link when available.",
    "Provider filters for a focused stack, with broad storm-front signals preserved.",
  ]) {
    const li = el("li");
    li.textContent = item;
    list.appendChild(li);
  }
  notes.append(notesTitle, list);

  root.append(nav, feedback, hero, slack, notes);

  const syncProviderState = (): void => {
    providerFieldset.disabled = !customChoice.input.checked;
    providerFieldset.hidden = !customChoice.input.checked;
    providerFieldset.dataset.state = customChoice.input.checked ? "enabled" : "disabled";
    form.dataset.scope = customChoice.input.checked ? "custom" : "all";
  };
  allChoice.input.addEventListener("change", syncProviderState);
  customChoice.input.addEventListener("change", syncProviderState);

  form.addEventListener("submit", (event) => {
    if (customChoice.input.checked && !providerGrid.querySelector<HTMLInputElement>('input[name="provider"]:checked')) {
      event.preventDefault();
      slackStatus.textContent = "Select at least one provider before continuing.";
      providerGrid.querySelector<HTMLInputElement>('input[name="provider"]')?.focus();
      return;
    }
    submit.disabled = true;
    submit.textContent = "Opening Slack…";
    slackStatus.textContent = "Opening Slack to choose a workspace and channel…";
  });

  function updateTelegram(config: TelegramSubscribeConfig | null, failed: boolean): void {
    telegramActions.replaceChildren();
    telegramCount.textContent = "";
    telegramPanel.dataset.state = "loading";

    if (!config) {
      telegramStatus.textContent = failed
        ? "Telegram subscriptions are unavailable right now."
        : "Checking Telegram subscription status…";
      telegramActions.appendChild(dashboardLink());
      return;
    }

    if (!config.enabled || !config.botUsername) {
      telegramPanel.dataset.state = "disabled";
      telegramStatus.textContent = "Telegram subscriptions are not open yet.";
      telegramActions.appendChild(dashboardLink());
      return;
    }

    telegramPanel.dataset.state = "enabled";
    telegramStatus.textContent = "Open the bot and press Start to subscribe.";
    const primary = el("a", "subscribe-button subscribe-button--primary telegram-subscribe-button");
    primary.href = `https://t.me/${encodeURIComponent(config.botUsername)}?start=barometer`;
    primary.target = "_blank";
    primary.rel = "noopener noreferrer";
    primary.textContent = "Open Telegram";
    telegramActions.append(primary, dashboardLink());

    telegramCount.textContent =
      config.subscriberCount === 1
        ? "1 active subscriber"
        : `${config.subscriberCount.toLocaleString()} active subscribers`;
  }

  function updateSlack(config: SlackSubscribeConfig | null, failed: boolean): void {
    form.hidden = true;
    slack.dataset.state = "loading";

    if (!config) {
      slackStatus.textContent = failed
        ? "Slack installation is unavailable right now."
        : "Checking Slack installation status…";
      return;
    }

    if (!config.enabled) {
      slack.dataset.state = "disabled";
      slackStatus.textContent = "Public Slack installation is not open yet.";
      return;
    }

    slack.dataset.state = "enabled";
    slackStatus.textContent = "Choose all providers or build a focused alert channel.";
    form.action = config.installPath;
    form.hidden = false;
    submit.disabled = false;
    submit.textContent = "Add to Slack";
    allChoice.input.checked = true;
    customChoice.input.checked = false;
    providerGrid.replaceChildren(
      ...config.providers.map((provider) => providerChoice(provider.id, provider.displayName)),
    );
    syncProviderState();
  }

  function showSlackResult(result: SlackCallbackResult): void {
    feedback.hidden = false;
    if (result.kind === "success") {
      feedback.dataset.state = "success";
      feedback.textContent = "Slack is connected. A confirmation was sent to the channel you selected.";
      return;
    }

    feedback.dataset.state = "error";
    feedback.textContent = slackErrorMessage(result.code);
  }

  updateTelegram(null, false);
  updateSlack(null, false);
  return { element: root, updateTelegram, updateSlack, showSlackResult };
}

function radioChoice(
  id: string,
  value: "all" | "custom",
  title: string,
  description: string,
): { input: HTMLInputElement; label: HTMLLabelElement } {
  const label = el("label", "slack-choice");
  label.htmlFor = id;
  const input = el("input");
  input.id = id;
  input.type = "radio";
  input.name = "scope";
  input.value = value;
  const copy = el("span", "slack-choice__copy");
  const heading = el("span", "slack-choice__title");
  heading.textContent = title;
  const detail = el("span", "slack-choice__description");
  detail.textContent = description;
  copy.append(heading, detail);
  label.append(input, copy);
  return { input, label };
}

function providerChoice(id: string, displayName: string): HTMLLabelElement {
  const label = el("label", "slack-provider");
  const input = el("input");
  input.type = "checkbox";
  input.name = "provider";
  input.value = id;
  const name = el("span");
  name.textContent = displayName;
  label.append(input, name);
  return label;
}

function slackErrorMessage(code: string): string {
  switch (code) {
    case "access_denied":
      return "Slack installation was canceled. No channel was connected.";
    case "state_invalid":
      return "That Slack installation link expired or was already used. Start again below.";
    case "oauth_failed":
      return "Slack could not complete the installation. Please start again.";
    case "service_unavailable":
      return "Slack installation is temporarily unavailable. Please try again later.";
    default:
      return "Slack installation did not complete. Please start again.";
  }
}

function dashboardLink(): HTMLAnchorElement {
  const link = el("a", "subscribe-button subscribe-button--secondary");
  link.href = DASHBOARD_URL;
  link.textContent = "View dashboard";
  return link;
}
