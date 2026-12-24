import { NextResponse } from "next/server";

const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
const GROQ_TRANSCRIPTION_URL =
  "https://api.groq.com/openai/v1/audio/transcriptions";
const DEFAULT_STT_MODEL = "whisper-large-v3-turbo";

function mapLanguage(lang: unknown): "hi" | "en" | undefined {
  if (typeof lang !== "string") return undefined;
  const normalized = lang.trim().toLowerCase();
  if (
    normalized === "hi" ||
    normalized === "hi-in" ||
    normalized === "bho" ||
    normalized.startsWith("hi-")
  ) {
    return "hi";
  }
  if (
    normalized === "en" ||
    normalized === "en-in" ||
    normalized.startsWith("en-")
  ) {
    return "en";
  }
  return undefined;
}

function mapUpstreamStatus(status: number): number {
  if (status === 429) return 429;
  if (status >= 400 && status < 500) return 400;
  return 502;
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
  const filename =
    typeof File !== "undefined" &&
    audio instanceof File &&
    audio.name
      ? audio.name
      : "audio.webm";
  upstreamForm.append("file", audioBlob, filename);
  upstreamForm.append(
    "model",
    process.env.GROQ_STT_MODEL?.trim() || DEFAULT_STT_MODEL,
  );
  const mappedLanguage = mapLanguage(form.get("lang"));
  if (mappedLanguage) {
    upstreamForm.append("language", mappedLanguage);
  }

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
    const status = mapUpstreamStatus(upstream.status);
    return NextResponse.json(
      {
        error:
          status === 429
            ? "Too many transcription requests. Please retry shortly."
            : "Transcription failed.",
      },
      { status },
    );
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
  if (!text) {
    return NextResponse.json(
      { error: "No speech detected in audio." },
      { status: 422 },
    );
  }

  return NextResponse.json({ text });
}
