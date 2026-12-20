import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createSessionToken,
  SESSION_MAX_AGE_SECONDS,
  verifySessionToken,
} from "../src/lib/auth/session";
import {
  getOtpStore,
  issueOtp,
  verifyOtp,
} from "../src/lib/auth/otp-store";

const originalSessionSecret = process.env.CHOWKSETU_SESSION_SECRET;
const originalOtpStore = process.env.OTP_STORE;
const TEST_MOBILE = "9876543210";

afterEach(async () => {
  process.env.OTP_STORE = "memory";
  await getOtpStore().delete(TEST_MOBILE);
  if (originalSessionSecret === undefined) {
    delete process.env.CHOWKSETU_SESSION_SECRET;
  } else {
    process.env.CHOWKSETU_SESSION_SECRET = originalSessionSecret;
  }
  if (originalOtpStore === undefined) {
    delete process.env.OTP_STORE;
  } else {
    process.env.OTP_STORE = originalOtpStore;
  }
  vi.useRealTimers();
});

describe("session tokens", () => {
  it("verifies a valid token and rejects a tampered signature", () => {
    process.env.CHOWKSETU_SESSION_SECRET = "test-session-secret";
    const token = createSessionToken(TEST_MOBILE);

    expect(verifySessionToken(token)).toBe(TEST_MOBILE);
    const [payload, signature] = token.split(".");
    const changedFirstCharacter = signature[0] === "a" ? "b" : "a";
    const tampered = `${payload}.${changedFirstCharacter}${signature.slice(1)}`;
    expect(verifySessionToken(tampered)).toBeNull();
  });

  it("rejects an expired token", () => {
    process.env.CHOWKSETU_SESSION_SECRET = "test-session-secret";
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:00:00.000Z"));
    const token = createSessionToken(TEST_MOBILE);

    vi.setSystemTime(
      new Date(Date.now() + (SESSION_MAX_AGE_SECONDS + 1) * 1000),
    );
    expect(verifySessionToken(token)).toBeNull();
  });
});

describe("OTP verification", () => {
  afterEach(async () => {
    process.env.OTP_STORE = "memory";
    await getOtpStore().delete(TEST_MOBILE);
  });

  it("accepts a valid OTP and clears it after success", async () => {
    process.env.OTP_STORE = "memory";
    const otp = await issueOtp(TEST_MOBILE);

    expect(otp).toMatch(/^\d{6}$/);
    expect(await verifyOtp(TEST_MOBILE, otp)).toBe(true);
    expect(await verifyOtp(TEST_MOBILE, otp)).toBe(false);
  });

  it("allows a one-time verification when the same OTP is submitted concurrently", async () => {
    process.env.OTP_STORE = "memory";
    const otp = await issueOtp(TEST_MOBILE);

    const results = await Promise.all([
      verifyOtp(TEST_MOBILE, otp),
      verifyOtp(TEST_MOBILE, otp),
    ]);

    expect(results.filter(Boolean)).toHaveLength(1);
  });

  it("rejects wrong OTPs and removes the challenge after five attempts", async () => {
    process.env.OTP_STORE = "memory";
    const otp = await issueOtp(TEST_MOBILE);
    const wrongOtp = otp === "000000" ? "000001" : "000000";

    for (let attempt = 0; attempt < 5; attempt += 1) {
      expect(await verifyOtp(TEST_MOBILE, wrongOtp)).toBe(false);
    }
    expect(await verifyOtp(TEST_MOBILE, otp)).toBe(false);
  });
});
