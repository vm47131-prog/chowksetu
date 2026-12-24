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
const LOCATION_QUERY_FILLERS = new Set([
  "in",
  "at",
  "near",
  "me",
  "mein",
  "में",
  "ke",
  "ka",
  "ki",
  "hub",
  "hubs",
  "chowk",
  "market",
  "bazaar",
  "haat",
  "list",
  "batao",
  "dikhao",
  "chahiye",
  "kya",
  "mujhe",
  "mujhko",
  "need",
  "find",
  "please",
  "show",
  "kaunsa",
  "which",
  "mistri",
  "karigar",
  "carpenter",
  "plumber",
  "electrician",
  "painter",
  "helper",
  "labour",
  "labourer",
  "mazdoor",
  "worker",
  "workers",
  "काम",
  "चाहिए",
  "मिस्त्री",
  "बढ़ई",
  "प्लंबर",
  "इलेक्ट्रिशियन",
  "पेंटर",
  "मजदूर",
]);

function compactHubName(value: string): string {
  return expandHindiHubAliases(value)
    .toLowerCase()
    .replace(/daanapur|danapur|donapur/gu, "danapur")
    .replace(/[^\p{L}\p{N}\p{M}]/gu, "");
}

function editDistance(left: string, right: string): number {
  const row = Array.from({ length: right.length + 1 }, (_, index) => index);
  for (let i = 1; i <= left.length; i += 1) {
    let diagonal = row[0];
    row[0] = i;
    for (let j = 1; j <= right.length; j += 1) {
      const previous = row[j];
      row[j] = Math.min(
        row[j] + 1,
        row[j - 1] + 1,
        diagonal + (left[i - 1] === right[j - 1] ? 0 : 1),
      );
      diagonal = previous;
    }
  }
  return row[right.length];
}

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

    const compactInput = compactHubName(inputName);
    if (compactInput.length >= 5 && compactInput.length <= 14) {
      const compactCandidates = [
        hub.display_name,
        hub.hub_id,
        ...hub.aliases,
      ].map(compactHubName);
      const threshold = compactInput.length <= 7 ? 1 : 2;
      if (
        compactCandidates.some(
          (candidate) =>
            candidate.length >= 5 &&
            editDistance(compactInput, candidate) <= threshold,
        )
      ) {
        score += 25;
      }
    }
    return { hub, score };
  });

  return scored
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((entry) => entry.hub);
}

export type HubLocationResolution =
  | { kind: "hub"; hub: MarketHub }
  | { kind: "district"; districtName: string; hubs: MarketHub[] }
  | { kind: "fuzzy"; candidates: MarketHub[] }
  | { kind: "not_found" };

export function resolveHubLocation(
  query: string,
  hubs: MarketHub[],
  activeHubIds?: ReadonlySet<string>,
): HubLocationResolution {
  const activeHubs = activeHubIds
    ? hubs.filter((hub) => activeHubIds.has(hub.hub_id))
    : hubs;
  const queryTokens: string[] = expandHindiHubAliases(query)
    .toLowerCase()
    .match(HUB_TOKEN_RE) ?? [];
  const districtRecords = hubs
    .map((hub) => resolveHubGeo(hub))
    .filter((geo, index, all) =>
      all.findIndex((candidate) => candidate.district_id === geo.district_id) ===
      index,
    );
  const districtTokens = new Set(
    districtRecords.flatMap(
      (geo) =>
        expandHindiHubAliases(geo.district_name)
          .toLowerCase()
          .match(HUB_TOKEN_RE) ?? [],
    ),
  );
  const locationTokens = queryTokens.filter(
    (token) =>
      !LOCATION_QUERY_FILLERS.has(token) &&
      !NOISE_WORDS.has(token) &&
      !districtTokens.has(token),
  );
  const locationQuery = locationTokens.join("");
  const compactQuery = compactHubName(locationQuery || query);

  const exactHub = activeHubs.find((hub) =>
    [hub.hub_id, hub.display_name, ...hub.aliases].some(
      (name) => compactHubName(name) === compactQuery,
    ),
  );
  if (exactHub) return { kind: "hub", hub: exactHub };

  const districtMatches = districtRecords
    .map((geo) => {
      const currentDistrictTokens: string[] =
        expandHindiHubAliases(geo.district_name)
          .toLowerCase()
          .match(HUB_TOKEN_RE) ?? [];
      const remainingTokens = queryTokens.filter(
        (token) => !currentDistrictTokens.includes(token),
      );
      const includesDistrict = currentDistrictTokens.every((token) =>
        queryTokens.includes(token),
      );
      return { geo, includesDistrict, remainingTokens };
    })
    .filter(
      (match) =>
        match.includesDistrict &&
        match.remainingTokens.every(
          (token) =>
            LOCATION_QUERY_FILLERS.has(token) || NOISE_WORDS.has(token),
        ),
    );
  if (districtMatches.length > 0) {
    const districtName = districtMatches[0].geo.district_name;
    const districtId = districtMatches[0].geo.district_id;
    return {
      kind: "district",
      districtName,
      hubs: activeHubs.filter(
        (hub) => resolveHubGeo(hub).district_id === districtId,
      ),
    };
  }

  const candidates = findSimilarHubs(locationQuery || query, activeHubs, 3);
  if (candidates.length > 0) return { kind: "fuzzy", candidates };
  return { kind: "not_found" };
}
