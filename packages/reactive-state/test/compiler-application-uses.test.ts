import { describe, expect, it } from 'vitest';

import { ApplicationUses } from '../src/compiler/application-modules.ts';

describe('application uses', () => {
  it('reuses only the same ordered file collection', () => {
    const publication = 'actions/publication.ts';
    const rows = 'lib/rows.ts';
    const ordered = [publication, rows];
    const reversed = [rows, publication];
    const builds: string[][] = [];
    const answers = [
      { of: new Map<string, readonly { readonly name: string }[]>(), unnamed: true },
      { of: new Map<string, readonly { readonly name: string }[]>(), unnamed: false },
      { of: new Map<string, readonly { readonly name: string }[]>(), unnamed: true },
      { of: new Map<string, readonly { readonly name: string }[]>(), unnamed: false },
    ];
    const uses = new ApplicationUses((files) => {
      builds.push([...files]);
      const answer = answers[builds.length - 1];
      if (answer === undefined) throw new Error('Unexpected uses-map build.');
      return answer;
    });

    const first = uses.of(ordered);

    expect({ unnamed: first.unnamed, reused: uses.of([...ordered]) === first }).toStrictEqual({
      unnamed: true,
      reused: true,
    });

    const reordered = uses.of(reversed);

    expect({ distinct: reordered !== first, unnamed: reordered.unnamed }).toStrictEqual({
      distinct: true,
      unnamed: false,
    });

    const changed = uses.of([publication]);

    expect({ distinct: changed !== reordered, unnamed: changed.unnamed }).toStrictEqual({
      distinct: true,
      unnamed: true,
    });

    const returned = uses.of([...ordered]);

    expect({
      distinct: returned !== first,
      unnamed: returned.unnamed,
      reused: uses.of([...ordered]) === returned,
    }).toStrictEqual({ distinct: true, unnamed: false, reused: true });

    expect(builds).toStrictEqual([ordered, reversed, [publication], ordered]);
  });
});
