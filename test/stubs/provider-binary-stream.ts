export function createBoundedProviderBinaryStream(
  source: ReadableStream<Uint8Array>,
  options: {
    maxBytes: number;
    createOverflowError: (params: { size: number; maxBytes: number }) => Error;
    createReleaseError: () => Error;
    cleanup: () => Promise<void>;
  },
): { stream: ReadableStream<Uint8Array>; release: () => Promise<void> } {
  let size = 0;
  const stream = source.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        size += chunk.byteLength;
        if (size > options.maxBytes) {
          controller.error(options.createOverflowError({ size, maxBytes: options.maxBytes }));
          return;
        }
        controller.enqueue(chunk);
      },
      async flush() {
        await options.cleanup();
      },
    }),
  );
  return { stream, release: options.cleanup };
}
