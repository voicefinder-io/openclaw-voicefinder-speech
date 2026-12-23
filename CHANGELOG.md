# Changelog

## 0.1.1

- Clearer description and README introduction: 68 languages and accents, what you can direct per reply.

## 0.1.0

- First version: `voicefinder` speech provider for OpenClaw with Voyager 1 over HTTP.
- MP3 for audio files and voice notes, 8 kHz PCM for telephony (WAV parsed chunk by chunk so the
  C2PA chunk is never played), streamed MP3 body, voice list from `GET /v1/voices`.
- Per-reply directives for voice, model, speed, language, style, emotion intensity and instruct.
