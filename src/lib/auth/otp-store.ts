import { randomInt, timingSafeEqual } from "node:crypto";
import { normalizeIndianMobile } from "../mobile";

export const OTP_TTL_MS = 5 * 60 * 1000;
export const OTP_MAX_ATTEMPTS = 5;

export type OtpChallenge = {
  otp: string;
  expiresAt: number;
  attempts: number;
};

export interface OtpStore {
  set(mobile: string, otp: string, expiresAt: number): Promise<void>;
  get(mobile: string): Promise<OtpChallenge | null>;
  incrementAttempts(mobile: string): Promise<number>;
  delete(mobile: string): Promise<void>;
}

export class MemoryOtpStore implements OtpStore {
  private readonly challenges = new Map<string, OtpChallenge>();

  async set(mobile: string, otp: string, expiresAt: number): Promise<void> {
    this.challenges.set(mobile, { otp, expiresAt, attempts: 0 });
  }

  async get(mobile: string): Promise<OtpChallenge | null> {
    const challenge = this.challenges.get(mobile);
    if (!challenge) return null;
    if (challenge.expiresAt <= Date.now()) {
      this.challenges.delete(mobile);
      return null;
    }
    return { ...challenge };
  }

  async incrementAttempts(mobile: string): Promise<number> {
    const challenge = this.challenges.get(mobile);
    if (!challenge || challenge.expiresAt <= Date.now()) {
      this.challenges.delete(mobile);
      return 0;
    }
    challenge.attempts += 1;
    return challenge.attempts;
  }

  async delete(mobile: string): Promise<void> {
    this.challenges.delete(mobile);
  }
}

type OtpStoreGlobal = typeof globalThis & {
  __chowksetuOtpStore?: MemoryOtpStore;
};

let testMemoryOtpStore: MemoryOtpStore | undefined;

export function getOtpStore(): OtpStore {
  const storeName = process.env.OTP_STORE?.trim().toLowerCase() || "memory";
  if (storeName === "memory") {
    if (process.env.NODE_ENV === "test") {
      testMemoryOtpStore ??= new MemoryOtpStore();
      return testMemoryOtpStore;
    }

    const sharedGlobal = globalThis as OtpStoreGlobal;
    sharedGlobal.__chowksetuOtpStore ??= new MemoryOtpStore();
    return sharedGlobal.__chowksetuOtpStore;
  }
  throw new Error(
    `OTP_STORE "${storeName}" is not configured. Only "memory" is currently available.`,
  );
}

export async function issueOtp(mobile: string): Promise<string> {
  const normalized = normalizeIndianMobile(mobile);
  if (!normalized.ok) throw new Error(normalized.error);

  const otp = String(randomInt(0, 1_000_000)).padStart(6, "0");
  await getOtpStore().set(
    normalized.mobile,
    otp,
    Date.now() + OTP_TTL_MS,
  );
  return otp;
}

const verificationQueues = new Map<string, Promise<void>>();

async function serializeVerification<T>(
  mobile: string,
  operation: () => Promise<T>,
): Promise<T> {
  const previous = verificationQueues.get(mobile) ?? Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  verificationQueues.set(mobile, current);
  await previous;
  try {
    return await operation();
  } finally {
    release();
    if (verificationQueues.get(mobile) === current) {
      verificationQueues.delete(mobile);
    }
  }
}

function safeEqualOtp(expected: string, actual: string): boolean {
  const expectedBuffer = Buffer.from(expected, "utf8");
  const actualBuffer = Buffer.from(actual, "utf8");
  return expectedBuffer.length === actualBuffer.length &&
    timingSafeEqual(expectedBuffer, actualBuffer);
}

export async function verifyOtp(mobile: string, otp: string): Promise<boolean> {
  const normalized = normalizeIndianMobile(mobile);
  if (!normalized.ok || typeof otp !== "string") return false;

  return serializeVerification(normalized.mobile, async () => {
    const store = getOtpStore();
    const challenge = await store.get(normalized.mobile);
    if (!challenge) return false;
    if (challenge.attempts >= OTP_MAX_ATTEMPTS) {
      await store.delete(normalized.mobile);
      return false;
    }

    if (/^\d{6}$/.test(otp) && safeEqualOtp(challenge.otp, otp)) {
      await store.delete(normalized.mobile);
      return true;
    }

    const attempts = await store.incrementAttempts(normalized.mobile);
    if (attempts >= OTP_MAX_ATTEMPTS) {
      await store.delete(normalized.mobile);
    }
    return false;
  });
}
