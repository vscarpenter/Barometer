import type { Incident, ProviderStatus, StatusByScope } from "@barometer/types";
import type { ProviderConfig } from "./types.js";

export function scopedStatuses(us: ProviderStatus, global: ProviderStatus = us): StatusByScope {
  return { us, global };
}

function includesAny(text: string, keywords: string[] | undefined): string | null {
  if (!keywords) return null;
  const haystack = text.toLowerCase();
  return keywords.find((keyword) => haystack.includes(keyword.toLowerCase())) ?? null;
}

export function relevanceFor(
  config: ProviderConfig,
  title: string,
  components: string[] = [],
): Pick<Incident, "relevance" | "relevanceReason" | "components"> {
  const text = [title, ...components].join(" ");
  const core = includesAny(text, config.relevance?.coreKeywords);
  const limited = includesAny(text, config.relevance?.limitedKeywords);
  const componentFields = components.length > 0 ? { components } : {};

  if (limited && !core) {
    return {
      relevance: "limited",
      relevanceReason: `Limited match: ${limited}`,
      ...componentFields,
    };
  }

  return {
    ...(core ? { relevance: "core" as const, relevanceReason: `Core match: ${core}` } : {}),
    ...componentFields,
  };
}
