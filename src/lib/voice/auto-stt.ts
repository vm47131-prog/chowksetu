import { ApiSttProvider } from "./api-stt";
import { BrowserSttProvider } from "./browser-stt";
import type { SttProvider } from "./types";

export class AutoSttProvider implements SttProvider {
  private readonly browserProvider: SttProvider;
  private readonly apiProvider: SttProvider;
  private activeProvider: SttProvider | null = null;
  private fallbackStarted = false;

  constructor(
    browserProvider: SttProvider = new BrowserSttProvider(),
    apiProvider: SttProvider = new ApiSttProvider(),
  ) {
    this.browserProvider = browserProvider;
    this.apiProvider = apiProvider;
  }

  isSupported(): boolean {
    return (
      this.browserProvider.isSupported() || this.apiProvider.isSupported()
    );
  }

  start(options: Parameters<SttProvider["start"]>[0]): void {
    this.fallbackStarted = false;
    const useBrowser = this.browserProvider.isSupported();
    const provider = useBrowser ? this.browserProvider : this.apiProvider;
    this.activeProvider = provider;

    provider.start({
      ...options,
      onError: (error) => {
        if (
          useBrowser &&
          !this.fallbackStarted &&
          (error === "service-not-allowed" || error === "network")
        ) {
          this.fallbackStarted = true;
          this.activeProvider = this.apiProvider;
          this.apiProvider.start(options);
          return;
        }
        options.onError(error);
      },
      onEnd: () => {
        if (!this.fallbackStarted) options.onEnd();
      },
    });
  }

  stop(): void {
    this.activeProvider?.stop();
    this.activeProvider = null;
  }
}
