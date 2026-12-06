# Modules: what runs where

The compiler sorts every module a reactive component imports into a kind, by reading the module's own
file. The kind says where the module's code may run, and so what may read it.

## The kinds

| Kind           | How the compiler knows it                                                                                                                                 | Runs in                       | May be read by                                         |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------- | ------------------------------------------------------ |
| **component**  | its file ends in `.reactive.tsx`                                                                                                                          | the authority and the browser | rendered as an element                                 |
| **operations** | it opens with `'use server'`                                                                                                                              | the authority                 | called as a server operation; the browser holds a stub |
| **client**     | it opens with `'use client'`                                                                                                                              | the browser                   | rendered by name in JSX                                |
| **hooks**      | it imports `framework/react`                                                                                                                              | wherever its component runs   | the components that call its hooks                     |
| **shared**     | your module that imports only other shared modules, or types through `import type`; holds no JSX, no `import()` or `require`, and makes no code from text | everywhere                    | the server part, the JSX, event handlers and updates   |
| **server**     | it imports the package's server entry points, a Node built-in, `server-only`, `cloudflare:*`, another server module, or a `'use server'` module           | the authority                 | the server part only                                   |
| **element**    | `react`, `react-dom`, `next` and their subpaths                                                                                                           | as React and Next.js run them | rendered by name                                       |
| **package**    | any other package, or your module that imports one                                                                                                        | the side that imports it      | that side only                                         |

In the fixture:

- `@/db`, `@/auth`, `@/permissions` are **server**: they import `@arkorlab/reactive-state/server`.
- `@/actions/todos` is **operations**.
- `@/ui`, `@/controls/*` are **client**.
- `@/hooks/*` are **hooks**.
- `@/domain/*` and `@/navigation` are **shared**: plain functions and types, importing nothing that
  runs elsewhere.

## Shared modules

A shared module is the only code that both the browser and the authority run: in an update, in a
local state's first value, in a condition that chooses a dynamic site. It must answer the same on
every side, every time:

- it imports only other shared modules, or types through `import type` (an inline
  `import { type X }` still loads the module, which then counts);
- it holds no JSX, and neither loads nor makes code at run time (`import()`, `require`, `eval`,
  `new Function`);
- where a [dynamic site](reactive-components.md#reactive-children) is computed from it (its inputs,
  the condition it stands under, a list's keys), it must not read the clock, chance, the time zone,
  the locale, the platform, or what it kept from an earlier call. The authority and the browser both
  compute those, and must agree. A module that reads any of them is _unsettled_, and the compiler
  refuses it there, naming what it read.

```ts title="src/domain/todo-panels.ts"
// Shared: SSR and the browser start from the same value.
export function initialPanelsFor(selectedId: string): readonly TodoPanel[] {
  return selectedId === '' ? [] : [{ panelId: `initial:${selectedId}`, todoId: selectedId }];
}
```

Work a shared function does before it answers (a loop, a string it builds) is your code; the
compiler does not bound it. Unicode tables and floating-point approximations (`toUpperCase`,
`normalize`, `Math.sin`) are yours to keep alike on both sides when they are inside your helpers.

## Which side may read what

- The **server part** of a component may read every kind but a client module's values: it renders a
  client module's components by name.
- The **JSX and handlers** of a component with state may read props, states, setters, client modules,
  element packages and shared modules. Never a server module, never `db`, never a value the server
  part computed.
- An **update** may call shared modules and the language's globals, never a server module.
- **Server operations** run on the authority and may read server modules.
- A **client module** is the browser's: the server part may render its components by name, but may
  not read its values (`TextInput.name`).

A module read on both sides of a component would be imported whole into the browser, so the compiler
refuses a module that is server code but is read by the browser part. The message says which module
and which name.

## Operations modules nothing imports

A `'use server'` module named `*.operations.ts` is registered with the authority even if no component
imports it, so your own code can call its functions as server operations. Every named export of it is
registered.

## Imports the compiler refuses

- relative paths (`./ui`) in a component or a hook: use your alias (`@/ui`);
- `import()` at run time and CommonJS `require`;
- an import for its effect alone (`import '@/x.css'`, `import {} from '…'`), import attributes,
  `import defer` and `import source`;
- an import under a name the compiled outputs declare (`update`, `view`, `props`, …);
- `framework/*` other than `framework/react`;
- a value imported as a type only (`import { type TextInput }`) and then used as a value;
- `export *` in a `'use server'` module: export each operation by name.
