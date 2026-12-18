# Notes for agents and contributors

For an agent or a person changing this repository — most often the compiler in
`packages/reactive-state/src/compiler/`, which decides what a `.reactive.tsx` component may be.
[`CONTRIBUTING.md`](CONTRIBUTING.md) is the general guide; this file is the part that is particular
to the code.

What the compiler accepts is a closed list of forms, specified in the package README
([The compiled subset](packages/reactive-state/README.md#the-compiled-subset)); it refuses the rest.
The package's own [`AGENTS.md`](packages/reactive-state/AGENTS.md) holds the rules in full: where a
finding lands, the scope of the checks, the known limits and the settled decisions. This file is the
short version of it, and where the two differ the package's is the current one.

## Constraints

- **Time to first byte comes first.** A page's first render stays one call to the authority, however
  deep its component tree; nothing here may add work before it — no extra round trip, no await on
  the way to the first byte.
- **Refuse rather than guess.** What the compiler cannot show safe to take, it refuses, with a
  message that says what it read. A refusal is a feature; taking code it cannot check is the bug.
  A closed rule is a list of the forms it takes: a form it does not list is refused or declined, not
  followed further. The checks are a diagnostic for honest mistakes, not a sandbox: see "Scope of the
  checks".
- **No new application-facing API** without an issue agreeing its shape first.
- Commits are signed; `main` refuses unsigned ones. A pushed branch is never rebased or
  force-pushed: when `main` moves, merge it in.
- The word "todo" in a code comment fails lint (`no-warning-comments`), even inside a path.

## Changing the compiler

1. Write the test first and watch it fail on the unchanged sources: a row in
   `packages/reactive-state/test/compiler-refusals.test.ts` for what must be refused, a test in
   `packages/reactive-state/test/compiler-features.test.ts` for what must stay taken. Where a closed
   rule answers the question, its own table is the place, a row a form (`closed-settled.test.ts`,
   `closed-json.test.ts`, `closed-middleware.test.ts`, `closed-untracked.test.ts`,
   `closed-kept.test.ts`, `closed-at-load.test.ts`). A row that passes before the change proves
   nothing about it — keep it only as a pin, and say so.
2. Change the module that owns the question (see "Where a change lands"), as narrowly as the case.
   A closed rule changes by an entry in its list, not by an exception to its walk: a form is added
   only where it reads alone by the list's own argument, and an application of this repository
   needs it. Then add tests of the nearby forms the change must not refuse.
3. Say it in the package README where it lists what is accepted and what is refused ("The compiled
   subset": "Dynamic sites", "What a state may start from, and a site be given", "What a `shared`
   module may do", "Updates"), in the same terms as the code. The README is the specification.
4. Run oxfmt and oxlint on the files you changed. CI runs the rest.

## What the linters here refuse

- `max-lines`: 500 lines of code a file. Split by concern, as `written.ts` came out of `settled.ts`.
- Complexity 20 and sonarjs's cognitive complexity 15 a function; no nested conditional
  expressions; the simple condition first.
- `no-magic-numbers` allows 0, 1 and 2: name others in an `as const` object (`READS = { three: 3 }`).
- `import-x/no-cycle`: a helper two modules share goes in a leaf module (`iterators.ts`). Imports of
  types alone are not counted.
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
- Vitest cuts a `$what` test name near 40 characters; `-t` must match its start.

## The compiler's syntax trees

The compiler reads TypeScript 7.1's syntax trees (`typescript/ast`, through `typescript.ts`), and no
types but those the code writes. In that API every node has a getter for every child, so
`'parameters' in node` or `'name' in node` is true of any node and tells no kind apart: test the
kind (`isSignatureDeclaration`, `isBlock`). A signature's `parameters` is a list, an empty one too,
so it needs no `?? []`. A `BindingElement`'s `name` may be `undefined`, and a
`ShorthandPropertyAssignment`'s `name` needs `isIdentifier` before `.text`. Import `isTypeNode` from
`packages/reactive-state/src/compiler/type-nodes.ts`, which counts an expression with type
arguments among the types as the compiler's walks expect; the one of `typescript/ast` leaves it
out, and the lint refuses it.

## Where a change lands

In `packages/reactive-state/src/compiler/` unless named otherwise. The package's `AGENTS.md`
("Where a finding lands") lists the modules one by one; this is the map.

- **The layers.** The component pipeline (`compile.ts`, `sides.ts`, `sites.ts`, the emitters) and the
  judgement of routes (`reach.ts`, `shareability.ts`, `shell-shape.ts`) import no code that answers.
  They ask through `readings.ts`, which names each question by its group — `shared`, `states`,
  `sharing`, `middleware`, `boundaries` — and `answering-readings.ts` names what answers by
  default. `test/compiler-layering.test.ts` holds the layers apart. A new question of an
  application's code is a member of `Readings`, never an import of what answers it.
- **The closed rules**, which answer those questions from the form of the code alone: the judgement
  of sharing, `closed-sharing.ts`; whether a `shared` module answers alike each time and on each
  side, `closed-settled.ts`; what a state the authority starts may be, and a dynamic site's element
  be given, `closed-json.ts` (its refusals' words, `json-checks.ts`); what both parts of a route
  middleware bind, `closed-middleware.ts`; what nothing tracks, `closed-untracked.ts`; what a module
  keeps between calls, `closed-kept.ts` with the modules named `closed-kept-*.ts`; what one module
  writes of what another holds, `closed-writes.ts`; what a module runs as it loads,
  `closed-at-load.ts`. Each has its table in `test/closed-*.test.ts`, a row a form.
- **What stays outside them:** what the server part writes and which states are local (`writes.ts`,
  `frozen.ts`, `locality.ts`, `site-states.ts`, `sides.ts`); dynamic sites and lists (`sites.ts`,
  `derive.ts`, `computed.ts`, `following.ts`, `frames.ts`, `bounded.ts`, `counting.ts`,
  `key-types.ts`, `kinds.ts`); which packages' exports are no library read (`known-exports.ts`,
  `known-reads.ts`).
- **A build that runs no authority:** `packages/reactive-state/src/no-authority/`, `src/vite/` and
  `src/rspack/` of it, and `src/next/no-authority*.ts`.
- **The authority at run time:** `packages/reactive-state/src/authority/` (`sites.ts`, `items.ts`,
  `replay.ts`, `canonical.ts`); the protocol, `packages/reactive-state/src/program.ts`.

## How the checks read code

- What a state the authority starts may be is read of the expression where it stands alone: a
  constant, a helper's answer and what throws as it is computed are the run time's to report. Nothing
  the compile reads computes a value, or says what a call of the language's answers or throws.
- What both parts of a route middleware bind is read of the form of each read alone: no write is
  followed, and no name further than the middleware.
- A method named as text's, a number's, a pattern's or an array's, called on what the code does not
  show, is read as the language's, unless the code shows that what it is called on has a method of
  that name of its own (`closed-kept-owning.ts`).
- The checks of the server part's writes lean the other way: in doubt, they take the worst — what the
  server part hands to a call the compile cannot follow is taken for written. Of a `shared` module
  the closed rule takes a doubt, and fails closed in the few places the package's `AGENTS.md` names.
- Only states the authority evaluates are checked for JSON: a test's state must read a prop
  (`first`), or the check never runs.

## Scope of the checks

The compiler tells an application's honest mistakes from what the language gives each side. It is a
diagnostic for them, not a sandbox against code written to defeat it. A finding is fixed when:

- a program an application plausibly writes reaches it: a type a generic component writes, a cast,
  a class the application extends, a helper that assigns; or
- the compile hangs, or takes time that grows faster than the program does, on a program of that
  kind; or
- it is a security finding of what runs: what the authority, the edge or a session does with a
  request, a token or another tenant's data.

Closed rules answer most of what a judgement asks (`answering-readings.ts`), and a closed rule is a
list of the forms it takes: it follows no call, and a name no further than the function it stands
in, but for three places the package's `AGENTS.md` names. What is left that follows the code is the
component pipeline's own checks. They stay as they are, and no form is added to them, on a review's
finding either. A finding of them is fixed only where a check hangs or takes time that grows faster
than the program does; where it is a defect of what runs, a security finding of it among them; or
where an ordinary application's module state reaches a shared document.

A finding that needs code made to get past the checks, or a form no list takes, is a known limit,
not a defect: a getter, a hook or a prototype that rewrites what the program reads, a type that
refers to itself through several steps, thousands of members, a cycle of modules whose cleanup code
writes. It goes under "Known limits" below, or into the pull request's Standing decisions, and the
checks do not grow to follow it. Where a form cannot be followed cheaply, refuse it rather than add
machinery to follow it: a refusal is a message the developer can act on. Nothing checks at run time
what a module keeps, so a form a rule does not know must never pass in silence.

## Known limits

The list is in the package's [`AGENTS.md`](packages/reactive-state/AGENTS.md#known-limits), one
entry for each family of forms, with an example; what an application sees of them is in the package
README ("The compiled subset" and "Limits"). A finding declined under "Scope of the checks" is named
in the Standing decisions of the pull request that declined it, and moves into that list once the
pull request lands on `main`. Do not copy entries here. The families, by what the compile does not
follow:

- A value a builder made (Drizzle's tables and columns, and what a maker answers), handed to a call, a
  function or a library that may write it.
- What a module keeps between calls, or writes of another module's value as it loads, in a form the
  closed rules do not read: state kept through `this`, a method borrowed through `bind`, a name two
  modules export again, a module loaded by what `createRequire` answers.
- What a start of a state or a prop is made of, which the run time checks as it renders: a start that
  compiles and fails there is no defect.
- What a bundler's build leaves to it (Rspack's client entries and resource queries, an application's
  own JSX runtime).
- The list of known exports: a listed package changed where it is installed with its version kept,
  a module of the application's that stands in for a listed one, a patch of a listed minor.

## Settled decisions

Questions already answered; the package's `AGENTS.md` ("Settled decisions") has the list as review
quotes it. A change that would reverse one of these needs an issue first:

- `localOf` and `LocalStateInput` are deliberate compiler and runtime entry points. Do not replace
  them with a boolean `stateOf` mode.
- A `shared` function's own work before it answers (`'x'.repeat(count)`, a loop `Number(filter)`
  times) is the application's code; the compile neither bounds nor rewrites it.
- A `shared` function's Unicode data and numeric approximations are the application's to keep
  alike on both sides. The stricter checks of `toUpperCase`, `normalize` or `Math.sin` that inline
  expressions get are not imposed inside those helpers.
- Arithmetic, conversions and `Math`'s functions of a page's values (`1 / count`,
  `Number(initial)`, `Math.sqrt(initial)`): the compile refuses what the code shows
  (`Number('bad')`); the authority and the page refuse a number that is not finite where they meet
  it.
- A recursive state type, a function typed as an object: no type keeps them out; a site that reads
  one fails where it stands (`Unsent`).
- In a reactive component or custom hook, a read is a global only where nothing in the file
  declares the name (`scope.ts`), and no nested declaration may give a top-level name again — which
  the checks of what the server part writes (`writes.ts`) rely on. A `shared` module permits local
  shadowing; its constant and kept-state checks resolve writes in the declaration's lexical scope.
- A local state the authority started follows each value the authority renders of it until the page
  sets it; once set, it is kept across two roots of one session, and the application resets it by
  its key. Any call of its setter sets it, one that writes what it holds too. A view request leaves
  out of a site's inputs the states the page still follows, which the authority renders of its own
  values.
- `crypto.randomUUID()` in `fixtures/next-project-todo`: that application runs in secure contexts
  only.
- Code made of text by a key the compile cannot read is held as the module took it; by a name it can
  read, it is refused (`code-globals.ts`).
- A root's props reach the program through `frozenJson`, which writes them as JSON does.
- The values an update's call captures are the page's to say, a prop's among them, as a `set`'s
  value is. The authority runs the registered update of the field's current value and of those
  values, and checks what it makes against the field; it neither computes the captured values again
  nor signs them. A bound the server keeps is the field's, or a server operation's (`SECURITY.md`,
  "What a write trusts the page with"). A finding that a page can send other captured values is
  this decision, not a defect.
