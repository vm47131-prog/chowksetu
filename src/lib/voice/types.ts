export interface SttProvider {
  isSupported(): boolean;
  start(options: {
    lang: string;
    onResult: (transcript: string) => void;
    onError: (error: string) => void;
    onEnd: () => void;
  }): void;
  stop(): void;
}
