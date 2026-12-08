import { readdirSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { Modules } from '../src/compiler/modules.ts';
import { Reach } from '../src/compiler/reach.ts';
import { application } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

const KEPT = 'keeps what a function of its writes between calls';

/** A component whose site reads a shared helper, which clones its input with the options it imports. */
const COMPONENT = [
  "import {useReactiveState} from 'framework/react';",
  "import {copy} from '@/domain/clone-helper';",
  "import TodoCommands from '@/components/todo-commands.reactive';",
  'export default function TodoFilter({projectId,first}:{projectId:string;first:string}){',
  'const [value,setValue]=useReactiveState(first);',
  'return<section><button onClick={()=>setValue(first)}>reset</button><TodoCommands projectId={projectId} id={copy(value)}/></section>}',
].join('\n');

const HELPER =
  "import {options} from './copy-options';export function copy(value:string):string{structuredClone(value,options);return value;}";

describe('a shared helper that clones with imported options', () => {
  const applications = compilerApplications();
  const { apps, compile } = applications;

  it.each([
    ['an empty transfer list', 'export const options={transfer:[]};', false],
    ['no transfer list', 'export const options={};', false],
    ['a populated transfer list', 'export const options={transfer:[new ArrayBuffer(8)]};', true],
    [
      'a list filled after the declaration',
      'export const options={transfer:[]};options.transfer.push(new ArrayBuffer(8));',
      true,
    ],
  ] as const)('reads %s as the call writes it', async (_name, options, kept) => {
    const app = await application({
      'domain/copy-options.ts': options,
      'domain/clone-helper.ts': HELPER,
      'components/todo-filter.reactive.tsx': COMPONENT,
    });
    apps.push(app);

    expect(compile(app).refusals.map(({ reason }) => reason.includes(KEPT))).toStrictEqual(
      kept ? [true] : [],
    );
  });

  it.each([
    [
      'another module fills the list',
      "import {options} from './copy-options';options.transfer.push(new ArrayBuffer(4));",
      true,
    ],
    [
      'another module hands the options on',
      "import {options} from './copy-options';export const handed=(use:(options:object)=>void)=>{use(options);};",
      true,
    ],
    [
      'another module only clones with them too',
      "import {options} from './copy-options';export const again=(value:string)=>structuredClone(value,options);",
      false,
    ],
  ] as const)('reads the options where %s', async (_name, other, kept) => {
    const app = await application({
      'domain/copy-options.ts': 'export const options={transfer:[]};',
      'domain/clone-helper.ts': HELPER,
      'domain/other-user.ts': other,
      'components/todo-filter.reactive.tsx': COMPONENT,
    });
    apps.push(app);

    expect(compile(app).refusals.map(({ reason }) => reason.includes(KEPT))).toStrictEqual(
      kept ? [true] : [],
    );
  });

  it.each([
    ['an empty transfer list', 'export const options={transfer:[]};', undefined],
    [
      'a populated transfer list',
      'export const options={transfer:[new ArrayBuffer(8)]};',
      'options',
    ],
  ] as const)(
    'tells a route what a helper keeps by %s as the call writes it',
    async (_name, options, kept) => {
      const app = await application({
        'domain/copy-options.ts': options,
        'domain/clone-helper.ts': HELPER,
      });
      apps.push(app);
      const scripts = readdirSync(app.src, { recursive: true })
        .map((entry) => path.join(app.src, String(entry)))
        .filter((file) => /\.tsx?$/u.test(file));
      using modules = new Modules(applications.api, app.src, app.out, scripts);
      const { sourceFile } = modules.parse(path.join(app.src, 'domain/clone-helper.ts'), false);

      expect(new Reach(modules, undefined).keptIn([sourceFile])).toBe(kept);
    },
  );
});
