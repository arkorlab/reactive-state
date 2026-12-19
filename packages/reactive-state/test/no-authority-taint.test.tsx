import { isValidElement, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { clientPart, renderPart, renderTree, type RootReads } from '../src/next/no-authority.ts';
import type { ClientPart, Json } from '../src/program.ts';

/**
 * A root of a build that runs no authority, of a React that can taint a reference
 * (`experimental_taintObjectReference`: its experimental build, which Next.js takes of
 * `experimental.taint`): React refuses to hand a tainted object to a Client Component by its
 * identity, which a copy has none of, so the root keeps nothing of a prop to the paths read — what a
 * Client Component is handed is the value its server part handed it, the object React checks. The
 * props and the states of the component's client part are copied as JSON carries them whatever
 * React taints, as they are elsewhere — a copy has no taint, which is why the config of such an
 * application that turns taint on is refused (`no-authority-taint-config.test.ts`).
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

/** A record of no prototype, as `Object.groupBy` answers. */
function grouped(): Readonly<Record<string, Json>> {
  return Object.groupBy([{ kind: 'a' }, { kind: 'b' }], (row) => row.kind) as Readonly<
    Record<string, Json>
  >;
}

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

  describe('of the client part', () => {
    interface PartProps {
      readonly part: ClientPart<ReactNode>;
    }

    /** The client of a part, which shows what it is handed. */
    function Client({ part }: PartProps): ReactNode {
      return JSON.stringify(part.props);
    }

    /** The part `renderPart` hands `Client`. */
    function partOf(placed: ReactNode): ClientPart<ReactNode> {
      if (!isValidElement<PartProps>(placed) || placed.type !== Client) {
        throw new TypeError('Expected an element of the client.');
      }
      return placed.props.part;
    }

    it('copies a prop as JSON carries it: a record of no prototype plain, `-0` as 0', () => {
      const user = { name: 'Ada', secret: 's' };
      const answered = clientPart({
        props: { groups: grouped(), offset: -0, optional: undefined, user } as never,
        slots: {},
        states: {},
      });
      const part = partOf(renderPart(Client, 'components/card', answered));

      expect(Object.getPrototypeOf(part.props['groups'])).toBe(Object.prototype);
      expect(part.props['groups']).toStrictEqual({ a: [{ kind: 'a' }], b: [{ kind: 'b' }] });
      expect(Object.is(part.props['offset'], 0)).toBe(true);
      expect(Object.keys(part.props)).toStrictEqual(['groups', 'offset', 'user']);
      // Another object, which React has no taint of.
      expect(part.props['user']).not.toBe(user);
      expect(part.props['user']).toStrictEqual(user);
    });

    it('copies what a state starts from as JSON carries it', () => {
      const record = { optional: undefined, z: 1, a: 2 };
      const answered = clientPart({
        props: {},
        slots: {},
        states: { groups: grouped(), offset: -0, record } as never,
      });
      const part = partOf(renderPart(Client, 'components/card', answered));
      const value = (key: string): unknown =>
        (part.states[key] as { readonly value: unknown }).value;

      expect(Object.getPrototypeOf(value('groups'))).toBe(Object.prototype);
      expect(Object.is(value('offset'), 0)).toBe(true);
      expect(Object.keys(value('record') as Record<string, unknown>)).toStrictEqual(['a', 'z']);
    });

    it('still refuses a prop JSON does not carry as it is', () => {
      const answered = clientPart({
        props: { when: new Date(0) } as never,
        slots: {},
        states: {},
      });

      expect(() => renderPart(Client, 'components/card', answered)).toThrow(
        /The props of components\/card\.when is an instance of Date/u,
      );
    });

    it('still refuses a state JSON does not carry as it is', () => {
      const answered = clientPart({ props: {}, slots: {}, states: { size: NaN } });

      expect(() => renderPart(Client, 'components/card', answered)).toThrow(
        /The state `size` of components\/card is NaN/u,
      );
    });
  });
});
