import { NextResponse } from "next/server";

const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
const GROQ_TRANSCRIPTION_URL =
  "https://api.groq.com/openai/v1/audio/transcriptions";
const DEFAULT_STT_MODEL = "whisper-large-v3";
const STT_PROMPT =
  "carpenter milega kya, plumber chahiye, electrician, painter, helper, bijli, paani, badhai, mazdoor, aaj, kal, registration, available";
const SILENCE_HALLUCINATIONS = new Set([
  "thank you",
  "thank you.",
  "thanks for watching.",
  "you",
  ".",
]);

function mapLanguage(lang: unknown): "hi" | "en" {
  if (typeof lang !== "string") return "hi";
  const normalized = lang.trim().toLowerCase();
  return normalized === "en" || normalized === "en-in" ? "en" : "hi";
}

function mapUpstreamStatus(status: number): number {
  if (status === 429) return 429;
  if (status >= 400 && status < 500) return 400;
  return 502;
}

function extensionForMimeType(mimeType: string): string {
  const normalized = mimeType.toLowerCase();
  if (normalized.includes("ogg")) return "ogg";
  if (normalized.includes("mp4") || normalized.includes("m4a")) return "mp4";
  if (normalized.includes("mpeg") || normalized.includes("mp3")) return "mp3";
  if (normalized.includes("wav")) return "wav";
  return "webm";
}

function conciseGroqError(errorText: string): string {
  try {
    const parsed = JSON.parse(errorText) as {
      error?: { message?: unknown } | string;
      message?: unknown;
    };
    const nested =
      typeof parsed.error === "object" && parsed.error !== null
        ? parsed.error.message
        : parsed.error;
    const message =
      typeof nested === "string"
        ? nested
        : typeof parsed.message === "string"
          ? parsed.message
          : "";
    if (message.trim()) return message.trim().slice(0, 300);
  } catch {
    // Fall back to raw text below.
  }
  return errorText.trim().slice(0, 300) || "Transcription failed.";
}

export async function POST(req: Request) {
  const apiKey = process.env.GROQ_API_KEY?.trim();
  if (!apiKey) {
    return NextResponse.json(
      { error: "STT provider is not configured. Add GROQ_API_KEY on the server." },
      { status: 503 },
    );
  }

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return NextResponse.json(
      { error: "Expected multipart/form-data with an audio file." },
      { status: 400 },
    );
  }

  const audio = form.get("audio");
  if (!audio || typeof audio === "string") {
    return NextResponse.json(
      { error: "Audio file is required." },
      { status: 400 },
    );
  }
  const audioBlob = audio as Blob;
  if (audioBlob.size <= 0) {
    return NextResponse.json(
      { error: "Audio file is empty." },
      { status: 400 },
    );
  }
  if (audioBlob.size > MAX_UPLOAD_BYTES) {
    return NextResponse.json(
      { error: "Audio file is too large (max 10 MB)." },
      { status: 413 },
    );
  }

  const upstreamForm = new FormData();
  const baseMimeType =
    (audioBlob.type || "audio/webm").split(";")[0].trim().toLowerCase() ||
    "audio/webm";
  const filename = `audio.${extensionForMimeType(baseMimeType)}`;
  const cleanBlob = new Blob([await audioBlob.arrayBuffer()], {
    type: baseMimeType,
  });
  upstreamForm.append("file", cleanBlob, filename);
  upstreamForm.append(
    "model",
    process.env.GROQ_STT_MODEL?.trim() || DEFAULT_STT_MODEL,
  );
  upstreamForm.append("temperature", "0");
  upstreamForm.append("prompt", STT_PROMPT);
  const lang = mapLanguage(form.get("lang"));
  upstreamForm.append("language", lang);

  let upstream: Response;
  try {
    upstream = await fetch(GROQ_TRANSCRIPTION_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
      },
      body: upstreamForm,
    });
  } catch {
    return NextResponse.json(
      { error: "Transcription service is unavailable." },
      { status: 502 },
    );
  }

  if (!upstream.ok) {
    let errorText = "";
    try {
      errorText = await upstream.text();
    } catch {
      // Ignore unreadable upstream body.
    }
    console.error("[api/stt] groq error", upstream.status, errorText, {
      size: audioBlob.size,
      rawType: audioBlob.type,
      baseMimeType,
      filename,
    });
    const status = mapUpstreamStatus(upstream.status);
    const concise = conciseGroqError(errorText);
    const message =
      concise === "Transcription failed." && status === 429
        ? "Too many transcription requests. Please retry shortly."
        : concise;
    return NextResponse.json({ error: message }, { status });
  }

  let data: unknown;
  try {
    data = await upstream.json();
  } catch {
    return NextResponse.json(
      { error: "Invalid transcription response." },
      { status: 502 },
    );
  }

  const text =
    typeof (data as { text?: unknown })?.text === "string"
      ? (data as { text: string }).text.trim()
      : "";
  if (!text || SILENCE_HALLUCINATIONS.has(text.toLowerCase())) {
    return NextResponse.json(
      { text: "" },
      { status: 422 },
    );
  }

  console.info("[api/stt] transcription", {
    size: audioBlob.size,
    baseMimeType,
    lang,
    text,
  });

  return NextResponse.json({ text });
}
