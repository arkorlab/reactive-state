import type { ShellAnswer } from '../routing.ts';

/**
 * A shell, as the gate answers the edge with it (`SHELL_TYPE`): `UPSH`, the version (one byte, 1),
 * the length of the header (four bytes, little-endian), the header as JSON in UTF-8 — the status,
 * the page's headers by their lowercase names, the route the Function resumes, the lengths of the
 * document and of the state that resumes it, the visitor's token for the resume, the generation
 * and what names the shell's bytes — then the document's bytes and the state's. The edge reads it
 * whole before it sends the visitor a byte of it, and answers 503 for one it cannot read.
 */

const MAGIC = 'UPSH';
const VERSION = 1;
/** The bytes before the header: the magic, the version and the header's length. */
const PREFIX = { bytes: 9, length: 5, version: 4 } as const;
/**
 * The most a pack's header may take, as the edge reads one (`MAX_GATE_SHELL_HEADER_BYTES` of the
 * host's): past it, the edge answers 503 for every visitor the shell is answered to.
 */
const MAX_HEADER_BYTES = 65_536;
/**
 * What a pack's header holds besides the page's headers, at most: the visitor's token (4,096
 * characters), the route, the lengths, the generation and what names the bytes — with room to spare.
 */
const HEADER_RESERVE_BYTES = 8192;

/** The page's headers as a pack's header holds them: by their lowercase names. */
function namedOf(headers: ShellAnswer['headers']): Readonly<Record<string, string>> {
  return Object.fromEntries(headers.map(([name, value]) => [name.toLowerCase(), value]));
}

/** Whether a shell of the page's `headers` packs into a header the edge reads (see above). */
export function packsHeaders(headers: ShellAnswer['headers']): boolean {
  const bytes = new TextEncoder().encode(JSON.stringify(namedOf(headers))).byteLength;
  return bytes + HEADER_RESERVE_BYTES <= MAX_HEADER_BYTES;
}

/** The header of a shell's pack, as the edge reads it. */
interface PackHeader {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly route: string;
  readonly htmlLength: number;
  readonly postponedLength: number;
  readonly resume: string;
  readonly seq: number;
  readonly id: string;
}

/** The pack of `shell`: see above. */
export function shellPack(shell: ShellAnswer): Uint8Array {
  const encoder = new TextEncoder();
  const html = encoder.encode(shell.html);
  const postponed = encoder.encode(shell.postponed);
  const header: PackHeader = {
    headers: namedOf(shell.headers),
    htmlLength: html.byteLength,
    id: shell.id,
    postponedLength: postponed.byteLength,
    resume: shell.resume,
    route: shell.route,
    seq: shell.seq,
    status: shell.status,
  };
  const head = encoder.encode(JSON.stringify(header));
  const pack = new Uint8Array(
    PREFIX.bytes + head.byteLength + html.byteLength + postponed.byteLength,
  );
  pack.set(encoder.encode(MAGIC), 0);
  const view = new DataView(pack.buffer);
  view.setUint8(PREFIX.version, VERSION);
  view.setUint32(PREFIX.length, head.byteLength, true);
  pack.set(head, PREFIX.bytes);
  pack.set(html, PREFIX.bytes + head.byteLength);
  pack.set(postponed, PREFIX.bytes + head.byteLength + html.byteLength);
  return pack;
}
