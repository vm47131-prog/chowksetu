export interface SttProvider {
  isSupported(): boolean;
  start(options: {
    lang: string;
    onResult: (transcript: string, isFinal?: boolean) => void;
    onError: (error: string) => void;
    onEnd: () => void;
  }): void;
  stop(): void;
}
