import type { SpeechProviderPlugin } from "openclaw/plugin-sdk/plugin-entry";
import { normalizeResolvedSecretInputString } from "openclaw/plugin-sdk/secret-input";
import { extractPcm16FromWav } from "./wav.js";
import { PLUGIN_VERSION } from "./version.js";

type SynthesisRequest = Parameters<SpeechProviderPlugin["synthesize"]>[0];
type SynthesisTarget = SynthesisRequest["target"];
type DirectiveParser = NonNullable<SpeechProviderPlugin["parseDirectiveToken"]>;
type DirectiveContext = Parameters<DirectiveParser>[0];
type DirectiveResult = ReturnType<DirectiveParser>;
type ListVoicesRequest = Parameters<NonNullable<SpeechProviderPlugin["listVoices"]>>[0];
type VoiceOption = Awaited<ReturnType<NonNullable<SpeechProviderPlugin["listVoices"]>>>[number];
type Policy = DirectiveContext["policy"];
type PolicyKey = Extract<keyof Policy, string>;

export const PROVIDER_ID = "voicefinder";
export const VOICEFINDER_BASE_URL = "https://api.voicefinder.io/v1";
export const DEFAULT_MODEL = "voyager-1";
/** Abigail, English (United States). List others with `openclaw infer tts voices --provider voicefinder`. */
export const DEFAULT_VOICE_ID = "ece473e1-5f02-44b3-9042-3f25d79f6679";
export const ENV_VARS = ["VOICEFINDER_API_KEY"] as const;

const MODELS = [DEFAULT_MODEL] as const;
// The API renders and marks the whole text before it sends the first byte.
const DEFAULT_TIMEOUT_MS = 120_000;
const MAX_AUDIO_BYTES = 64 * 1024 * 1024;
const MAX_ERROR_BYTES = 16 * 1024;
const VOICES_MAX_BYTES = 4 * 1024 * 1024;
const VOICES_PAGE_SIZE = 100;
const VOICES_MAX_PAGES = 20;
const SPEED_RANGE = { min: 0.85, max: 1.25 };
const EMOTION_INTENSITY_RANGE = { min: 1, max: 6 };
const INSTRUCT_MAX_CHARS = 100;
const USER_AGENT = `openclaw-voicefinder-speech/${PLUGIN_VERSION}`;

type OutputSpec = {
  outputFormat: string;
  fileExtension: string;
  /** Value for the API's `output_format` query parameter. */
  apiFormat: string;
};

// Every Voicefinder file carries C2PA Content Credentials, so the API only serves containers
// that can hold them (MP3 and WAV); raw PCM, μ-law and Opus are refused with a 422.
const MP3: OutputSpec = { outputFormat: "mp3", fileExtension: ".mp3", apiFormat: "mp3_44100_128" };
const TELEPHONY_SAMPLE_RATE = 8_000;

export type VoicefinderConfig = {
  apiKey?: string;
  baseUrl: string;
  model: string;
  voiceId?: string;
  language?: string;
  speed?: number;
  styleId?: string;
  emotionIntensity?: number;
  instruct?: string;
};

type Overrides = Partial<Omit<VoicefinderConfig, "apiKey" | "baseUrl">>;

export type VoicefinderRequest = {
  apiKey: string;
  baseUrl: string;
  voiceId: string;
  apiFormat: string;
  body: Record<string, unknown>;
  timeoutMs: number;
};

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function trimmed(value: unknown): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }
  const text = value.trim();
  return text ? text : undefined;
}

function numberInRange(value: unknown, range: { min: number; max: number }): number | undefined {
  const number =
    typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : NaN;
  return Number.isFinite(number) && number >= range.min && number <= range.max ? number : undefined;
}

function normalizeBaseUrl(value: unknown): string {
  return trimmed(value)?.replace(/\/+$/u, "") ?? VOICEFINDER_BASE_URL;
}

function normalizeModel(value: unknown): string {
  return trimmed(value) ?? DEFAULT_MODEL;
}

function normalizeInstruct(value: unknown): string | undefined {
  const text = trimmed(value);
  return text ? text.slice(0, INSTRUCT_MAX_CHARS) : undefined;
}

function voiceIdFrom(raw: Record<string, unknown> | undefined): string | undefined {
  return trimmed(raw?.voiceId ?? raw?.speakerVoiceId ?? raw?.voice ?? raw?.voice_id);
}

function readOverrides(raw: Record<string, unknown> | undefined): Overrides {
  const overrides: Overrides = {
    model: trimmed(raw?.model ?? raw?.modelId) ? normalizeModel(raw?.model ?? raw?.modelId) : undefined,
    voiceId: voiceIdFrom(raw),
    language: trimmed(raw?.language ?? raw?.languageCode),
    speed: numberInRange(raw?.speed, SPEED_RANGE),
    styleId: trimmed(raw?.styleId ?? raw?.style_id),
    emotionIntensity: numberInRange(
      raw?.emotionIntensity ?? raw?.emotion_intensity,
      EMOTION_INTENSITY_RANGE,
    ),
    instruct: normalizeInstruct(raw?.instruct),
  };
  return Object.fromEntries(
    Object.entries(overrides).filter(([, value]) => value !== undefined),
  ) as Overrides;
}

export function normalizeProviderConfig(rawConfig: Record<string, unknown>): VoicefinderConfig {
  const raw = asRecord(asRecord(rawConfig.providers)?.[PROVIDER_ID]);
  return {
    apiKey: normalizeResolvedSecretInputString({
      value: raw?.apiKey,
      path: `tts.providers.${PROVIDER_ID}.apiKey`,
    }),
    baseUrl: normalizeBaseUrl(raw?.baseUrl),
    model: DEFAULT_MODEL,
    ...readOverrides(raw),
  };
}

function readProviderConfig(config: Record<string, unknown>): VoicefinderConfig {
  return normalizeProviderConfig({
    providers: { [PROVIDER_ID]: { ...config, apiKey: trimmed(config.apiKey) } },
  });
}

function resolveApiKey(configValue?: string): string | undefined {
  return trimmed(configValue) ?? ENV_VARS.map((name) => trimmed(process.env[name])).find(Boolean);
}

const DIRECTIVES: Record<string, { policy: PolicyKey; parse: (value: string) => Overrides }> = {};
function directive(keys: string[], policy: PolicyKey, parse: (value: string) => Overrides) {
  for (const key of keys) {
    DIRECTIVES[key] = { policy, parse };
  }
}
function requireValue<T>(value: T | undefined, message: string): T {
  if (value === undefined) {
    throw new Error(message);
  }
  return value;
}
directive(["voice", "voiceid", "voice_id", "voicefinder_voice"], "allowVoice", (value) => ({
  voiceId: requireValue(trimmed(value), "empty Voicefinder voice id"),
}));
directive(["model", "modelid", "model_id", "voicefinder_model"], "allowModelId", (value) => ({
  model: normalizeModel(value),
}));
directive(["speed", "voicefinder_speed"], "allowVoiceSettings", (value) => ({
  speed: requireValue(
    numberInRange(value, SPEED_RANGE),
    `invalid Voicefinder speed "${value}" (use ${SPEED_RANGE.min} to ${SPEED_RANGE.max})`,
  ),
}));
directive(["language", "lang", "voicefinder_language"], "allowVoiceSettings", (value) => ({
  language: requireValue(trimmed(value), "empty Voicefinder language"),
}));
directive(["style", "style_id", "styleid", "voicefinder_style"], "allowVoiceSettings", (value) => ({
  styleId: requireValue(trimmed(value), "empty Voicefinder style id"),
}));
directive(
  ["emotion_intensity", "emotionintensity", "intensity", "voicefinder_intensity"],
  "allowVoiceSettings",
  (value) => ({
    emotionIntensity: requireValue(
      numberInRange(value, EMOTION_INTENSITY_RANGE),
      `invalid Voicefinder emotion_intensity "${value}" (use 1 to 6)`,
    ),
  }),
);
directive(["instruct", "voicefinder_instruct"], "allowVoiceSettings", (value) => ({
  instruct: requireValue(normalizeInstruct(value), "empty Voicefinder instruct"),
}));

export const parseDirectiveToken: DirectiveParser = (ctx): DirectiveResult => {
  const rule = DIRECTIVES[ctx.key.trim().toLowerCase()];
  if (!rule) {
    return { handled: false };
  }
  if (!ctx.policy[rule.policy]) {
    return { handled: true };
  }
  try {
    return { handled: true, overrides: rule.parse(ctx.value) };
  } catch (error) {
    return { handled: true, warnings: [error instanceof Error ? error.message : String(error)] };
  }
};

export function buildRequestBody(text: string, settings: Overrides): Record<string, unknown> {
  return {
    text,
    model_id: settings.model ?? DEFAULT_MODEL,
    ...(settings.language ? { language: settings.language } : {}),
    ...(settings.speed === undefined ? {} : { voice_settings: { speed: settings.speed } }),
    ...(settings.styleId ? { style_id: settings.styleId } : {}),
    ...(settings.emotionIntensity === undefined
      ? {}
      : { emotion_intensity: settings.emotionIntensity }),
    ...(settings.instruct ? { instruct: settings.instruct } : {}),
  };
}

function outputFor(target: SynthesisTarget): OutputSpec {
  // Voice notes get MP3 too: channels that need Opus transcode it (voiceCompatible: false).
  return target === "telephony"
    ? { outputFormat: "pcm", fileExtension: ".pcm", apiFormat: `wav_${TELEPHONY_SAMPLE_RATE}` }
    : MP3;
}

function resolveRequest(req: SynthesisRequest, apiFormat: string): VoicefinderRequest {
  const config = readProviderConfig(req.providerConfig);
  const settings: Overrides = { ...config, ...readOverrides(req.providerOverrides) };
  const apiKey = resolveApiKey(config.apiKey);
  if (!apiKey) {
    throw new Error(
      "Voicefinder API key missing: set VOICEFINDER_API_KEY or tts.providers.voicefinder.apiKey " +
        "(create one at https://voicefinder.io/en/developers).",
    );
  }
  if (!req.text.trim()) {
    throw new Error("Voicefinder TTS: the text is empty.");
  }
  return {
    apiKey,
    baseUrl: config.baseUrl,
    voiceId: settings.voiceId ?? DEFAULT_VOICE_ID,
    apiFormat,
    body: buildRequestBody(req.text, settings),
    timeoutMs: req.timeoutMs || DEFAULT_TIMEOUT_MS,
  };
}

/** Error carrying the HTTP status, the API's error code and its request id; never the key. */
export class VoicefinderApiError extends Error {
  readonly status: number;
  readonly statusCode: number;
  readonly code?: string;
  readonly requestId?: string;
  constructor(params: { status: number; message: string; code?: string; requestId?: string }) {
    super(params.message);
    this.name = "VoicefinderApiError";
    this.status = params.status;
    this.statusCode = params.status;
    this.code = params.code;
    this.requestId = params.requestId;
  }
}

async function readCapped(response: Response, maxBytes: number): Promise<Buffer> {
  if (!response.body) {
    return Buffer.alloc(0);
  }
  const reader = response.body.getReader();
  const chunks: Buffer[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      size += value.byteLength;
      if (size > maxBytes) {
        throw new Error(`Voicefinder response exceeds ${maxBytes} bytes`);
      }
      chunks.push(Buffer.from(value));
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks);
}

function redact(text: string, apiKey: string): string {
  return apiKey ? text.split(apiKey).join("[REDACTED]") : text;
}

async function assertOk(response: Response, context: string, apiKey: string): Promise<void> {
  if (response.ok) {
    return;
  }
  let detail = "";
  let code: string | undefined;
  let requestId = response.headers.get("request-id") ?? response.headers.get("x-request-id") ?? undefined;
  try {
    const text = (await readCapped(response, MAX_ERROR_BYTES)).toString("utf8");
    try {
      const data = asRecord(JSON.parse(text));
      const error = asRecord(data?.error);
      const info = asRecord(data?.detail);
      detail = trimmed(error?.message) ?? trimmed(info?.message) ?? trimmed(data?.detail) ?? "";
      code = trimmed(info?.code);
      requestId = trimmed(info?.request_id) ?? requestId;
    } catch {
      detail = text.slice(0, 300);
    }
  } catch {
    // keep the status alone when the body cannot be read
  }
  const parts = [`${context} (HTTP ${response.status}${code ? `, ${code}` : ""})`];
  if (detail) {
    parts.push(detail);
  }
  if (requestId) {
    parts.push(`request id ${requestId}`);
  }
  throw new VoicefinderApiError({
    status: response.status,
    message: redact(parts.join(": "), apiKey),
    code,
    requestId,
  });
}

function assertAudio(response: Response, apiKey: string): void {
  const type = response.headers.get("content-type")?.toLowerCase() ?? "";
  if (type && !type.startsWith("audio/") && !type.startsWith("application/octet-stream")) {
    throw new VoicefinderApiError({
      status: response.status,
      message: redact(`Voicefinder TTS API error: expected audio, got ${type}`, apiKey),
    });
  }
}

async function guardedFetch(params: {
  url: string;
  init: RequestInit;
  baseUrl: string;
  timeoutMs: number;
  auditContext: string;
}) {
  const { fetchWithSsrFGuard, ssrfPolicyFromHttpBaseUrlAllowedHostname } = await import(
    "openclaw/plugin-sdk/ssrf-runtime"
  );
  return await fetchWithSsrFGuard({
    url: params.url,
    init: params.init,
    timeoutMs: params.timeoutMs,
    policy: ssrfPolicyFromHttpBaseUrlAllowedHostname(params.baseUrl),
    auditContext: params.auditContext,
    capture: { sensitiveRequestHeaderNames: ["xi-api-key"] },
  });
}

export async function requestSpeech(params: VoicefinderRequest) {
  const url = new URL(
    `${params.baseUrl}/text-to-speech/${encodeURIComponent(params.voiceId)}/stream`,
  );
  url.searchParams.set("output_format", params.apiFormat);
  return await guardedFetch({
    url: url.toString(),
    init: {
      method: "POST",
      headers: {
        "xi-api-key": params.apiKey,
        "Content-Type": "application/json",
        Accept: "audio/*",
        "User-Agent": USER_AGENT,
      },
      body: JSON.stringify(params.body),
    },
    baseUrl: params.baseUrl,
    timeoutMs: params.timeoutMs,
    auditContext: "voicefinder.tts",
  });
}

async function synthesizeBuffer(params: VoicefinderRequest): Promise<Buffer> {
  const { response, release } = await requestSpeech(params);
  try {
    await assertOk(response, "Voicefinder TTS API error", params.apiKey);
    assertAudio(response, params.apiKey);
    const audio = await readCapped(response, MAX_AUDIO_BYTES);
    if (audio.length === 0) {
      throw new Error("Voicefinder TTS API returned no audio");
    }
    return audio;
  } finally {
    await release();
  }
}

type VoicesPage = { voices?: unknown[]; has_more?: boolean; next_page_token?: string };

export function parseVoice(value: unknown): VoiceOption | undefined {
  const voice = asRecord(value);
  const id = trimmed(voice?.voice_id);
  if (!id) {
    return undefined;
  }
  const labels = asRecord(voice?.labels);
  const languages = Array.isArray(voice?.languages)
    ? voice.languages.flatMap((entry) => trimmed(entry) ?? [])
    : [];
  const description = [trimmed(voice?.language), trimmed(labels?.accent)]
    .filter(Boolean)
    .join(", ");
  const personalities = [trimmed(labels?.use_case), trimmed(labels?.descriptive), trimmed(labels?.age)]
    .filter((entry): entry is string => Boolean(entry))
    .map((entry) => entry.replace(/_/gu, " "));
  return {
    id,
    name: trimmed(voice?.name),
    description: description || undefined,
    category: trimmed(voice?.category),
    locale: languages[0] ?? trimmed(labels?.language),
    gender: trimmed(voice?.gender ?? labels?.gender),
    personalities: personalities.length > 0 ? personalities : undefined,
  };
}

async function listVoices(req: ListVoicesRequest): Promise<VoiceOption[]> {
  const config = readProviderConfig(req.providerConfig ?? {});
  const apiKey = resolveApiKey(trimmed(req.apiKey) ?? config.apiKey);
  if (!apiKey) {
    throw new Error("Voicefinder API key missing: set VOICEFINDER_API_KEY.");
  }
  const baseUrl = normalizeBaseUrl(trimmed(req.baseUrl) ?? config.baseUrl);
  const voices: VoiceOption[] = [];
  const seen = new Set<string>();
  let token: string | undefined;
  for (let page = 0; page < VOICES_MAX_PAGES; page += 1) {
    const url = new URL(`${baseUrl}/voices`);
    url.searchParams.set("page_size", String(VOICES_PAGE_SIZE));
    if (token) {
      url.searchParams.set("next_page_token", token);
    }
    const { response, release } = await guardedFetch({
      url: url.toString(),
      init: { headers: { "xi-api-key": apiKey, Accept: "application/json", "User-Agent": USER_AGENT } },
      baseUrl,
      timeoutMs: req.timeoutMs ?? DEFAULT_TIMEOUT_MS,
      auditContext: "voicefinder.voices",
    });
    let payload: VoicesPage;
    try {
      await assertOk(response, "Voicefinder voices API error", apiKey);
      payload = JSON.parse((await readCapped(response, VOICES_MAX_BYTES)).toString("utf8")) as VoicesPage;
    } finally {
      await release();
    }
    for (const voice of (Array.isArray(payload.voices) ? payload.voices : []).flatMap(
      (item) => parseVoice(item) ?? [],
    )) {
      if (!seen.has(voice.id)) {
        seen.add(voice.id);
        voices.push(voice);
      }
    }
    token = trimmed(payload.next_page_token);
    if (!payload.has_more || !token) {
      break;
    }
  }
  return voices;
}

function talkOverrides(params: Record<string, unknown>): Record<string, unknown> {
  return readOverrides({
    ...params,
    model: params.modelId ?? params.model,
  });
}

export function buildVoicefinderSpeechProvider(): SpeechProviderPlugin {
  const isConfigured: SpeechProviderPlugin["isConfigured"] = ({ providerConfig }) =>
    Boolean(resolveApiKey(readProviderConfig(providerConfig).apiKey));
  return {
    id: PROVIDER_ID,
    label: "Voicefinder",
    autoSelectOrder: 40,
    defaultTimeoutMs: DEFAULT_TIMEOUT_MS,
    defaultModel: DEFAULT_MODEL,
    models: MODELS,
    resolveConfig: ({ rawConfig }) => normalizeProviderConfig(rawConfig),
    parseDirectiveToken,
    resolveTalkConfig: ({ baseTtsConfig, talkProviderConfig }) => {
      const base = normalizeProviderConfig(baseTtsConfig);
      const talk = talkProviderConfig as Record<string, unknown>;
      return {
        ...base,
        ...(talk.apiKey === undefined
          ? {}
          : {
              apiKey: normalizeResolvedSecretInputString({
                value: talk.apiKey,
                path: `talk.providers.${PROVIDER_ID}.apiKey`,
              }),
            }),
        ...(trimmed(talk.baseUrl) ? { baseUrl: normalizeBaseUrl(talk.baseUrl) } : {}),
        ...talkOverrides(talk),
      };
    },
    resolveTalkOverrides: ({ params }) => talkOverrides(params),
    listVoices,
    isConfigured,
    isConfiguredAsync: async (ctx) => isConfigured(ctx),
    synthesize: async (req) => {
      const output = outputFor(req.target);
      if (req.target === "telephony") {
        const { pcm } = extractPcm16FromWav(
          await synthesizeBuffer(resolveRequest(req, output.apiFormat)),
        );
        return {
          audioBuffer: pcm,
          outputFormat: output.outputFormat,
          fileExtension: output.fileExtension,
          voiceCompatible: false,
        };
      }
      return {
        audioBuffer: await synthesizeBuffer(resolveRequest(req, output.apiFormat)),
        outputFormat: output.outputFormat,
        fileExtension: output.fileExtension,
        voiceCompatible: false,
      };
    },
    streamSynthesize: async (req) => {
      const output = req.target === "telephony" ? MP3 : outputFor(req.target);
      const params = resolveRequest(req, output.apiFormat);
      const { createBoundedProviderBinaryStream } = await import(
        "openclaw/plugin-sdk/provider-binary-stream"
      );
      const { response, release } = await requestSpeech(params);
      try {
        await assertOk(response, "Voicefinder TTS API error", params.apiKey);
        assertAudio(response, params.apiKey);
        if (!response.body) {
          throw new Error("Voicefinder TTS API response has no audio stream");
        }
        const bounded = createBoundedProviderBinaryStream(response.body, {
          maxBytes: MAX_AUDIO_BYTES,
          createOverflowError: ({ maxBytes }) =>
            new Error(`Voicefinder TTS API error: audio exceeds ${maxBytes} bytes`),
          createReleaseError: () => new Error("Voicefinder TTS stream released"),
          cleanup: release,
        });
        return {
          audioStream: bounded.stream,
          outputFormat: output.outputFormat,
          fileExtension: output.fileExtension,
          voiceCompatible: false,
          release: bounded.release,
        };
      } catch (error) {
        await release();
        throw error;
      }
    },
    synthesizeTelephony: async (req) => {
      const wav = await synthesizeBuffer(resolveRequest({ ...req, target: "telephony" }, `wav_${TELEPHONY_SAMPLE_RATE}`));
      const { pcm, sampleRate, channels } = extractPcm16FromWav(wav);
      if (sampleRate !== TELEPHONY_SAMPLE_RATE || channels !== 1) {
        throw new Error(
          `Voicefinder returned ${sampleRate} Hz / ${channels} ch audio for telephony; expected 8000 Hz mono`,
        );
      }
      return { audioBuffer: pcm, outputFormat: "pcm", sampleRate };
    },
  };
}
