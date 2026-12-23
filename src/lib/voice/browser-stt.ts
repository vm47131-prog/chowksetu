import type { SttProvider } from "./types";

type SpeechRecognitionResult = {
  0?: { transcript?: string };
};

type SpeechRecognitionEvent = {
  results: ArrayLike<SpeechRecognitionResult>;
};

type SpeechRecognitionErrorEvent = {
  error?: string;
};

type BrowserSpeechRecognition = {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((event: SpeechRecognitionEvent) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEvent) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
};

type SpeechRecognitionConstructor = new () => BrowserSpeechRecognition;

type SpeechRecognitionWindow = Window & {
  SpeechRecognition?: SpeechRecognitionConstructor;
  webkitSpeechRecognition?: SpeechRecognitionConstructor;
};

export class BrowserSttProvider implements SttProvider {
  private recognition: BrowserSpeechRecognition | null = null;
  private onError: ((error: string) => void) | null = null;
  private onEnd: (() => void) | null = null;

  isSupported(): boolean {
    if (typeof window === "undefined") return false;
    const speechWindow = window as SpeechRecognitionWindow;
    return Boolean(
      speechWindow.SpeechRecognition || speechWindow.webkitSpeechRecognition,
    );
  }

  start({
    lang,
    onResult,
    onError,
    onEnd,
  }: Parameters<SttProvider["start"]>[0]): void {
    if (typeof window === "undefined") {
      onError("unsupported");
      onEnd();
      return;
    }

    const speechWindow = window as SpeechRecognitionWindow;
    const Recognition =
      speechWindow.SpeechRecognition || speechWindow.webkitSpeechRecognition;
    if (!Recognition) {
      onError("unsupported");
      onEnd();
      return;
    }

    const recognition = new Recognition();
    this.recognition = recognition;
    this.onError = onError;
    this.onEnd = onEnd;
    recognition.lang = lang;
    recognition.interimResults = true;
    recognition.continuous = false;
    recognition.onresult = (event) => {
      let transcript = "";
      for (let index = 0; index < event.results.length; index += 1) {
        transcript += event.results[index]?.[0]?.transcript ?? "";
      }
      onResult(transcript.trim());
    };
    recognition.onerror = (event) => {
      onError(event.error || "unknown");
    };
    recognition.onend = onEnd;

    try {
      recognition.start();
    } catch (error) {
      onError(error instanceof Error ? error.message : "start-failed");
      onEnd();
    }
  }

  stop(): void {
    if (!this.recognition) return;
    try {
      this.recognition.stop();
    } catch (error) {
      this.onError?.(error instanceof Error ? error.message : "stop-failed");
      this.onEnd?.();
    }
    this.recognition = null;
  }
}
