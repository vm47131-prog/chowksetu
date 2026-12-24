import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("next/server", () => ({
  NextResponse: {
    json: (_data: unknown, _init?: { status?: number }) => ({
      status: _init?.status ?? 200,
      json: async () => _data,
      headers: new Headers(),
    }),
  },
}));

import { POST as postStt } from "@/app/api/stt/route";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

function makeAudioRequest(lang = "hi-IN"): Request {
  const form = new FormData();
  form.append(
    "audio",
    new Blob([new Uint8Array([1, 2, 3, 4])], { type: "audio/webm" }),
    "speech.webm",
  );
  if (lang) form.append("lang", lang);
  return new Request("http://localhost/api/stt", {
    method: "POST",
    body: form,
  });
}

describe("POST /api/stt", () => {
  it("returns 503 when GROQ_API_KEY is missing", async () => {
    vi.stubEnv("GROQ_API_KEY", "");

    const res = await postStt(makeAudioRequest());

    expect(res.status).toBe(503);
    const data = await res.json();
    expect(data.error).toContain("GROQ_API_KEY");
  });

  it("rejects missing or empty audio with 400", async () => {
    vi.stubEnv("GROQ_API_KEY", "test-key");

    const missingForm = new FormData();
    missingForm.append("lang", "hi-IN");
    const missingRes = await postStt(
      new Request("http://localhost/api/stt", {
        method: "POST",
        body: missingForm,
      }),
    );
    expect(missingRes.status).toBe(400);

    const emptyForm = new FormData();
    emptyForm.append("audio", new Blob([]), "empty.webm");
    const emptyRes = await postStt(
      new Request("http://localhost/api/stt", {
        method: "POST",
        body: emptyForm,
      }),
    );
    expect(emptyRes.status).toBe(400);
  });

  it("transcribes audio through Groq Whisper and returns text", async () => {
    vi.stubEnv("GROQ_API_KEY", "groq-test-key");
    vi.stubEnv("GROQ_STT_MODEL", "");
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ text: "mera naam ramesh hai" }),
    });
    vi.stubGlobal("fetch", mockFetch);

    const res = await postStt(makeAudioRequest("hi-IN"));

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ text: "mera naam ramesh hai" });

    expect(mockFetch).toHaveBeenCalledTimes(1);
    const [url, init] = mockFetch.mock.calls[0];
    expect(url).toBe("https://api.groq.com/openai/v1/audio/transcriptions");
    expect(init.method).toBe("POST");
    expect(init.headers.Authorization).toBe("Bearer groq-test-key");
    const upstreamForm = init.body as FormData;
    expect(upstreamForm.get("model")).toBe("whisper-large-v3-turbo");
    expect(upstreamForm.get("language")).toBe("hi");
    expect(upstreamForm.get("file")).toBeTruthy();
  });

  it("maps Bhojpuri and English language tags correctly", async () => {
    vi.stubEnv("GROQ_API_KEY", "groq-test-key");
    vi.stubEnv("GROQ_STT_MODEL", "whisper-large-v3");
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ text: "hello" }),
    });
    vi.stubGlobal("fetch", mockFetch);

    await postStt(makeAudioRequest("bho"));
    expect((mockFetch.mock.calls[0][1].body as FormData).get("language")).toBe("hi");
    expect((mockFetch.mock.calls[0][1].body as FormData).get("model")).toBe(
      "whisper-large-v3",
    );

    await postStt(makeAudioRequest("en-IN"));
    expect((mockFetch.mock.calls[1][1].body as FormData).get("language")).toBe("en");
  });

  it("maps upstream failures to clean JSON errors", async () => {
    vi.stubEnv("GROQ_API_KEY", "groq-test-key");
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: false,
        status: 429,
        json: async () => ({ error: "rate limit" }),
      }),
    );

    const res = await postStt(makeAudioRequest("en-IN"));

    expect(res.status).toBe(429);
    const data = await res.json();
    expect(typeof data.error).toBe("string");
  });
});
