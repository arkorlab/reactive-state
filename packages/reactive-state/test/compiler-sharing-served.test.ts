import { readFile } from 'node:fs/promises';

import { describe, expect, it } from 'vitest';

import { application } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

/**
 * A board that shows what a Server Function of a module it renders kept there: what one visitor
 * sent, which every visitor of a shared document would read. The closed rules keep the board
 * private, of a whole compile: the module is read as the board renders it, its Server Functions
 * too. The reason names the module and the write, and what to change.
 */

const BOARD = 'components/public-board.reactive.tsx';

/** A module whose Server Function writes `kept` of `declared`, and which shows `shown`. */
function guests(declared: string, kept: string, shown: string): string {
  return [
    declared,
    'async function sign(form: FormData): Promise<void> {',
    "  'use server';",
    `  ${kept}`,
    '}',
    'export function Guests() {',
    '  return (',
    '    <form action={sign}>',
    '      <input name="name" />',
    `      <p>{${shown}}</p>`,
    '    </form>',
    '  );',
    '}',
    '',
  ].join('\n');
}

/** The rules' reason of the board that reaches `kept` of `guests.tsx`, written by `write`. */
function reaching(kept: string, write: string): string {
  return `\`components/public-board\` reaches \`${kept}\` of \`guests.tsx\`, which a function of its writes between calls (\`${write}\`): keep what changes in the database or in a state`;
}

describe('a board that shows what a Server Function kept', () => {
  const { apps, compile } = compilerApplications();

  it.each([
    {
      source: guests(
        'const entries: string[] = [];',
        "entries.push(String(form.get('name')));",
        'entries.join()',
      ),
      what: 'a list',
      private: reaching('entries', "entries.push(String(form.get('name')))"),
    },
    {
      source: guests('', "Guests.last = String(form.get('name'));", 'Guests.last').replace(
        /\n$/u,
        "\nGuests.last = '';\n",
      ),
      what: 'a member of a function',
      private: reaching('Guests', "Guests.last = String(form.get('name'))"),
    },
  ])('is private by the closed rules, of $what', async ({ private: privately, source }) => {
    const board = await readFile(
      new URL(`../../../fixtures/next-project-todo/src/${BOARD}`, import.meta.url),
      'utf8',
    );
    const app = await application({
      [BOARD]: board
        .replace('import PublicBoardLayout', "import { Guests } from '@/guests';\n$&")
        .replace('<PublicBoardStats', '<Guests />\n      $&'),
      'guests.tsx': source,
    });
    apps.push(app);
    const { manifest, refusals } = compile(app);

    expect(refusals).toStrictEqual([]);
    expect(manifest?.routes.find((each) => each.route === '/boards/[projectId]')).toMatchObject({
      private: privately,
      shared: false,
    });
    // The board as a shared child is none either, of the same reason.
    expect(manifest?.components['components/public-board']).toMatchObject({
      shareable: false,
      unshared: privately,
    });
  });
});
