import type { MarketHub } from "./schemas";

const NOISE_WORDS = new Set([
  "chowk",
  "market",
  "mkt",
  "bazaar",
  "haat",
  "main",
  "road",
]);

export function normalizeHubId(rawName: string): string {
  return rawName
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function tokenizeHubName(rawName: string): string[] {
  const tokens = rawName.toLowerCase().match(/[a-z0-9]+/g) ?? [];
  return tokens.filter((token) => !NOISE_WORDS.has(token));
}

export function findSimilarHubs(
  inputName: string,
  existingHubs: MarketHub[],
  limit = 3,
): MarketHub[] {
  const slug = normalizeHubId(inputName);
  const inputTokens = new Set(tokenizeHubName(inputName));

  const scored = existingHubs.map((hub) => {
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
