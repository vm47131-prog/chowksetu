import type { SttProvider } from "./types";

const MIME_CANDIDATES = [
  "audio/webm;codecs=opus",
  "audio/webm",
  "audio/ogg;codecs=opus",
  "audio/mp4",
];

function pickMimeType(): string | undefined {
  if (
    typeof MediaRecorder === "undefined" ||
    typeof MediaRecorder.isTypeSupported !== "function"
  ) {
    return undefined;
  }
  return MIME_CANDIDATES.find((type) => MediaRecorder.isTypeSupported(type));
}

function extensionForMimeType(mimeType: string): string {
  if (mimeType.includes("ogg")) return "ogg";
  if (mimeType.includes("mp4")) return "mp4";
  return "webm";
}

function mapGetUserMediaError(error: unknown): string {
  const name =
    typeof error === "object" && error !== null && "name" in error
      ? String((error as { name?: unknown }).name ?? "")
      : "";
  const message =
    typeof error === "object" && error !== null && "message" in error
      ? String((error as { message?: unknown }).message ?? "")
      : String(error);
  console.error("[stt] getUserMedia failed", { name, message });
  if (name === "NotAllowedError" || name === "PermissionDeniedError") {
    return "not-allowed";
  }
  if (
    name === "NotFoundError" ||
    name === "DevicesNotFoundError" ||
    name === "NotReadableError"
  ) {
    return "audio-capture";
  }
  return "start-failed";
}

export class ApiSttProvider implements SttProvider {
  private recorder: MediaRecorder | null = null;
  private stream: MediaStream | null = null;
  private chunks: Blob[] = [];
  private active = false;
  private stopRequested = false;
  private stopTimer: ReturnType<typeof setTimeout> | null = null;
  private mimeType = "";
  private onResult: ((transcript: string, isFinal?: boolean) => void) | null = null;
  private onError: ((error: string) => void) | null = null;
  private onEnd: (() => void) | null = null;
  private finalized = false;

  isSupported(): boolean {
    if (typeof window === "undefined") return false;
    if (!window.isSecureContext) return false;
    if (
      typeof navigator === "undefined" ||
      typeof navigator.mediaDevices?.getUserMedia !== "function"
    ) {
      return false;
    }
    return typeof MediaRecorder !== "undefined";
  }

  start({
    lang,
    onResult,
    onError,
    onEnd,
  }: Parameters<SttProvider["start"]>[0]): void {
    if (!this.isSupported()) {
      onError("unsupported");
      onEnd();
      return;
    }

    this.active = true;
    this.stopRequested = false;
    this.finalized = false;
    this.chunks = [];
    this.onResult = onResult;
    this.onError = onError;
    this.onEnd = onEnd;

    navigator.mediaDevices
      .getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      })
      .then((stream) => {
        this.stream = stream;
        if (this.stopRequested) {
          this.releaseStream();
          this.finish();
          return;
        }

        const selectedMimeType = pickMimeType();
        let recorder: MediaRecorder;
        try {
          recorder = selectedMimeType
            ? new MediaRecorder(stream, { mimeType: selectedMimeType })
            : new MediaRecorder(stream);
        } catch {
          this.releaseStream();
          this.onError?.("unsupported");
          this.finish();
          return;
        }

        this.recorder = recorder;
        const rawMime = recorder.mimeType || selectedMimeType || "audio/webm";
        this.mimeType =
          rawMime.split(";")[0].trim().toLowerCase() || "audio/webm";
        recorder.ondataavailable = (event) => {
          if (event.data && event.data.size > 0) {
            this.chunks.push(event.data);
          }
        };
        recorder.onerror = () => {
          this.releaseStream();
          this.onError?.("transcription-failed");
          this.finish();
        };
        recorder.onstop = () => {
          void this.transcribe(lang);
        };

        try {
          recorder.start(250);
        } catch {
          this.releaseStream();
          this.onError?.("transcription-failed");
          this.finish();
        }
      })
      .catch((error) => {
        this.onError?.(mapGetUserMediaError(error));
        this.finish();
      });
  }

  stop(): void {
    if (!this.active) return;
    this.stopRequested = true;
    const recorder = this.recorder;
    if (!recorder) return;
    if (recorder.state === "inactive") {
      this.releaseStream();
      this.finish();
      return;
    }
    if (this.stopTimer) return;
    this.stopTimer = setTimeout(() => {
      this.stopTimer = null;
      const current = this.recorder;
      if (!current || current.state === "inactive") return;
      try {
        current.stop();
      } catch {
        this.releaseStream();
        this.onError?.("transcription-failed");
        this.finish();
      }
    }, 200);
  }

  private releaseStream(): void {
    if (!this.stream) return;
    for (const track of this.stream.getTracks()) {
      track.stop();
    }
    this.stream = null;
  }

  private finish(): void {
    if (this.finalized) return;
    this.finalized = true;
    this.active = false;
    if (this.stopTimer) {
      clearTimeout(this.stopTimer);
      this.stopTimer = null;
    }
    this.recorder = null;
    this.chunks = [];
    this.releaseStream();
    this.onEnd?.();
  }

  private async transcribe(lang: string): Promise<void> {
    this.releaseStream();
    const mimeType = this.mimeType || "audio/webm";
    const blob = new Blob(this.chunks, { type: mimeType });

    if (blob.size < 64) {
      this.onError?.("no-speech");
      this.finish();
      return;
    }

    const form = new FormData();
    form.append(
      "audio",
      blob,
      `speech.${extensionForMimeType(mimeType)}`,
    );
    form.append("lang", lang);

    let response: Response;
    try {
      response = await fetch("/api/stt", { method: "POST", body: form });
    } catch {
      this.onError?.("network");
      this.finish();
      return;
    }

    if (!response.ok) {
      if (response.status === 422) {
        this.onError?.("no-speech");
        this.finish();
        return;
      }
      let errorText = "";
      try {
        errorText = await response.text();
      } catch {
        // Ignore unreadable error body.
      }
      console.error(
        "[stt] /api/stt failed",
        response.status,
        { size: blob.size, type: blob.type, chunks: this.chunks.length },
        errorText,
      );
      this.onError?.("transcription-failed");
      this.finish();
      return;
    }

    let text = "";
    try {
      const data = (await response.json()) as { text?: unknown };
      text = typeof data.text === "string" ? data.text.trim() : "";
    } catch {
      this.onError?.("transcription-failed");
      this.finish();
      return;
    }

    if (text) {
      this.onResult?.(text, true);
    } else {
      this.onError?.("no-speech");
    }
    this.finish();
  }
}
