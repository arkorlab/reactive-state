import { isValidElement, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { renderTree, type RootReads } from '../src/next/no-authority.ts';

/**
 * A root of a build that runs no authority, of a React that can taint a reference
 * (`experimental_taintObjectReference`: its experimental build, which Next.js takes of
 * `experimental.taint`): React refuses to hand a tainted object to a Client Component by its
 * identity, which a copy has none of, so the root keeps nothing of a prop to the paths read — what a
 * Client Component is handed is the value its server part handed it, the object React checks.
 */

vi.mock(import('react'), async (original) => {
  const react = await original();
  // Any function: the root asks only whether React holds one by the API's name.
  return { ...react, experimental_taintObjectReference: react.createElement };
});

const BUILD = 'b_taint';

/** A Client Component a server part renders, which reads `user.name`. */
function Card({ user }: { readonly user: unknown }): ReactNode {
  return JSON.stringify(user);
}

const READS: RootReads = { build: BUILD, elements: [[Card, { user: [['name']] }]] };

describe('a root of a React that can taint a reference', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('hands a Client Component the object its server part handed it, of a checked build', () => {
    vi.stubGlobal('__REACTIVE_STATE_PROPERTY_BUILD__', BUILD);
    const user = { name: 'Ada', secret: 's' };
    const card = <Card user={user} />;
    const rendered = renderTree(card, READS);

    expect(rendered).toBe(card);
    expect(isValidElement(rendered) && (rendered.props as { user: unknown }).user).toBe(user);
  });
});
