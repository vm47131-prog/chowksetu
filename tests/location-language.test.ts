import { describe, expect, it } from "vitest";
import { detectReplyLang } from "@/lib/lang/detect-reply-lang";
import { resolveHubLocation } from "@/lib/hub-normalizer";
import { buildDemoSeed } from "@/lib/seed-data";

const { hubs } = buildDemoSeed("2026-12-23");

describe("detectReplyLang", () => {
  it("detects Devanagari, Roman Hindi, and English", () => {
    expect(detectReplyLang("मुझे plumber चाहिए", "en", hubs)).toBe("hi");
    expect(detectReplyLang("Patna mein plumber chahiye", "en", hubs)).toBe(
      "hinglish",
    );
    expect(detectReplyLang("I need a plumber in Patna", "hi", hubs)).toBe("en");
  });

  it("uses the current UI language for a short hub-only input", () => {
    expect(detectReplyLang("Danapur Bazaar", "bho", hubs)).toBe("bho");
    expect(detectReplyLang("482", "hi", hubs)).toBe("hi");
  });
});

describe("resolveHubLocation", () => {
  it("selects an exact hub", () => {
    const result = resolveHubLocation("Kankarbagh Main Market", hubs);

    expect(result.kind).toBe("hub");
    if (result.kind === "hub") {
      expect(result.hub.hub_id).toBe("kankarbagh-main-market");
    }
  });

  it.each(["donapur", "दानापुर", "dana pur", "daanapur"])(
    "matches a phonetic or transliterated Danapur query: %s",
    (query) => {
      const result = resolveHubLocation(query, hubs);

      expect(result.kind).toBe("hub");
      if (result.kind === "hub") {
        expect(result.hub.display_name).toBe("Danapur Bazaar");
      } else if (result.kind === "fuzzy") {
        expect(result.candidates[0]?.display_name).toBe("Danapur Bazaar");
      }
    },
  );

  it("returns all active hubs in a district", () => {
    const activeHubIds = new Set([
      "kankarbagh-main-market",
      "danapur-bazaar",
    ]);

    const result = resolveHubLocation(
      "Patna mein hubs dikhao",
      hubs,
      activeHubIds,
    );

    expect(result.kind).toBe("district");
    if (result.kind === "district") {
      expect(result.districtName).toBe("Patna");
      expect(result.hubs.map((hub) => hub.hub_id)).toEqual([
        "kankarbagh-main-market",
        "danapur-bazaar",
      ]);
    }
  });

  it("does not treat an unrelated proper noun as a district-only query", () => {
    expect(resolveHubLocation("Patna Alice", hubs).kind).not.toBe("district");
  });
});
