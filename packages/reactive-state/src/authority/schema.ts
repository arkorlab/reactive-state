/** The table of the authority's own entries — its revision, its schema — which is made first. */
export const META = 'CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)';

/**
 * The tables of an earlier schema that no authority reads now, let go of as a database of it is
 * brought up to this one, with what they held: the records of the tables an authority kept
 * (`records`), those it seeded (`seeded`), each record's version (`versions`), its renderings
 * (`materializations`), and its log of changes and where each consumer of it was (`changes`,
 * `deliveries`). The application's tables are its own database's, and the authority keeps no
 * record of them.
 */
const DROPPED: readonly string[] = [
  'DROP TABLE IF EXISTS records',
  'DROP TABLE IF EXISTS seeded',
  'DROP TABLE IF EXISTS versions',
  'DROP TABLE IF EXISTS materializations',
  'DROP TABLE IF EXISTS changes',
  'DROP TABLE IF EXISTS deliveries',
];

/**
 * The authority's tables, one statement each, as a Durable Object's storage takes them. An
 * operation is kept by its session and the id the session gave it, which a resend names again;
 * every frame reads the session's newest writes to fields, so those are indexed by session, kind
 * and revision, with their ids: the read takes the newest few from the index alone, however long
 * the history grows. A shared view — a route's document every visitor is answered with — is kept
 * with what it read, its generation and its access epoch (`views`), and the artifacts of each
 * generation beside it (`artifacts`), each with the deployment of the site that made it: a
 * restarted authority knows what it published, of which deployment, and what a commit made dirty
 * before it stopped. A shared child — a component every viewer's rendering of is alike — is kept
 * with the generation it was rendered at last and that rendering's digest (`children`), which a
 * host keeps the rendering by. A key the application's server asserted sessions under and then
 * ended is kept as long as one of its sessions could still be presented (`ended`): nothing else of
 * an asserted session is kept, but for the receipts of its operations. A user's view of a root, of
 * the application's own sessions, is kept with what it read, whether a commit changed that since
 * (`status`), its body, and the fence its render presented (`personal_views`,
 * `personal-store.ts`), and `meta` keeps the revision of the last commit that held it to its reads
 * (`personal:revision`).
 */
export const SCHEMA: readonly string[] = [
  META,
  'CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, expires INTEGER NOT NULL, active INTEGER NOT NULL)',
  'CREATE TABLE IF NOT EXISTS operations (session_id TEXT NOT NULL, id TEXT NOT NULL, kind TEXT NOT NULL, fingerprint TEXT NOT NULL, revision INTEGER NOT NULL, created INTEGER NOT NULL, outcome TEXT NOT NULL, PRIMARY KEY (session_id, id))',
  'CREATE INDEX IF NOT EXISTS operations_by_kind ON operations (session_id, kind, revision, id)',
  'CREATE TABLE IF NOT EXISTS views (key TEXT PRIMARY KEY, route TEXT NOT NULL, params TEXT NOT NULL, build TEXT NOT NULL, status TEXT NOT NULL, generation INTEGER NOT NULL, epoch INTEGER NOT NULL, digest TEXT NOT NULL, dependencies TEXT NOT NULL, revision INTEGER NOT NULL, observed INTEGER NOT NULL)',
  'CREATE TABLE IF NOT EXISTS artifacts (view TEXT NOT NULL, generation INTEGER NOT NULL, profile TEXT NOT NULL, deployment TEXT NOT NULL, etag TEXT NOT NULL, headers TEXT NOT NULL, body TEXT NOT NULL, created INTEGER NOT NULL, PRIMARY KEY (view, generation, profile))',
  'CREATE TABLE IF NOT EXISTS children (key TEXT PRIMARY KEY, generation INTEGER NOT NULL, digest TEXT NOT NULL, given INTEGER NOT NULL)',
  'CREATE TABLE IF NOT EXISTS ended (key TEXT PRIMARY KEY, until INTEGER NOT NULL)',
  "CREATE TABLE IF NOT EXISTS personal_views (key TEXT PRIMARY KEY, build TEXT NOT NULL, user TEXT NOT NULL, component TEXT NOT NULL, props TEXT NOT NULL, status TEXT NOT NULL, shows TEXT NOT NULL, digest TEXT NOT NULL, dependencies TEXT NOT NULL, external INTEGER NOT NULL, rendered INTEGER NOT NULL, observed INTEGER NOT NULL, body TEXT NOT NULL, fence TEXT NOT NULL DEFAULT '')",
  'CREATE INDEX IF NOT EXISTS personal_views_by_build ON personal_views (build, status)',
  "INSERT OR IGNORE INTO meta VALUES ('revision', '0')",
];

/**
 * The version of the tables above, which `meta` keeps as `schema`: a database of another — an
 * earlier authority's, whose operations were kept otherwise, or a later one's — is refused rather
 * than misread, unless it is of one `MIGRATIONS` brings up to this. So an authority of an earlier
 * schema refuses a database this one opened: one brought up to this schema is not taken back.
 */
export const SCHEMA_VERSION = 7;

/**
 * What brings a database of an earlier schema up to this one, by the schema it is of: run in one
 * transaction, with the new version kept, before the tables above are made where they are not. Each
 * lets go of the tables no authority reads now (`DROPPED`), and of what they held; every session,
 * operation and revision it kept is kept. Schema 3 lacks `views` and `artifacts`, and every schema
 * before 6 `children`, which start empty: each shared child is given its first generation as it is
 * first rendered. Schema 4's artifacts are let go of whole: they name no deployment of the site, so
 * none answers a question that names one, and a gate asks for each view's anew, as for a view that
 * has none. `ended` came after schema 5 and is schema 5's and 6's still: made as a database opens,
 * empty, which an authority that knows nothing of it leaves alone. A database of schema 5 or 6 that
 * has it keeps it, and what it holds, through the migration. So came `personal_views`, as `ended`
 * did: an authority that knows nothing of it commits without holding it to its reads, which the
 * revision it keeps in `meta` tells the next that does (`load`). So came its `fence`, which the
 * store adds to a table of none as it opens (`PersonalStore`): an authority that knows nothing of
 * it names the columns it reads and writes, and the rows it writes are of no fence, each evaluated
 * once as it is next asked for under one. What a shared or a personal view of an earlier schema
 * read is read as it was kept, the records it names by id left unread (`Dependencies.of`): no table
 * names them now.
 */
export const MIGRATIONS: ReadonlyMap<string, readonly string[]> = new Map([
  ['3', DROPPED],
  ['4', ['DROP TABLE IF EXISTS artifacts', ...DROPPED]],
  ['5', DROPPED],
  ['6', DROPPED],
]);

/**
 * The demo's users: no password, chosen on a page that is never served beyond this machine. The
 * fixtures give Carol nothing: what a session sees of what it may not.
 */
export const DEMO_USERS: readonly string[] = ['alice', 'bob', 'carol'];
