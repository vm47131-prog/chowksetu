import { describe, expect, it } from "vitest";
import { normalizeIndianMobile } from "../src/lib/mobile";

describe("normalizeIndianMobile", () => {
  it.each([
    ["9876543210", "9876543210"],
    ["+91 98765-43210", "9876543210"],
    ["919876543210", "9876543210"],
    ["+91 (98765) 43210", "9876543210"],
    ["09876543210", "9876543210"],
  ])("normalizes %s", (input, mobile) => {
    expect(normalizeIndianMobile(input)).toEqual({ ok: true, mobile });
  });

  it.each(["123456789", "98765432109876543210"])(
    "rejects invalid or concatenated mobile %s",
    (input) => {
      const result = normalizeIndianMobile(input);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.error).toMatch(/10-digit Indian mobile/);
    },
  );
});
