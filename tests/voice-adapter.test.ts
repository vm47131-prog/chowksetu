import { afterEach, describe, expect, it, vi } from "vitest";
import { getSttProvider } from "@/lib/voice";
import { ApiSttProvider } from "@/lib/voice/api-stt";
import { BrowserSttProvider } from "@/lib/voice/browser-stt";
import { buildWorkerSystemPrompt } from "@/agent/instructions";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("speech-to-text provider", () => {
  it("defaults to the browser provider when no provider is configured", () => {
    vi.stubEnv("NEXT_PUBLIC_STT_PROVIDER", "");

    const provider = getSttProvider();

    expect(provider).toBeInstanceOf(BrowserSttProvider);
    expect(provider.isSupported()).toBe(false);
  });

  it("selects the API provider when NEXT_PUBLIC_STT_PROVIDER=api", () => {
    vi.stubEnv("NEXT_PUBLIC_STT_PROVIDER", "api");

    const provider = getSttProvider();

    expect(provider).toBeInstanceOf(ApiSttProvider);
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

  it("emits unsupported for the API provider when browser recording APIs are absent", () => {
    vi.stubEnv("NEXT_PUBLIC_STT_PROVIDER", "api");
    const onError = vi.fn();
    const onEnd = vi.fn();
    const provider = getSttProvider();

    expect(provider.isSupported()).toBe(false);
    provider.start({
      lang: "hi-IN",
      onResult: vi.fn(),
      onError,
      onEnd,
    });

    expect(onError).toHaveBeenCalledWith("unsupported");
    expect(onEnd).toHaveBeenCalled();
  });

  it("maps a denied microphone permission to not-allowed", async () => {
    vi.stubGlobal("window", { isSecureContext: true });
    vi.stubGlobal("navigator", {
      mediaDevices: {
        getUserMedia: vi.fn().mockRejectedValue(
          Object.assign(new Error("Permission denied"), {
            name: "NotAllowedError",
          }),
        ),
      },
    });
    vi.stubGlobal("MediaRecorder", class FakeMediaRecorder {});
    const provider = new ApiSttProvider();
    const onError = vi.fn();
    const onEnd = vi.fn();

    expect(provider.isSupported()).toBe(true);
    provider.start({
      lang: "hi-IN",
      onResult: vi.fn(),
      onError,
      onEnd,
    });

    await vi.waitFor(() => {
      expect(onError).toHaveBeenCalledWith("not-allowed");
      expect(onEnd).toHaveBeenCalled();
    });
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
