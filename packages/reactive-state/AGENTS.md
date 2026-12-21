# Agent notes: `packages/reactive-state`

For an agent working on this package — most often handling review findings on a pull request that
changes it. The package README is the specification of what the compiler accepts and refuses: read
the section a finding touches before changing code.

## Constraints

- Time to first byte comes first. A page's first render stays one call to the authority, but a shell
  route's (the README's "A shell"): one gate decision before any byte, and one resume of its parts.
  Leave the serving path alone — the edge's and the host's code — but for the shells' delivery
  contract (the gate's capture and shell, the Function's capture); the host's side is a change of
  the host's own. Measure a change of it on the same build, shells on and off.
- Shells are the compile's to find: the application declares nothing. The switch that turns them
  off and the holds a test sets are the host's and the fixture's, never an application's.
- No new application-facing API. Preserve the compiler/runtime entry points, including `localOf` and
  `LocalStateInput` for local state inputs. The exception is what the package's API already holds:
  an application's own session source (`SessionSource`, `sessionKey`, `endSession`), the `database`,
  `session` and `prefetch` options of `withReactiveState`, the adapter and the CLI, a prefetchable
  root's refusal (`authorityRefusal`), the object's placement (`REACTIVE_AUTHORITY_LOCATION`,
  `bindingClient`'s `locationHint`), and, of read-only external tables, what stays once the follows'
  stores replaced the host's: `poke()` and, of `./d1`, the prune of a D1 change log (`pruneChanges`,
  `d1Executor`, `D1Executor`). So is `share: false` (`--no-share`), which turns all sharing off; and
  an application's tables in its Drizzle schema, in PostgreSQL or PGlite (`./drizzle`:
  `followDrizzle` and what it answers), with the evaluation's `readTables`; and `readTables` carries
  each table with the records its read names (`TableRead`), by the tables' key columns, which
  `./drizzle` chooses of the schema itself and declares as `k_<column>` fields — no option names
  them — and the table `reactive_state_schema_<store>`, which every statement reads; and, with it,
  `followDrizzle` of a schema of SQLite's tables in D1 and what it answers (`DrizzleD1Follow`:
  `client` of a D1 binding, `captureSql`, `prune`); and `db.<table>.where(condition)`, a reference
  of a row's columns that a state binds, of a Drizzle table in PostgreSQL, PGlite or D1, whose
  setter writes the row; and what the authority says of what it follows: `follow` of its stats, and
  `REACTIVE_DIAGNOSTICS=on`, which writes them to its log; and `follow.client` of a `pg.Pool` beside
  a PGlite; and `./db`, `reactiveDb` and `migrate`, whose database the authority opens itself as it
  starts, and the `reactive dev` command, with `src/seed.ts` and `.data/`; and `reactiveDb` of a
  schema of SQLite's tables, D1's, a file in D1's shape on a machine of no D1 (`D1_FILE`,
  `.data/d1.sqlite`), and, with it, the D1 it reads deployed — a Worker's of its bindings, or
  `{ binding }`'s, and a Function's of what its runtime publishes — and the object the compile
  writes of the application (`.reactive/durable-object.mjs`, `ReactiveAuthority`); and an
  application's own refusal of an operation, `refuse(code, message?)` (`./server`), and what a page
  reads of it, `operationRefusal` (`./react`, `./next`, and `./outcome`), and the authority's errors
  told to the application, `onError(error, event)`, an option of `Engine`, `startAuthority` and
  `authorityObject` — whose hook is also given the object's environment,
  `onError(error, event, env)`; and the application's own session changed by a server operation:
  `changeSession(change)` (`./server`), the `sessionChange` option of `withReactiveState` and
  `--session-change` of the compile, and `SessionChange` (`./next`); and an operation prepared on
  the application's server — the `prepareOperation` option of `withReactiveState` and
  `--prepare-operation` of the compile, `OperationPreparation` and `OperationToPrepare` (`./next`),
  and `prepared()` (`./server`); and the roots a link's prefetch carries kept in the deployment's
  cache, by the reader's session — the `prefetchCache` option of `withReactiveState` and the
  adapter, `--prefetch-cache` of the compile, and `keptRootTag`, `expireKeptRoots`, `keptUserTag`,
  `expireKeptRootsOfUser` and `keptSessionOf`, which a kept root's entry asks inside its private
  cache (`./next`); and a D1 binding whose answers count each statement's own changes, not the rows
  the change log's triggers write beside them: `ownChanges(binding)` (`./own-changes`), which
  `reactiveDb`'s `orm` writes through; and a `'use server'` module registered by its file's name,
  `*.operations.ts` under the compile's source directory, though nothing imports it; and
  `followedDb(...follows)` (`./drizzle`), the database of one or more follows, of PostgreSQL's or
  D1's, that a host opening its own connections gives the authority, each follow bringing its own
  store, of the connection its `client` was last given; and D1's `follow.client` of a function that
  answers the binding of now or none (`client(() => binding)`, `src/sql/sqlite/late-binding.ts`),
  which a class of `authorityObject`'s connects in its constructor, of its environment: of none, a
  statement throws, naming the store, and the store reads no log; and the compile's `forget` Server
  Function, of a build whose roots the deployment's cache keeps, which a page calls on a notice of a
  view of its user's that changed, and which `renderRoot` hands its `LiveRoot` as it does `expire`
  (`RenderRootOptions.forget`); and a build that runs no authority, for Next.js to render alone —
  `authority: false` of `withReactiveState`, `--no-authority` of the compile, the loader's
  `authority: 'off'`, and `./next/no-authority` (`clientPart`, `renderPart`), which the roots it
  writes import; and that build of other frameworks' (vinext, rshono) — `./no-authority` and
  `./no-authority/client`, which its outputs import, `--app` optional of it, and
  `compileNoAuthorityProject` (`src/no-authority/compile-project.ts`) of a bundler's plugin — and
  the React Compiler's directives a component gives, `'use memo'` and `'use no memo'`, which the
  compile carries to its clients; and the selection of props in that build — `RootReads`,
  `renderTree`, the record `property-build.json`, `properties` of `compileNoAuthorityProject` — and
  the adapter's taking an application of `authority: false`, which it compiles and checks, building
  nothing of the authority's; and the loader of `next dev` of such an application, through the
  adapter, which compiles it before it answers and tells Turbopack what the compile read
  (`devProjectDir`, `devTsconfigPath`, `devRoot`); and the plugins of Vite and of Rspack of that
  build (`./vite` and `./rspack`, each `reactiveState`), and the loader's `devApp` and `devSkip`,
  which Rspack's rule gives — neither defines the build of the roots, and a route middleware in
  `app` is no form that build supports actively, as it is meant to work as Next.js alone; and Vite's
  plugin gives its server's bundle the build of the roots where it watched a production build load
  what the compile read as it read it (`src/vite/property-build.ts`), and the record's `resolutions`
  (`property-build.json` of its second form, `properties` of `compileNoAuthorityProject`); and
  Rspack's rule does the same of rshono's production build, of rshono's hook alone (its second
  argument, `RshonoBuild`: `isServer`, `isDev`), and keeps the runtime in the server's bundle
  (`externals`) (`src/rspack/property-build.ts`); and Waku's application through Vite's plugin, of
  no new API (`fixtures/waku-reactive-state`). A finding asks for more only where these do.
- Repository text — code, comments, tests, commit messages, the PR description — is in English.
  Commit messages carry no `Co-Authored-By` trailer, and PR descriptions no "Generated with" line.
- Others push to the branch too: fetch and fast-forward before you start, and read what came in.
- Never force-push or rebase a pushed branch. When `main` moves, merge it in
  (`git fetch origin main && git merge origin/main`). Before a push, check
  `git merge-base --is-ancestor origin/main HEAD`, and that the PR is still open
  (`gh pr view <n> --json state`): a push to a merged PR's deleted branch recreates it.
- The history is signed; sign your commits if your environment can.
- The word "todo" in a code comment fails lint (`no-warning-comments`), even inside a path.

## Handling a review finding

The reviewers on a pull request, bots and people, review every push by themselves. Run independent
sub-agent reviews in parallel with them. Divide compiler admission, state/update emission and
authority/runtime behavior between reviewers; rotate areas so implementation authors also receive an
independent review. Reproduce concrete findings before fixing them and distinguish failing
regressions from already-passing pins. Do not hold a ready, validated push for independent reviews.
Review the pushed head in parallel and ship additional findings in the next push so the bots can
start promptly.

1. Collect every finding on the head. Select inline comments by `original_commit_id`: GitHub moves a
   live comment's `commit_id` to each newer head.

   ```sh
   gh api --paginate "repos/arkorlab/reactive-state/pulls/<n>/comments?per_page=100" \
     --jq '.[] | select(.original_commit_id == "<full head sha>") | [.user.login, .path, .line, .html_url] | @tsv'
   gh api "repos/arkorlab/reactive-state/pulls/<n>/reviews" --jq '.[] | [.user.login, .commit_id, .submitted_at] | @tsv'
   ```

2. Write the test first and watch it fail on the unchanged sources: a row in
   `test/compiler-refusals.test.ts` for what must be refused, a test in
   `test/compiler-features.test.ts` for what must stay taken. A row that passes before the fix
   proves nothing about it — keep it only as a pin, and say so in the record.
3. Fix it in the module that owns the question (see "Where a finding lands"), as narrowly as the
   finding. Then add tests of the nearby forms the fix must not refuse.
4. Extend the package README where it lists what is refused — of "Dynamic sites", "What a state may
   start from, and a site be given" and "What a `shared` module may do"; "Updates" on what the
   server part writes — in the same terms as the code.
5. Decline a finding only for a reason the code or the package README gives, when "Settled
   decisions" below answers it, or when it needs code written to get past the checks ("Scope of the
   checks").
6. Never reply in a review thread, and never resolve one. The record is the commit message and the
   PR description.
7. Run the checks below, commit, read the commit back (`git show`), then push.

The loop ends when, on the same head, every reviewer has finished and no finding came. A push brings
its own automatic review.

## The record in the PR description

Keep one entry per round in the description's "Review rounds" list, in the form of the entries
there:

```md
- **Round N** (`<head>`; the base had not moved past `<main>`): the reviewers' K findings on
  `<previous head>`. Fixed, with tests that fail without it (… refusals; and what stays taken: …):
  - <Reviewer> P2: <what passed, and why that is wrong>. <what the code does now> (`<module>.ts`).
  - Not changed — <reviewer>: <the finding>. <why>.
```

A declined finding also gets one line in "Standing decisions (findings not changed)": a reviewer
reads the description, not older comments, and raises again what it no longer sees answered. Keep
the description well under 110,000 characters — a bot's review fails on one past about 125,000 — by
moving the oldest round entries, verbatim, into a PR comment linked from it. Write it with
`gh api -X PATCH repos/arkorlab/reactive-state/pulls/<n> -F body=@<file>`, then fetch it back and
compare. If you cannot edit the description, put the entry in the commit message's body and say so.

## Checks before a push

What a change touches is checked on the machine, and the whole in CI: a pass of the suites here took
some three quarters of an hour of one worker, and CI runs the suites of the repository in parallel,
in eight shards. Do not run the whole package's suite, or the whole Workers suite, before a push.

Once, from the repository root: `pnpm install --frozen-lockfile`. Then, from the root:

- `node_modules/.bin/oxfmt <changed files>` — every file you touch, markdown too.
- `node_modules/.bin/eslint --no-warn-ignored --max-warnings 0 <changed files>` and
  `node_modules/.bin/oxlint --max-warnings 0 <changed files>`. CI refuses warnings as well as errors.

From `packages/reactive-state`:

- `pnpm typecheck` — `tsc` of the package, of `src/cloudflare` and of `test/cloudflare`.
- The rows the change is about, failing first: `../../node_modules/.bin/vitest run
  test/<touched>.test.ts`, and the suites that read what it changed — of the Workers suite too
  (`../../node_modules/.bin/vitest run --config vitest.workers.config.mts test/cloudflare/<touched>.test.ts`)
  when `src/authority`, `src/cloudflare`, `src/sql/sqlite` or the protocol changes. A run here is
  also how to reproduce what CI reports, with `-t` on the row.

What no CI job runs, and so is run here before a push:

- The fixtures' compiled outputs, which they commit: in each of `fixtures/next-project-todo`,
  `fixtures/next-reactive-state`, `fixtures/next-reactive-d1` and `fixtures/next-reactive-drizzle`,
  `pnpm compile:check`. A build id is a digest of the files the compile parsed, of what it writes,
  and of the protocol's version (`compileWith`, `src/compiler/index.ts`). The files are the
  application's, and those of this package they import, which the compile parses with them:
  `src/framework/react.ts`, which each fixture's components import, and `src/program.ts`, of
  `next-project-todo` and `next-reactive-state`, which the compile parses as it reads each module
  a file imports for a member of the database a constant holds (`tableNames`).
  So a change of one of those, a comment's too, or of what the compile writes of an application,
  makes an output stale, and a change of the compiler that writes the same of the same files makes
  none: where a check says one is, `pnpm compile` and commit what it writes.
- When the log (`src/sql/capture.ts`, `store.ts`) or `client-pool.ts` changes, the suite of a real
  server, which PGlite's one session cannot stand in for:
  `REACTIVE_POSTGRES_URL=postgres://… ../../node_modules/.bin/vitest run test/postgres-*.test.ts`.
  The URL is of a superuser of a throwaway server: each test makes and drops a database, and
  `postgres-rows.test.ts` signs in as roles of no password.

## The whole, in CI

CI runs on every pull request, on its head as GitHub merges it into its base: the static checks
(`pnpm typecheck`, the package's `typecheck`, `pnpm format`, `pnpm knip`, the vocabulary check and
`pnpm oxlint-config:check`), the dependency audit, ESLint (`pnpm lint`), oxlint (`pnpm lint:fast`,
and with `--type-aware`), and the tests in eight shards (`pnpm test --shard=N/8`). A push runs it
again, and cancels the run of the head before it: read the reviews meanwhile.

- A pull request is not converged until CI passed on its head: say so in its description, with the
  head it passed on.
- Read a failure from the output of the job that failed — `Tests (N/8)`, or the lint job: it names
  each row that failed, with its error. A row outside this package may read what a change says here
  — an application's suite that reads a stream's bytes, a fixture's compiled roots: only the whole
  run finds those.
- A run that ends `cancelled` is no result: a newer push cancels the run of the head before it, and
  a job that runs past its time limit stops. Read its title, and run it again.

## What the linters here refuse

- oxlint's `max-lines`: 500 lines of code a file. Split by concern.
- Complexity 20 and sonarjs's cognitive complexity 15 a function; no nested conditional
  expressions; the simple condition first.
- `no-magic-numbers` allows 0, 1 and 2: name others in an `as const` object (`READS = { three: 3 }`).
- `import-x/no-cycle`: a helper two modules share goes in a leaf module (`binding-identifiers.ts`).
- No recursion where a loop does (`no-useless-recursion`), no `.filter()` in a `for…of` header, no
  bitwise operators.
- `no-restricted-types` refuses `object`: narrow with `typeof`. `different-types-comparison`: type
  parameters precisely.
- `prefer-set-methods`, but the TypeScript lib here types no `Set#union` and no iterator helpers:
  write loops (`unionOf`).
- `no-array-callback-reference`: `items.some((each) => isX(each))`, not `items.some(isX)`.
- `prefer-split-limit`: `path.split('.', 2)`. `prefer-string-raw` for backslashes.
  `no-template-curly-in-string`: in a test's source text, write `\${` inside a template literal.
- unicorn's class member order: private members before public ones; getters count as public.
- vitest cuts a `$what` test name near 40 characters; `-t` must match its start.

## The compiler's syntax trees

The compiler reads TypeScript 7.1's syntax trees (`typescript/ast`, through `typescript.ts`), and
no types but those the code writes. In that API every node has a getter for every child, so
`'parameters' in node` or `'name' in node` is true of any node and tells no kind apart: test the
kind (`isSignatureDeclaration`, `isBlock`). A signature's `parameters` is a list, an empty one too,
so it needs no `?? []`. A `BindingElement`'s `name` may be `undefined`, and a
`ShorthandPropertyAssignment`'s `name` needs `isIdentifier` before `.text`. So may a property's or
an index's `type` (`{ label }`, a member of any value), as TypeScript 7.1's RC and 7.1.2 type it. A
node decodes its `.text` anew on each read: in a loop, read it once. Import `isTypeNode` from
`type-nodes.ts`, which counts an expression with type arguments among the types as the walks expect;
7.1's `typescript/ast` one (the RC's, and 7.1.2's) leaves it out, and the lint refuses it.

## Where a finding lands

In `src/compiler/` unless named otherwise:

- The compile's layers, by value imports, which `test/compiler-layering.test.ts` holds apart: the
  component pipeline (`compile.ts`, `sides.ts`, `sites.ts`, the emitters) and the judgement of
  routes (`reach.ts`, `shareability.ts`, `shell-shape.ts`) import no code that answers, and ask what
  they need through the readings the loader holds (`Modules.readings`): `readings.ts` names each
  question, by its group — `shared`, `states`, `sharing`, `middleware`, `boundaries` — and
  `answering-readings.ts` names what answers by default: `sharing` the closed rules
  (`closedSharing`, `closed-sharing.ts`), `shared` the closed rule of such a module
  (`closed-settled.ts`), `states` the closed rule of what no JSON holds (`closed-json.ts`),
  `middleware` the closed rule of what both parts of a route middleware bind
  (`closed-middleware.ts`), and `boundaries` the closed rule of what reads an input nothing tracks,
  sharing's own (`closed-untracked.ts`).
  A `Reach` opens one session of `sharing` for its
  judgement (`Readings.sharing.open`, `SharingSession`; the rules' is `closedSession`, which opens
  beside them the walk of the facts past a call of an operation, `operation-past.ts`, of no code), of the
  answerer it is given or the loader's, and the judgement asks nothing beside it; what a reason says a
  module keeps, and what another module hands on of what a route reads, is worded in `kept-reason.ts`;
  a route middleware's statements are read for what nothing tracks of the readings too
  (`Readings.sharing.untrackedOf`), and what both its parts bind for what the code may write of it
  (`Readings.middleware`, which `middleware-alike.ts` asks, each answer with the refusal's words).
  `readings.ts` names no type of
  what answers, so that another answerer can implement it whole. A new question of an application's code
  is a member of `Readings`, never an import of what answers it; `index.ts` alone imports the loader
  (`modules.ts`). What one module's own syntax says — its directive, what it depends on, imports
  and loads, what it holds — is read once a parse: `module-summary.ts` (`Modules.summaryOf`),
  with `module-dependencies.ts` and `module-names.ts`.
- What makes a `shared` module answer otherwise each time, or on each side, and whether an import of
  one is written where the authority runs it: the closed rule, of the code's own syntax alone,
  `closed-settled.ts` (`closedUnsettled`, `closedIsWrittenAt`), which answers by those of sharing, of
  what nothing tracks (`closed-untracked.ts`) and of what a module writes in place (`writtenAt`,
  `closed-kept-declared.ts`). It leans the other way from them: there a doubt takes sharing from a
  route, and here it would refuse an application that worked, so a doubt is no finding, and a write
  is one only where what is written is plainly the module's (`closed-settled-writes.ts`). Of an import
  it leans as they do, as nothing heals a write of one: it is written by the forms of an import's
  alone too (`closed-settled-imports.ts`), the platform's methods that write what they are called on
  among them, which write a value the module plainly made of a class that holds them too
  (`ownWrittenAt`; what it made, `closed-settled-made.ts`). Its table is `test/closed-settled.test.ts`,
  a row a form. The analyses that answered both before it are deleted (M2's deletion).
  That a module reads `eval` or `Function`, or loads by `require`, makes
  it no `shared` one at all: `code-globals.ts`, as the loader tells what a module is (`modules.ts`).
- What a state the authority starts may be of, and a dynamic site's element be given: the closed
  rule, of the form of the expression alone, `closed-json.ts` (`closedNonJson`), whose refusals
  `json-checks.ts` writes (`checkJson`, and `checkSiteValue` of a site's element). It follows no name
  and no call and computes nothing, and takes what it does not show. Its table is
  `test/closed-json.test.ts`, a row a form. What it takes, the run time checks as it renders: the
  authority each state's start, each prop of a reactive component and each prop of a client part
  (`sentStart`, `instancePropsOf`, `sentProps`, `src/authority/tree.ts`, by `unsentIn`,
  `src/authority/canonical.ts`; what no JSON holds, and where, `src/authority/unsent-words.ts` says),
  and the root of a build of no authority each state's start (`statesOf`, `src/next/no-authority.ts`,
  by `toJson`, `src/runtime/json.ts`) and each start of React's `useState` (the guard the compile
  writes, `no-authority-root.ts`); what throws throws there. Which value a site measures is a `Proxy`
  nothing tells as it compiles (the compile asks of none). So a finding that a start of a further form
  compiles and fails at the render is no defect; one that the page is sent another value than the code
  made, with no error, is one of the run time's check. The analyses that answered both before it are
  deleted (M3's deletion). `numbers.ts` (what the code computes of numbers alone), by which they read
  too, stays for other checks, and tells no start of a state.
- What both parts of a route middleware bind that the code may write: the closed rule, of how each
  value both parts hold is read, `closed-middleware.ts` (`closedMiddleware`), with
  `closed-middleware-reads.ts`, in its own words. It follows no write, no call and no other name of a
  value. Nothing at run time compares the two copies, so what it does not know it refuses: a finding
  that it refuses an object nothing writes is no defect, and one that it takes a value whose two copies
  may differ is one. `middleware-alike.ts` asks it, and of which names; a
  name it does not ask about is taken (a known limit below). Its table is
  `test/closed-middleware.test.ts`, a row a form. The analyses it took the place of are deleted (M4's
  deletion).
- What the server part writes, and which states are local: `writes.ts` (`writtenIn`, `heldIn`),
  `frozen.ts`, `locality.ts`, `site-states.ts`, `sides.ts`.
- Dynamic sites and lists: `sites.ts`, `derive.ts`, `computed.ts`, `following.ts`, `frames.ts`,
  `bounded.ts`, `counting.ts`, `key-types.ts`, `kinds.ts`.
- Whether a route's document may be shared: `shareability.ts` (`judgeRoute`), `reach.ts` (what the
  code reaches), `reach-facts.ts` (the facts it holds of it), `closed-operations.ts` (which
  `'use server'` modules a module may call as it runs, and what a module of no directive exports
  again of one, or may by CommonJS), `closed-operation-calls.ts` (which reads of one are calls, of
  which of a module's code), `closed-rendered.ts` (what of a component's browser part runs as it
  renders: a list by names of the calls that run the function they are handed; its table is
  `test/closed-rendered.test.ts`), `operation-handing.ts` (what hands an operation on, and a
  function that opens with `'use server'` that is only handed on), `operation-past.ts` (what is
  found past a call, and what the modules there run as they load), `loaded-reason.ts` (what the
  reason says to do of what a module writes, as it loads, into what another module holds),
  `direct-eval.ts`
  (a direct `eval` a shell's root may write by), `known-exports.ts` and `known-reads.ts` (which
  exports of a package are no library read, and of which versions: "The list of known exports"
  below), `builders.ts` (Drizzle's
  modules that are no library to what the authority evaluates, and on what condition),
  `column-defaults.ts` (a function a column builder runs on a write — `$defaultFn` and its kin —
  which the check of what is untracked does not read),
  `closed-at-load.ts` (the closed rule of what a module runs as it loads that can read the database or
  make a query builder, which keeps the builders from being exempted), with `closed-at-load-values.ts`
  (which values are plain, so that a call of one passes, and whose code a call runs),
  `closed-at-load-calls.ts` (a call by its syntax, and how a reason names what one runs or hands on) and
  `closed-at-load-reach.ts` (which modules are apart, and which are read), `database-exports.ts` (which
  exports are the application's database), `database-handle.ts` (the names a file holds it by, a call of its Drizzle, a use of it
  Next.js renders), `closed-database.ts` (those names, read once of each file, and what a builder
  made),
  `application-modules.ts` (the
  files the application runs, which a `Reach` is given before any judgement), `drizzle-values.ts`
  (which calls are Drizzle's, which write nothing they are handed, and what a builder made, which
  is no state), `module-state.ts` (what a module holds
  that is state to a shared child and a shell: none of what a builder made, nor of what a maker
  answers), `drizzle-chains.ts`
  (which methods of a builder's value answer a builder's value, of which a constant of a chain
  holds one).
- What a name is declared of where it is read, three lookups that differ in what they follow:
  `nearest-declarations.ts` (the nearest declaration around it, enums and namespaces among them, for the
  hooks' order, the boundary and Drizzle's constants), `block-declarations.ts` (of a block or a module's
  top level, and what a pattern takes a name of) and `read-declarations.ts` (the import it is, or what the
  module declares of it). One could take the place of all; they differ at a `var` hoisted over a
  parameter, a `catch`'s variable and a namespace's body, so it is a change of answers of its own.
- What loads a module as it runs, by CommonJS's `require`: `load-specifiers.ts`. A call of the global
  where it stands loads what its first argument names (`callsRequire`), past what wraps it, a comma
  and the global object, and `module.require` too; any other read of it but what loads nothing —
  `typeof require`, the path `require.resolve('x')` answers, `require.main === module` — another name of
  it, `require.call`, `require.context`, `require.cache`, may load any module (`heldRequireIn`), as
  `import(name)`, `require(name)` and `import.meta.glob` may (`anyLoadIn`), and
  each who asks fails closed of it: the rule of what one module writes of another's takes its module to
  write any module there is, so that no document is shared (`closed-writes.ts`, `Written.possible`), and under a route
  middleware it is refused, in a page a guard's roots are read of (`checkLoadedFile`,
  `route-pages.ts`) and in a module either part reaches (`middleware-shared-imports.ts`). No such read
  is followed to what it loads, and a finding that one is refused is no defect. Its table is
  `test/closed-loads.test.ts`, a row a form.
- The authority at run time: `src/authority/` (`sites.ts`, `items.ts`, `replay.ts`,
  `canonical.ts`); the protocol, `src/program.ts`.
- What a client of a build of no authority is handed of its props: `root-property-consumers.ts`
  (what each root's clients read), `property-build-record.ts` (the record a framework's build
  checks), `src/runtime/property-selection.ts` (the selection),
  `src/runtime/element-selection.ts` (the walk of what a server part answers), and
  `src/next/no-authority-adapter.ts` (the adapter's check, and the rules of `next dev`).
- What `next dev` compiles of a build of no authority as a source changes: `src/next/loader.cjs`
  (the compile before it answers, and the files it tells Turbopack of) and `developmentRules`
  (`src/next/no-authority-adapter.ts`).
- What Vite's plugin and Rspack's rule compile of a build of no authority, and when:
  `src/vite/plugin.ts` (a build's compile, `vite dev`'s changes, a refusal's error),
  `src/vite/compile.ts` (the compile Node loads itself, whatever loaded the plugin: Vite's module
  runner of a configuration, Waku's, closes once it is read),
  `src/vite/watched.ts` (what `vite dev` watches, and of which change it compiles),
  `src/vite/stand-ins.ts` (which modules it answers with a root), `src/rspack/rules.ts`
  (the loader's options of Rspack's), `src/next/loader.cjs` (`devApp`, `devSkip`), and
  `src/no-authority/output-dirs.ts` (which of the bundler's output the compile leaves out).
- Whether Vite's plugin selects props of a build: `src/vite/watched-hooks.ts` (each other
  plugin's hooks it wraps, once of any number of builds — `load`, `transform` and `options` — the
  defines it takes, `inert`, and what each environment's build checks as it starts, `unwatched`),
  `src/vite/property-build.ts` (the plugins that may change a file the compile read,
  `KEEPS_READS`, the options of Oxc's transform it keeps, `KEPT_TRANSFORM`, the resolutions it
  checks, what it was told before the compile answered, the stand-in it writes the build's id in
  place of, `PENDING`, and the places it takes it back from), when the plugin starts a selection
  anew, of no preview's configuration (`src/vite/plugin.ts`, `configResolved`), and when it
  finishes one: once every environment's last build wrote its bundle, before a framework's own
  steps render of the server's bundle (`closeBundle`, `complete`, of `wrote`), or else once every
  environment is built (`buildApp`), and of a dev server's configuration a build starts, which
  keeps its selection; what the record names of each import:
  `src/compiler/property-import.ts` and `src/compiler/property-build-record.ts` (`resolutions`),
  and the digest of what the compile read of each file (`src/no-authority/compile-project.ts`,
  `properties.digests`).
- Whether Rspack's rule selects props of a build: `src/rspack/rules.ts` (of which build — rshono's
  hook's `{ isServer, isDev: false }` alone — and the rule of `externals` that keeps the runtime in
  the server's bundle), `src/rspack/property-build.ts` (each compiler's run: its compile, the
  checks of Rspack's options and of each module once built, what each file holds once it is done,
  and the server's bundle given the id once both are), and `src/rspack/watched-build.ts` (Rspack's
  own plugins it refuses, `CHANGING_PLUGINS`, the defines, the options of SWC's loader it keeps,
  `KEPT_SWC`, the rules whose loaders' options it reads by their ident, `rulesRefusal`, the loaders
  it keeps — rshono's by its package and prelude — and the resolutions it checks). The stand-in and the places it is written are Vite's and Rspack's alike
  (`src/no-authority/build-id.ts`), and so are the defines that read nothing
  (`src/no-authority/inert.ts`), a module's package and digest, and whether a module a request of
  the runtime's resolved to is this copy's own (`runtimeFileRefusal`,
  `src/no-authority/bundled-modules.ts`).

Each module opens with a comment saying what it answers. Doc comments here are declarative
("What …", "Whether …"); write new ones the same way.

## How the checks read code

- What a state the authority starts may be of is read of the expression where it stands alone: a
  constant, a helper's answer and what throws as it is computed are the run time's to report. Nothing
  the compile reads computes a value, or says what a call of the language's answers or throws.
- What both parts of a route middleware bind is read of the form of each read alone, a member at a time
  or not, wherever the read stands: no write is followed, and no name further than the middleware.
- A method named as text's, a number's, a pattern's or an array's, called on what the code does not
  show, is read as the language's, unless the code shows that what it is called on has a method of
  that name of its own (`closed-kept-owning.ts`).
- The checks of the server part's writes lean the other way: in doubt, they take the worst — what
  the server part hands to a call the compile cannot follow is taken for written. Of a `shared`
  module the closed rule takes a doubt, but fails closed in three places: a global it does not know
  makes the module unsettled, a method borrowed by `call` or `apply` writes what it is called for but
  where a list says it writes nothing, and one that names `this` by a variable writes it.
- Only states the authority evaluates are checked for JSON: a test's state must read a prop
  (`first`), or the check never runs.
- A shell's judgement reads code as the others do, by the closed rules, on the routes' `Reach`: its
  `Judging` tells it a shell's (`shell`) for what a module holds a value by (`closed-held.ts`)
  alone. The stricter walk the analyses judged a shell by went with them.
- A suite whose file does not name a shell compiles without judging one (`compiledApp`): the
  judgement is a third of a compile, and a test shard of CI stops past 20 minutes. A suite that
  reads a shell keeps it by naming it.

## The list of known exports

`src/compiler/known-exports.ts` names the exports of packages a route, a guard, a shared child and a
shell may read and stay every visitor's, each at the version its code was read at (the package
README, "What an application may import of a package").
Nothing at run time checks what a listed export does, so what a wrong entry shares it shares in
silence: the reading is the only guard.

An entry is added in this order, and by the maintainers' word alone — which package, and then what
the measurement says it changes:

1. **Install it**: an exact version in the root catalog (`pnpm-workspace.yaml`), the latest the
   release-age rule takes, as a devDependency of this package, and of the fixture whose variant
   imports it.
2. **Read it, by hand**: every module that any file its `exports` names reaches, whatever the
   condition, in it and in each package it loads. The claim is the entry's kind (`KnownKind`), that
   it keeps nothing of a call but its own answers, and that its modules write no global and read
   nothing that nothing tracks as they load, by which alone an import of its types alone, inline, is
   taken. Write in `test/support/known-readings.ts` the file each layer loads, each module with its
   digest and what the closed rules find in it, and, in the comment, why the claim holds all the
   same, with the lines.
3. **Run it**: `test/known-exports-installed.test.tsx` reads every entry so, and each export needs a
   test there that calls it of arguments frozen whole — of exports one function makes, as icons, one
   stands for the rest. One whose claim fails, or is in doubt, goes to
   `test/support/known-held-back.ts` with a suite that pins why, and to the maintainers.
4. **Measure it**: every application of the repository, the fixtures and the project fixture's
   variants, compiled with the entry and without. One that does not import the package does not
   move at all, and one that does and is refused for something else moves by its build id alone, as
   the compile reads the `package.json`. An application here must move by it, so a package none
   imports comes with a variant that does.
5. **List it**, after the report: the entry with every package its code loads but React
   (`dependencies`), the rows that move (`test/compiler-library-reads.test.ts`), and the package
   README's table. No row of what must stay refused moves, whatever is listed.

An entry's `version` moves only with a new reading, a patch's too: the suite asks that what the
catalog installs be the version the entry names, and that each digest be the one read. So a
dependency update that moves a listed package, one it loads, or one held back (`radix-ui`), reads it
again and moves the list, the readings and the package README's table with the catalog in the same
pull request, or leaves the package where it is. Never write the digests a failing run prints
without reading the modules they are of, and never widen the range the list takes, the patches of
the minor read (`isRead`, `known-reads.ts`), to make an application's version pass: that range is
settled.

## Scope of the checks

The compiler tells an application's honest mistakes from what the language gives each side. It is a
diagnostic for them, not a sandbox against code written to defeat it. A finding is fixed when:

- a program an application plausibly writes reaches it: a type a generic component writes, a cast,
  a class the application extends, a helper that assigns; or
- the compile hangs, or takes time that grows faster than the program does, on a program of that
  kind; or
- it is a security finding of what runs: what the authority, the edge or a session does with a
  request, a token or another tenant's data.

A finding of the security review on the compile's checks is held to the first line, not the third:
its label alone is no reason to fix it. Where a React
application plausibly writes the form — a helper or a hook that passes a value on, a pattern, a
condition, an object or a list of options, `async` and `await` — it is fixed. Where the form is
one React code does not write, it is a known limit, whatever the review calls it: 29 rounds of one
pull request each found another way to carry a value a module holds to a method that changes it, by
reading the checks and not an application.

That holds of the forms the checks follow in part already: a class of the
application's, a generator, a function borrowed by `call`, `apply` or `bind`, a member given again
after its object is written. A finding that asks for more of such a form is a known limit — it is
not what an ordinary React application writes, though an ordinary application of another kind
might.

Closed rules took the place of the analyses that followed an application's code, stage by stage, and
the analyses and their tools are deleted (M1's deletion to M5's). The rules answer
(`answering-readings.ts`):

- the judgement of sharing (M1);
- a `shared` module's determinism, and whether an import of one is written (M2);
- what a state the authority starts may be of, and a dynamic site's element be given (M3): the run time
  refuses what the rule takes of them;
- what both parts of a route middleware bind (M4): the rule refuses what it does not know, as nothing at
  run time checks it;
- what a component's client boundary reads that nothing tracks, which the checks of a plan ask of each
  node a render may skip or run again (M5, `changingAt` of `closed-untracked.ts`: the rule of sharing's
  own but for the methods of the locale and of local time, which answer a value alike at each render of
  one browser): a node the rule finds and no input changes keeps its unit with its parent, a coarser
  boundary and never a wrong one;
- what a module runs as it loads beside Drizzle's builders (`closed-at-load.ts`): the rule counts
  what it does not know, as nothing at run time checks it.

What is left that follows the code is the component pipeline's own checks. They stay as they are: what is
followed stays followed, and **no form is added to them, on a review's finding either**, a form an
application plausibly writes among them. Of what they follow, a finding is fixed only where:

- a check hangs, or takes time that grows faster than the program does;
- it is a defect of what runs — the authority, the run time, what the compile writes of a program
  it takes — a security finding of it among them (the third line above); or
- an ordinary application's module state reaches a shared document: what a module, or the isolate,
  keeps between calls is the one channel nothing checks at run time.

Any other finding of a form the checks do not follow is a known limit, recorded as below.

A closed rule is a list of the forms it takes, and refuses or declines the rest:
it follows no call, and a name no further than the function it stands in — but three, as far as the
file: a function of a module's top level that the module exports none of, by the reads of its name
there (`closed-browser.ts`); what a constant the code writes whole holds, by each name the file
gives it (`closed-part-uses.ts`); and a function of the module's own that it calls as it loads,
whose body runs then (`closed-at-load.ts`). Where a rule answers otherwise
than the analysis before it did, the difference is recorded, not closed by a form added to the rule: a form is
added to a rule's list only where it reads alone by the list's own argument — what the literal
shows, what the language's own method does — and an application of this repository needs it. But
what is shown to hold nothing of the application's that may change is no state, whatever makes it,
and needs no application here to say so: a number, a text, and what the language's own functions
make of those (`closed-made.ts`).

What a judgement asks, the closed rules answer so:

- What nothing tracks, and what runs in the browser alone: `closed-untracked.ts`, with
  `closed-browser.ts`. Of a module of Client Components the server renders, what nothing tracks is
  read outside what no render runs (`SharingSession.runsUnrendered`, `runsInBrowser`), a Server
  Function among it, and what a module keeps outside what the server never runs
  (`SharingSession.runsOffServer`): a Server Function's write is kept for the next
  request's render. A group of what a
  pattern matched last is read by the member's name, `$1` to `$9`, of whatever it is read off
  (`GROUPS`), as `RegExp` is reached by more than its name, `/a/.constructor.$1`.
- What a module keeps between calls: `closed-kept-declared.ts`. Each
  name its declarations show it to hold state by is kept, but a constant the code writes whole
  (`closed-whole.ts`, with `closed-immutable.ts`, what an expression alone shows, and
  `closed-imported.ts`, what an import names) and what a segment's file exports for Next.js alone to
  read (`closed-segments.ts`). Of a constant the code writes whole, each use is followed from the
  read outwards, and one that no list says only reads keeps it: `closed-parts.ts` says what a value
  holds of it, and where (`closed-part-places.ts`); `closed-part-uses.ts` walks, a step at a time
  (`closed-part-steps.ts`), by the form of syntax the value stands in (`closed-part-forms.ts`), a
  call's (`closed-part-calls.ts`, with `closed-kept-owning.ts`, what a method of a reader's name is
  called of that may own one: what a constant written whole shows, and fail closed, any method of
  `this`, of a member read off a class, a function or an instance of the application's or of a value
  given a prototype, and of what a call of the application's answers), a method's
  (`closed-part-methods.ts`), and what a function answers (`closed-part-answers.ts`, which asks the
  same of a method a function is handed to), while a method called as a template's tag,
  `` SEEN.push`${id}` ``, keeps it, as no list reads such a call; and the names it knows, of methods, functions, hooks
  and libraries, are those of `closed-kept-lists.ts`, and of the list of known exports
  (`known-exports.ts`): `closed-makers.ts` says which call of a library's answers no state
  (`MAKERS`, the list's `maker`) and which only reads what it is handed (the list's `reads`), by
  what is installed for the module that calls it (`KeptReading.known`), as one whose imports no
  judgement reads may hand a constant on too. Anything else a module holds — a function, a
  class, a component — is kept by what its top level gives a member of it that code may change, and,
  of a class, by a static method that writes a member of `this` or gives `this` another name, and,
  fail closed, by any code of its members that writes a member of a `constructor`, whatever it is
  read off, `self.constructor` of `const self = this`
  (`closed-kept-given.ts`); by its hand-out as the module loads to a function of the application's,
  which may give it one, or to any call beside one, `FNS.forEach(withCache)`, and to a promise's
  `then`, `catch` or `finally`, to `forEach`, as its function's `this` too, or to a timer — read
  fail closed: whatever may hold one, through a constant, a list, a loop or what a call answers,
  and a maker's answer itself, `attach(Theme)` of `const Theme = createContext(null)`, is
  kept, but what a builder of Drizzle's made, a table of an index among them, which the rule takes
  to hold none, and what a builder's call, a table maker's, or a builder's own changing method's
  of a name of what a builder made is handed, `relations(todos, ({ one }) => …)`,
  `REMAINING_SQL.mapWith((value) => Number(value))`, which it takes for no hand-out (`isBuiltValue`,
  `isBuildersCall`; a known limit below) — and by its read, by a name of the module's top level or
  of a block of it, within a function
  written in place that the language calls as the module loads, or one called where it is written
  within such a function, which may hand it anywhere (`closed-kept-handed.ts`, with
  `closed-handed-walk.ts`, the members read off what is handed, as a font's `variable` is text and
  its `style` an object); and by a write in
  place each time a function is called, or so within a loop as the module loads, and, as written,
  by what a promise's `then`, `catch` or `finally` is called of, a timer is handed after its
  delay, or a list's method is handed as its function's `this`, each time a function is called
  too (`closed-kept.ts`, with `closed-kept-names.ts` and `closed-kept-carried.ts`); a freeze is a
  write of what it is handed, `Object.freeze`, `Object.seal`, `Object.preventExtensions` and
  `Reflect.preventExtensions` (`WRITING_FUNCTIONS`), as another module that reads it then reads
  another value. What the
  language's own functions and methods make of text and numbers is `closed-made.ts`'s to say, and
  what it shows holds nothing of the application's is handed as nothing (`closed-kept-handed.ts`),
  `withCache(String(viewerName))`.
- What one module writes of what another holds, between calls and as it loads: `closed-writes.ts` —
  the writes in place of an import, a namespace's member or a global, and of a constant that stands
  for one (`originsOf`), and each use of another's constant the rule above keeps it by (`keptOf`) —
  with `closed-writes-holders.ts`, the module that declares what an import names through what
  modules export again, and `closed-writes-globals.ts`, a global by its name.
- Of a shell's judgement, a name of a module's top level its own code writes a member of or types
  members of: `closed-held.ts` — of a maker's answer, any member but `displayName`.
- Of a shared child's and a shell's, what a module holds by its declarations alone
  (`module-state.ts`): a constant of a maker's answer is none where what the maker is handed is none
  either (`isMade`, `closed-makers.ts`). As there every object a module holds is state, `as const`
  or not, so is one written in `createContext(…)`, which whoever reads the context is given; and,
  fail closed, so is `lazy` of a function that calls anything but `import()`, or reads a name that
  is none of its own, as what it answered first is kept.
- The application's database, the names each file holds it and its Drizzle by, what a builder made
  and whether the database's module reaches one — `closed-database.ts`, of `database-exports.ts`,
  `database-handle.ts` and `drizzle-built.ts` — and the operations a module may call —
  `closed-operations.ts`, with `closed-operation-calls.ts`, which reads are calls, and
  `closed-exports.ts`, what a module exports by the language's modules. The registration of routes and
  the refusals of every build read these too. Of a browser part they skip what runs elsewhere than as
  it renders (`closed-rendered.ts`), and a module that may export by CommonJS (`writesCommonJS`) may
  be any operation of each module it loads.
- What is found past a call (`calledPast`): the facts of the modules a call reaches, of no code
  (`operation-past.ts`).
- What a module runs as it loads, beside Drizzle's builders (`atLoadIn`): `closed-at-load.ts`. Each call
  the module makes then is read by what the name it is reached from is declared as: the language's, a
  package's, an apart module's and a builder's pass, and the rest counts. What passes is handed nothing
  that counts, so that what it answers may be called in turn; keep that, or a call of an answer is a
  hole. So a finding that the rule counts what does no harm is no defect; one that a query builder or
  rows of a module's load pass, in a form the package README does not list as not seen ("What a module
  runs as it loads"), is one. Its table is `test/closed-at-load.test.ts`, a row a form, with what the
  modules reach; `REACHES` there tells the modules a row imports apart.

Nothing checks at run time what a module keeps, so a form the rule does not know must never pass in
silence: a change of it adds an entry to a list, not an exception to the walk. Its checks are a
table, a row a form (`test/closed-kept.test.ts`), what several modules do with one another's
constants, asked of a judgement's session (`test/closed-kept-modules.test.ts`), and modules drawn at
random, each run beside code that writes into whatever it is handed, of which the rule must keep
each constant a call changed (`test/closed-kept-drawn.test.ts`): of a change of the rule, draw some
hundred thousand (`REACTIVE_DRAWN_MODULES=100000`).

A finding that needs code made to get past the checks is a known limit, not a defect: a getter, a
hook or a prototype that rewrites what the program reads, a type that refers to itself through
several steps, thousands of members, a cycle of modules whose cleanup code writes. It goes under
"Known limits" below, or into the pull request's Standing decisions, and the checks do not grow to
follow it. Where a form cannot be followed cheaply, refuse it rather than add machinery to follow
it: a refusal is a message the developer can act on.

## Known limits

Each finding declined under "Scope of the checks" is named in the Standing decisions of the pull
request that declined it, and moves here once that pull request lands on `main`.

- **A getter keyed by an action reference's own symbol.** A prop's
  nested object of `{ get [REFERENCE]() { … } }` has its getter run as the authority's walk asks
  whether it is an action, before the accessor would be refused. No application writes an accessor
  under that internal symbol (`Symbol.for('arkorlab.reactive-state.reference')`); the walk stays as
  it is.
- **A preparation of many sparse arrays sent over the object's RPC.** `isCarriedJson` walks each
  array in full before `fitsJson` refuses the value
  (413), so a few bytes on the wire can make the walk long. Only code calling the object's binding
  directly with a crafted value sends one: the framework's client sends `toJson`'s output alone,
  with no holes and of 4 KiB at most. An operation's arguments have the same exposure already.
- **A further way of carrying a value a builder made, that a module holds, to a method that changes
  it** ("Scope of the checks" above). Its 29 rounds
  followed each form a review named — helpers, patterns, conditions, objects and lists, promises,
  and in part classes, generators, borrowed calls and members given again — and each review named
  more. The analyses that followed them went with M1's deletion: the closed rules read such a
  method where the code calls it on a name the module holds the value by, a constant of the
  function's that names it, either answer of a condition or a loop's name over a list written
  there, an import of it, a member of its module imported whole, `fragments.COUNTED`, or a member
  of an object or a list the module writes whole that holds it by its name, `groups.COUNTED` of
  `const groups = { COUNTED }`, which keeps the object, and on nothing a call answers — a helper's,
  a static method's, a generator's — nor on a member of a module's whole another module exports
  again by a name, nor borrowed (the package README, "What a call hands a builder"). A finding of a
  further form was
  fixed where React code plausibly writes it, and was a known limit where it does not, a finding of
  the security review's too — and now no further form is followed at all ("Scope of
  the checks"). Declined so far:
  - **A generator that yields the steps of a list it is handed**:
    `function* steps(list) { yield* list; }`, then `steps([COUNTED])`. The list's
    elements are read where the generator's own code writes the list; one it is handed is not
    laid out. A reading of it was written and withdrawn, as it refused a loop over fragments of
    the caller's own beside an argument the generator only returns.
- **A library that writes a builder's value it is handed.** Code the compile does not read, handed
  what a builder made or a member of it, is taken to
  read it alone, as `createSelectSchema(projects)`, `z.enum(STATUS.enumValues)` and the framework's
  `reactiveDb(schema)` do — and, since M1's switch, so is a function of the application's it is
  handed, each time a function is called or as a module loads, whatever it does with it, as the
  closed rules follow no call (`mark(projects)` of a `mark` that writes `table.last`; the package
  README, "What a call hands a builder"): the compile cannot tell a library that reads from one that
  writes, and reading every such call as a write would take sharing from each of those. So is a
  function an object or a list the library is handed beside it holds, of the direct call and of a
  helper's alike (`mapValues(table, { visit })`, a refinement
  `{ title: (schema) => schema.min(1) }`): what the library hands its callbacks the compile cannot
  tell.
- **A `.catch` of a `then` that answers a value the tree reaches**:
  `void Promise.resolve().then(() => viewer).catch((target) => { target.last = id })`
  in a shell's root. The closed rules read what a promise's `catch` is called of as written by the
  function it is handed, and a `then`'s promise as what its function answers, fail closed
  (`closed-kept.ts`), though a `catch` is handed a rejection alone: the write is read as `viewer`'s,
  and the tree is no shell ("… reaches `viewer` of `viewer-store.ts`, which
  `components/team-hub.reactive.tsx` writes between calls"). It is not narrowed: reading which
  value a rejection holds would reopen what the further way above closed, a value carried to a
  method that changes it. The ordinary form keeps the shell:
  `requireProjectAccess(…).catch((error) => { error.message = …; throw error })`.
- **A write into a value the tree reaches where it is caught, thrown by a function** (a known limit;
  the closed rules' since M1's switch):
  `function inner() { throw viewer; }` and `async function load() { inner(); }`, then
  `void load().catch((error) => { error.last = id; })` in a shell's root, keeps the shell, and so
  does `try { await load(); } catch (error) { error.last = id; }`, of a function that throws the
  value itself too. The rules read no thrown value and follow no call: what a `catch` clause or a
  promise's `catch` holds of a call of the application's is no name a module holds. No React code
  throws a value a module holds to write into it where it is caught.
- **A function handed to a builder's call that the builder runs as a table or a view is made** (a
  known limit): the name function of `sqliteTableCreator((name) => …)`, which Drizzle runs at each
  `createTable(…)`; a table's columns given as a function, `createTable('post', (d) => ({ … }))` of
  create-t3-app's template, which it runs at the call with the column builders; `customType`'s
  `dataType()`, which it runs as a table is made; and a view's query given as a function,
  `app.view('v').as((qb) => …)`, which it runs at once with a query builder — none is read for what
  it may run as the module loads (`builderRuns`). So
  `sqliteTableCreator((name) => { void orm.select(); return name; })` shares, in the schema's module
  and from another module, and so does a body of the others that reads the database — of a view's
  query, the shared child and the shell too, which take a view a chain made (`sqliteView(…).as(…)`)
  for no state where it was a module's state that refused them. A table's name function and its
  columns, a column type's mapping and a view's query are pure in what an application writes (`` (name) => `app_${name}` ``, `(d) => ({ id: d.integer().primaryKey() })`,
  `(qb) => qb.select().from(todos)`); reading what a builder may run of each function it is handed,
  and when, would need a model of Drizzle's builders the reading does not have.
- **A helper's call of a function of a `'use client'` module** (a known limit). The judgement reads
  no such module from a helper of no
  directive, so what it reads, keeps or made as it loaded goes unseen in a route whose server part
  or guard reaches that helper (the package README, "A known limit: a `'use client'` module that a
  helper calls"). No ordinary React application writes the form: React refuses server code's call
  of a client module's function. A module of custom hooks is no such limit: the authority cannot
  load one, and the compile refuses an import that would load one — a component's server part's, a
  guard's, and a `'use server'` module's (`compiled-hook-imports.ts`).
- **An object or a list of builders' values a module holds**:
  `const timestamps = { createdAt: integer('created_at').notNull() }`
  spread into tables, `const STATUSES = ['open', 'done'] as const` of `text({ enum: STATUSES })`,
  `const TABLES = { projects, todos }`, and what a pattern takes of what `getTableColumns` answers,
  `const { secret, ...rest } = getTableColumns(todos)`, stay the module's state to a shared child
  and a shell ("… reaches `timestamps` of `schema.ts`, a module's state …",
  `compiler-builder-chains.test.ts`, `compiler-drizzle-schema.test.ts`) — where a constant of one
  builder's value — one call, a chain of the builder's own methods (`drizzle-chains.ts`), a name
  that holds one, a name taken of a member of the schema's whole, an exported `getTableConfig(…)`
  record, an `alias(…)` a module other than its table's exports — is none (`module-state.ts`). An
  object or a list is the module's own and may be written; telling that it never is needs a
  reading of every write, which the reading of a module's state does not make. The package README
  ("What a builder made is no state") names the way around it, a
  function that makes it anew at each call, `const timestamps = () => ({ … })` spread as
  `...timestamps()`, or a list written in place. A route's judgement is no longer of it: the closed
  rule of what a module keeps takes an object or a list written
  of builders' calls alone, each by a builder's own import and at a place of its own, and a pattern
  of keys alone of what `getTableColumns` answers, for written whole (`closed-whole.ts`), and reads
  each write of it where the code makes it (`closed-parts.ts`), a builder's value it holds holding
  itself at any place; one that holds anything beside, a `Map`, text, a method, a spread, a call
  through a constant, `todos.status.enumValues.map(…)`, stays kept by its declaration, and so does
  a pattern within a pattern of `getTableColumns`. Over-refusals
  of the route's judgement that stay (the same decision): a builder's call beside a name of what a
  builder made, `{ id: todos.id, total: count() }`, or beside another such object spread,
  `{ ...timestamps, deletedAt: integer('deleted_at') }`; a pattern of what a view's
  `getViewSelectedFields` answers; and such an object or list the schema's module exports, which
  the database's module hands the framework whole, `reactiveDb(schema)` ("… which `db.ts` hands
  on"), `as const` too. The package README says what to write instead.
- **What the closed rules do not read of what a builder made, nor of a shell's names** (M1's switch:
  a rule follows no call, and what a builder made is no state wherever it is handed). Each leaves a
  route, a shared child and a shell shared where
  it changes what a module holds: a function of the application's handed what a builder made, each
  time a function is called or as a module loads, that writes a member of it or calls a changing
  method of it, `mark(projects)` of one that writes `table.last`, `table.id.mapWith(String)`, a
  column a pattern takes of what `getTableColumns` answers among it, `mark(secret)` of
  `const { secret, ...rest } = getTableColumns(todos)`, and a member of either read off it and so
  handed, `mark(projects.id.config)`, `mark(secret.config)` (of a builder's value an object or a
  list written whole holds, `mark(X.createdAt.config)`, it is kept: such a value holds itself at
  any place); a changing method called on what a call answers,
  `counted().mapWith(Number)`, or borrowed, `COUNTED.mapWith.call(COUNTED, Number)`; a write through
  another name of a table in another module, `(listed as …).last = id` of
  `const listed = projects`, where a route reads the table by its own name; a write into the record
  `getTableColumns` answers, the table's own, `Object.assign(getTableColumns(projects), { … })`;
  and `db.todos.tags.set(…)`, a method of a member of a member of the database. Of a shell, a
  function its name is handed to that writes a member of it, `put(viewer, id)`, is not read either.
  The package README lists them where it reads them ("Writing through it", "What a call hands a
  builder", "A shell").
- **A function of the application's a builder was given, reached again through what the builder
  made** (the closed rule of what a module keeps): the rule takes what a builder
  made to hold no function of the application's, and a builder's call, a table maker's as it
  makes a table, and a builder's own method that changes what it is called on (`DRIZZLE_CHANGING`)
  called on a name of what a builder made, to call none of what it is handed with another
  (`isBuiltValue`, `isBuildersCall`, `closed-kept-handed.ts`); neither holds of every program. A
  function a builder was given by name, that what the table is then handed to gives a member, is
  not read: `instrument(notes)` of `text().$defaultFn(newId)`, of an `instrument` that writes
  `column.defaultFn.calls`, and so of what `mapWith(fn)`, `relations(todos, config)` and
  `` sql`${fn}` `` keep, handed on. So `COUNTED.mapWith(viewerName)` as a module loads hands
  `viewerName` nothing — Drizzle calls a decoder with what a row holds — and what the fragment
  keeps of it, handed on, is not read either. A function a
  table's maker was given is not read where the maker calls it, as it makes a table, with the name
  that call hands it: `createTable(viewerName, …)` of `sqliteTableCreator(withCache)`. Nor is a
  custom type's, called with the field's configuration as a column of it is made:
  `json('body', viewerName)` of `customType({ dataType: withCache })`. And `applyMixins(Card,
  [Mixin])` of `drizzle-orm`, which writes the class it is handed (`drizzle-values.ts`), is read as
  a builder's call. Each needs code that reaches into what a builder keeps, a function where a
  table's name or a field's configuration goes, or a helper of Drizzle's own classes that no
  application calls; reading what each builder does with what it is handed needs a model of
  Drizzle's builders the rule does not have. A method of a column or a table other than a maker's
  is no builder's call: `(notes.id as any).defaultFn(viewerName)` keeps `viewerName`.
- **A component that writes into a value it is handed** (the closed rule of what a module keeps):
  `function Row({ plan }) { plan.seen = true; … }` of
  `<Row plan={PLANS[0]} />`; what `useContext` answers of `createContext(OPTIONS)`; a reducer that
  writes into the state it was started of. The rule takes what an element is given, a context's
  first value and a hook's for read alone, as React's components write none of them, and follows
  none into the component. The analyses before it missed a prop so too.
- **A function that writes into an object declared `as const` it is handed** (the same decision):
  `rename(PLAN, label)` of `const PLAN = { label: 'Free' } as const`. TypeScript lets an object of
  `readonly` members, though no list, be handed where one that may be written is asked for; the rule
  keeps nothing by a hand-out of what is declared immutable.
- **A write into messages loaded as the code runs, by whatever they are handed on to** (found as the
  rule was written):
  `const MESSAGES = { en: () => import('./en.json').then((module) => module.default) }`, the form
  Next.js's guide of an application's languages shows, answers the document itself, which whoever
  calls it may write into. The rule keeps such a document, and a module of a name the code computes
  (`import(name)`), by a write in place where it is loaded alone (`closed-part-uses.ts`).
- **A primitive a function or a class holds by a member, given another value by another name of it**
  (the same rule): `mark(load, id)`, whose `mark` writes `load.last`, and `Object.assign({},
  { inner: holder }).inner.current = id` beside `holder.current = ''` of `function holder() {}`; and
  of a class's static method, `mark(this, id)`. A member of a function that code may change is state
  (`closed-kept-given.ts`), and one written by its own name, or by `this` of the class's static
  method, is kept; but a function is handed on everywhere, and counting each with a primitive member
  as state would refuse `Button.displayName = 'Button'`. So is a member a function of the
  application's gives one it is handed each time a function is called, `withCache(viewerName)` in a
  function's body: what such a function is handed as the module loads is state, but one is handed a
  function of the application's each time one is called everywhere, as a callback is, `sortBy(items,
  byName)`; and so is one a function of the module's own hands on that its top level calls,
  `function setup() { withCache(viewerName); } setup();`, and one a function written in place gives
  what it is handed as a library's call it is handed to calls it as the module loads,
  `each([viewerName], (fn) => { fn.cache = new Map(); })` of `lodash`'s `each`, as the rule follows
  no call. Where the language calls a function written in place as the module loads, or once after
  it — a list's method, `Array.from`, a promise's `then`, `catch` or `finally` and its executor, a
  timer — the rule follows no more than that call, and fails closed: what the call is called of or
  handed, of a promise's `then`, `catch` or `finally`, `forEach` or a timer, and the `this`
  `forEach` is handed, is handed to a function that may give it a member,
  `Promise.resolve(viewerName).then(…)`, `new Set([viewerName]).forEach(…)`, `[1].forEach(reset,
  viewerName)`; and each function or class of the module's own — a name its top level declares or
  imports, or one a block of its top level declares — the function written in place reads, or a
  function called where it is written within it, `[1].map(() => { (() => withCache(viewerName))();
  })`, is handed out, as it may hand it anywhere, `FNS.forEach((fn) => withCache(fn))`, `new
  Promise((resolve) => { withCache(viewerName); resolve(); })`, `{ const helper = withCache;
  [1].forEach(() => helper(viewerName));
  }`. Each time a function is called, what a promise's `then`, `catch` or `finally` is called
  of, what a timer is handed after its delay and the `this` a list's method is handed are read
  as written, and what `Promise.resolve` is handed is what it settles to, awaited (`RESOLVING`), and what
  `Promise.reject` is handed what its `catch` is handed,
  `setTimeout((fn) => { fn.last = id; }, 0, viewerName)`, `Promise.resolve(viewerName).then((fn) =>
  { … })`, `const fn = await Promise.resolve(viewerName)`, and so is what the
  list `Promise.all`, `Promise.allSettled`, `Promise.race` and `Promise.any` are handed holds — fail
  closed, the list and each of it (`BATCHING`), `const [fn] = await Promise.all([viewerName])`,
  `const fn = await Promise.race([viewerName])`, and what a promise's `then`, `catch`
  or `finally` settles to, of what it is called of and of what a function written in place it is
  handed answers, `await Promise.resolve().then(() => viewerName)`; a function such a
  callback hands on to the application's stays as above, `setTimeout(() => { withCache(viewerName);
  }, 0)` in a function's body. Of a loop at the top level, what a name carries is followed to a
  write, another name of it in the loop's body too: `for (const fn of FNS) fn.cache = new Map()`,
  `for (const fn of FNS) { const g = fn; g.cache = new Map(); }`. A `Set` made of a list is a copy
  of it, as `Array.from`'s answer is, and a `Map` a copy that holds each entry's key and value
  (`COLLECTING`), so a loop over one is read as over the list, as the module loads and each time a
  function is called, `for (const fn of new Set([viewerName])) fn.last = id`, and what a `Map`'s
  `get` answers as an entry's value, while a write into the collection writes nothing a module
  holds, `new Set(LABELS).add(label)`. A
  loop's own variable that holds the state itself, `for (const cache of [new Map()])
  { register((key) => cache.set(key, 1)); }`, is no such name: it is read as what its list holds,
  made there, and is kept by nothing. Nor is a hand-out read through a
  library's function that composes others, `flow([withCache])(viewerName)` of `lodash`, through the
  comma, `(0, withCache)(viewerName)`, or by a getter of what is handed, `withCaches({ get viewer()
  { return viewerName; } })`. So a function written in place and
  handed to a library's call keeps nothing: a table of Drizzle's, `sqliteTable('todos', { id:
  text().$defaultFn(() => crypto.randomUUID()) }, (table) => […])`, a test's `vi.mock(import('./x'),
  () => …)`; handed to the application's, it is kept, by the call.
- **An object given a list's changing method by a list** (the same rule):
  `const VIEW = { length: 0, push: NAMES.push }`, then `VIEW.push(name)`. A list's own member is
  read as what the list holds, and a call of `VIEW.push` as the object's own function, as the rule
  takes a function of an object written whole; `Array.prototype.push` itself is refused there.
- **A method of a reader's name of a parameter, of a `let` given its value after it is declared, of
  what `Object.create` makes, of what a `Map`, `Object.values` or a list's own method answers of the
  module's, of a list another module gives a method of its own or `Object.defineProperty` gives one,
  or of what `fetch` answers given another value on `globalThis`** (the same rule):
  `function run(target) { return target.includes(LIST); }`, handed an object whose
  own `includes` writes the list; `let api; api = makeApi(); api.includes(LIST)`; `Object.create({
  includes(…) { … } })`; `M.get('a')!.includes(LIST)` of `new Map([['a', api]])`,
  `Object.values(T)[0].includes(LIST)` of `const T = { api }`, and of `const APIS = [api]`,
  `APIS.at(0)!.includes(LIST)`, `APIS.find(…)`, `APIS.slice()[0]`, `for (const each of APIS)` and
  `APIS.forEach((each) => …)`, where `APIS[0]` and `const [first] = APIS` are read; of a member read
  off another name of a constant, or off a member read of one, `const holder = HOLDER;
  holder.api.includes(LIST)`, `const a = HOLDER.a; a.api.includes(LIST)`, and of a member of a name
  a pattern takes, `const { api } = HOLDER; api.inner.includes(LIST)`, `const { x, ...rest } =
  HOLDER; rest.api.includes(LIST)`; of an object of
  literals a member of a function's own object of literals holds, `tools.api.includes(LIST)` of
  `const tools = { api: { includes(…) { … } } }` in a function's body (the names to an object of
  literals are read, a member of a function's own is not); `ROWS.map(() =>
  LIST)` of `ROWS.map = function (read) { … }` in another module, or of `Object.defineProperty(ROWS,
  'map', { value })`; and `(fetch('x') as any).catch(() => LIST)` of `globalThis.fetch = …`. A
  method named as the language's, called of what the code does not show, is read as the language's
  ("How the checks read code"). What the code shows is read, and fail closed
  (`closed-kept-owning.ts`): an own method of a name a constant written whole shows, or an object of
  literals a name holds, or a name of a name in turn, `{ async load() { … }, ...overrides }`, `const
  alias = api`, an element of a constant's list by its index, `const api =
  APIS[0]`, and an element of a list its module writes into as it loads, `HOLDER[0]` of
  `HOLDER.push({ … })`, keeps what it is handed; and any method keeps it of a name a
  pattern of a variable or of a loop takes, `const { api } = HOLDER`, `const [api] = APIS`, `const {
  api = DEFAULT } = HOLDER`, `for (const { api } of HOLDERS)` — but a parameter's pattern, which is
  the language's as a parameter is — of `this` and `super` and a member
  of either, of a member read off a class, a function or an instance of the application's or taken
  of one by a pattern, `S.api.includes(LIST)`, `const { api } = S`, `S.api = …` after the class, of
  a value its file's code gives a prototype, `ROWS.__proto__ = API`, `Object.setPrototypeOf(ROWS,
  API)`, and of what a call or a construction of the application's answers, a member of it too,
  awaited, either of two of it, `getApi().includes(LIST)`, `(cache ??= makeApi()).includes(LIST)`,
  `const api = makeApi()`, a member read off a name given one, `HOLDER.api.includes(LIST)` of `const
  HOLDER = make()`, of either of two too, `globalThis.holder ??
  make()`, and so of what a function handed to such a method answers,
  `getApi().map(() => DATA)` — not the language's method of a value the code shows,
  `PATTERN.exec(text)?.[1]`. The analyses before it missed the parameter's, `Object.create`'s, the
  `Map`'s, `Object.values`'s, a list's element's and `fetch`'s alike, and kept the list another module
  gives a method, and the one `Object.defineProperty` gives one. Of what this keeps that they did
  not, see the next entry.
- **What the rule keeps that the analyses before it did not, by its defaults** (differences recorded
  for the gate of M1, `test/closed-kept.test.ts`'s `OVER_REFUSALS`): where a form is not followed,
  the rule takes it for kept. A method of a reader's name, or a list's or a promise's method handed
  a function, of `this`, of a class's static member, or of what a call of the application's answers,
  keeps what it is handed or what the function answers: `this.value.replace(SPACES, ' ')`,
  `S.label.includes(X)`, `fetchUser().catch(() => GUEST)` and `Loader.load().catch(() => EMPTY)` of
  a function or a static method that is `async`, `rows().map((key) => ({ key, icon: ICON }))`,
  `fetchRows().catch(() => EMPTY)`. What is handed as the module loads to the application's call is
  held whatever the call does with it: `register(PLANS.map(toOption))` keeps `toOption`,
  `initAnalytics({ uiHost: clientEnv.X })` and `configure({ locale: getLocale() })` what the call
  answers, though it answers what the language makes of text, `withCache(labelOf())` of
  `return String(viewerName)`, `onReady('x', () => 1)`, `router.get('/', () => 'ok')` and
  `new Job(() => {})` the call, `register(Array.from({ length: 3 }, (_, index) => index))` the call,
  as the function written in place is read as a function handed, `assertLabel(OPTIONS.labels[0]!)`
  the constant, and a pattern's default is read whole. A constant handed to `Promise.resolve`, which
  no list of the parts' names, is kept wherever the promise goes, `return Promise.resolve(EMPTY)`
  written nowhere (a caller's write of what it settles to leaks, which the analyses missed). Each
  time a function is called, what a promise's `then`, `catch` or `finally` is called of is kept
  though its function reads it alone, `await Promise.resolve(LABELS).then((each) => each)`, and so
  is what a timer hands its function after its delay, `setTimeout(show, 0, CONFIG.label)` keeps
  `CONFIG`; and a promise of a function of the module's given a member by `Object.assign` is read as
  a write of the function, `Object.assign(Promise.resolve(format), { status: 'fulfilled' })` keeps
  `format`, written nowhere; and what a promise that may be rejected with a constant settles to,
  written once it is awaited, keeps the constant,
  `await (missing ? Promise.reject(NOT_FOUND) : Promise.resolve({ … }))`, as a rejection is what
  `Promise.reject` is handed; and an entry of a `Map` made of a constant pair, written in a loop
  over it, keeps the pair, `for (const entry of new Map([ENTRY])) entry[1] = 'dark'`, as a `Map`'s
  entries are read as the pairs it was made of. Any name a pattern of a variable takes is read as
  owning any method (in place of the reading of the member it takes):
  `const { filters } = DEFAULTS; filters.includes(ITEM)`,
  `const [row, ...rest] = ROWS; row.includes(ITEM)`,
  `const { title } = items[0]; title.replace(SPACES, ' ')` and `const { 0: filters } = GROUPS` keep
  what they hand; and, by `BATCHING`, an object spread into what `Promise.all` is handed is held as
  what it settles to, `Promise.all([load(), { ...DEFAULTS }]).then(…)` keeps `DEFAULTS`. An object's
  own `valueOf` is read as the language's, of the object, and a class whose static method gives
  `this` another name is kept, `static create() { const self = this; return new self(); }`.
- **A changing method of the language's borrowed through `bind`, or `Function.prototype.call.call`**
  (the same rule): `Array.prototype.push.bind(NAMES)(name)`,
  `Function.prototype.call.call(Array.prototype.push, NAMES, name)`. A function borrowed where it is
  called, by `call` or `apply`, `Array.prototype.push.call(NAMES, name)`, of a constant too, `const
  push = Array.prototype.push; push.call(NAMES, name)`, and `Reflect.apply` of one, writes what it
  is handed as its `this`, whatever the function (`closed-part-calls.ts`), but
  `Object.prototype.hasOwnProperty`, which asks; a borrowed function is a form React code does not
  write ("Scope of the checks").
- **A name two modules a module exports everything of again show of other values, read by an import
  of it or a write of a namespace's member** (the same rule): an import of it,
  or a write of `ns.X`, is read as of the first module (`holdersOfName`, `closed-writes-holders.ts`),
  where the language shows none: an import of it fails as the module links, and `ns.X` is
  `undefined`. It refuses more, never less; the namespace's whole, as the walk reads it
  (`membersOf`), shows none of it.
- **A write of a place of a list another module moves, where the modules the application runs are
  not known** (the same rule; of a move each time a function is called, a fuzz's seed 1511611): what
  fills a list, and what moves it, as a module
  loads or each time a function is called, `H0.reverse()` of another module's list, is read of
  every module the application runs (`partsOf`), which a judgement given no roots does not know, so
  a write of a place of it there names the one place, and refuses less. Only a compile of
  `share: false` gives no roots, and it shares nothing (`routes.ts`).
- **A function of a package's that says `this`, put into a constant** (the same rule):
  `const bus = { items: [], add }` of `import { add } from 'mixins'`, then `bus.add(id)`. The code
  of a package is not read, and its export is taken for a function that writes no object it is
  called of, as `const Dialog = DialogPrimitive.Root` and an icon of a table are: of the
  application's own modules each is read, whatever way it is exported, and a method of a class's
  prototype is never taken.
- **A list given a method of its own after it is written, by a name of the language's** (the same
  rule): `LINKS.search = function (text) { this.last = text; }`, then `LINKS.search(text)`. An
  object so given one is kept by any call of it.
- **A pattern compiled anew** (the same rule): `WORD.compile(text)` of `const WORD = /a/`.
  `RegExp.prototype.compile` is of the language's annex for old browsers, and TypeScript marks it
  deprecated.
- **A module loaded by what `createRequire` answers, or by `const { require: load } = module`** (the
  same rule): neither is the global `require`, of which any read that is no call fails closed
  (`heldRequireIn`, `load-specifiers.ts`).
- **A function's member, or a builder's value, written through a module loaded as the code runs**
  (M5 changes nothing of it): `const { viewerName } = await import('./names')`,
  then `viewerName.last = user`, in another route's handler, and of `require('./names')` alike. Of
  such a module the rule follows the objects and the lists the code writes whole
  (`closed-part-uses.ts`), and nothing else it holds. No application writes the form.
- **An operation a component's browser part calls as it renders, by a call the list does not name**
  (M5, `closed-rendered.ts`; the analyses before it too, but for the first): `items[METHOD](() =>
  track())`, a function the part holds and calls, `text.replace(/a/, () => track())`, a promise's `then`,
  a getter. The call is unseen, and matters to no document: React refuses a server function called as the
  server first renders a part, at once or in a promise.
- **A member of a namespace another module exports again by a name**:
  `export * as tables from '@/schema'`,
  then `import { tables } from '@/barrel'` — `tables.todos` is not followed to the schema's table
  (`exported-bindings.ts` resolves no namespace re-export), so `isBuilt` takes it for no builder's
  value. `relations(…)` over it keeps sharing all the same, as a builder's call is no hand-out of
  what it is handed, whatever function a table was made with (the package README, "What a builder
  made is no state"), and a function handed
  `getTableColumns` as a parameter that deletes a member of `columnsOf(tables.todos)` shares, as
  the same of `schema.todos` does since M1's switch: the closed rules follow no call. A lender
  handed as a parameter is no form React code writes; following the
  re-export needs a resolver of its own.
- **A module of a file the compile read that no longer names an import the compile followed, on
  Rspack**: the check of resolutions
  (`followedRefusals`, `src/rspack/watched-build.ts`) compares each dependency that names a
  recorded request, and passes over one the module no longer names — as a `'use client'` module
  the server's components layer makes a reference to, and an import of types alone that
  TypeScript's transform drops, name none. Every other way an import's specifier changes is a
  loader's or SWC's, each refused unless named and of options kept, read of each rule as Rspack
  runs it (`rulesRefusal`, `KEPT_SWC`: no `baseUrl`, `paths`, `module.resolveFully` or
  `outFileExtension`).
- **The edge from a client reference to the browser's module, on Rspack**: Rspack's client entries
  import each Client Component by its
  absolute path, which no resolution the compile followed covers, so an alias of the browser's
  compiler alone from a client's file to another passes the checks. React's client manifest is
  keyed by the server's path, so the page fails as it renders ("Could not find the module … in
  the React Client Manifest"): a loud failure, not stripped props handed to another client.
- **A module of a resource query of a file the compile read, on Rspack**:
  `fileOfResource` keeps the query, so such a module — rshono's page proxy,
  `?rsc-server-entry-proxy=true` — is none of the files the compile read, and is not checked
  itself; the module of the file is, under the same rules. Only a rule conditioned on
  `resourceQuery` could make the two differ, which no application writes.
- **An application's own JSX runtime**: the compile reads no `jsxImportSource`, and Vite's plugin
  takes Oxc's `jsx` options, and Rspack's
  rule SWC's `jsc.transform.react.importSource`, as they are, so a runtime of another package
  (`@emotion/react`) is taken to hand each element the props its JSX gives it, as React's does. A
  runtime is handed the values the client's code passes it, which the compile reads: it reads no
  path of a prop the code does not hand it, and one that reads more is code made to.
- **A listed package changed where it is installed, that keeps its version.** The list of known
  exports (`known-exports.ts`) takes a package, and each one its entry
  says it loads (`dependencies`), by the name and the version
  its `package.json` gives, and refuses one a link leads out of every `node_modules` to. One changed
  in place keeps both — by `patch-package` or `pnpm patch`, or installed from a Git repository that
  says the same version. The compile reads no package's code, so it takes it for the one the list
  read.
- **A module of the application's that stands in for a listed one.** The compile resolves a
  specifier by the aliases of the `tsconfig.json` nearest
  the file that imports it, as far as it finds a file (`fileFor`, `src/authority/aliases.ts`), and
  takes a listed name it finds none of for the package installed. So each of these loads another
  module than the list read, and shares what that one keeps: `turbopack.resolveAlias` or webpack's
  `resolve.alias` of `clsx` in `next.config`; `paths: { clsx: ['./src/vendor/clsx'] }` of a
  `vendor/clsx.mjs`, or of a directory whose `package.json` names its entry by `module` or `exports`
  alone; the application's alias, for a file nearer another `tsconfig.json` that has none,
  `packages/ui`'s; `"browser": { "clsx": "./src/vendor/own.js" }` in the application's
  `package.json`; and an application itself named as a listed package, `"name": "cn"`, with
  `exports`. Before the list each was refused, as any package was. No ordinary application gives a
  module of its own a listed package's name; an alias to a file the compile finds, the form one
  would write, is read as the application's module.
- **A patch of a listed minor, taken unread.** The list takes the patches after the one read, of a
  0.x minor too, and a patch may change what was
  read: `cn` 0.3.3 changed its memo of arguments, and 0.5.1 what it answers. The suites read the
  version this repository installs alone.
- **`cn` of a call that a stack's overflow cuts short.** Cut as it numbers its
  modifiers anew, or makes room for more than 256 classes, it may leave its memo wrong, and later
  calls lose classes of their own caller's text, never show another's
  (`test/support/known-readings.ts`). Some 4,600 such overflows placed in React's render gave no wrong
  answer.
- **What a maker answered, handed on each time a function is called** (the makers of a shared child
  and a shell): `mark(Theme, id)` of `const Theme = createContext(null)`, whose `mark` writes a
  member of what it is handed. It is read as a function is that is handed on so (above): the rule
  follows no call, and a component is handed on everywhere. A write by its own name is kept,
  `Theme.last = id`, in its module or another; and a shell asks besides whether its module writes a
  member of it at all (`closed-held.ts`). Its hand-out as a module loads, `attach(Theme)`, is kept
  of the modules the judged code reaches, its own among them, and of no other:
  `const mark = attach(Theme)` at the top level of a route handler's module, whose `attach` gives it
  a list each request writes, is not read, as a function handed on so is not.
- **A loader that reads data, as the route reads it** (the makers of a shared child and a shell):
  `const Panel = lazy(async () => { const rows = await orm.select()…; return { default:
  () => <List rows={rows} /> }; })`. `lazy` keeps what its function answered first for as long as the
  isolate lives, so the route shares a document of the first read's rows, whatever is committed
  since; the function is given no request, so it is no visitor's data. The route takes every `lazy`
  and `next/dynamic` as it did before, and a child and a shell refuse one whose function
  calls anything but `import()` and its `then`, or reads a name around it, `db.todos`. No ordinary
  React code loads a component so.
- **The present, written by a date's format given no date.** The closed rule of what nothing tracks
  takes `new Intl.DateTimeFormat('ja-JP', { timeZone: 'Asia/Tokyo' })` for everyone's alike, and
  such a format writes the present where `format` or `formatToParts` is given no date. The rule
  refuses what the code shows: a call of nothing, of `undefined` written, of a spread, and a method
  taken off the format where it is made. It does not tell a date that is `undefined` as it runs — an
  optional prop, a name that holds `undefined`, `row.seenAt` of a row of none — nor a method taken
  off a name that holds the format and called of nothing later. Any argument may be `undefined`, and
  `day.format(row.createdAt)` is the form the decision takes; any `.format` read and not called may
  be a number's, `prices.map(PRICE.format)`. A shared document then shows the instant it was made:
  the clock, as of one render, and no visitor's data.
- **What a module writes as it loads, of another module's value, in forms the rule does not read**
  (M1's switch): through a typed array's view of its buffer,
  `const view = new Uint8Array(bytes.buffer); view[0] = 1;`; by a method of the application's that
  writes `this`, `counter.bump()`; and through what a function answers, `getContainer().orm = orm`
  (rows of suites that went with the analyses, `compiler-load-writes`, `compiler-database-exports*`). The rule of what one module writes of another's counts a write in
  place alone
  (`closed-writes.ts`): a write through a view is of no name the module imports, and the rule follows no
  call. A module's top-level code is given no request,
  so no visitor's data passes this way; what a shared document shows may depend on which modules
  loaded first. A freeze, a seal and what prevents extensions are writes of the list
  (`WRITING_FUNCTIONS`), `Object.freeze(services)`, and so is a changing method called as a
  template's tag, `` box.push`${id}` ``.
- **What runs of a function a package or a builder is handed as a module loads**:
  `KINDS.forEach(() => { found.push(orm.select()…); })` of a package's
  list, `sqliteView('v').as((qb) => …)`. The rule of what a module runs as it loads
  (`closed-at-load.ts`) reads no function such a call is handed, as `cache(async () => orm.select()…)`
  keeps it for later; a call of what the call answered counts where the function reads. Nor does it see
  a getter, an iterator or a coercion the language runs, or what a loop writes into a member,
  `for (TABLE.x of [orm])`; nor what a function of a module that reaches a builder alone makes where the
  answer of a package other than React and Next.js calls it, `memoize(makeBase)()`: such a package is a
  library, which keeps the route private itself, but where the list of known exports takes it. What such
  code makes a module holds by a name in nearly every form, which the rule of what a module keeps finds
  first.
- **An `.mdx` the code names, that writes**: `import Post from './post.mdx'` in a
  handler or a page, of a post that imports a module and writes it as it is drawn, or draws a component
  that does and that nothing else imports. The compile reads no `.mdx`: a route that draws one is not
  shared, by the module it cannot read, but another is told nothing of the write. No application of
  this repository writes one. Beside a load by a name the code computes,
  ``import(`@/content/${slug}.mdx`)``, no document is shared: what it brings may write any module
  (`anyLoadIn`, `load-specifiers.ts`). A name passes that ends in an
  extension of what holds no code, a closed list (`DOCUMENTS`: `.json`, a style's, a picture's). Any
  other ending fails closed, as a script's own extension may be left out,
  `` `./handlers/${kind}.handler` ``.
- **A document's name that an application gives a script**:
  ``import(`doc-handlers/${kind}.json`)`` of a package whose `exports` map `./*.json` to `./dist/*.mjs`, a
  link of such a name to a script, or a loader that makes code that writes of a document. The rule tells
  a document by its name alone and resolves no file of a name the code computes. No ordinary application
  names its scripts so.
- **Code made of text that writes** (the same decisions): `eval("box.viewer = 'private'")` in a module
  a handler loads, or an `eval` that gives a value a method that writes `this`
  (`compiler-late-eval-author.test.ts`, and `compiler-native-method-writes`, which went with the
  analyses). No application
  writes the form; the rule reads no text as code.
- **A function in an `on`-prop of the application's own component, which the component calls as it
  renders** (such props are the browser's):
  `<Control onValue={() => import(name)} />` of a `Control` that calls `onValue` as it renders
  (`compiler-browser-computed-loads.test.ts`, `compiler-routes*.test.ts`). The rule takes the value of
  an attribute of `on` and a capital, of any element or component, for the browser's code alone.
- **The frames and the words of an error no `catch` binds, in a `shared` module** (M2's gate): the
  closed rule of a `shared` module (`closed-settled.ts`) reads
  `stack`, `message` and an error's text of a name a `catch` binds alone, so `new Error('x').stack`,
  `(error: Error) => error.message` and `String(error)` of what a function is handed are taken —
  5,006 of the gate's 6,388 differences, nearly all of the generated `compiler-framed-*` corpus. The
  frames always differ between the sides, and the words of an engine's own error may; a site
  computed of such a helper shows the authority's text. In real code reading frames is rare, and
  every "error as text" difference measured of real code is a false finding of the analyses.
- **A one-argument `Date` of text the code does not write, in a `shared` module**:
  `new Date(row.createdAt)`, `Date.parse(text)` are taken, as a doubt is no finding there.
  Text of an instant, JSON's or of a zone, reads alike on both sides; text of no zone,
  `'2026-01-01T09:00'`, reads in each side's zone, alike on one machine and otherwise in production.
- **State kept through `this` in forms the rule does not read**: the rule reads
  a method of an object, a class or an instance the module holds — its own, or one a class the module
  declares by name extends — whose own code writes a member of `this`, changes one by a changing
  method of the language's, or names `this` or a member of it by a variable, by a pattern too, which
  it reads as a write, fail closed (so `const { base } = this` of a method that only reads refuses the
  module, where the analyses took it), called each time a function is called or borrowed by `call`
  or `apply` for a value the module holds (`ownMethodWrites`, `staticWrites`, `closed-settled-made.ts`;
  `lentWrite`, `closed-settled-imports.ts`; of `writesItself`, `closed-kept-given.ts`). It takes an
  instance a static field of its class holds, `Ids.shared.next()` of `static shared = new Ids()`, as
  what the module made is read of no class's field; an instance of a class a constant holds,
  `const Ids = class { … }` and `new Ids()`, as a class is followed by its declaration's name alone;
  a method that writes through another method of `this` it calls,
  `bump() { this.step(); }`, `this.#bump()`; a method called as a template's tag,
  ``counter.bump`x` ``; an object or an instance a function of the module answers,
  `const counter = makeCounter()`, or a constructor answers in place of the instance,
  `return { n: 0, bump() { … } }`; a class held under another name, `const Factory = Child`; and, of
  the kind's other forms, a write of another
  module's value through `[holder].sort()[0]`, a tagged template, `` box.set`${id}` ``, or an
  out-parameter, `encodeInto(text, box.bytes)` — the corpus's, of modules no site reads. Each is a
  method the rule follows no call into, or a name it follows no further than its function.
- **A `var` that declares a parameter again, which is one binding with it** (M2's gate). The lookup
  of names (`declarationOf`, `closed-kept-names.ts`) reads a name in a
  function's parameters past a `var` of its body that declares it again, to the scope around, and so
  for a global where none declares it. The rules ask it for a global (`globalNamed`,
  `closed-untracked-names.ts`), which answers none of a name in a parameter's own name or default
  that a parameter of the function declares (`parameterGives`) — not of one in a decorator or a
  method's computed name, which run in the scope around;
  the rules of what a module writes and keeps read it as it is, and fail closed
  through it: they catch the true write of `function rememberViewer(current = box) { var current;
  current.viewer = 'private'; }` only through that reading
  (`compiler-var-redeclaration-origins.test.ts`), and find a write that is none of
  `function f(current = box) { var current = { viewer: '' }; current.viewer = …; }`. Reading the
  parameter and the `var` as one binding, of the sources of both, is more than the lookup does.
- **`Object.isFrozen` and its kin taken off `Object`, or asked of it by another name** (M2's gate):
  `const { isFrozen } = Object; isFrozen(items)`,
  `const O = Object; O.isFrozen(items)`. The closed rule of a `shared` module reads the four names
  where they are read off the global `Object` or `Reflect` (`FLAGS`, `closed-settled.ts`), and
  follows no name that holds the global; the analyses refused a module that holds or hands it on. No
  application holds `Object` to ask whether its input is frozen.
- **What else the closed rule of a `shared` module takes of what differs** (M2's switch; the kinds
  of its gate's report). The rule reads a global
  where its own name is read, and a write where the code plainly makes it; the analyses that followed
  further refused these, and the rule takes them:
  - a global by another name, handed on or extended, `const { random } = Math`, `const Clock = Date`,
    `class Stamp extends Date {}`, `Reflect.get(Math, 'random')`, `Math[name]()`;
  - what the platform makes of its host: a `Request` of a path, `Response.redirect` of one, a `Blob` or
    a `File` of `endings: 'native'`, the random boundary of a `FormData` body, a `CompressionStream`
    of a format workerd holds not, a `File` of options the code does not write there, the `timeStamp`
    of an event a name holds, and a test of a global every side holds in part,
    `typeof SharedArrayBuffer`;
  - `Temporal`, but `Temporal.Now`, and a test of it: it is the language's own (`ALSO`,
    `closed-untracked.ts`), which a side may not hold yet;
  - the words of an error a `catch` binds by a name, read by a pattern, another name or a key the code
    computes, `const { message } = error as Error` (the gate's A1 counted the form);
  - a date a name holds, written as text, `String(date)`, and a property's descriptor of an input;
  - what a module keeps by a call or by a form that names no write: a function that writes what it is
    handed, `keep(CACHE, id)`; a count a function closes over, `const next = counter()`; a method
    bound to what it writes, `ROWS.push.bind(ROWS)`; an iterator, `IDS.next()`, or a stream's writer;
    a buffer transferred by options a name holds; a `let` of the module's a loop's head gives again,
    `for (last of rows)`; and a pattern of the flag `y` handed to `match` or `replace`, of flags the
    code computes, or imported.
- **What the closed rule of a `shared` module refuses that answers alike** (the same switch): a doubt
  is taken but in what it reads by a name alone or fail closed. So it refuses a module that asks
  `Object.isFrozen`, or one of its kin, of a copy it made or of a constant; calls a method of a name
  of the locale's on an object of its own, `box.toLocaleString()`; makes a class of `Intl` of a
  locale or a zone that a constant holds; borrows a method that writes nothing by `Reflect.apply`, or
  one that hands a function each element by `call`, `Array.prototype.forEach.call(ROWS, read)`; names
  `this` by a variable only to read it, `const { base } = this`; calls a method whose own class writes
  nothing by it, over a base's of that name that writes `this`, or a generator's that nothing iterates;
  makes a `Proxy` it hands no one; or
  compares a value with the global object. Each has an ordinary way to write it, which the package
  README names ("What a `shared` module may do"); none is written by an application of this
  repository.
- **What a member read off what both parts of a route middleware bind reaches of the language's
  own objects** (the closed rule of what both parts bind, `closed-middleware.ts`): the rule takes
  `params`, and a constant of an object or a list of
  primitives, read a member at a time, and does not read what a member it takes reaches. So
  `params.__proto__.x = 1`, `decision.constructor.cache = new Map()` and `roles.at.cache = 1` write
  the language's own prototype, constructor or method, of which the authority and the host each
  hold their own, and pass. No application writes into the language's objects through a value it
  reads; it is code made to get past the checks ("Scope of the checks").
- **Two names the context's pattern alone can make, which the split asks nothing about**
  (`checkContextDefaults`, `middleware-alike.ts`; M4's gate counted them, and the analyses were not
  asked either): a second name of the params, `{ params, params: again }`, where one part writes `again`
  and the other reads `params`; and a default that reads its object off one written there,
  `{ params: { view = { in: { mode: 'x' } }.in } }`, as the split asks of a default that is an object,
  a list or a choice of them alone. Each part's copy is its own, and a write by one is lost to the other
  in silence. No application writes either.
- **A date's format taken off a formatter a name holds, called of no date**, `const { format } = time` of
  `const time = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC' })`, then `{format()}`, or of a date that
  is `undefined`: it writes the present, which the rule of what nothing tracks does not find (the limit of
  sharing the package README names), and the analysis of a client's boundary before it did. Where a plan
  gives the code that shows it a unit of its own, the React Compiler's memo keeps the time of the render
  before, and the source's does not. `time.format()`,
  `format(new Date())` and `const { format } = new Intl.DateTimeFormat(…)` are found. So of an event's
  `timeStamp` read off a name, `new Error().stack` and the boundary of `new Response(new FormData())`, which
  no component shows.
- **What a guard keeps on the global object and the host reads**, `globalThis.hits = …` before `next` and
  `globalThis.hits` after it, or two modules that share a singleton by it, one the guard imports and one
  the host: nobody is asked (nor were the analyses). The authority and the host each have a global object
  of their own, so the host does not see what the guard wrote. Through a constant, `const g = globalThis`,
  it is refused.
- **What the closed rule of a route middleware refuses that nothing writes** (M4's gate): an object
  or a list both parts read, where one is handed whole to a function
  that only reads it, spread, copied, looped over, tested whole (`plan === null`), taken apart by a
  list's pattern or given another name; one that holds another; a primitive copied out of one the guard
  writes; a table written where it is read; and an object or a list a default of the context's pattern
  makes. Each has an ordinary way to write it, which the package README names ("What both parts of a
  route middleware may bind"); no application of this repository writes one.
- **A start that a build of no authority sends as a plain copy** (found at M3's switch; no suite and
  no record of its gate held it). `statesOf` of
  `src/next/no-authority.ts` copies a state's start by `toJson`, and `placed` a client part's props,
  which reads a `Proxy` through its traps and asks no array its prototype. So either that is a `Proxy`,
  or an array of a class that extends `Array`, reaches the page as the plain copy React's own Flight
  sends a Client Component, with no error, where the authority refuses it as it renders. Of these
  the analyses refused a start the code showed to be a `Proxy` alone: an array of a class, a
  `Proxy` an `async` loader answers, and a prop's, reached the page so before the switch too.
- **What the closed rule of a state's start leaves to the run time that is more than an error of the
  page's** (M3's gate): a constant of a module that throws as the
  module loads stops the authority from starting, as the registry imports every program, whether or
  not a page renders the component; and `Atomics.wait` of no time-out, called as a start, holds the
  authority's thread for good. With the authority, every other form the analyses refused and the rule
  takes fails the render that takes it, or is right. A promise that rejects as a start ends a Node
  authority's process, as it did before.

## Settled decisions

Answered in earlier rounds. Decline a finding one of these answers, citing the line of the
description's "Standing decisions":

- `localOf` and `LocalStateInput` are deliberate compiler/runtime entry points. The no-new-API rule
  concerns application-facing
  additions. Do not replace these entry points with a boolean `stateOf` mode solely to satisfy it.
- A `shared` function's own work before it answers (`'x'.repeat(count)`, a loop `Number(filter)`
  times) is the application's code; the compile neither bounds nor rewrites it.
- A `shared` function's Unicode data and numeric approximations are the application's to keep
  alike, as the README's "Dynamic sites" says. The stricter inline grammar's
  checks of `toUpperCase`, `normalize` or `Math.sin` are not imposed inside those helpers.
- Arithmetic, conversions and `Math`'s functions (`1 / count`, `Number(initial)`, `Math.sqrt(-1)`):
  the compile refuses `NaN` and `Infinity` as they are written, and computes nothing; the authority
  and the page refuse a number that is not finite where they meet it.
- A recursive state type, a function typed as an object: no type keeps them out; a site that reads
  one fails where it stands (`Unsent`).
- In a reactive component or custom hook, a read is a global only where nothing in the file
  declares the name (`scope.ts`), and no nested declaration may give a top-level name again —
  which `writtenIn` and `heldIn` rely on. A `shared` module permits local shadowing; its constant
  and kept-state checks must resolve writes in the declaration's lexical scope.
- `heldIn` reads a name two functions declare as one: that adds what a write reaches, never takes
  any away.
- A local state the authority started follows each value the authority renders of it until the page
  sets it; once set, it is kept across two
  roots of one session, and the application resets it by its key. Any call of its setter sets it,
  one that writes what it holds too. A view request leaves out of a site's inputs the states the
  page follows, which the authority renders of its own values.
- `crypto.randomUUID()` in the fixture: the fixture runs in secure contexts only.
- Code made of text by a key the compile cannot read is held as the module took it; by a name it can
  read, it is refused (`code-globals.ts`).
- A root's props reach the program through `frozenJson`, which writes them as JSON does.
