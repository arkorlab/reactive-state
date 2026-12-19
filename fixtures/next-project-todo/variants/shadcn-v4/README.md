# `shadcn-v4`: the variant `shadcn` in the style a new application is given

An overlay on the variant `shadcn` (`../shadcn/README.md`), never compiled alone: the two files that
shadcn/ui writes otherwise in its style for Tailwind 4, `new-york-v4`, byte for byte as its registry
gives them (`https://ui.shadcn.com/r/styles/new-york-v4/utils.json` and `button.json`, read on
2026-12-15). Every other file is the variant's.

- `src/lib/utils.ts`: `export { cn } from "cn"`, a package in place of `clsx` and `tailwind-merge`.
- `src/components/ui/button.tsx`: `Button` of `class-variance-authority`, `cn` and `radix-ui`, whose
  `Slot` is a namespace (`Slot.Root`), and a plain function where `new-york` has `forwardRef`.

## What the compile says of it

`packages/reactive-state/test/compiler-variant-shadcn.test.ts` pins it beside the variant's own.

- **What it says of the variant**, where no `Button` is read: the board is shared and its stats are a
  shared child, `cn` of `cn` being one of the list's, and the team's hub keeps its shell.
- **`Slot` of `radix-ui` is none of the list's.** It was read, and held back
  (`packages/reactive-state/test/support/known-held-back.ts`): as Node loads it, which the authority
  runs in, a package beside it writes its helpers into the global object. So what reaches this
  `Button` is refused for it, the public hub's shell and the link to the board; the suite also
  compiles the overlay with it listed, and then both are what they are of the variant.

## Running it

The overlay is laid over the variant `shadcn`, which is laid over the fixture, each its `src` over
the one before. The same test compiles it, beside the variant's own cases:

```sh
pnpm exec vitest run packages/reactive-state/test/compiler-variant-shadcn.test.ts
```

No build of it has been run.
