import type { Authority } from '../authority/start.ts';
import type { SiteShape } from '../routing.ts';

/**
 * What the authority's process and the one that started it say to each other, where that one holds
 * a channel to it (`child_process`'s `ipc`). `reactive dev` holds none, and its authority is told
 * nothing. A process that starts a stack around the authority, as a test harness does, does: the
 * stack is given the authority's address, so it starts after it, and only then is there a site to
 * tell the authority of, which a host that runs the authority in its own process tells it by a call
 * (`Authority.site`).
 *
 * The authority's process says where it serves, once it does: `{ started: <url> }`. It is told the
 * site the application is served at, and where that site serves its routes, or `null` for no site:
 * `{ id, site: <origin> | null, shape? }`. It answers each by its id once the authority has it,
 * `{ heard: <id> }`, or with why it took nothing of it, `{ heard: <id>, refused }`.
 */

/** The process's side of the channel: Node's `process`, where it was started with one. */
type Channel = Pick<NodeJS.Process, 'connected' | 'on' | 'send'>;

/** What the process is told of the site: its origin, none for no site, and where it serves its routes. */
interface SiteTold {
  readonly origin: string | undefined;
  readonly shape: SiteShape | undefined;
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null;
}

/** Where a site serves its routes, as `value` says it whole; nothing where it does not. */
function shapeOf(value: unknown): SiteShape | undefined {
  if (!isRecord(value)) {
    return undefined;
  }
  const { basePath, skipTrailingSlashRedirect, trailingSlash } = value;
  if (typeof basePath !== 'string' || typeof trailingSlash !== 'boolean') {
    return undefined;
  }
  return {
    basePath,
    trailingSlash,
    ...(skipTrailingSlashRedirect === true && { skipTrailingSlashRedirect: true }),
  };
}

/** What `message` tells of the site, or why it tells nothing the process takes. */
function toldOf({
  shape,
  site,
}: Readonly<Record<string, unknown>>): { readonly told: SiteTold } | { readonly refused: string } {
  if (site !== null && typeof site !== 'string') {
    return { refused: 'It names no site: an origin, or `null` for none.' };
  }
  const read = shape === undefined ? undefined : shapeOf(shape);
  if (shape !== undefined && read === undefined) {
    return { refused: 'Its shape says no `basePath` and `trailingSlash`.' };
  }
  return { told: { origin: site ?? undefined, shape: read } };
}

/**
 * Has `authority` told of the site as the process at the other end of `channel` says, and that
 * process told where the authority serves. Nothing of a process started with no channel.
 */
export function link(authority: Authority, channel: Channel = process): void {
  if (channel.send === undefined) {
    return;
  }
  const say = (message: Readonly<Record<string, unknown>>): void => {
    // The other process may be gone meanwhile: its end stops this one, and nothing hears the rest.
    if (channel.connected) {
      channel.send?.(message, undefined, undefined, () => {
        // A message that could not be sent is one the other process no longer waits for.
      });
    }
  };
  channel.on('message', (message: unknown) => {
    const sent = isRecord(message) ? message : {};
    const { id } = sent;
    if (typeof id !== 'number') {
      process.stderr.write(
        'The authority was sent a message of no id, which it answers none of.\n',
      );
      return;
    }
    const read = toldOf(sent);
    if ('refused' in read) {
      say({ heard: id, refused: read.refused });
      return;
    }
    authority.site(read.told.origin, read.told.shape);
    say({ heard: id });
  });
  say({ started: authority.url });
}
