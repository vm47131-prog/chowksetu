import type { MarketHub } from "@/lib/schemas";
import { expandHindiHubAliases } from "@/lib/hub-normalizer";
import type { SupportedLang } from "@/components/chat/locales";

const ROMAN_HINDI_MARKERS =
  /\b(kya|hai|milega|milegi|chahiye|kaam|mein|ke|ka|ki|batao|dikhao|aaj|kal|yahan|wahan|karo|nahi)\b/i;
const SUPPORTED_LANGUAGES = new Set<SupportedLang>([
  "hinglish",
  "hi",
  "bho",
  "en",
]);

function isShortHubName(message: string, hubs: MarketHub[]): boolean {
  const compact = expandHindiHubAliases(message)
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\p{M}]/gu, "");
  if (!compact) return false;
  return hubs.some((hub) =>
    [hub.display_name, hub.hub_id, ...hub.aliases].some(
      (name) =>
        expandHindiHubAliases(name)
          .toLowerCase()
          .replace(/[^\p{L}\p{N}\p{M}]/gu, "") === compact,
    ),
  );
}

export function detectReplyLang(
  message: string,
  uiLanguage?: string,
  hubs: MarketHub[] = [],
): SupportedLang {
  if (/[\u0900-\u097f]/u.test(message)) return "hi";
  if (ROMAN_HINDI_MARKERS.test(message)) return "hinglish";

  const trimmed = message.trim();
  const shortTokens = trimmed.match(/[\p{L}\p{N}]+/gu) ?? [];
  const isNumber = /^\d+([.,]\d+)*$/u.test(trimmed);
  if (
    isNumber ||
    isShortHubName(trimmed, hubs) ||
    (shortTokens.length <= 1 && trimmed.length <= 24)
  ) {
    const normalizedUiLanguage = uiLanguage?.trim().toLowerCase();
    if (
      normalizedUiLanguage &&
      SUPPORTED_LANGUAGES.has(normalizedUiLanguage as SupportedLang)
    ) {
      return normalizedUiLanguage as SupportedLang;
    }
    if (normalizedUiLanguage === "hi-in") return "hi";
    if (normalizedUiLanguage === "en-in") return "en";
  }

  return "en";
}
