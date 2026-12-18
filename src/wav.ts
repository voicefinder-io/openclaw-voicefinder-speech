/**
 * Raw PCM from a Voicefinder WAV response.
 *
 * The API returns a complete RIFF/WAVE file. Besides `fmt ` and `data` it carries a `C2PA`
 * chunk with the audio's Content Credentials, usually after the samples, so stripping a fixed
 * 44-byte header would play that manifest as noise. This walks the chunks and returns only the
 * bytes inside `data`.
 */

const RIFF_HEADER = 12;
const CHUNK_HEADER = 8;
const WAVE_FORMAT_PCM = 1;
const WAVE_FORMAT_EXTENSIBLE = 0xfffe;
// WAVE_FORMAT_EXTENSIBLE carries the codec in its SubFormat GUID; this one is integer PCM.
const KSDATAFORMAT_SUBTYPE_PCM = "0100000000001000800000aa00389b71";
// A `data` size of 0 or 0xFFFFFFFF means "unknown": read until the end of the body.
const UNKNOWN_SIZES = new Set([0, 0xffffffff]);

export type WavPcm = {
  pcm: Buffer;
  sampleRate: number;
  channels: number;
};

export class WavFormatError extends Error {
  constructor(message: string) {
    super(`Voicefinder returned an unexpected WAV file: ${message}`);
    this.name = "WavFormatError";
  }
}

export function extractPcm16FromWav(wav: Buffer): WavPcm {
  if (
    wav.length < RIFF_HEADER ||
    wav.toString("latin1", 0, 4) !== "RIFF" ||
    wav.toString("latin1", 8, 12) !== "WAVE"
  ) {
    throw new WavFormatError("not a RIFF/WAVE file");
  }
  let offset = RIFF_HEADER;
  let format: { sampleRate: number; channels: number } | undefined;
  while (offset + CHUNK_HEADER <= wav.length) {
    const id = wav.toString("latin1", offset, offset + 4);
    const size = wav.readUInt32LE(offset + 4);
    const body = offset + CHUNK_HEADER;
    if (id === "fmt ") {
      if (size < 16 || body + 16 > wav.length) {
        throw new WavFormatError("fmt chunk is too short");
      }
      const tag = wav.readUInt16LE(body);
      const channels = wav.readUInt16LE(body + 2);
      const sampleRate = wav.readUInt32LE(body + 4);
      const bits = wav.readUInt16LE(body + 14);
      if (tag === WAVE_FORMAT_EXTENSIBLE) {
        if (size < 40 || body + 40 > wav.length) {
          throw new WavFormatError("extensible fmt chunk is incomplete");
        }
        if (wav.toString("hex", body + 24, body + 40) !== KSDATAFORMAT_SUBTYPE_PCM) {
          throw new WavFormatError("audio is not PCM");
        }
      } else if (tag !== WAVE_FORMAT_PCM) {
        throw new WavFormatError("audio is not PCM");
      }
      if (bits !== 16) {
        throw new WavFormatError("audio is not 16-bit PCM");
      }
      format = { sampleRate, channels };
    } else if (id === "data") {
      if (!format) {
        throw new WavFormatError("data chunk comes before the fmt chunk");
      }
      const end = UNKNOWN_SIZES.has(size) ? wav.length : body + size;
      if (end > wav.length) {
        throw new WavFormatError(`body ended ${end - wav.length} bytes before the end of its audio`);
      }
      // Everything after the samples (the C2PA manifest…) is metadata, not audio.
      return { pcm: wav.subarray(body, end), ...format };
    }
    offset = body + size + (size & 1);
  }
  throw new WavFormatError("no data chunk");
}
