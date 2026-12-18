/** Builds a WAV file like the API's: fmt, data and a trailing C2PA chunk (odd size, padded). */
export function buildWav(params: {
  samples: Buffer;
  sampleRate?: number;
  channels?: number;
  bits?: number;
  trailing?: Array<{ id: string; body: Buffer }>;
  leading?: Array<{ id: string; body: Buffer }>;
}): Buffer {
  const { samples, sampleRate = 8000, channels = 1, bits = 16 } = params;
  const chunk = (id: string, body: Buffer) => {
    const header = Buffer.alloc(8);
    header.write(id, 0, "latin1");
    header.writeUInt32LE(body.length, 4);
    return Buffer.concat([header, body, body.length % 2 ? Buffer.alloc(1) : Buffer.alloc(0)]);
  };
  const fmt = Buffer.alloc(16);
  fmt.writeUInt16LE(1, 0);
  fmt.writeUInt16LE(channels, 2);
  fmt.writeUInt32LE(sampleRate, 4);
  fmt.writeUInt32LE((sampleRate * channels * bits) / 8, 8);
  fmt.writeUInt16LE((channels * bits) / 8, 12);
  fmt.writeUInt16LE(bits, 14);
  const body = Buffer.concat([
    Buffer.from("WAVE", "latin1"),
    ...(params.leading ?? []).map((c) => chunk(c.id, c.body)),
    chunk("fmt ", fmt),
    chunk("data", samples),
    ...(params.trailing ?? []).map((c) => chunk(c.id, c.body)),
  ]);
  const riff = Buffer.alloc(8);
  riff.write("RIFF", 0, "latin1");
  riff.writeUInt32LE(body.length, 4);
  return Buffer.concat([riff, body]);
}
