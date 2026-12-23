import { afterEach, describe, expect, it, vi } from "vitest";
import { getSttProvider } from "@/lib/voice";
import { BrowserSttProvider } from "@/lib/voice/browser-stt";
import { buildWorkerSystemPrompt } from "@/agent/instructions";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("speech-to-text provider", () => {
  it("defaults to the browser provider when no provider is configured", () => {
    vi.stubEnv("NEXT_PUBLIC_STT_PROVIDER", "");

    const provider = getSttProvider();

    expect(provider).toBeInstanceOf(BrowserSttProvider);
    expect(provider.isSupported()).toBe(false);
  });

  it("reports unsupported browsers through the provider callback", () => {
    vi.stubEnv("NEXT_PUBLIC_STT_PROVIDER", "browser");
    const onError = vi.fn();

    getSttProvider().start({
      lang: "hi-IN",
      onResult: vi.fn(),
      onError,
      onEnd: vi.fn(),
    });

    expect(onError).toHaveBeenCalledWith("unsupported");
  });
});

describe("worker spoken-number instructions", () => {
  it("normalizes spoken Hindi/Hinglish numbers before worker registration", () => {
    const prompt = buildWorkerSystemPrompt({ date: "2026-12-23", minutes: 0 });

    expect(prompt).toContain(
      'Convert spoken Hindi/Hinglish numbers (e.g., "pachas", "teen sau") to integers (50, 300) before calling `propose_worker_registration`.',
    );
  });
});
