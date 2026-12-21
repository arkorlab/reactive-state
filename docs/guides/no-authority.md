# A build without an authority

A `.reactive.tsx` component can also run with no authority at all: your framework renders its server
part itself, and the compile hands its client part to a Client Component. You keep the component
model and the compiler's checks, with React's own `useState` for local state, on Next.js, on
Vite-based frameworks (vinext, Waku) and on Rspack-based ones (rshono).

> [!NOTE]
> With no authority there are no persistent states, no live updates and no writes through fields:
> a page shows what the server part read when it rendered. Reach for the other guides
> ([Database](drizzle.md), [Deployment](deployment.md)) only where you run an authority.

## Switch it on

The switch is part of the compile, and each framework hands it to the compile its own way:

<!-- tabs -->

```ts title="Next.js"
// next.config.ts
import { withReactiveState } from '@arkorlab/reactive-state/next/config';

export default withReactiveState({}, { authority: false });
```

```ts title="vinext"
// vite.config.ts
import { reactiveState } from '@arkorlab/reactive-state/vite';
import vinext from 'vinext';
import { defineConfig } from 'vite';

export default defineConfig({ plugins: [reactiveState(), vinext()] });
```

```ts title="Waku"
// waku.config.ts: Waku has no App Router, so the plugin is told of none.
import { reactiveState } from '@arkorlab/reactive-state/vite';
import { defineConfig } from 'waku/config';

export default defineConfig({
  vite: { plugins: [reactiveState({ app: false })], resolve: { tsconfigPaths: true } },
});
```

```ts title="rshono"
// rshono.config.ts
import { reactiveState } from '@arkorlab/reactive-state/rspack';
import { defineConfig } from '@rshono/core';

export default defineConfig({
  deploy: 'node',
  // `rshono dev` writes `.rshono`, and `rshono build` `dist`: each leaves out both.
  rspack: reactiveState({ skip: ['.rshono', 'dist'] }),
});
```

<!-- /tabs -->

- **Next.js.** `authority: false` goes in `withReactiveState`; none of the authority's options
  (`database`, `session`, `sessionChange`, `prepareOperation`, `prefetch`, `prefetchCache`) may be
  given beside it. Then run `next dev` and `next build` through the build adapter (`NEXT_ADAPTER_PATH`,
  as in [Deployment](deployment.md#building-the-nextjs-app)), which compiles as a bundler's plugin
  does and adds nothing of the authority's, or run the compile's command before them (below).
  `reactive dev`, which starts an authority, refuses an application that says `authority: false`.
- **Vite** (vinext, Waku). The plugin from `@arkorlab/reactive-state/vite` goes before the
  framework's. Its options are the compile's: `src`, `out`, `tsconfigPath` and `app` (the App Router's
  `app` directory, `false` for a framework of none).
- **Rspack** (rshono). The rule from `@arkorlab/reactive-state/rspack` is the function rshono's
  `rspack` hook takes. Its options are the same, `projectDir` and `skip` (the directories the
  framework's other compilers write) besides.

The plugins compile as the build starts, and again as a watch reports a change; a refusal is the
build's error.

### The compile's command

Without a plugin, run the compiler yourself, with `--no-authority`:

```sh
node node_modules/@arkorlab/reactive-state/src/compiler/cli.ts src --out .reactive --no-authority
```

`--app` may be left out where your framework has no App Router. Where an `app` directory is there as
Next.js finds it, the compile is refused until you name it (`--app src/app`): it reads the directory
to refuse what only an authority runs there. Add `--check` to CI to fail on output that is out of
date. The authority's options (`--database`, `--session`, … `--prefetch-cache`) are refused with it.

## Write the components

A component is the file it was: the server part runs as you wrote it, in your framework, and its
client part is what comes after the first client hook. Use `useState` from `react` for local state:

```tsx title="src/components/counter.reactive.tsx"
import { useState } from 'react';

export default async function Counter({ start, label }: { start: number; label: string }) {
  const doubled = await Promise.resolve(start * 2);
  const [count, setCount] = useState(doubled);
  return (
    <section>
      <h2>{label}</h2>
      <button type="button" onClick={() => setCount((current) => current + 1)}>
        Count {count}
      </button>
    </section>
  );
}
```

A page renders it like any component: `<Counter start={3} label="Clicks" />`. A component without
client hooks runs entirely on the server, and the server part may return early.

- **Local state is React's.** A runtime import of `useReactiveState` (from the package root or
  `@arkorlab/reactive-state/react`), in a component, a custom hook or a module either re-exports, is
  refused: there is no field to bind. Custom hooks of React's own state stay in their modules, as in
  `fixtures/vinext-reactive-state`.
- **What reaches the browser** is what the client part reads: props, the initial values of its
  states, and slots (`children` and other node props, rendered on the server).
- **Server Actions** are your framework's: a `'use server'` module is handled as it handles one.

### Initial values from the server

A state may start from what the server part computed. The root reads the value once, and sends only
that:

```tsx title="src/components/profile.reactive.tsx"
import { useState } from 'react';

export default async function Profile() {
  const user = await Promise.resolve({ name: 'Alice', internalId: 42 });
  const [name, setName] = useState(user.name);
  return <input value={name} onChange={(event) => setName(event.currentTarget.value)} />;
}
```

Only `name` crosses; `internalId` stays on the server. The selected value must be a string, a finite
number, a boolean or `null`: an object, a list, a function or `undefined` cannot cross this way, so
select a field of it, or compute the value in the server part first. React keeps the state across a
route refresh; give the component another `key` to start it again.

### Private declarations in a component file

With `authority: false`, a component file may also declare its own types, interfaces, constants and
functions, beside the one default function. Each side gets the declarations it uses:

```tsx title="src/components/stepper.reactive.tsx"
import { useState } from 'react';

interface Input {
  start: number;
}

const settings = { step: 2 };

function advance(value: number) {
  return value + settings.step;
}

export default function Stepper({ start }: Input) {
  const initial = advance(start);
  const [count, setCount] = useState(initial);
  return <button onClick={() => setCount(advance(count))}>{count}</button>;
}
```

`advance` runs on the server for the first value and in the browser for each click. The rules for what
may be declared (props, data, icons, functions, dependencies) are in
[Private declarations in a component file](../../packages/reactive-state/README.md#private-declarations-in-a-component-file).

## What is refused

The compile refuses, where it stands, what only an authority runs:

- the authority's options, in `withReactiveState` and on the command line;
- a dynamic site: a reactive component rendered with a local state's value, which an authority would
  render again as the state changes;
- a runtime import of `useReactiveState`, and any field binding (`db.<table>.where(…)`);
- an import of `@arkorlab/reactive-state/server` in a server part: `requireUser()` and `currentUser()`
  need an authority. A module of yours that reads one is imported as it is, and throws where it is
  called. Read the request with your framework's own functions (Next.js's `cookies()` and `headers()`);
- a route middleware (`middleware.ts`) in the `app` directory, which would run nowhere and leave its
  routes unguarded: check the request in the page, or in Next.js's `proxy.ts`;
- the route a build with an authority wrote into `app/` (`api/reactive-state/[...path]/route.ts`):
  delete it, and any directory it leaves empty.
- Next.js's `experimental.taint`: the root hands its Client Components the props and states as
  copies, as JSON carries them, and React refuses a tainted object by its identity, which a copy does
  not have. `withReactiveState` and the adapter refuse the setting, in the config the adapter is
  handed and again in the config your host's own adapter (`REACTIVE_STATE_PLATFORM_ADAPTER`) returns,
  so nothing tainted reaches the browser unrefused. The Vite and Rspack plugins read no such setting:
  keep what must not reach the browser out of what a server part hands its client.

What the other builds hold to still holds here: the compiler's own checks of a component
([Compiler rules](../reference/compiler-rules.md)).

## Fixtures and the full account

The repository holds one fixture of each: `fixtures/vinext-reactive-state` (built and served on Node
and in workerd), `fixtures/waku-reactive-state` and `fixtures/rshono-reactive-state`. The package
README's [A build that runs no authority](../../packages/reactive-state/README.md#a-build-that-runs-no-authority)
has the whole account: what the roots write, what a bundler plugin must keep unchanged, and how each
compile is skipped when nothing it reads changed.
