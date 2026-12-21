import { createHash } from 'node:crypto';

import type { ShellAnswer } from '../routing.ts';
import { keptHeaders } from './gate-answers.ts';
import type { StoredArtifact } from './shared-store.ts';

/**
 * A shell generation's artifact (`Profile` `shell`): what the route's Function captured of its page's
 * prerender — the document every visitor is answered with, its parts a `<Suspense>` holds left to
 * come, the state that resumes it, and the status and the headers the page answered it with — read
 * off the capture's JSON as the Function answers it (`CAPTURE_TYPE`), and kept as one artifact,
 * whose body is the document, the state and the status as JSON. A capture of no document, of no
 * state to resume — a page complete as it is prerendered, of nothing to resume — or of a status but
 * 200, the only one the edge serves a shell of, is no shell.
 */

/** A shell, as its artifact keeps it. */
export interface KeptShell {
  /**
   * The capture it was rendered in (`GenerationClaims.capture`): of its cached component's key,
   * which the resume of each visitor it is answered to names again.
   */
  readonly capture: string;
  readonly html: string;
  readonly postponed: string;
  readonly status: number;
  /** What names its bytes: the document's and the state's digests. */
  readonly id: string;
}

const HTTP_OK = 200;

/** A capture the page answered that is no shell, said why in a few words. */
export class NoShellError extends Error {
  readonly reason: string;
  constructor(reason: string, options?: ErrorOptions) {
    super(`The page's capture is no shell: ${reason}.`, options);
    this.name = 'NoShellError';
    this.reason = reason;
  }
}

function isObject(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** What names a shell's bytes: its document's and its state's digests, together. */
function idOf(html: string, postponed: string): string {
  return createHash('sha256').update(html).update('\0').update(postponed).digest('base64url');
}

/** The headers a capture names, as an artifact keeps them (`keptHeaders`). */
function headersOf(value: unknown): (readonly [string, string])[] {
  if (!isObject(value)) {
    throw new NoShellError('a capture of no headers');
  }
  const headers = new Headers();
  for (const [name, header] of Object.entries(value)) {
    if (typeof header === 'string') {
      headers.set(name, header);
    }
  }
  return keptHeaders(headers);
}

/**
 * The shell of a capture's JSON (`text`), the capture `capture` names: its document, its state, its
 * status and its headers; a refusal (`NoShellError`) of a capture that is none.
 */
export function shellOfCapture(
  text: string,
  capture: string,
): {
  readonly shell: KeptShell;
  readonly headers: (readonly [string, string])[];
} {
  let captured: unknown;
  try {
    captured = JSON.parse(text);
  } catch {
    throw new Error('The page answered a capture that is no JSON.');
  }
  if (!isObject(captured) || captured['v'] !== 1) {
    throw new Error('The page answered a capture of no version this authority reads.');
  }
  const { html, postponed, status } = captured;
  if (typeof html !== 'string' || html === '') {
    throw new NoShellError('a capture of no document');
  }
  if (typeof postponed !== 'string' || postponed === '') {
    throw new NoShellError('a page prerendered whole, of nothing to resume');
  }
  // The edge serves a shell of the status 200 alone: of another, the page's own answer stands.
  if (status !== HTTP_OK) {
    throw new NoShellError(`a capture of the status ${String(status)}`);
  }
  return {
    headers: headersOf(captured['headers']),
    shell: { capture, html, id: idOf(html, postponed), postponed, status },
  };
}

/** The body an artifact keeps a shell as. */
export function shellBody(shell: KeptShell): string {
  return JSON.stringify(shell);
}

/**
 * The most shells kept read, beside the store, which a gate answers with no parse: how many, and how
 * many characters their artifacts come to — 16 MiB as two-byte characters take, of the 128 MB an
 * isolate holds, where a shell may come near the most an artifact may be.
 */
const READ_SHELLS = { characters: 8_388_608, count: 64 } as const;

/**
 * The shells an authority has read of its artifacts (`shellBody`), kept read for the gates after:
 * the newest few, within what their artifacts come to (`READ_SHELLS`), each by the artifact it was
 * read of — its view, generation and deployment, its tag, which names the view's epoch and tells it
 * from one a view dropped and taken in again made of the same generation, and when it was made. One
 * authority's alone: another's views may share a key and nothing else.
 */
export class ReadShells {
  readonly #read = new Map<string, { readonly shell: KeptShell; readonly characters: number }>();
  #characters = 0;

  /** The shell `artifact` keeps: read once, and kept read for the gates after. */
  of(artifact: StoredArtifact): KeptShell {
    const key = [
      artifact.view,
      String(artifact.generation),
      artifact.deployment,
      artifact.etag,
      String(artifact.created),
    ].join('\0');
    const kept = this.#read.get(key);
    if (kept !== undefined) {
      this.#read.delete(key);
      this.#read.set(key, kept);
      return kept.shell;
    }
    const shell = JSON.parse(artifact.body) as KeptShell;
    const characters = artifact.body.length;
    this.#read.set(key, { characters, shell });
    this.#characters += characters;
    for (const [oldest, read] of this.#read) {
      if (this.#read.size <= READ_SHELLS.count && this.#characters <= READ_SHELLS.characters) {
        break;
      }
      this.#read.delete(oldest);
      this.#characters -= read.characters;
    }
    return shell;
  }
}

/** The gate's answer of a shell: the shell, its headers, the route the Function resumes, a token. */
export function shellAnswerOf(
  artifact: StoredArtifact,
  shell: KeptShell,
  { resume, route }: { readonly resume: string; readonly route: string },
): ShellAnswer {
  return {
    headers: artifact.headers,
    html: shell.html,
    id: shell.id,
    postponed: shell.postponed,
    resume,
    route,
    seq: artifact.generation,
    status: shell.status,
  };
}
