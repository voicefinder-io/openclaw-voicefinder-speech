import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_VOICE_ID,
  VoicefinderApiError,
  buildVoicefinderSpeechProvider,
} from "../src/speech-provider.js";
import entry from "../src/index.js";
import catalog from "../src/capability-catalog.js";
import { buildWav } from "./helpers.js";

const fetchMock = vi.hoisted(() => vi.fn());
vi.mock("openclaw/plugin-sdk/ssrf-runtime", async (importOriginal) => ({
  ...(await importOriginal<typeof import("openclaw/plugin-sdk/ssrf-runtime")>()),
  fetchWithSsrFGuard: fetchMock,
}));

type Call = { url: string; init?: RequestInit; policy?: unknown; capture?: unknown };
function respond(handler: (call: Call) => Response) {
  const release = vi.fn(async () => {});
  fetchMock.mockImplementation(async (call: Call) => ({
    response: handler(call),
    finalUrl: call.url,
    release,
  }));
  return release;
}

const provider = buildVoicefinderSpeechProvider();
const KEY = "vf_test_secret_key_123";
const base = { cfg: {}, timeoutMs: 5_000 } as const;
const mp3 = () =>
  new Response(new Uint8Array([0x49, 0x44, 0x33, 1, 2, 3]), {
    headers: { "content-type": "audio/mpeg" },
  });

afterEach(() => {
  fetchMock.mockReset();
  vi.unstubAllEnvs();
});

describe("registration", () => {
  it("registers one speech provider with the manifest ids", () => {
    const registerSpeechProvider = vi.fn();
    (entry as unknown as { register: (api: unknown) => void }).register({ registerSpeechProvider });
    expect(registerSpeechProvider).toHaveBeenCalledOnce();
    expect(registerSpeechProvider.mock.calls[0]?.[0]).toMatchObject({ id: "voicefinder" });
    expect(catalog.speechProviders.map((p) => p.id)).toEqual(["voicefinder"]);
  });
});

describe("synthesize", () => {
  it("posts the text to the stream endpoint and returns MP3", async () => {
    const release = respond(({ url, init, policy, capture }) => {
      const parsed = new URL(url);
      expect(parsed.origin + parsed.pathname).toBe(
        `https://api.voicefinder.io/v1/text-to-speech/${DEFAULT_VOICE_ID}/stream`,
      );
      expect(parsed.searchParams.get("output_format")).toBe("mp3_44100_128");
      expect(new Headers(init?.headers).get("xi-api-key")).toBe(KEY);
      expect(JSON.parse(String(init?.body))).toEqual({
        text: "[cheerful] Hello there.",
        model_id: "voyager-1",
        language: "en",
        voice_settings: { speed: 1.1 },
        style_id: "warm",
        emotion_intensity: 3,
        instruct: "warm, unhurried",
      });
      expect(policy).toEqual({ allowedHostnames: ["api.voicefinder.io"] });
      expect(capture).toEqual({ sensitiveRequestHeaderNames: ["xi-api-key"] });
      return mp3();
    });
    const result = await provider.synthesize({
      ...base,
      text: "[cheerful] Hello there.",
      target: "audio-file",
      providerConfig: {
        apiKey: KEY,
        language: "en",
        speed: 1.1,
        styleId: "warm",
        emotionIntensity: 3,
        instruct: "warm, unhurried",
      },
    });
    expect(result).toMatchObject({ outputFormat: "mp3", fileExtension: ".mp3", voiceCompatible: false });
    expect(result.audioBuffer.subarray(0, 3).toString("latin1")).toBe("ID3");
    expect(release).toHaveBeenCalledOnce();
  });

  it("lets directive overrides win over config and reads the key from the environment", async () => {
    vi.stubEnv("VOICEFINDER_API_KEY", KEY);
    respond(({ url, init }) => {
      expect(url).toContain("/text-to-speech/voice-b/stream");
      expect(new Headers(init?.headers).get("xi-api-key")).toBe(KEY);
      expect(JSON.parse(String(init?.body))).toMatchObject({ voice_settings: { speed: 0.9 } });
      return mp3();
    });
    await provider.synthesize({
      ...base,
      text: "Hi",
      target: "voice-note",
      providerConfig: { voiceId: "voice-a", speed: 1.2 },
      providerOverrides: { voiceId: "voice-b", speed: 0.9 },
    });
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it("drops out-of-range settings instead of sending them", async () => {
    respond(({ init }) => {
      expect(JSON.parse(String(init?.body))).toEqual({ text: "Hi", model_id: "voyager-1" });
      return mp3();
    });
    await provider.synthesize({
      ...base,
      text: "Hi",
      target: "audio-file",
      providerConfig: { apiKey: KEY, speed: 3, emotionIntensity: 9 },
    });
  });

  it("refuses to call the API without a key", async () => {
    vi.stubEnv("VOICEFINDER_API_KEY", "");
    await expect(
      provider.synthesize({ ...base, text: "Hi", target: "audio-file", providerConfig: {} }),
    ).rejects.toThrow(/API key missing/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("reports API errors with status and code, never the key", async () => {
    respond(
      () =>
        new Response(
          JSON.stringify({
            error: { status: 401, message: `invalid key ${KEY}` },
            detail: { code: "invalid_api_key", request_id: "req-1" },
          }),
          { status: 401, headers: { "content-type": "application/json" } },
        ),
    );
    const error = await provider
      .synthesize({ ...base, text: "Hi", target: "audio-file", providerConfig: { apiKey: KEY } })
      .catch((cause: unknown) => cause);
    expect(error).toBeInstanceOf(VoicefinderApiError);
    expect(error).toMatchObject({ status: 401, statusCode: 401, code: "invalid_api_key", requestId: "req-1" });
    expect(String((error as Error).message)).not.toContain(KEY);
    expect(String((error as Error).message)).toContain("invalid_api_key");
  });

  it("rejects a non-audio success response", async () => {
    respond(() => new Response("{}", { headers: { "content-type": "application/json" } }));
    await expect(
      provider.synthesize({ ...base, text: "Hi", target: "audio-file", providerConfig: { apiKey: KEY } }),
    ).rejects.toThrow(/expected audio/);
  });
});

describe("telephony", () => {
  it("asks for 8 kHz WAV and returns the samples without the C2PA chunk", async () => {
    const samples = Buffer.from([1, 0, 2, 0, 3, 0]);
    respond(({ url }) => {
      expect(new URL(url).searchParams.get("output_format")).toBe("wav_8000");
      return new Response(
        new Uint8Array(buildWav({ samples, trailing: [{ id: "C2PA", body: Buffer.from("manifest") }] })),
        { headers: { "content-type": "audio/wav" } },
      );
    });
    const result = await provider.synthesizeTelephony?.({
      ...base,
      text: "Your table is ready.",
      providerConfig: { apiKey: KEY },
    });
    expect(result).toMatchObject({ outputFormat: "pcm", sampleRate: 8000 });
    expect([...(result?.audioBuffer ?? [])]).toEqual([...samples]);
  });
});

describe("streamSynthesize", () => {
  it("streams the MP3 body", async () => {
    respond(() => mp3());
    const result = await provider.streamSynthesize?.({
      ...base,
      text: "Hi",
      target: "audio-file",
      providerConfig: { apiKey: KEY },
    });
    const bytes = Buffer.from(await new Response(result?.audioStream).arrayBuffer());
    expect(bytes.subarray(0, 3).toString("latin1")).toBe("ID3");
    expect(result).toMatchObject({ outputFormat: "mp3", fileExtension: ".mp3" });
  });
});

describe("listVoices", () => {
  it("follows next_page_token and maps voices", async () => {
    const pages = [
      {
        voices: [
          {
            voice_id: "v1",
            name: "Abel",
            language: "Spanish (Spain)",
            languages: ["es"],
            gender: "male",
            category: "premade",
            labels: { accent: "standard peninsular", use_case: "radio_ad", descriptive: "mid-range" },
          },
        ],
        has_more: true,
        next_page_token: "t2",
      },
      { voices: [{ voice_id: "v2", name: "Abigail", languages: ["en"] }, { name: "no id" }], has_more: false },
    ];
    respond(({ url, init }) => {
      const parsed = new URL(url);
      expect(parsed.pathname).toBe("/v1/voices");
      expect(new Headers(init?.headers).get("xi-api-key")).toBe(KEY);
      const page = parsed.searchParams.get("next_page_token") === "t2" ? pages[1] : pages[0];
      return Response.json(page);
    });
    const voices = await provider.listVoices?.({ providerConfig: { apiKey: KEY } });
    expect(voices).toEqual([
      {
        id: "v1",
        name: "Abel",
        description: "Spanish (Spain), standard peninsular",
        category: "premade",
        locale: "es",
        gender: "male",
        personalities: ["radio ad", "mid-range"],
      },
      {
        id: "v2",
        name: "Abigail",
        description: undefined,
        category: undefined,
        locale: "en",
        gender: undefined,
        personalities: undefined,
      },
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

describe("directives and config", () => {
  const policy = {
    enabled: true,
    allowText: true,
    allowProvider: true,
    allowVoice: true,
    allowModelId: true,
    allowVoiceSettings: true,
    allowNormalization: true,
    allowSeed: true,
  };

  it("parses voice and settings directives within the policy", () => {
    const parse = provider.parseDirectiveToken!;
    expect(parse({ key: "voice", value: "abc", policy })).toEqual({
      handled: true,
      overrides: { voiceId: "abc" },
    });
    expect(parse({ key: "speed", value: "1.15", policy })).toEqual({
      handled: true,
      overrides: { speed: 1.15 },
    });
    expect(parse({ key: "speed", value: "4", policy }).warnings?.[0]).toMatch(/invalid Voicefinder speed/);
    expect(parse({ key: "voice", value: "abc", policy: { ...policy, allowVoice: false } })).toEqual({
      handled: true,
    });
    expect(parse({ key: "unknown", value: "x", policy })).toEqual({ handled: false });
  });

  it("is configured from config or the environment", () => {
    vi.stubEnv("VOICEFINDER_API_KEY", "");
    expect(provider.isConfigured({ providerConfig: {}, timeoutMs: 1 })).toBe(false);
    expect(provider.isConfigured({ providerConfig: { apiKey: KEY }, timeoutMs: 1 })).toBe(true);
    vi.stubEnv("VOICEFINDER_API_KEY", KEY);
    expect(provider.isConfigured({ providerConfig: {}, timeoutMs: 1 })).toBe(true);
  });

  it("resolves Talk config over the base TTS config", () => {
    const resolved = provider.resolveTalkConfig?.({
      cfg: {},
      timeoutMs: 1,
      baseTtsConfig: { providers: { voicefinder: { apiKey: KEY, voiceId: "base", speed: 1.1 } } },
      talkProviderConfig: { voiceId: "talk", modelId: "voyager-1" },
    });
    expect(resolved).toMatchObject({
      apiKey: KEY,
      baseUrl: "https://api.voicefinder.io/v1",
      voiceId: "talk",
      model: "voyager-1",
      speed: 1.1,
    });
  });
});
