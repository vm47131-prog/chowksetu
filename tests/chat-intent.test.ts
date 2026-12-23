import { describe, it, expect } from "vitest";
import { isWorkerRegistrationIntent } from "@/lib/chat-intent";

describe("isWorkerRegistrationIntent", () => {
  it("matches Hinglish and Hindi worker registration prompts", () => {
    expect(isWorkerRegistrationIntent("Mujhe electrician ke kaam ke liye register hona hai")).toBe(true);
    expect(isWorkerRegistrationIntent("Kaam chahiye, plumber hoon, judna hai")).toBe(true);
    expect(
      isWorkerRegistrationIntent("मुझे कारपेंटर का काम चाहिए, रजिस्ट्रेशन कहाँ करें?"),
    ).toBe(true);
    expect(isWorkerRegistrationIntent("मुझे प्लंबर का काम चाहिए, कहाँ जुड़ना है?")).toBe(true);
  });

  it("does not hijack customer discovery or booking prompts", () => {
    expect(isWorkerRegistrationIntent("Kankarbagh mein electrician chahiye")).toBe(false);
    expect(isWorkerRegistrationIntent("Bailey Road pe carpenter chahiye")).toBe(false);
    expect(
      isWorkerRegistrationIntent("Kankarbagh mein Raju Electrician ko 18 December 19:00 baje book karna hai"),
    ).toBe(false);
    expect(isWorkerRegistrationIntent("मुझे दानापुर में प्लंबर चाहिए")).toBe(false);
  });
});
