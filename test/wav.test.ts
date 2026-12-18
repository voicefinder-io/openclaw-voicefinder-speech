import { describe, expect, it } from "vitest";
import { WavFormatError, extractPcm16FromWav } from "../src/wav.js";
import { buildWav } from "./helpers.js";

describe("extractPcm16FromWav", () => {
  it("returns only the data chunk and skips the C2PA manifest after it", () => {
    const samples = Buffer.from([1, 2, 3, 4, 5, 6]);
    const wav = buildWav({
      samples,
      leading: [{ id: "LIST", body: Buffer.from("abc") }],
      trailing: [{ id: "C2PA", body: Buffer.from("jumbf-manifest-bytes!") }],
    });
    const result = extractPcm16FromWav(wav);
    expect(result).toMatchObject({ sampleRate: 8000, channels: 1 });
    expect([...result.pcm]).toEqual([...samples]);
  });

  it("reads to the end when the data size is unknown", () => {
    const samples = Buffer.from([9, 8, 7, 6]);
    const wav = buildWav({ samples, sampleRate: 24000 });
    const dataSizeOffset = wav.indexOf("data", 12, "latin1") + 4;
    wav.writeUInt32LE(0xffffffff, dataSizeOffset);
    expect([...extractPcm16FromWav(wav).pcm]).toEqual([...samples]);
  });

  it("rejects files that are not 16-bit PCM WAV", () => {
    expect(() => extractPcm16FromWav(Buffer.from("ID3 not a wav file"))).toThrow(WavFormatError);
    expect(() => extractPcm16FromWav(buildWav({ samples: Buffer.alloc(4), bits: 24 }))).toThrow(
      /16-bit/,
    );
  });

  it("rejects a body that ends inside the samples", () => {
    const wav = buildWav({ samples: Buffer.alloc(100) });
    expect(() => extractPcm16FromWav(wav.subarray(0, wav.length - 10))).toThrow(/before the end/);
  });
});
