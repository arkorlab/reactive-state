# Modules: what runs where

The compiler sorts every module a reactive component imports into a kind, by reading the module's own
file. The kind says where the module's code may run, and so what may read it. The manifest the
compile writes records each module's kind.

## The kinds

| Kind           | How the compiler knows it                                                                                                                                       | Runs in                       | May be read by                                         |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------- | ------------------------------------------------------ |
| **component**  | its file ends in `.reactive.tsx`                                                                                                                                | the authority and the browser | rendered as an element                                 |
| **operations** | it opens with `'use server'`, or is named `*.operations.ts`                                                                                                     | the authority                 | called as a server operation; the browser holds a stub |
| **client**     | it opens with `'use client'`                                                                                                                                    | the browser                   | rendered by name in JSX                                |
| **element**    | `react`, `react-dom`, `next` and their subpaths                                                                                                                 | as React and Next.js run them | rendered by name                                       |
| **hooks**      | it imports `@arkorlab/reactive-state`                                                                                                                           | the browser                   | the components that call its hooks                     |
| **shared**     | your module that imports only other shared modules, or types through `import type`; holds no JSX, no `import()` or `require`, and makes no code from text       | everywhere                    | the server part, the JSX, event handlers and updates   |
| **server**     | your module that imports a Node built-in, `cloudflare:*`, `server-only`, the package's server entries (`./server`, `./db`, …), or a server or operations module | the authority                 | the server part only                                   |
| **package**    | a library, or your module that imports one, React or a `'use client'` module, holds JSX, or loads code from text                                                | the side that imports it      | that side only                                         |

In the fixtures:

- `@/db`, `@/auth`, `@/permissions` are **server**: they import `@arkorlab/reactive-state/db` or
  `/server`.
- `@/actions/*` are **operations**.
- `@/ui` and `@/controls/*` are **client**.
- `@/hooks/*` are **hooks**.
- `@/domain/*` and `@/navigation` are **shared**: plain functions and types, importing nothing that
  runs elsewhere.

## Which side may read what

- The **server part** of a component, and what a state the authority evaluates starts from, may read
  its props, its own declarations, and shared, server and package modules. A component, a client
  module or an element package is read as an element's type alone, and an operation is given or bound
  alone. Never a module of hooks, nor a state, a setter or a constant of the browser part.
- **JSX the authority renders** (the server part's, all of a stateless component's, a slot's) reads
  the props, what the server part computed, shared modules and globals.
- The **browser part** reads the props, the states, their setters and its own constants, and shared,
  client, element and hooks modules, an operation through its stub, and libraries the server part
  does not read. Never what the server part computed, and never a server module or `orm`.
- An **update** reads its parameter, what it captures, shared modules and globals.
- **Server operations** run on the authority and may read server modules.

A library is imported on one side of a component alone: one the server part reads is refused in the
browser part. A module read on both sides would be imported whole into the browser, so the compiler
refuses a server module the browser part reads; the message says which module and which name. See
[Modules and sides](../../packages/reactive-state/README.md#modules-and-sides).

## Shared modules

A shared module is the only code that both the browser and the authority run: in an update, in what
a dynamic site is computed of, in a state's start. Each side runs its own copy of it.

- It imports only other shared modules, or types through `import type` (an inline
  `import { type X }` still loads the module, which then counts).
- It holds no JSX, and neither loads nor makes code at run time (`import()`, `require`, `eval`,
  `new Function`).
- **What the authority runs reads an export of a shared module and writes none.** The authority has
  one copy for every session, so a write would reach the next render of any. `defaults.items.push(x)`
  is refused; copy it, `structuredClone(defaults)`, and write the copy, or keep the value in a state.

Where both sides must compute the same answer, the module is held to more: what a dynamic site is
computed of, the condition it stands under, a list's array and key, and a state the page starts that
a site reads may be computed by a shared module only where it answers alike on each side and at each
call. The compile refuses a module that, by its own syntax:

- reads the clock or chance (`Date.now()`, `new Date()`, `Math.random()`, `crypto`);
- reads what one side alone holds (`window`, `document`, `fetch`, `process.env`, a timer);
- answers of the time zone or the locale (`getHours()`, `toLocaleString()`, `localeCompare()`, `Intl`
  with a locale or zone written there);
- answers the words of an error a `catch` binds, or a function's source or name;
- makes or reads a `Proxy`;
- keeps state between calls (`count += 1`, `CACHE.set(key, value)`, `ROWS.sort()`).

It names the first of these it found. Elsewhere (the server part, an update, the browser's own code)
such a module is taken. The full list, with what to write instead, is
[What a `shared` module may do](../../packages/reactive-state/README.md#what-a-shared-module-may-do).

```ts title="src/domain/todo-panels.ts"
// Shared: the authority and the browser start from the same value.
export function initialPanelsFor(selectedId: string): readonly TodoPanel[] {
  return selectedId === '' ? [] : [{ panelId: `initial:${selectedId}`, todoId: selectedId }];
}
```

Work a shared function does before it answers (a loop, a string it builds) is your code; the
compiler does not bound it. Unicode tables and floating-point approximations (`toUpperCase`,
`normalize`, `Math.sin`) are yours to keep alike on both sides when they are inside your helpers.

## Libraries

The compiler reads the code of no package. A route, a route middleware's guard, a shared child or a
shell whose code reads a package is not one document for every visitor (see [Sharing and
caching](sharing-and-caching.md)), except for React, Next.js, the package itself, Drizzle's builders
where the authority runs them, and a closed list of exports whose code its authors have read, each at
a version: `clsx`, `tailwind-merge`, `cn`, `class-variance-authority`, `lucide-react` (an icon by its
name), `@radix-ui/react-slot` and `client-only`. Pin a listed package to a version the list takes: the
build says which version it found. See [What an application may import of a
package](../../packages/reactive-state/README.md#what-an-application-may-import-of-a-package).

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
- `framework/auth`, `framework/db` and any other `framework/…` path;
- a value imported as a type only (`import { type TextInput }`) and then used as a value;
- `export *` in a `'use server'` module: export each operation by name.
