import { BrowserSttProvider } from "./browser-stt";
import type { SttProvider } from "./types";

export function getSttProvider(): SttProvider {
  const providerName = process.env.NEXT_PUBLIC_STT_PROVIDER?.trim() || "browser";

  switch (providerName) {
    case "browser":
      return new BrowserSttProvider();
    case "api":
      // Add a Sarvam AI, Whisper, or Deepgram adapter here when an API provider is configured.
      throw new Error('The "api" STT provider is not configured.');
    default:
      throw new Error(`Unsupported STT provider: "${providerName}".`);
  }
}
