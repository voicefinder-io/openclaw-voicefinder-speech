import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildVoicefinderSpeechProvider } from "../src/speech-provider.js";

// Real API call (spends a few credits). Runs only with VOICEFINDER_LIVE=1 and a key:
//   VOICEFINDER_API_KEY=vf_... npm run test:live
const live = process.env.VOICEFINDER_LIVE === "1" && Boolean(process.env.VOICEFINDER_API_KEY);
const outDir = process.env.VOICEFINDER_LIVE_OUT ?? "live-output";

describe.runIf(live)("live Voicefinder API", () => {
  const provider = buildVoicefinderSpeechProvider();

  it("synthesizes an MP3 and 8 kHz telephony PCM", async () => {
    const text =
      "[cheerful] Hi! This is Voicefinder speaking through OpenClaw. Every file is watermarked.";
    const mp3 = await provider.synthesize({
      text,
      cfg: {},
      target: "audio-file",
      providerConfig: { language: "en" },
      timeoutMs: 120_000,
    });
    expect(mp3.audioBuffer.length).toBeGreaterThan(1000);
    const telephony = await provider.synthesizeTelephony!({
      text: "Your table is ready.",
      cfg: {},
      providerConfig: { language: "en" },
      timeoutMs: 120_000,
    });
    expect(telephony.sampleRate).toBe(8000);
    expect(telephony.audioBuffer.length % 2).toBe(0);
    await mkdir(outDir, { recursive: true });
    await writeFile(join(outDir, "openclaw-voicefinder.mp3"), mp3.audioBuffer);
    await writeFile(join(outDir, "openclaw-voicefinder-telephony-8k.pcm"), telephony.audioBuffer);
  }, 180_000);

  it("lists voices", async () => {
    const voices = await provider.listVoices!({ providerConfig: {} });
    expect(voices.length).toBeGreaterThan(100);
  }, 120_000);
});
