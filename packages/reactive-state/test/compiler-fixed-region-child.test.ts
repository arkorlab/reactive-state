import { describe, expect, it } from 'vitest';

import { writeOutputs } from '../src/compiler/index.ts';
import { application, output, typeCheck } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

const small = '<span><em>Fixed</em></span>';
const large = '<aside><h2>Rating</h2><p>Use the button</p></aside>';
const helpWith = (note: string) => `<aside><h2>Rating</h2>${note}<p>Use the button</p></aside>`;
const helpWithSeparator = (separator: string) =>
  `<aside><h2>Rating</h2>{' '}<b>Minimum</b>${separator}<i>Maximum</i></aside>`;
const trivia = "  {/* keep */}{' '}  ";
const count = '{fixedMarkup}';
const secondControl = '<button onClick={() => setB(b + 1)}>{b}</button>';
const click = '<button onClick={() => increment(fixedMarkup + 1)}>';

function panel(first: string, second = secondControl): string {
  return [
    "import { useState } from 'react';",
    'export default function Panel() {',
    '  const [fixedMarkup, increment] = useState(0);',
    '  const [b, setB] = useState(1);',
    `  return <section>${first}<p>Other</p>${second}</section>;`,
    '}',
  ].join('\n');
}

/** The names the first unit of a panel holds its element props by, in the order it takes them. */
const bindings = [2, 3, 4, 5, 6].map((at) => `{fixedMarkup$${String(at)}}`);

/** The call of a panel's first unit, handed `children` and each of `made`. */
function called(children: string, ...made: readonly string[]): string {
  const props = made.map((element, index) => ` element${String(index + 1)}={${element}}`);
  return `<ClientRegion${props.join('')}>${children}</ClientRegion>`;
}

describe('fixed children of dependency-selected private regions', () => {
  const { apps, compile } = compilerApplications();

  it('passes each fixed host at its original position, and one alone beside a tool’s directive', async () => {
    const [binding = '', second = '', third = ''] = bindings;
    const commented = helpWith('{/* The rating label stays visible. */}');
    const helped = helpWith(`{/* help */}${count}`);
    const spellChecked = (disable: string, enable: string) =>
      `{/* ${disable} */}${commented}{/* ${enable} */}`;
    const equalWithComment = '<aside>{/* help */}<em>Label</em></aside>';
    const cases = [
      {
        id: 'nested',
        content: `${click}${small}${trivia}${large}${count}</button>`,
        call: called(small, large),
        returned: `${click}${binding}${trivia}${second}${count}</button>`,
      },
      {
        id: 'equal',
        content: `${click}${small}${trivia}${small}${count}</button>`,
        call: called(small, small),
        returned: `${click}${binding}${trivia}${second}${count}</button>`,
      },
      {
        id: 'middle',
        content: `<span>${count}</span>${trivia}${large}${trivia}${click}Rate</button>`,
        call: called(large),
        returned: `<><span>${count}</span>${trivia}${binding}${trivia}${click}Rate</button></>`,
      },
      {
        id: 'larger-with-comment',
        content: `${click}${small}${commented}${count}</button>`,
        call: called(small, commented),
        returned: `${click}${binding}${second}${count}</button>`,
      },
      {
        id: 'equal-with-comment',
        content: `${click}${equalWithComment}${small}${count}</button>`,
        call: called(equalWithComment, small),
        returned: `${click}${binding}${second}${count}</button>`,
      },
      {
        id: 'dynamic',
        content: `${click}${small}${helped}${count}</button>`,
        call: called(small, '<h2>Rating</h2>', '<p>Use the button</p>'),
        returned: `${click}${binding}<aside>${second}{/* help */}${count}${third}</aside>${count}</button>`,
      },
    ];
    // Beside a tool's directive the compile writes today's plan: the whole section, whose unit takes
    // the one host that holds no comment, so that each directive stays with what it applies to.
    const directives = Object.entries({
      preserve: helpWith('{/* @preserve */}'),
      pure: helpWith('{/* #__PURE__ */}'),
      coverage: helpWith('{/* istanbul ignore next */}'),
      cspell: spellChecked('cSpell:disable', 'cSpell:enable'),
      'spell-checker': spellChecked('spell-checker: disable', 'spell-checker: enable'),
      spellchecker: spellChecked('spellchecker: disable', 'spellchecker: enable'),
      uppercase: spellChecked('cSPELL:DISABLE', 'cSPELL:ENABLE'),
      'cspell-next-line': `{/* cSpell:disable-next-line */}\n${commented}`,
      'cspell-next-line-reason': `{/* cSpell:disable-next-line-- product name */}\n${commented}`,
      'cspell-same-line-reason': `${commented}{/* spellchecker:disable-line-- product name */}`,
      'cspell-regexp': `{// cSpell:ignoreRegExp /Rating/g\n}${commented}`,
      adjacent: `{/* eslint-disable-next-line no-restricted-syntax */}\n${commented}`,
      'tag-directive': commented.replace(
        '<h2>',
        '<h2 /* eslint-disable no-restricted-syntax */ title="Rating">',
      ),
    }).map(([id, help]) => {
      return {
        id,
        content: `${click}${small}${help}${count}</button>`,
        call: called(small),
        returned: `${click}${binding}${help}${count}</button>`,
        root: 'section',
      };
    });
    const panels = [...cases.map((each) => ({ ...each, root: '' })), ...directives];
    const app = await application(
      Object.fromEntries(panels.map(({ id, content }) => [`${id}.reactive.tsx`, panel(content)])),
    );
    apps.push(app);
    const built = compile(app);

    expect(built.refusals).toStrictEqual([]);

    for (const { id, call, returned, root } of panels) {
      const client = output(built, app, `${id}.client.tsx`);
      const [parent, first, last] = client.split(/function ClientRegion(?:\$\d+)?\(/u, 3);

      expect(parent).toContain(`<${root}>${call}<p>Other</p><ClientRegion$2 /></${root}>`);
      expect(first).toMatch(/^\{ children: fixedMarkup\$2[,\s]/u);
      expect(first).toContain("readonly children: import('react').ReactNode");
      expect(first).toContain('const [fixedMarkup, increment] = useState(0);');
      expect(first).toContain(`return ${returned};`);
      expect(last).toContain('const [b, setB] = useState(1);');
    }
    writeOutputs(built.outputs, app.out);
    const checked = typeCheck(app);

    expect([checked.status, checked.stdout + checked.stderr]).toStrictEqual([0, '']);
  });

  it('passes fixed hosts with literals in braces, and one alone beside a directive', async () => {
    const previous = '<span><b>First</b>{/* note */}<i>Second</i></span>';
    const strings = helpWithSeparator(`{/* spacing */}{" — "}{'\\u00a0'}`);
    const inner = ['<h2>Rating</h2>', '<b>Minimum</b>', '<i>Maximum</i>'] as const;
    const [first = '', second = '', third = '', fourth = '', fifth = ''] = bindings;
    const whole = (block: string) => {
      const call = called(small, block, previous);
      return { call, returned: `${first}${second}${third}` };
    };
    const [tie, number] = [helpWith("{' '}{' — '}"), helpWithSeparator('{0}')];
    const parenthesized = helpWithSeparator("{(' — ')}");
    const directive = helpWithSeparator("{/* @preserve */}{' — '}");
    const cases = [
      { id: 'strings', block: strings, ...whole(strings) },
      { id: 'tie', block: tie, ...whole(tie) },
      { id: 'number', block: number, ...whole(number) },
      { id: 'parenthesized', block: parenthesized, ...whole(parenthesized) },
      {
        id: 'bound',
        block: helpWithSeparator(count),
        call: called(small, ...inner, previous),
        returned: `${first}<aside>${second}{' '}${third}${count}${fourth}</aside>${fifth}`,
      },
      {
        id: 'directive',
        block: directive,
        call: called(small),
        returned: `${first}${directive}${previous}`,
      },
    ];
    const app = await application(
      Object.fromEntries(
        cases.map(({ id, block }) => {
          const button = `${click}${small}${block}${previous}${count}</button>`;
          return [`${id}.reactive.tsx`, panel(button)];
        }),
      ),
    );
    apps.push(app);
    const built = compile(app);

    expect(built.refusals).toStrictEqual([]);

    for (const { id, call, returned } of cases) {
      const client = output(built, app, `${id}.client.tsx`);
      const [parent, region] = client.split('function ClientRegion(', 2);

      expect(parent).toContain(call);
      expect(region).toContain(`return ${click}${returned}${count}</button>;`);
    }
  });

  it('distinguishes ordinary content and handler-local comments from component-wide directives', async () => {
    const ordinary = '{/* The rating label stays visible. */}';
    const fileDirective = '/* eslint-disable no-restricted-syntax */';
    const cases = [
      { id: 'translation', note: '{/* Translators: The rating label stays visible. */}' },
      { id: 'todo', note: '{/* TODO: clarify text */}' },
      { id: 'global-prose', note: '{/* Global users can rate. */}' },
      { id: 'spell-checker-note', note: '{/* Terms to confirm with the spell-checker: */}' },
      { id: 'cspell-prose', note: '{/* Feedback from cSpell: suggestions still need review. */}' },
      { id: 'cspell-block-prose', note: '{/* cSpell:disable-- product name */}' },
      { id: 'file-directive', note: ordinary, header: `${fileDirective}\n` },
      { id: 'url', note: `${ordinary}<p>https://help-desk.example/rating</p>` },
      {
        id: 'documented-updater',
        note: ordinary,
        other: secondControl.replace(
          'b + 1',
          '/**\n * @param value The current count.\n */ value => value + 1',
        ),
      },
      {
        id: 'other-handler-directive',
        note: ordinary,
        other: secondControl.replace('b + 1', '/* istanbul ignore next */ b + 1'),
      },
      {
        id: 'other-handler-wide-directive',
        note: ordinary,
        other: secondControl.replace(
          'b + 1',
          '/* eslint-disable no-restricted-syntax -- revisit next year */ b + 1',
        ),
        retained: small,
      },
    ].map(({ id, note, other, retained, header = '' }) => {
      const help = `<aside>${small}${note}<p>Rating</p></aside>`;
      const source = header + panel(`${click}${help}${count}</button>`, other);
      return { id, fixed: retained ?? help, source };
    });
    const app = await application(
      Object.fromEntries(cases.map(({ id, source }) => [`${id}.reactive.tsx`, source])),
    );
    apps.push(app);
    const built = compile(app);

    expect(built.refusals).toStrictEqual([]);

    const matched = cases.filter(({ id, fixed }) =>
      output(built, app, `${id}.client.tsx`).includes(`<ClientRegion>${fixed}</ClientRegion>`),
    );
    const client = output(built, app, 'file-directive.client.tsx');

    expect(matched.map(({ id }) => id)).toStrictEqual(cases.map(({ id }) => id));
    expect(client.indexOf(fileDirective)).toBeLessThan(
      client.indexOf('export default function Panel('),
    );
  });

  it('passes small and literal children, and leaves what reads a state or mounts by one with its unit', async () => {
    const cases = {
      one: '<span>Fixed</span>',
      scalar: '<span><em>{fixedMarkup}</em></span>',
      attribute: '<span aria-hidden={fixedMarkup === 0}><em>Fixed</em></span>',
      expression: "<span><em>{'Fixed'}</em></span>",
      template: `<aside>${small}{\` — \`}<i>Rating</i></aside>`,
      fragment: '<><span>Fixed</span><i /></>',
      conditional: `{fixedMarkup === 0 ? ${small} : null}`,
      keyed: `<span key="key">${small}</span>`,
      'no-prior-fixed-child': '<aside>{/* help */}<em>Label</em></aside>',
      'ts-ignore': small + helpWith('{/* @ts-ignore */}'),
    };
    const app = await application(
      Object.fromEntries(
        Object.entries(cases).map(([id, child]) => {
          const first = `${click}${child}${count}</button>`;
          return [`${id}.reactive.tsx`, panel(first)];
        }),
      ),
    );
    apps.push(app);
    const built = compile(app);

    expect(built.refusals).toStrictEqual([]);

    // Of each, the call of the first unit; of a child whose mount a state decides, the first unit is
    // the second control's, which holds the child's; a suppressed type error keeps the one client.
    const calls = {
      ...Object.fromEntries(Object.entries(cases).map(([id, child]) => [id, called(child)])),
      attribute: called('<em>Fixed</em>'),
      conditional: called('<p>Other</p>'),
      scalar: '<ClientRegion />',
      'ts-ignore': cases['ts-ignore'],
    };
    for (const [id, call] of Object.entries(calls)) {
      expect(output(built, app, `${id}.client.tsx`)).toContain(call);
    }
    const conditional = output(built, app, 'conditional.client.tsx').split('function ', 4).at(-1);

    expect(conditional).toContain(cases.conditional);
    expect(output(built, app, 'scalar.client.tsx')).toContain(cases.scalar);
    expect(output(built, app, 'ts-ignore.client.tsx')).not.toContain('function ClientRegion(');
  });
});
