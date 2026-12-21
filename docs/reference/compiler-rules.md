# Compiler rules

What the compiler takes and what it refuses, by area. Each refusal names the file, line and column,
and says what the compiler read and what it takes instead. For the most common ones, with fixes, see
[Troubleshooting](../guides/troubleshooting.md). The package README holds the full rules, under
[The compiled subset](../../packages/reactive-state/README.md#the-compiled-subset); this page says
what each area comes to and where to read on.

The rules follow two principles:

- **Refuse rather than guess.** What the compiler cannot show safe, it refuses, with a message you
  can act on. Taking code it cannot check would be the bug.
- **A diagnostic, not a sandbox.** The checks catch an application's honest mistakes: a value that
  would leak to the browser, a write the authority would not authorize, code that answers otherwise
  on each side. They are not built to stop code written to defeat them.

A component is read in three parts: the **server part** (the statements before the first client
hook, or the whole body where there is none), which the authority runs as written for every render
and every write; the **states**; and the **browser part**, which becomes a Client Component. See
[A component](../../packages/reactive-state/README.md#a-component).

## The component file

Full rules: [What it accepts, and what it refuses](../../packages/reactive-state/README.md#what-it-accepts-and-what-it-refuses).

| Rule                                                                                                                                                                                                                                                                                          | Refused as                                                                                                                                                       |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Imports and one function: the default-exported component, `export default function Name` or `export default async function Name`; no generator, no type parameters; a name of 128 characters at most                                                                                          | "A component file holds one function: the default-exported component."                                                                                           |
| Props as one destructured parameter, each by its name or renamed, or none: no default, no rest, no second parameter                                                                                                                                                                           | "The component takes its props as one destructured parameter, each prop by its name or renamed …"                                                                |
| `useReactiveState` imported by name from `@arkorlab/reactive-state`, once                                                                                                                                                                                                                     | "`framework/react` is not a module of the framework: a component imports `useReactiveState` from `@arkorlab/reactive-state`, and the application's own modules." |
| Imports of your own modules by your path alias (`@/…`), never relative                                                                                                                                                                                                                        | "`../db` is a relative path, which names another module from where the outputs are written"                                                                      |
| No import for its effect alone (`import 'x'`, `import {} from 'x'`), no import attributes, `import defer` or `import source`                                                                                                                                                                  | "… imports a module for its effect alone, which runs on neither side the compiler can name"                                                                      |
| No `import()`, no `import.meta`, no CommonJS names (`require`, `module`, `exports`, `__dirname`, `__filename`)                                                                                                                                                                                | "The component imports nothing at run time, nor reads its own URL …"; "`require` is CommonJS's, and the component's outputs are ES modules …"                    |
| A server part Node can run with the types stripped: no `enum`, parameter property, decorator, `accessor` field, or `namespace` that holds a value                                                                                                                                             | the reason names what it read                                                                                                                                    |
| Each top-level name declared once, and not declared again inside; the compiler's own names are not declared: `$`, `part`, `sites`, `useSites`, `stateOf`, `localOf`, `slotOf`, `__proto__`; nor imported under a name an output declares (`evaluate`, `props`, `update`, `view`, `States`, …) | the reason names the name                                                                                                                                        |
| `'use memo'` and `'use no memo'` before the imports or at the top of the body are carried to the Client Components; any other string directive is refused                                                                                                                                     | the reason names the directive                                                                                                                                   |

With `authority: false` the file may also declare its own types, constants and functions: see
[A build without an authority](../guides/no-authority.md).

## The server part and the states

| Rule                                                                                                                                                                                                               | Refused as                                                                                                            |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------- |
| Each state is its own `const [value, setValue] = useReactiveState(initial)` (or `const [value] = …`); the call is the declarator's whole initializer; no `let`, no `var`, no two states of one key                 | the reason names what it read                                                                                         |
| A hook's call stands as a state does, in a statement of its own: not beside another declarator, in parentheses, called by `?.`, read of, an argument of another hook, or run inside a function the statement calls | the reason names where the call stands                                                                                |
| A state the authority evaluates starts from a value, never a function                                                                                                                                              | the reason names what it read                                                                                         |
| The browser part reads no value the server part computed, and no server module (`@/db`, permission helpers, what imports them)                                                                                     | "`record` is computed in the server part, which the browser never has, …"; a server module's refusal names the module |
| A library is imported on one side of a component: one the server part reads is refused in the browser part                                                                                                         | the reason names the library                                                                                          |

The server part is the write rule: the authority runs it again before each write through one of the
component's setters. Keep authorization before the first client hook, where the authority runs it;
`return null` after it hides nothing the browser already received. See
[Branches after the last hook](../../packages/reactive-state/README.md#branches-after-the-last-hook).

## The browser part

After the states come `const` declarations, standalone React `useEffect` calls and, after the last
hook, `if`, `else`, blocks and early returns; every path returns a value. The browser part can also
declare React's `useState` and `useRef`. It is a synchronous Client Component: no `await` outside its
own functions, no decorators, no `import()`.

| Rule                                                                                                        | Refused as                                                                                                                 |
| ----------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| After a state or another client hook: only `const` declarations, `useEffect` statements and value returns   | "After the state or another client hook, use only `const` declarations, React `useEffect` statements and value returns. …" |
| Hooks written at the top level, unconditionally (conditional, nested and optional effect calls are refused) | the reason names the hook                                                                                                  |
| Nothing after the states awaits                                                                             | "After the state, the component awaits nothing outside its own functions: …"                                               |
| A client render decision depends on at most one scalar input from the server                                | the reason names what it read                                                                                              |

## Setters

| Rule                                                                                                                                                                                        | Refused as                                                      |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| Called only from the handler of an event a person dispatches (`onClick`, `onChange`, `onSubmit`, `onKeyDown`, a component's own `onCheckedChange`…), or a constant function called from one | "… from the handler of an event a person's action dispatches …" |
| Not called while the JSX is built, from an effect, from a `ref` callback, or from an event that fires by itself (`onLoad`, `onError`, `onFocus`, `onScroll`, …)                             | the same                                                        |
| Handed as it is only to a handler prop of your own component (`<TextInput onChange={setTitle} />`), never to an element of the browser's, which would write the event                       | "… handed as it is to such an attribute of a component's …"     |

A field is writable only where its component uses its setter. A state bound without one is
read-only.

## Updates

An update is a function given to a field's setter: `setLikes((current) => current + step)`. Full
rules: [Updates](../../packages/reactive-state/README.md#updates).

| Rule                                                                                                                                          | Refused as                                                  |
| --------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| A function of the current value alone: synchronous, one parameter at most, no `this`, `await`, `yield` or JSX                                 | the reason names what it read                               |
| Reads its parameter, what it captures, `shared` modules and globals only                                                                      | the reason names the module or name                         |
| Captures top-level names: props, states' values, constants that are no function, a hook's parameters; never a handler's local such as `event` | "`step` is a function, which an update does not capture"    |
| What it captures is JSON the compiler can type, 4,096 characters at most; no function crosses                                                 | refused where the type is not JSON; `TOO_LARGE` at run time |

A setter called with any other value (`setTitle(event.currentTarget.value)`) is a `set`: the browser
sends the value and the authority checks it against the column. An update may read the clock or
chance: the page's run is a prediction, and the authority's result is what is committed.

## What a state may start from

What the authority starts a state from, and what a dynamic site's element is given, reach the page as
JSON. The compiler refuses what the expression itself shows no JSON holds, by a closed rule that
follows no name and no call: `undefined` or `void`, `NaN` and `Infinity`, a function, arrow function,
class or an object's method, `new` of any class (`new Date(at)`, `new Map(rows)`), a pattern, a
`bigint` or a symbol, and a hole in a list. Everything else compiles, and the authority checks each
value as it renders: a class instance, a non-finite number, a `Proxy`, an array of another prototype,
an element, a value nested more than 64 deep or that holds itself is refused there, the render fails
(500), and `onError` is told. The README lists both sides, with what to write instead:
[What a state may start from](../../packages/reactive-state/README.md#what-a-state-may-start-from-and-a-site-be-given).

For example, `new Date(row.createdAt)` is refused at the build (start from `row.createdAt`, and make the
date where it is shown), and `rows.find((row) => row.id === id)` compiles but is refused as it renders
where none is found (write `rows.find(…) ?? null`).

## Local states and dynamic sites

A local state that a reactive child reads makes that child a **dynamic site**: the authority renders
it with the state's value, for the first render and every time the page changes it. So the authority
and the browser must agree on everything the site is computed of. Full rules:
[Dynamic sites](../../packages/reactive-state/README.md#dynamic-sites).

| Rule                                                                                                                                                                                                                               | Refused as                                                                                                           |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| A site's props are written out, not spread                                                                                                                                                                                         | "… a spread hides them. Write each prop out."                                                                        |
| A site is given no children, between its tags or as `children`                                                                                                                                                                     | "… takes its props alone: what it holds between its tags, or as a `children` attribute, is JSX of the browser's …"   |
| A site stands in the JSX the component returns, or is the element a keyed `.map()` callback returns; not inside a handler or another function, not a list within a list                                                            | "… is rendered with values of the browser's … so the authority renders it at a dynamic site: once where it stands …" |
| A state a site reads starts from a prop, a literal, a global both sides hold, a `shared` module or what the server part declares of these; not from what it computes of the database                                               | "`count` starts from what the server part computes …"                                                                |
| What a site's value is computed of is names, literals, templates, objects, arrays, property reads, calls of `shared` modules and of a value's methods, and operators: nothing that waits, assigns, constructs or changes its array | the reason names what it read                                                                                        |
| A list's items are keyed, by what the item and the props give                                                                                                                                                                      | the reason names the key                                                                                             |

Local states no site reads are the browser's alone, like `useState`.

## Modules and sides

The compiler reads each module a component imports and classes it: `component`, `operations`
(`'use server'`), `client` (`'use client'`), `element` (`react`, `next`), `hooks` (imports
`@arkorlab/reactive-state`), `shared`, `server` or `package`. What each side may read follows from the
class: the server part reads `shared`, `server` and `package` modules; the browser part reads
`shared`, `client`, `element`, `hooks` and `operations` (through its stub), never a `server` module;
an update reads `shared` modules and globals. See
[Modules and sides](../../packages/reactive-state/README.md#modules-and-sides).

What the authority runs reads an export of a `shared` module and writes none: the authority runs that
code in its own copy, one for every session, so what a render wrote there would reach the next
session's page. The compile refuses the import where it, or a member of it, is written (assigned,
counted, deleted, or changed by a method such as `push`, `sort`, `set` or `add`); copy it, or keep the
value in a state. A route, a shell or a shared child that reads a package outside the README's list of
[what an application may import of a package](../../packages/reactive-state/README.md#what-an-application-may-import-of-a-package)
is rendered for each request; nothing fails.

## What a `shared` module may do

Both sides run a `shared` module in their own copy. What a dynamic site is computed of (its props, its
condition, a list's array and key, and a state it reads) may call such a module only where it answers
alike on both sides and at each call. The compiler reads that of the module's own syntax, by a closed
rule, and refuses a module that:

| Refused                                                                                                                                                                                                | Write instead                                                                                                                 |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------- |
| reads the clock or chance: `Date.now()`, `new Date()`, `Math.random()`, `crypto`, `performance`                                                                                                        | a parameter, `now - at`, `id`                                                                                                 |
| reads what one side alone holds, or tests for it: `window`, `document`, `localStorage`, `fetch`, `process`, `typeof window`                                                                            | a parameter, or a module no site is computed of                                                                               |
| answers of the time zone or the locale: `getHours()`, `toLocaleString()`, `localeCompare()`, `new Date(2026, 0, 1)`, `Intl` but a class made of a locale written there (and, of a date's, a time zone) | `getUTCHours()`, `YEN.format(price)` of `const YEN = new Intl.NumberFormat('ja-JP')`, `new Intl.Collator('ja').compare(a, b)` |
| answers the words of an error a `catch` binds, or the source or name of a function                                                                                                                     | words of its own                                                                                                              |
| asks whether a value is frozen (`Object.isFrozen`), or makes or reads a `Proxy`                                                                                                                        | a form that does not ask: the authority's inputs are frozen copies and the page's are not                                     |
| keeps state between calls: writes what its top level holds, a list or `Map` it holds, `this` of an object it made, a `g` or `y` pattern's `lastIndex`                                                  | `ROWS.toSorted(…)`, a value computed at each call, a pattern of no `g`                                                        |

It takes a doubt rather than refuse code that works; the README lists what it takes, as known limits.
Elsewhere (the server part, an update, the browser's own code) a module that answers otherwise is
taken. See
[What a `shared` module may do](../../packages/reactive-state/README.md#what-a-shared-module-may-do).

## Custom hooks

A custom hook is a `function` named `use…` in a `.ts` or `.tsx` module under the source directory that
imports `useReactiveState`. It runs in the browser; the compile writes a copy of the module. The
compiler refuses a hook module that:

- runs code as it loads (a statement that is no declaration), or uses CommonJS (`export =`,
  `import x = require()`);
- imports another hook module that imports it back;
- declares a hook that is `async` or a generator, renders JSX, reads a `server` module or a
  component, or calls itself;
- is imported by something the authority loads at run time: a server part's import, a route
  middleware's guard or a `'use server'` module may not load a module of hooks. Move the helper into a
  separate module.

See [Custom hooks](../../packages/reactive-state/README.md#custom-hooks).

## Server operations

- A `'use server'` module's exported async functions are operations. A component gives one to a form
  (`<form action={op.bind(null, id)}>`) or to a prop of a Client Component, as it is or bound; it
  never calls one itself while it renders.
- Each operation is exported by name: `export *` in a `'use server'` module is refused, and so is a
  name exported twice.
- A module named `*.operations.ts` is registered even if no component imports it, and must open with
  `'use server'`.
- Arguments are JSON, or a `FormData` of text fields. See [Limits](limits.md).

See [Server operations in a component](../../packages/reactive-state/README.md#server-operations-in-a-component).

## Route middleware

`src/app/**/middleware.ts` is split at its `await next()` into a guard, which the authority runs
with what it guards, and an envelope, which runs around each response. The compiler refuses a
middleware it cannot split whole: a guard that reads the request or Next.js, `next()` called twice,
in a condition or never, an object or list both parts read, an after part that does more than set
headers, and a catch-all, parallel or intercepting route under it. See
[Route middleware](../guides/route-middleware.md) and
[the README's rules](../../packages/reactive-state/README.md#route-middleware).

## A build without an authority

With `authority: false` (or `--no-authority`, or the `./vite` and `./rspack` plugins) the framework
renders each component, and the compiler refuses what only an authority runs: the authority's options,
a runtime import of `useReactiveState` (use React's `useState`), a field binding, a dynamic site, a
route middleware, a server part's import of `@arkorlab/reactive-state/server`, and the route a build
of the authority wrote. It permits what an authority could not carry: private declarations in the
component file, and a server-computed initial value for `useState`. See
[A build without an authority](../guides/no-authority.md).

## The build

- **Turbopack only** for Next.js. A webpack build is not supported: the `*.reactive.tsx` rule is
  Turbopack's.
- **Next.js's own page extensions** only.
- **Cache Components on.** The build adapter turns `cacheComponents` and `partialPrefetching` on where
  your config leaves them unset, and refuses either, or `experimental.useCache`, set `false`. Without
  the adapter, `withReactiveState` requires `cacheComponents: true` unless `share` is `false`. A build
  without an authority needs none.
- **No `turbopack.rules` entry of your own** for `*.reactive.tsx`.
- A `prepareOperation` needs your own `session`; `prefetchCache: 'remote'` needs `prefetch` and
  `session`.

## Known limits

The compiler follows what an application plausibly writes. It does not follow code written to get
past it, and some forms are read conservatively. Each closed rule lists its known limits under it in
the README, and the package's
[AGENTS.md](../../packages/reactive-state/AGENTS.md#known-limits) keeps the rest.
