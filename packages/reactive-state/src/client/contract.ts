import type { AssertedSession } from '../asserted.ts';
import type {
  FieldOperation,
  FieldReceipt,
  OperationCall,
  OperationReceipt,
  RenderResult,
  Result,
  RootRequest,
  ViewRequest,
} from '../program.ts';
import type {
  GateAnswer,
  GateRequest,
  GuardAnswer,
  GuardRequest,
  SharedRenderAnswer,
  SharedRenderRequest,
  ShellResumeAnswer,
  ShellResumeRequest,
} from '../routing.ts';

/**
 * What an application's server asks of the authority, whichever authority it is: the Node process
 * on a developer's machine, over HTTP (`httpClient`), or the Durable Object on Cloudflare, over its
 * binding (`bindingClient`), whose RPC methods have these very signatures. Every answer is a
 * `Result`, refusals included: an error thrown across a Durable Object's RPC reaches the caller as an
 * `Error` of another class, whatever of its own fields the runtime carries over with it.
 *
 * Runtime-neutral: an application imports it from code `next build` evaluates in Node.
 */

/**
 * The one object that is the authority on Cloudflare: every session, operation and view of the
 * application is in it, and every deployment of the application reaches it by this name.
 */
export const AUTHORITY_OBJECT_NAME = 'authority';

/**
 * A session's id, as the demo's cookie carries it, or a session the application's server vouches
 * for (`AssertedSession`); `null` when the request carries none.
 */
export type SessionId = string | AssertedSession | null;

/** A session just opened. The application sets the cookie: `SESSION_COOKIE`, `HttpOnly`. */
export interface SignedIn {
  readonly sessionId: string;
  readonly userId: string;
}

/**
 * Whose kept views `expireKept` marks dirty: the user of a session — the request's, as every call
 * names it — or a user the application's server names, as its session source asserts it.
 */
export type KeptReader = { readonly session: SessionId } | { readonly user: string };

export interface AuthorityClient {
  login: (user: string) => Promise<Result<SignedIn>>;
  logout: (session: SessionId) => Promise<Result<null>>;
  /**
   * Ends every session the application's server asserted under `key` (`AssertedSession.id`), and
   * each stream of one, for good: the application's sign-out. Ending a key that no session was
   * asserted under, or one already ended, is no refusal.
   */
  endSession: (key: string) => Promise<Result<null>>;
  /**
   * A root and every reactive component it renders, evaluated at one revision: the tree, and the
   * frame it was rendered at. A session that may not see the root is answered with the root's
   * status and an empty tree, and a frame to follow it with all the same. Asked to defer
   * (`defer`), it may answer without the parts the session's render inside a `<Suspense>` is not
   * ready with, which come after the answer on the same call (`RenderResult.parts`).
   */
  render: (session: SessionId, root: RootRequest) => Promise<Result<RenderResult>>;
  /**
   * The root a frame's signed subscription names, rendered again for the view a page shows: each
   * dynamic site it names with its inputs, at one revision, as `render` renders the root.
   */
  view: (session: SessionId, request: ViewRequest) => Promise<Result<RenderResult>>;
  /** One write to a field; its `value`, for a `set`, crosses as it is — `false`, `0` and `''` included. */
  update: (session: SessionId, operation: FieldOperation) => Promise<Result<FieldReceipt>>;
  /** One server operation, run once however often it is sent under one operation id. */
  operate: (session: SessionId, call: OperationCall) => Promise<Result<OperationReceipt>>;
  /**
   * Marks every view the authority keeps of the reader's user dirty, so that each is evaluated as
   * it is next rendered: what the application's server asks where it changed what the user may
   * see, or wrote the user's data itself, before it expires the roots its deployment's cache keeps
   * (`./next`'s `expireKeptRoots`, `expireKeptRootsOfUser`). Of a session that names none, it does
   * nothing. Internal: the application's server's, not an application's.
   */
  expireKept: (reader: KeptReader) => Promise<Result<null>>;
  /**
   * The session's server-sent events for a rendered root, by the frame's signed subscription: a
   * `frame` event saying the revision of each newer render that shows something else, and
   * `revoked` when the session ends, after which the stream ends. A refusal before the stream starts
   * is answered as a failure instead.
   */
  events: (session: SessionId, subscription: string) => Promise<Result<ReadableStream<Uint8Array>>>;
  /**
   * A route's root as the route's page renders it: the shared view every visitor is answered with —
   * the generation the authority asked for, where the request carries its token — or, for a route
   * whose render is the request's and for props of no view, the session's render of it.
   */
  renderShared: (
    session: SessionId,
    request: SharedRenderRequest,
  ) => Promise<Result<SharedRenderAnswer>>;
  /**
   * A route's gate's answer to a request for its page: the response, a shell, or to pass it on — of
   * the session the request names, where it names one, which decides a shell route's.
   */
  gate: (request: GateRequest, session?: SessionId) => Promise<Result<GateAnswer>>;
  /**
   * A shell's resume, for the session: the parts the shell left to come and the frame of the whole
   * they complete (`parts`); that the shell is no more current (`moved`); or that the visitor may
   * see the root no more (`denied`). A token that is no shell's the gate answered is refused (403).
   */
  shellResume: (
    session: SessionId,
    request: ShellResumeRequest,
  ) => Promise<Result<ShellResumeAnswer>>;
  /**
   * A route's guards, run for the session as a render of the route's root runs them, of the params
   * the authority reads of the URL: `pass`, `refused`, or the response a guard answered itself. A
   * route it does not know is not found (404), and a URL not of the route refused (400).
   */
  guardRoute: (session: SessionId, request: GuardRequest) => Promise<Result<GuardAnswer>>;
  /**
   * A shared view's server-sent events, by the view token its page holds: `ready` for each newer
   * generation published, `denied` once the view is refused. No session reads it. The optional
   * `head` flag is the compile's route's `HEAD` (`./next/route`), a check of the token alone: no
   * view is admitted or followed.
   */
  sharedEvents: (view: string, head?: true) => Promise<Result<ReadableStream<Uint8Array>>>;
}

/**
 * A render as it crosses the Durable Object's RPC, which carries no promise: the parts it deferred
 * on a stream of their own (`partsStream`), one line of JSON, which the binding client reads into
 * `RenderResult.parts`.
 */
export type RenderWire = Omit<RenderResult, 'parts'> & {
  readonly partsStream?: ReadableStream<Uint8Array>;
};

/** An answer holding a render, as it crosses the RPC: its render as `RenderWire`. */
type Wired<Answer> = Answer extends { readonly result: RenderResult }
  ? Omit<Answer, 'result'> & { readonly result: RenderWire }
  : never;

/** A route's render as it crosses the RPC (`SharedRenderAnswer`). */
export type SharedRenderWire = Wired<SharedRenderAnswer>;

/**
 * The Durable Object's RPC methods: the contract's own — a call is the method called on its stub —
 * but for the renders, whose parts come on a stream (`RenderWire`).
 */
export type AuthorityRpc = Omit<AuthorityClient, 'render' | 'renderShared'> & {
  render: (session: SessionId, root: RootRequest) => Promise<Result<RenderWire>>;
  renderShared: (
    session: SessionId,
    request: SharedRenderRequest,
  ) => Promise<Result<SharedRenderWire>>;
};
