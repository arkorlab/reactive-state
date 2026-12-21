import { describe, expect, it } from 'vitest';

import { linesOf, partsFrom, partsIn } from '../src/client/parts.ts';
import { AUTHORITY_UNAVAILABLE, TOO_SLOW } from '../src/client/results.ts';
import type { PartsAnswer, Result } from '../src/program.ts';
import { frameAt } from './support/page.ts';

/**
 * The parts a session's render deferred, as a client reads them off the call that asked for the
 * render — after the answer's line of a response's body, or off a stream of their own — and what it
 * makes of a body that breaks off, never ends, or carries something else.
 */

const PARTS: Result<PartsAnswer> = {
  ok: true,
  value: { frame: frameAt(4, {}), parts: { part1: 'mine' } },
};

/** The value of a result the test expects to be one; its failure fails the test. */
function valueOf<T>(result: Result<T>): T {
  if (!result.ok) {
    throw new Error(`${result.code}: ${result.message}`);
  }
  return result.value;
}

/** A stream of `chunks`, each as text, then its end — or none (`open`). */
function streamOf(chunks: readonly string[], open = false): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream<Uint8Array>({
    start: (controller) => {
      for (const chunk of chunks) {
        controller.enqueue(encoder.encode(chunk));
      }
      if (!open) {
        controller.close();
      }
    },
  });
}

/** A stream of `chunks` as they are, then its end. */
function bytesOf(chunks: readonly Uint8Array[]): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start: (controller) => {
      for (const chunk of chunks) {
        controller.enqueue(chunk);
      }
      controller.close();
    },
  });
}

/**
 * Every way of cutting `bytes` in two, and in three with an empty chunk after the first: a cut
 * through a character's bytes, and at either side of each line break, among them.
 */
function* cuttings(bytes: Uint8Array): Generator<readonly Uint8Array[]> {
  for (let at = 0; at <= bytes.length; at += 1) {
    yield [bytes.slice(0, at), bytes.slice(at)];
    for (let next = at; next <= bytes.length; next += 1) {
      yield [bytes.slice(0, at), new Uint8Array(0), bytes.slice(at, next), bytes.slice(next)];
    }
  }
}

/** A stream that breaks off after `chunk`. */
function brokenAfter(chunk: string): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  let sent = false;
  return new ReadableStream<Uint8Array>({
    pull: (controller) => {
      if (sent) {
        controller.error(new TypeError('The connection was reset.'));
        return;
      }
      sent = true;
      controller.enqueue(encoder.encode(chunk));
    },
  });
}

describe('the deferred parts a client reads off the call', () => {
  it('reads the answer’s line as soon as it has come, and the parts after it as they come', async () => {
    const line = JSON.stringify(PARTS);
    // The answer's line split across chunks, the parts' sharing a chunk with its end.
    const read = await linesOf(streamOf(['{"answer":', `1}\n${line.slice(0, 7)}`, line.slice(7)]));

    const { first, rest } = valueOf(read);

    expect(JSON.parse(first)).toStrictEqual({ answer: 1 });

    const parts = await rest;

    expect(parts.ok && partsIn(parts.value)).toStrictEqual(PARTS);
  });

  it('reads the answer’s line and the rest whole wherever the body is cut: through a character, at a line break’s either side, CRLF and empty chunks among it', async () => {
    const answer = JSON.stringify({ answer: 'é 漢 😀' });
    const rest = `${JSON.stringify({ code: 'X', message: 'ü 😀', ok: false, status: 500 })}\n`;

    for (const end of ['\n', '\r\n']) {
      const body = new TextEncoder().encode(`${answer}${end}${rest}`);
      for (const chunks of cuttings(body)) {
        const read = valueOf(await linesOf(bytesOf(chunks)));

        // A carriage return before the line break is JSON's whitespace, as the authority's lines
        // never hold one.
        expect(JSON.parse(read.first)).toStrictEqual(JSON.parse(answer));
        expect(valueOf(await read.rest)).toBe(rest);
      }
    }
  });

  it('answers the outcome unknown where the body ends before the answer’s line, or breaks off after it', async () => {
    const ended = await linesOf(streamOf(['{"answer":1}']));

    expect(ended.ok || ended.code).toBe(AUTHORITY_UNAVAILABLE);

    const broken = await linesOf(brokenAfter('{"answer":1}\n{"ok":'));
    const rest = broken.ok ? await broken.value.rest : broken;

    expect(rest.ok || rest.code).toBe(AUTHORITY_UNAVAILABLE);
  });

  it('takes the parts’ result as the authority wrote it — a refusal too — and nothing else for one', () => {
    const refusal = { code: 'INTERNAL_ERROR', message: 'Internal error', ok: false, status: 500 };

    expect(partsIn(JSON.stringify(refusal))).toStrictEqual(refusal);
    expect(partsIn('{"ok":true,"value":{"parts":[]}}')).toMatchObject({
      code: AUTHORITY_UNAVAILABLE,
      ok: false,
    });
    expect(partsIn('not JSON')).toMatchObject({ code: AUTHORITY_UNAVAILABLE, ok: false });
  });

  it('reads the parts off a stream of their own, and lets go of one that does not end in time', async () => {
    const line = JSON.stringify(PARTS);

    const whole = streamOf([line.slice(0, 5), line.slice(5)]);

    await expect(partsFrom(whole, 1000)).resolves.toStrictEqual(PARTS);

    const late = await partsFrom(streamOf([line.slice(0, 5)], true), 20);

    expect(late).toMatchObject({ code: AUTHORITY_UNAVAILABLE, message: TOO_SLOW, ok: false });
  });
});
