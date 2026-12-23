# Voicefinder speech plugin for OpenClaw

[Voicefinder](https://voicefinder.io) text-to-speech for [OpenClaw](https://github.com/openclaw/openclaw).
Give your agent a voice people actually want to listen to. The plugin adds a `voicefinder`
speech provider powered by Voyager 1: 800+ expressive voices in 68 languages and accents, from
warm narrators to energetic ad reads.

- **Direct it like an actor.** Emotion tags such as `[cheerful]` or `[whispers]` inside the text,
  plus an `instruct` note in plain words ("as if sharing a secret"), change how each line is performed.
- **Per-reply control.** Switch voice, language, speed, style and emotion intensity reply by reply.
- **Everywhere your agent talks.** MP3 for replies and voice notes, 8 kHz PCM for phone calls.

This plugin is built and maintained by Voicefinder, the company behind the API.

## Install

```bash
openclaw plugins install @voicefinder/openclaw-voicefinder-speech
```

The plugin id is `voicefinder-speech`. The speech provider and TTS config id are `voicefinder`.

## Configure

Create an API key at <https://voicefinder.io/en/developers> and export it:

```bash
export VOICEFINDER_API_KEY="vf_..."
```

Then select the provider:

```json5
{
  tts: {
    auto: "tagged",
    provider: "voicefinder",
    providers: {
      voicefinder: {
        apiKey: "${VOICEFINDER_API_KEY}",
        // Optional. Defaults to Abigail, English (United States).
        voiceId: "ece473e1-5f02-44b3-9042-3f25d79f6679",
        language: "en",
        speed: 1.05,
      },
    },
  },
}
```

| Setting            | What it does                                                                   |
| ------------------ | ------------------------------------------------------------------------------ |
| `apiKey`           | Voicefinder API key. Falls back to `VOICEFINDER_API_KEY`.                      |
| `voiceId`          | Voice id from `GET /v1/voices` (alias: `speakerVoiceId`).                      |
| `model`            | `voyager-1` (the default and only model this plugin uses).                     |
| `language`         | Language of the text: `en`, `es`, `pt-BR`… The accent comes from the voice.    |
| `speed`            | 0.85 to 1.25 (1.0 by default). Values outside the range are not sent.          |
| `styleId`          | One of the voice's recorded styles (`styles` in `GET /v1/voices`).             |
| `emotionIntensity` | How strongly emotion tags come through, 1 (natural) to 6.                      |
| `instruct`         | A read-style hint in plain words, up to 100 characters.                        |
| `baseUrl`          | API base URL. Defaults to `https://api.voicefinder.io/v1`.                     |

Talk mode reads the same keys from `talk.providers.voicefinder` (`modelId` is accepted for `model`).

### Per-reply directives

When `tts.modelOverrides` allows it, a reply can change the voice or settings for one message:
`voice` (`voice_id`), `model`, `speed`, `language`, `style`, `emotion_intensity` and `instruct`.

### Voices

`openclaw infer tts voices --provider voicefinder` pages through `GET /v1/voices`, which is
free. Each entry has the voice id, name, language and accent, gender
and use-case labels. You can also browse voices at <https://voicefinder.io>.

### Emotion tags

Put tags at the start of a sentence in the text you send; they are not read aloud:

```text
[cheerful] Great news, your order shipped today. [whispers] Don't tell anyone.
```

Free direction in square brackets also works, for example `[warm, unhurried customer service]`.

## What the provider does

| OpenClaw target | Request                                  | Result                                   |
| --------------- | ---------------------------------------- | ---------------------------------------- |
| Audio file      | `output_format=mp3_44100_128`            | MP3                                      |
| Voice note      | same MP3                                 | MP3 (`voiceCompatible: false`, see below) |
| Telephony       | `output_format=wav_8000`                 | 16-bit mono PCM at 8 kHz                 |

- Every request is `POST /v1/text-to-speech/{voice_id}/stream` with the `xi-api-key` header.
- **Latency is per request.** The API generates and marks the whole text before it sends the
  first byte, because the C2PA credentials are signed over the complete file. Expect audio once
  the full clip is ready, not word by word. The streaming path forwards the bytes as they arrive
  but does not start earlier.
- **Voice notes.** The API only serves formats that can carry C2PA credentials (MP3 and WAV), not
  Opus. Channels that transcode voice notes convert the MP3; others receive it as an audio file.
- **Telephony.** The API downsamples to 8 kHz with an anti-alias filter before it watermarks the
  audio. The plugin walks the WAV chunks and returns only the samples of the `data` chunk, so the
  `C2PA` chunk is never played as noise. Raw PCM cannot hold the C2PA manifest; the AudioSeal
  watermark stays in the samples.
- Requests go through OpenClaw's SSRF-guarded fetch, limited to the configured API host. Error
  messages carry the HTTP status, the API's error code and request id, never the key.

## Disclosure

- Sends your API key and the text to synthesize to `api.voicefinder.io` (or the `baseUrl` you
  set). Synthesis is billed to your Voicefinder account; listing voices is free.
- No telemetry. Nothing is written outside OpenClaw's own audio handling.

## Development

```bash
npm install
npm run typecheck
npm test
npm run build
VOICEFINDER_API_KEY=vf_... npm run test:live   # real API call, spends a few credits
```

Unit tests run against small stand-ins for the `openclaw/plugin-sdk/*` modules (see
`vitest.config.ts`), so they need no Gateway and no network.

Tested with OpenClaw 2026.12.15.

## Links

- API docs: <https://voicefinder.io/en/developers/docs>
- OpenAPI: <https://voicefinder.io/openapi.json>
- Support: support@voicefinder.io

## License

MIT. The Voicefinder service is subject to its [terms](https://voicefinder.io/legal/terms).
