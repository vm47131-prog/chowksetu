import { afterEach, describe, expect, it, vi } from "vitest";
import { getSttProvider } from "@/lib/voice";
import { AutoSttProvider } from "@/lib/voice/auto-stt";
import { ApiSttProvider } from "@/lib/voice/api-stt";
import { BrowserSttProvider } from "@/lib/voice/browser-stt";
import type { SttProvider } from "@/lib/voice/types";
import { buildWorkerSystemPrompt } from "@/agent/instructions";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("speech-to-text provider", () => {
  it("defaults to auto mode when no provider is configured", () => {
    vi.stubEnv("NEXT_PUBLIC_STT_PROVIDER", "");

    const provider = getSttProvider();

    expect(provider).toBeInstanceOf(AutoSttProvider);
    expect(provider.isSupported()).toBe(false);
  });

  it("selects auto mode when NEXT_PUBLIC_STT_PROVIDER=auto", () => {
    vi.stubEnv("NEXT_PUBLIC_STT_PROVIDER", "auto");

    expect(getSttProvider()).toBeInstanceOf(AutoSttProvider);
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

  it("uses API STT when browser recognition is unsupported", () => {
    const browserProvider: SttProvider = {
      isSupported: vi.fn(() => false),
      start: vi.fn(),
      stop: vi.fn(),
    };
    const apiProvider: SttProvider = {
      isSupported: vi.fn(() => true),
      start: vi.fn(),
      stop: vi.fn(),
    };
    const provider = new AutoSttProvider(browserProvider, apiProvider);
    const options = {
      lang: "hi-IN",
      onResult: vi.fn(),
      onError: vi.fn(),
      onEnd: vi.fn(),
    };

    expect(provider.isSupported()).toBe(true);
    provider.start(options);

    expect(browserProvider.start).not.toHaveBeenCalled();
    expect(apiProvider.start).toHaveBeenCalledWith(
      expect.objectContaining({
        lang: options.lang,
        onResult: options.onResult,
      }),
    );
  });

  it.each(["service-not-allowed", "network"])(
    "falls back from browser STT to API once on %s",
    (error) => {
      let browserCallbacks: Parameters<SttProvider["start"]>[0] | undefined;
      const browserProvider: SttProvider = {
        isSupported: vi.fn(() => true),
        start: vi.fn((options) => {
          browserCallbacks = options;
        }),
        stop: vi.fn(),
      };
      let apiCallbacks: Parameters<SttProvider["start"]>[0] | undefined;
      const apiProvider: SttProvider = {
        isSupported: vi.fn(() => true),
        start: vi.fn((options) => {
          apiCallbacks = options;
        }),
        stop: vi.fn(),
      };
      const provider = new AutoSttProvider(browserProvider, apiProvider);
      const onEnd = vi.fn();

      provider.start({
        lang: "hi-IN",
        onResult: vi.fn(),
        onError: vi.fn(),
        onEnd,
      });
      browserCallbacks?.onError(error);
      browserCallbacks?.onError(error);
      browserCallbacks?.onEnd();

      expect(apiProvider.start).toHaveBeenCalledTimes(1);
      expect(onEnd).not.toHaveBeenCalled();
      apiCallbacks?.onEnd();
      expect(onEnd).toHaveBeenCalledTimes(1);
    },
  );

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

  it("maps the API silence response to no-speech", async () => {
    vi.stubGlobal("window", { isSecureContext: true });

    let recorder: FakeMediaRecorder | null = null;
    class FakeMediaRecorder {
      static isTypeSupported() {
        return false;
      }

      state = "inactive";
      mimeType = "audio/webm";
      ondataavailable: ((event: { data: Blob }) => void) | null = null;
      onerror: (() => void) | null = null;
      onstop: (() => void) | null = null;

      constructor() {
        recorder = this;
      }

      start() {
        this.state = "recording";
        this.ondataavailable?.({
          data: new Blob([new Uint8Array(80)], { type: "audio/webm" }),
        });
      }

      stop() {
        this.state = "inactive";
        this.onstop?.();
      }
    }

    vi.stubGlobal("MediaRecorder", FakeMediaRecorder);
    vi.stubGlobal("navigator", {
      mediaDevices: {
        getUserMedia: vi.fn().mockResolvedValue({
          getTracks: () => [{ stop: vi.fn() }],
        }),
      },
    });
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({ ok: false, status: 422 }),
    );

    const provider = new ApiSttProvider();
    const onError = vi.fn();
    const onEnd = vi.fn();
    provider.start({
      lang: "hi-IN",
      onResult: vi.fn(),
      onError,
      onEnd,
    });

    await vi.waitFor(() => expect(recorder).not.toBeNull());
    provider.stop();
    await vi.waitFor(() => expect(onEnd).toHaveBeenCalled());

    expect(onError).toHaveBeenCalledWith("no-speech");
  });

  it("maps hardware/busy/unknown getUserMedia errors away from not-allowed", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubGlobal("window", { isSecureContext: true });
    vi.stubGlobal("MediaRecorder", class FakeMediaRecorder {});

    const cases = [
      ["NotFoundError", "audio-capture"],
      ["NotReadableError", "audio-capture"],
      ["AbortError", "start-failed"],
    ] as const;

    for (const [name, expected] of cases) {
      vi.stubGlobal("navigator", {
        mediaDevices: {
          getUserMedia: vi
            .fn()
            .mockRejectedValue(
              Object.assign(new Error(`${name} message`), { name }),
            ),
        },
      });
      const provider = new ApiSttProvider();
      const onError = vi.fn();
      const onEnd = vi.fn();

      provider.start({
        lang: "hi-IN",
        onResult: vi.fn(),
        onError,
        onEnd,
      });

      await vi.waitFor(() => {
        expect(onError).toHaveBeenCalledWith(expected);
        expect(onEnd).toHaveBeenCalled();
      });
      expect(errorSpy).toHaveBeenCalledWith("[stt] getUserMedia failed", {
        name,
        message: `${name} message`,
      });
    }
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
