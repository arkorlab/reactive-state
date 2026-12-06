# Compiler rules

What the compiler takes and what it refuses, by area. Each refusal names the file, line and column,
and says what the compiler read and what it takes instead. For the most common ones, with fixes, see
[Troubleshooting](../guides/troubleshooting.md).

The rules follow two principles:

- **Refuse rather than guess.** What the compiler cannot show safe, it refuses, with a message you
  can act on. Taking code it cannot check would be the bug.
- **A diagnostic, not a sandbox.** The checks catch an application's honest mistakes: a value that
  would leak to the browser, a write the authority would not authorize, code that answers otherwise
  on each side. They are not built to stop code written to defeat them.

## The component file

| Rule                                                                         | Refused as                                                                                  |
| ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| One function per file: the default-exported component                        | "A component file holds one function: the default-exported component."                      |
| A function, not a generator                                                  | "The component is a function, not a generator."                                             |
| Imports by your path alias (`@/…`), never relative                           | "`../db` is a relative path, which names another module from where the outputs are written" |
| No `import()`, no `import.meta.url`                                          | "The component imports nothing at run time, nor reads its own URL"                          |
| No `require`                                                                 | "`require` is CommonJS's, and the component's outputs are ES modules"                       |
| A type-only import is not read as a value                                    | "`LIMIT` is imported as a type, which has no value at run time."                            |
| A top-level name is not declared again inside the component or a hook        | "`db` is one of the top-level names of the component … declared again inside it"            |
| The compiler's own names are not used: `$`, `sites`, `useSites`, `__proto__` | "`sites` is a name the compile's outputs read within the component's code"                  |
| After the state, no decorators                                               | "After the state, the component decorates nothing"                                          |

## The server part and the states

| Rule                                                                                    | Refused as                                                                                                          |
| --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| After the states come only `const` declarations and one `return`                        | "After the state come `const` declarations, which the browser computes, and one `return` — nothing else"            |
| Every state is declared together, after the server part                                 | "State is declared in one run, after the code the authority runs and before anything the browser computes from it." |
| Nothing after the states awaits                                                         | "After the state, the component awaits nothing outside its own functions"                                           |
| The browser's part reads no value the server part computed                              | "`record` is computed in the server part, on the authority; the browser never has it."                              |
| The browser's part reads no server module (`db`, permission helpers, what imports them) | "`db` is `@/db`'s, a module only the authority runs"                                                                |

The server part is the write rule: the authority runs it again before each write through one of the
component's setters. That is why authorization may not stand after the states, where only the browser
would run it.

## Setters

| Rule                                                                                                                                         | Refused as                                                                         |
| -------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| Called only from a handler of an event a person dispatches (`onClick`, `onChange`, `onSubmit`, keys), or a constant function called from one | "The setter is called from the handler of an event a person's action dispatches …" |
| Not called while the JSX is built, nor from events that fire by themselves (`onLoad`, `onError`, `onFocus`, `onScroll`)                      | the same                                                                           |
| Not handed raw to an intrinsic element (`<input onChange={setTitle} />`), which would write the event                                        | "`setTitle` is … handed as it is to such an attribute of a component's"            |
| Handed raw to your own Client Component's prop: allowed                                                                                      |                                                                                    |

A field is writable only where its component uses its setter. A state bound without one is
read-only.

## Updates

An update is a function given to a field's setter: `setLikes((current) => current + step)`.

| Rule                                                                                | Refused as                                                      |
| ----------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| Reads the current value, captured values, shared modules and globals only           | "`bump` is `@/server-only`'s, a module only the authority runs" |
| Captures props, states' values, constants that are no function, a hook's parameters | "`step` is a function, which an update does not capture"        |
| What it captures is JSON the compiler can type, 4,096 characters at most            | refused where the type is not JSON; `TOO_LARGE` at run time     |

An update may read the clock or chance: the page's run is a prediction, and the authority's result
is what is committed.

## Local states and dynamic sites

A local state that a reactive child reads makes that child a **dynamic site**: the authority renders
it with the state's value, for the first render and every time the page changes it. So the authority
and the browser must agree on everything the site is computed of.

| Rule                                                                                                                                                                                                                  | Refused as                                                                         |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| A site's props are written out, not spread                                                                                                                                                                            | "a spread hides them. Write each prop out."                                        |
| A site is given no children between its tags                                                                                                                                                                          | "… is given its children between its tags"                                         |
| A state a site reads starts from a prop, a literal, or a shared module's function of those                                                                                                                            | "`count` starts from what the server part computes"                                |
| … not from a global that answers otherwise (`Date`, `Math.random`, `Intl`)                                                                                                                                            | "`count` starts from `Date`, a global the authority has not, or answers otherwise" |
| … not from a value that is not JSON or not finite                                                                                                                                                                     | "… which no JSON holds"                                                            |
| A site's props, its condition and a list's keys call only _settled_ shared modules                                                                                                                                    | "a shared module that answers otherwise each time, or on each side"                |
| A list's items are keyed, by what the item and the props give                                                                                                                                                         | "The key of a list …"                                                              |
| What a site's value is computed of is names, literals, templates, objects, arrays, property reads, calls of shared modules and of a value's methods, and operators; nothing that waits, assigns or runs anything else | the reason names what it read                                                      |

Local states no site reads are the browser's alone, like `useState`: their initial values are not
checked for JSON.

## Shared modules

A shared module is your module that imports only other shared modules or types, and makes no code
from text. It may be read anywhere: the server part, the JSX, handlers, updates, and what sites are
computed of.

It is **unsettled** when its code reads the clock, chance, the time zone, the locale, the platform,
or keeps something between calls. An unsettled module may be used anywhere but in what a dynamic site
is computed of. Unicode tables and floating-point approximations inside your helpers
(`toUpperCase`, `normalize`, `Math.sin`) are yours to keep alike.

Code made from text (`eval`, `new Function`, a loader) by a key the compiler cannot read is kept as
the module took it; by a name it can read, it is refused.

## Values the authority starts

What the authority evaluates as a state's first value must be JSON and must not throw. The compiler
refuses what the code shows: `Number('bad')` (not finite), `new Date()` (not JSON), a construction of
the language's or the platform's classes that throws. What it cannot tell, such as a prop's value or
what an unknown call answers, it does not refuse; the authority refuses a value that is not finite
where it meets it.

## Server operations

- A `'use server'` module's exported async functions are operations. A component calls one as a form
  action (`<form action={op.bind(null, id)}>`) or from a handler.
- A module named `*.operations.ts` is registered even if no component imports it.
- Arguments are JSON, or a `FormData` of text fields. See [Limits](limits.md).

## Route middleware

See [Route middleware](../guides/route-middleware.md#the-rules-the-compiler-holds-you-to): one
`await next()`, a guard that reads no request, parts that share nothing, and a page of one root.

## The build

- **Turbopack only.** A webpack build is not supported: the `*.reactive.tsx` rule is Turbopack's.
- **Next.js's own page extensions** only.
- **Cache Components on**, where sharing needs it.
- A `prepareOperation` needs your own `session`; `prefetchCache: 'remote'` needs `prefetch` and
  `session`.

## Known limits

The compiler follows what an application plausibly writes. It does not follow code written to get
past it, and some forms are read conservatively. These are documented in the repository's
[`AGENTS.md`](../../AGENTS.md#known-limits): types that go in circles, names assembled at run time,
values reached through aliases, methods the program replaces, and code that runs where the analysis
does not look (getters, `using` disposers, callbacks that mutate what they are called on).
