/**
 * Cut a stream into lines and into server-sent events.
 *
 * @module client/sse-frames
 */

/** `readline` also cuts at U+2028, which JSON strings may contain as is. */
export async function* splitLines(source: AsyncIterable<string>): AsyncGenerator<string> {
  let rest = '';
  for await (const chunk of source) {
    const lines = (rest + chunk).split('\n');
    rest = lines.pop() ?? '';
    yield* lines;
  }
  yield rest;
}

/** An event ends at an empty line, and its lines may end with CRLF. The last one may be cut. */
export async function* readSSEFrames(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  let frame = '';
  for await (const line of splitLines(body.pipeThrough(new TextDecoderStream()))) {
    const text = line.replace(/\r$/, '');
    if (text) {
      frame += `${text}\n`;
      continue;
    }
    if (frame) yield frame;
    frame = '';
  }
  if (frame) yield frame;
}
