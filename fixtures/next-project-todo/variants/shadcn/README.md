# `shadcn`: the project fixture on shadcn/ui's stack

The project fixture as an application of [shadcn/ui](https://ui.shadcn.com) writes it: its class
helper `cn`, its `Button`, and icons of Lucide, in the root layout, on the public board and on the
public hub. It is the one application of this repository that imports those packages, and so what
the closed list of the exports the compiler has read (the package's README, on code
that reads a library) is measured by.

What it lays over the fixture:

- `src/lib/utils.ts` and `src/components/ui/button.tsx`: `cn`, of `clsx` and `tailwind-merge`, and
  `Button`, of `class-variance-authority` and `@radix-ui/react-slot`, byte for byte as shadcn/ui's
  registry gives the style `new-york`
  (`https://ui.shadcn.com/r/styles/new-york/utils.json` and `button.json`, read on 2026-12-15).
- `src/app/layout.tsx`: the fixture's frame, with two icons and `cn`.
- `src/app/hubs/[projectId]/layout.tsx`: around the public hub, a link back drawn as a `Button`
  (`asChild`) with an icon. The team's hub has no such layout.
- `src/components/public-board-layout.reactive.tsx`: an icon in the board's title, and
  `src/controls/copy-link.tsx`, a Client Component of two icons and `cn` that imports `client-only`.
- `src/components/public-board-stats.reactive.tsx`: the board's stats, a shared child, with an icon
  and a class `cn` makes of the counts. It makes it in the server part: the compile refuses a call
  of `cn` in the JSX of a reactive component, `className={cn(…)}`, as it does any call there of a
  module that is none of its `shared` ones.
- `src/components/board-link.reactive.tsx`: a child that reads no identity, a link to the board
  drawn as a `Button`, which `src/components/personal-workspace.reactive.tsx` renders.

The packages are the fixture's own dependencies, as a variant has no `package.json` of its own; no
other variant imports them, but the overlay on this one. The classes are Tailwind's, which the fixture does not install, so they
draw nothing: what a compile reads is the same.

## What the compile says of it

`packages/reactive-state/test/compiler-variant-shadcn.test.ts` pins each answer word for word, by the
list as it is (`packages/reactive-state/src/compiler/known-exports.ts`). Before the list was switched
on, on 2026-12-15, every read of the stack was refused:

| What                             | Before                                                  | Now            |
| -------------------------------- | ------------------------------------------------------- | -------------- |
| `/boards/[projectId]`            | the request's: `Globe` of `lucide-react`                | shared         |
| its stats, a shared child        | not one: `clsx` (in `lib/utils.ts`)                     | a shared child |
| `/teams/[projectId]/hub`'s shell | none: `ClipboardList` and `Wrench`, in `app/layout.tsx` | a shell        |
| `/hubs/[projectId]`'s shell      | none: the same                                          | a shell        |
| `components/board-link`          | no shared child: `buttonVariants`, what a call answers  | a shared child |

`Button` is `React.forwardRef(…)` and `buttonVariants` is `cva(…)`, each held at its module's top
level: React's `forwardRef` is a maker, whose answer is no state, and `cva` is one of the list's, so
nothing of the stack is refused. The two routes of `/projects` stay the request's, and the hubs'
documents too, for what the fixture itself reads: props beside the route's params, and the session's
identity.

## Not the style a new application is given

shadcn/ui gives a new application another style, of other packages: the overlay `shadcn-v4`, laid
over this variant, is of it (`../shadcn-v4/README.md`).

## Running it

The variant is laid over the fixture: its `src` over the fixture's `src`. The package's test
compiles it so, in a copy, and pins each answer:

```sh
pnpm exec vitest run packages/reactive-state/test/compiler-variant-shadcn.test.ts
```

No build of it has been run.
