import type { PartsAnswer, Result } from '../program.ts';
import { type Failure, TOO_SLOW, unavailable, UNREACHABLE } from './results.ts';

/**
 * The parts a session's render deferred (`RenderedDeferred`), as they come after its answer on the
 * call that asked for it — never a request of their own: the authority's `Result` of them, one line
 * of JSON, which each client reads off what its transport carries them on — the response's body
 * after the answer's line, over HTTP, or a stream of their own, over the Durable Object's RPC.
 */

const NOT_PARTS = 'The authority answered the deferred parts with something other than them.';

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Whether `value` is the parts' `Result`, as the authority writes it. */
function isPartsResult(value: unknown): value is Result<PartsAnswer> {
  if (!isRecord(value)) {
    return false;
  }
  if (value['ok'] === true) {
    const answer = value['value'];
    return isRecord(answer) && isRecord(answer['parts']) && isRecord(answer['frame']);
  }
  return (
    value['ok'] === false &&
    typeof value['status'] === 'number' &&
    typeof value['code'] === 'string' &&
    typeof value['message'] === 'string'
  );
}

/** The parts' `Result` that `text` holds; a failure of the outcome unknown where it holds none. */
export function partsIn(text: string): Result<PartsAnswer> {
  try {
    const value = JSON.parse(text) as unknown;
    return isPartsResult(value) ? value : unavailable(NOT_PARTS);
  } catch {
    return unavailable(NOT_PARTS);
  }
}

/** What reading a body that broke off — or ran out of time — leaves of the parts: their outcome unknown. */
function brokenOff(error: unknown): Failure {
  return unavailable(
    error instanceof DOMException && error.name === 'TimeoutError' ? TOO_SLOW : UNREACHABLE,
  );
}

/**
 * A body read as JSON lines as they come: its first — the answer — as soon as it has come, and what
 * follows it — the parts — as it comes, until the body ends. Nothing where the body ends before its
 * first line does; the rest is a failure where the body breaks off.
 */
export async function linesOf(body: ReadableStream<Uint8Array>): Promise<
  Result<{
    readonly first: string;
    readonly rest: Promise<Result<string>>;
  }>
> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let text = '';
  try {
    let end = -1;
    while (end === -1) {
      const { done, value } = await reader.read();
      if (done) {
        return unavailable('The authority ended its answer before the answer itself.');
      }
      // Only this chunk is searched, before it joins the rest — searching the text it joins would
      // flatten all of it each time: JSON escapes every line break inside the answer.
      const chunk = decoder.decode(value, { stream: true });
      const at = chunk.indexOf('\n');
      end = at === -1 ? -1 : text.length + at;
      text += chunk;
    }
    const first = text.slice(0, end);
    let rest = text.slice(end + 1);
    const read = async (): Promise<Result<string>> => {
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) {
            return { ok: true, value: rest + decoder.decode() };
          }
          rest += decoder.decode(value, { stream: true });
        }
      } catch (error) {
        return brokenOff(error);
      }
    };
    return { ok: true, value: { first, rest: read() } };
  } catch (error) {
    return brokenOff(error);
  }
}

/**
 * The parts a stream of their own carries — the Durable Object's — read whole within `timeoutMs`:
 * past it, the stream is let go of, and the page renders the root again.
 */
export async function partsFrom(
  stream: ReadableStream<Uint8Array>,
  timeoutMs: number,
): Promise<Result<PartsAnswer>> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timedOut = new Promise<Failure>((resolve) => {
    timer = setTimeout(() => {
      resolve(unavailable(TOO_SLOW));
    }, timeoutMs);
  });
  const read = async (): Promise<Result<PartsAnswer>> => {
    let text = '';
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) {
          return partsIn(text + decoder.decode());
        }
        text += decoder.decode(value, { stream: true });
      }
    } catch (error) {
      return brokenOff(error);
    }
  };
  try {
    const answered = await Promise.race([read(), timedOut]);
    if (!answered.ok && answered.message === TOO_SLOW) {
      void reader.cancel().catch(() => {
        // Nobody reads it any more: what it says is no matter.
      });
    }
    return answered;
  } finally {
    clearTimeout(timer);
  }
}
