import { resolveHubGeo, type MarketHub } from "./schemas";

const NOISE_WORDS = new Set([
  "chowk",
  "market",
  "mkt",
  "bazaar",
  "haat",
  "main",
  "road",
]);

const HINDI_TOKEN_ALIASES: Record<string, string> = {
  "कंकरबाग": "kankarbagh",
  "कंकरबाग़": "kankarbagh",
  "कंकर": "kankar",
  "बाग": "bagh",
  "बाग़": "bagh",
  "दानापुर": "danapur",
  "फुलवारी": "phulwari",
  "शरीफ": "sharif",
  "शरीफ़": "sharif",
  "बेली": "bailey",
  "बैली": "bailey",
  "रोड": "road",
  "चौक": "chowk",
  "मार्केट": "market",
  "बाजार": "bazaar",
  "हाट": "haat",
  "मेन": "main",
  "पटना": "patna",
  "गया": "gaya",
  "बोरिंग": "boring",
};

const HUB_TOKEN_RE = /[\p{L}\p{N}\p{M}]+/gu;

/**
 * Lightweight Devanagari/Hindi -> Latin alias expansion for common Patna hub
 * names and market words. Unknown Devanagari tokens are preserved so they do
 * not collapse to an empty string.
 */
export function expandHindiHubAliases(rawName: string): string {
  return rawName
    .trim()
    .toLowerCase()
    .replace(HUB_TOKEN_RE, (token) => HINDI_TOKEN_ALIASES[token] ?? token);
}

export function normalizeHubId(rawName: string): string {
  return expandHindiHubAliases(rawName)
    .replace(/[^\p{L}\p{N}\p{M}]+/gu, "-")
    .replace(/^-+|-+$/g, "");
}

export function tokenizeHubName(rawName: string): string[] {
  const tokens = expandHindiHubAliases(rawName).match(HUB_TOKEN_RE) ?? [];
  return tokens.filter((token) => !NOISE_WORDS.has(token));
}

export type FindSimilarHubsOptions = {
  limit?: number;
  districtId?: string;
  district_id?: string;
};

export function findSimilarHubs(
  inputName: string,
  existingHubs: MarketHub[],
  limitOrOptions: number | string | FindSimilarHubsOptions = 3,
  districtId?: string,
): MarketHub[] {
  let limit = 3;
  let optionsDistrictId: string | undefined;

  if (typeof limitOrOptions === "number") {
    limit = limitOrOptions;
  } else if (typeof limitOrOptions === "string") {
    optionsDistrictId = limitOrOptions;
  } else {
    limit = limitOrOptions.limit ?? 3;
    optionsDistrictId = limitOrOptions.district_id ?? limitOrOptions.districtId;
  }

  const scopedDistrictId = (districtId ?? optionsDistrictId)?.trim().toLowerCase();
  const candidateHubs = scopedDistrictId
    ? existingHubs.filter(
        (hub) => resolveHubGeo(hub).district_id.toLowerCase() === scopedDistrictId,
      )
    : existingHubs;

  const slug = normalizeHubId(inputName);
  const inputTokens = new Set(tokenizeHubName(inputName));

  const scored = candidateHubs.map((hub) => {
    let score = 0;
    if (normalizeHubId(hub.display_name) === slug) {
      score += 100;
    }
    if (hub.aliases.some((alias) => normalizeHubId(alias) === slug)) {
      score += 90;
    }
    const hubTokens = new Set<string>();
    tokenizeHubName(hub.display_name).forEach((t) => hubTokens.add(t));
    hub.aliases.forEach((alias) => {
      tokenizeHubName(alias).forEach((t) => hubTokens.add(t));
    });
    let overlap = 0;
    inputTokens.forEach((token) => {
      if (hubTokens.has(token)) {
        overlap += 1;
      }
    });
    score += overlap * 10;
    return { hub, score };
  });

  return scored
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((entry) => entry.hub);
}
