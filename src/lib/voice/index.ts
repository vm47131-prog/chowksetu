import { ApiSttProvider } from "./api-stt";
import { BrowserSttProvider } from "./browser-stt";
import type { SttProvider } from "./types";

export function getSttProvider(): SttProvider {
  const providerName = process.env.NEXT_PUBLIC_STT_PROVIDER?.trim() || "browser";

  switch (providerName) {
    case "browser":
      return new BrowserSttProvider();
    case "api":
      return new ApiSttProvider();
    default:
      throw new Error(`Unsupported STT provider: "${providerName}".`);
  }
}
