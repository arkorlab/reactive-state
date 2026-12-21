import { describe, expect, it } from 'vitest';

import { compilerApplications } from './support/compiler-applications.ts';
import {
  KINDS_SOURCE,
  LISTED_HOOK,
  LISTED_HOOK_SOURCE,
  LISTING,
  LISTING_SOURCE,
  PANELS_LIST,
  PANELS_LIST_SOURCE,
  type Refused,
  refusedBy,
  SHEET,
  SHEET_SOURCE,
  USE_FILTER,
} from './support/refusals.ts';

/**
 * What the compiler refuses: the rows' part 2 of four, for the runner's shards
 * (`compiler-refusals.test.ts` says what they are, `support/refusals.ts` what they share).
 */

const REFUSED: readonly Refused[] = [
  {
    beside: { [LISTED_HOOK]: LISTED_HOOK_SOURCE },
    file: LISTING,
    from: 'const shown = listed;',
    marker: 'shown} />',
    original: LISTING_SOURCE,
    reason: '`.match()` makes a regular expression of what it is given',
    to: "const shown = listed.match('^(a+)+$') === null ? 'all' : listed;",
    what: 'a dynamic site of a pattern the code writes',
  },
  {
    beside: { [LISTED_HOOK]: LISTED_HOOK_SOURCE },
    file: LISTING,
    from: 'const shown = listed;',
    marker: 'shown} />',
    original: LISTING_SOURCE,
    reason: '`.constructor` reaches what made a value',
    to: "const shown = (0).constructor.constructor('return 1')() === 1 ? listed : 'all';",
    what: 'a dynamic site of what made a value, `Function` of it',
  },
  {
    beside: { [LISTED_HOOK]: LISTED_HOOK_SOURCE },
    file: LISTING,
    from: 'const shown = listed;',
    marker: 'shown} />',
    original: LISTING_SOURCE,
    reason: '`.constructor` reaches what made a value',
    to: "const shown = listed['constructor'] === String ? listed : 'all';",
    what: 'a dynamic site of what made a value, read by its name in brackets',
  },
  {
    beside: { [LISTED_HOOK]: LISTED_HOOK_SOURCE },
    file: LISTING,
    from: 'const shown = listed;',
    marker: 'shown} />',
    original: LISTING_SOURCE,
    reason:
      '`Object.defineProperty()` makes what an object holds out of its own enumerated entries',
    to: "const shown = [listed].map((value) => Object.defineProperty({}, 'held', { value })).length > 0 ? listed : 'all';",
    what: 'a dynamic site of a property defined not enumerable',
  },
  {
    beside: { [LISTED_HOOK]: LISTED_HOOK_SOURCE },
    file: LISTING,
    from: 'const shown = listed;',
    marker: 'shown} />',
    original: LISTING_SOURCE,
    reason: '`Object.create()` makes what an object holds out of its own enumerated entries',
    to: "const shown = Object.create(null) === null ? 'all' : listed;",
    what: 'a dynamic site of an object made of another',
  },
  {
    beside: { [LISTED_HOOK]: LISTED_HOOK_SOURCE },
    file: LISTING,
    from: 'const shown = listed;',
    marker: 'shown} />',
    original: LISTING_SOURCE,
    reason: '`__proto__:` makes the object of another',
    to: "const shown = ({ __proto__: { listed } }).listed ?? 'all';",
    what: 'a dynamic site of an object written of another by `__proto__`',
  },
  {
    beside: { [LISTED_HOOK]: LISTED_HOOK_SOURCE },
    file: LISTING,
    from: 'const shown = listed;',
    marker: 'shown} />',
    original: LISTING_SOURCE,
    reason: '`parseInt(…)` of a radix but 2, 4, 8, 10, 16 or 32',
    to: "const shown = parseInt(listed, 36) > 0 ? listed : 'all';",
    what: 'a dynamic site of text read as a number of a radix each engine may approximate',
  },
  {
    beside: { [LISTED_HOOK]: LISTED_HOOK_SOURCE },
    file: LISTING,
    from: 'const shown = listed;',
    marker: 'shown} />',
    original: LISTING_SOURCE,
    reason: '`parseInt(…)` of a radix but 2, 4, 8, 10, 16 or 32',
    to: "const shown = Number.parseInt(listed, listed.length) > 0 ? listed : 'all';",
    what: 'a dynamic site of text read as a number of a radix the code does not write',
  },
  {
    beside: { [LISTED_HOOK]: LISTED_HOOK_SOURCE },
    file: LISTING,
    from: 'const shown = listed;',
    marker: 'shown} />',
    original: LISTING_SOURCE,
    reason: '`parseInt` is handed on here',
    to: "const shown = [listed].map(parseInt).includes(1) ? listed : 'all';",
    what: 'a dynamic site of `parseInt` handed on, which `.map()` gives each index for a radix',
  },
  {
    beside: { [LISTED_HOOK]: LISTED_HOOK_SOURCE },
    file: LISTING,
    from: 'const shown = listed;',
    marker: 'shown} />',
    original: LISTING_SOURCE,
    reason: '`.parseInt` is handed on here',
    to: "const shown = [listed].map(Number.parseInt).includes(1) ? listed : 'all';",
    what: 'a dynamic site of `Number.parseInt` handed on',
  },
  {
    beside: { [LISTED_HOOK]: LISTED_HOOK_SOURCE },
    file: LISTING,
    from: 'const shown = listed;',
    marker: 'shown} />',
    original: LISTING_SOURCE,
    reason: '`.toString(…)` of a radix but 10',
    to: "const shown = listed.length.toString(3) === '1' ? listed : 'all';",
    what: 'a dynamic site of a number written in a radix but 10',
  },
  {
    beside: { [LISTED_HOOK]: LISTED_HOOK_SOURCE },
    file: LISTING,
    from: 'const shown = listed;',
    marker: 'shown} />',
    original: LISTING_SOURCE,
    reason: '`.map(…)` is given what the function it is given first is called on',
    to: "const shown = [listed].map([].push, [listed]).length > 0 ? listed : 'all';",
    what: 'a dynamic site of a method handed on, called on what `.map()` is given next',
  },
  {
    also: [
      'export function useListed',
      'export function helper(custom: number): number {\n  const Array = custom;\n  return Array;\n}\n\nexport function useListed',
    ],
    beside: { [LISTING]: LISTING_SOURCE },
    file: LISTED_HOOK,
    from: "  const listed = filter === 'done' ? 'done' : 'all';",
    marker: 'Array.from({ length: filter',
    original: LISTED_HOOK_SOURCE,
    reason: "`Array` is not in the hook's scope here",
    to: "  const listed = Array.from({ length: filter.length }).length > 3 ? 'done' : 'all';",
    what: 'a hook’s value of the global `Array`, whose name another function of its module declares',
  },
  {
    beside: { [LISTED_HOOK]: LISTED_HOOK_SOURCE },
    file: LISTING,
    from: 'const shown = listed;',
    marker: 'shown} />',
    original: LISTING_SOURCE,
    reason: '`Math.sin()` answers as each engine approximates it',
    to: "const shown = Math.sin(listed.length) > 0 ? listed : 'all';",
    what: 'a dynamic site of what an engine approximates',
  },
  {
    beside: { [LISTED_HOOK]: LISTED_HOOK_SOURCE },
    file: LISTING,
    from: 'const shown = listed;',
    marker: 'shown} />',
    original: LISTING_SOURCE,
    reason: '`**` answers as each engine approximates it',
    to: "const shown = listed.length ** 2 > 0 ? listed : 'all';",
    what: 'a dynamic site of a power',
  },
  {
    beside: { [LISTED_HOOK]: LISTED_HOOK_SOURCE },
    file: LISTING,
    from: 'const shown = listed;',
    marker: 'shown} />',
    original: LISTING_SOURCE,
    reason: '`String.raw()` makes text of as many segments as what it is given says it holds',
    to: "const shown = String.raw({ raw: { length: listed.length } } as unknown as TemplateStringsArray) === '' ? 'all' : listed;",
    what: 'a dynamic site of text of as many segments as a value says',
  },
  {
    beside: { [LISTED_HOOK]: LISTED_HOOK_SOURCE },
    file: LISTING,
    from: '<TodoResults projectId={projectId} filter={shown} />',
    marker: 'pattern.test(',
    original: LISTING_SOURCE.replace(
      '  const { filter, setFilter, listed } = useListed(initialFilter);',
      '  const pattern = /^(a+)+$/;\n  const { filter, setFilter, listed } = useListed(initialFilter);',
    ),
    reason: "`.test()` is a regular expression's method",
    to: "<TodoResults projectId={projectId} filter={pattern.test(shown) ? shown : 'all'} />",
    what: 'a site’s prop of a regular expression the server part made',
  },
  {
    beside: { [LISTED_HOOK]: LISTED_HOOK_SOURCE },
    file: LISTING,
    from: 'const shown = listed;',
    marker: 'shown} />',
    original: LISTING_SOURCE,
    reason: '`.replace()` is given what may be a regular expression',
    to: "const shown = listed.replace(filter, '') === '' ? 'all' : listed;",
    what: 'a dynamic site of text replaced by what may be a regular expression',
  },
  {
    beside: { [LISTED_HOOK]: LISTED_HOOK_SOURCE },
    file: LISTING,
    from: 'const shown = listed;',
    marker: 'shown} />',
    original: LISTING_SOURCE,
    reason: '`length:` makes an object stand for an array as long as it says',
    to: "const shown = [listed].concat({ length: listed.length } as never).length > 1 ? listed : 'all';",
    what: 'a dynamic site of an object of a `length`, which stands for an array as long',
  },
  {
    beside: { [LISTED_HOOK]: LISTED_HOOK_SOURCE },
    file: LISTING,
    from: 'const shown = listed;',
    marker: 'shown} />',
    original: LISTING_SOURCE,
    reason: '`.replaceAll()` is given `$`',
    to: "const shown = listed.replaceAll('', '$`').length > 2 ? listed : 'all';",
    what: 'a dynamic site of text that puts what stands before each match in its place',
  },
  {
    beside: { [LISTED_HOOK]: LISTED_HOOK_SOURCE },
    file: LISTING,
    from: 'const shown = listed;',
    marker: 'shown} />',
    original: LISTING_SOURCE,
    reason: '`Object.getOwnPropertySymbols` answers the symbols an object holds',
    to: "const shown = Object.getOwnPropertySymbols([listed]).length > 0 ? listed : 'all';",
    what: 'a dynamic site of the symbols an object holds',
  },
  {
    file: 'components/maybe.reactive.tsx',
    from: '(null)',
    marker: 'undefined as unknown',
    original: [
      "import { useReactiveState } from '@arkorlab/reactive-state';",
      "import TodoCommands from '@/components/todo-commands.reactive';",
      '',
      'export default function Maybe({ projectId }: { projectId: string }) {',
      '  const [selectedId, setSelectedId] = useReactiveState<string | null>(null);',
      '  return (',
      '    <section>',
      '      <button type="button" onClick={() => setSelectedId(\'t1\')}>t1</button>',
      "      <TodoCommands projectId={projectId} id={selectedId ?? ''} />",
      '    </section>',
      '  );',
      '}',
      '',
    ].join('\n'),
    reason: 'A state the authority starts is of `undefined` here, which no JSON holds',
    to: '(undefined as unknown as null)',
    what: 'a state a site reads, started of what no JSON holds',
  },
  {
    beside: { 'hooks/use-filter.ts': USE_FILTER },
    file: SHEET,
    from: 'useFilter(initialFilter)',
    marker: 'NaN as unknown as TodoFilter)',
    original: SHEET_SOURCE,
    reason: 'A state the authority starts is of `NaN` here, which no JSON holds',
    to: 'useFilter(NaN as unknown as TodoFilter)',
    what: 'a hook’s local state given what no JSON holds',
  },
  {
    file: PANELS_LIST,
    from: '      ))}',
    marker: 'panels.map((panel) => (',
    original: PANELS_LIST_SOURCE,
    reason: 'is used otherwise than as it is',
    to: '      )).slice(0, 1)}',
    what: 'a list of what its `.map()` answers, sliced after it',
  },
  {
    beside: { [SHEET]: SHEET_SOURCE },
    file: 'hooks/use-filter.ts',
    from: 'useReactiveState<TodoFilter>(initialFilter)',
    marker: 'TodoFilter | undefined>',
    original: USE_FILTER,
    reason: '`filter` declares a state a site reads that may hold `undefined`',
    to: 'useReactiveState<TodoFilter | undefined>(initialFilter)',
    what: 'a hook’s local state typed by its own type argument of `undefined` too',
  },
  {
    beside: { [SHEET]: SHEET_SOURCE },
    file: 'hooks/use-filter.ts',
    from: 'useFilter(initialFilter: TodoFilter)',
    marker: 'string | { id: string })',
    original: USE_FILTER,
    reason: '`initialFilter` declares a state of values of more than one kind of JSON',
    to: 'useFilter(initialFilter: string | { id: string })',
    what: 'a hook’s local state of values of more than one kind of JSON',
  },
  {
    file: 'components/kinds.reactive.tsx',
    from: "useReactiveState<string>('t1')",
    marker: 'string | { id: string }>',
    original: [
      "import { useReactiveState } from '@arkorlab/reactive-state';",
      "import TodoCommands from '@/components/todo-commands.reactive';",
      '',
      'export default function Kinds({ projectId }: { projectId: string }) {',
      "  const [selected, setSelected] = useReactiveState<string>('t1');",
      '  return (',
      '    <section>',
      '      <button type="button" onClick={() => setSelected(\'t2\')}>t2</button>',
      "      <TodoCommands projectId={projectId} id={typeof selected === 'string' ? selected : ''} />",
      '    </section>',
      '  );',
      '}',
      '',
    ].join('\n'),
    reason: '`selected` declares a state of values of more than one kind of JSON',
    to: "useReactiveState<string | { id: string }>('t1')",
    what: 'a state a site reads of values of more than one kind of JSON',
  },
  {
    file: 'components/kinds.reactive.tsx',
    from: '  const [selected, setSelected] = useReactiveState(first);',
    marker: 'setSelected);',
    original: KINDS_SOURCE,
    reason: '`setSelected` writes a state, and given to a call as the JSX is built',
    to: "  const [selected, setSelected] = useReactiveState(first);\n  const shown = ['t3'].map(setSelected);",
    what: 'a local state’s setter given to a call as the JSX is built, which may call it then',
  },
  {
    file: 'components/kinds.reactive.tsx',
    from: '  const [selected, setSelected] = useReactiveState(first);',
    marker: 'pick);',
    original: KINDS_SOURCE,
    reason: '`pick` writes a state, and given to a call as the JSX is built',
    to: "  const [selected, setSelected] = useReactiveState(first);\n  const pick = (value: string) => setSelected(value);\n  const picked = ['t3'].map(pick);",
    what: 'a function that writes a local state given to a call as the JSX is built, which may call it then',
  },
  {
    also: [
      "import TodoCommands from '@/components/todo-commands.reactive';",
      "import TodoCommands from '@/components/todo-commands.reactive';\nimport { evaluated } from '@/domain/helpers';",
    ],
    beside: {
      'domain/helpers.ts':
        'const globals = globalThis;\nconst run = globals.eval;\nexport function evaluated(source: string): string {\n  return String(run(source));\n}\n',
    },
    file: 'components/kinds.reactive.tsx',
    from: "id={typeof selected === 'string' ? selected : ''}",
    marker: 'evaluated(selected)',
    original: KINDS_SOURCE,
    reason: "`evaluated` is `@/domain/helpers`'s, and is read in JSX the authority renders",
    to: 'id={evaluated(selected)}',
    what: 'a site computed of a module that holds the global object under a name of its own, of which it reads `eval` as it loads',
  },
  {
    also: [
      "import TodoCommands from '@/components/todo-commands.reactive';",
      "import TodoCommands from '@/components/todo-commands.reactive';\nimport { made } from '@/domain/helpers';",
    ],
    beside: {
      'domain/helpers.ts':
        'const make = (() => 0).constructor;\nexport function made(source: string): string {\n  return String(make(source)());\n}\n',
    },
    file: 'components/kinds.reactive.tsx',
    from: "id={typeof selected === 'string' ? selected : ''}",
    marker: 'made(selected)',
    original: KINDS_SOURCE,
    reason: "`made` is `@/domain/helpers`'s, and is read in JSX the authority renders",
    to: 'id={made(selected)}',
    what: 'a site computed of a module that reads what made a function, `Function`, as it loads',
  },
  {
    also: [
      "import TodoCommands from '@/components/todo-commands.reactive';",
      "import TodoCommands from '@/components/todo-commands.reactive';\nimport { loaded } from '@/domain/helpers';",
    ],
    beside: {
      'domain/helpers.ts':
        'export function loaded(source: string): string {\n  return String(process.getBuiltinModule(source));\n}\n',
    },
    file: 'components/kinds.reactive.tsx',
    from: "id={typeof selected === 'string' ? selected : ''}",
    marker: 'loaded(selected)',
    original: KINDS_SOURCE,
    reason: "`loaded` is `@/domain/helpers`'s, and is read in JSX the authority renders",
    to: 'id={loaded(selected)}',
    what: 'a site computed of a module that loads Node’s modules through `process`',
  },
  {
    also: [
      "import TodoCommands from '@/components/todo-commands.reactive';",
      "import TodoCommands from '@/components/todo-commands.reactive';\nimport { taken } from '@/domain/helpers';",
    ],
    beside: {
      'domain/helpers.ts':
        'const { process: running } = globalThis;\nexport function taken(source: string): string {\n  return String(running.getBuiltinModule(source));\n}\n',
    },
    file: 'components/kinds.reactive.tsx',
    from: "id={typeof selected === 'string' ? selected : ''}",
    marker: 'taken(selected)',
    original: KINDS_SOURCE,
    reason: "`taken` is `@/domain/helpers`'s, and is read in JSX the authority renders",
    to: 'id={taken(selected)}',
    what: 'a site computed of a module that takes `process` apart of the global object',
  },
  {
    also: [
      "import TodoCommands from '@/components/todo-commands.reactive';",
      "import TodoCommands from '@/components/todo-commands.reactive';\nimport { reflected } from '@/domain/helpers';",
    ],
    beside: {
      'domain/helpers.ts':
        "export function reflected(source: string): string {\n  return String(Reflect.get(() => 0, 'constructor')) + source;\n}\n",
    },
    file: 'components/kinds.reactive.tsx',
    from: "id={typeof selected === 'string' ? selected : ''}",
    marker: 'reflected(selected)',
    original: KINDS_SOURCE,
    reason: "`reflected` is `@/domain/helpers`'s, and is read in JSX the authority renders",
    to: 'id={reflected(selected)}',
    what: 'a site computed of a module that reads what made a function by `Reflect.get`',
  },
  {
    beside: {
      'domain/todo-filter.ts':
        "import type { TodoFilter } from '@/navigation';\nexport function normalizeFilter(value: string): TodoFilter {\n  return Math.random() > 2 ? 'all' : value === 'active' || value === 'done' ? value : 'all';\n}\n",
    },
    file: 'components/project-workspace.reactive.tsx',
    from: 'const renderedFilter = effectiveFilter;',
    marker: 'renderedFilter} />',
    reason:
      "In `useTodoFilter` (hooks/use-todo-filter.ts): `normalizeFilter` is `@/domain/todo-filter`'s, a shared module that answers otherwise each time, or on each side, it runs — its code calls `Math.random()`, of chance or of the time",
    to: 'const renderedFilter = effectiveFilter;',
    what: 'a hook’s value a site is computed of, of a shared function whose module answers of chance',
  },
  {
    beside: {
      'domain/todo-filter.ts':
        "import type { TodoFilter } from '@/navigation';\nlet calls = 0;\nexport function normalizeFilter(value: string): TodoFilter {\n  calls += 1;\n  return value === 'active' || value === 'done' ? value : 'all';\n}\n",
    },
    file: 'components/project-workspace.reactive.tsx',
    from: 'const renderedFilter = effectiveFilter;',
    marker: 'renderedFilter} />',
    reason:
      "In `useTodoFilter` (hooks/use-todo-filter.ts): `normalizeFilter` is `@/domain/todo-filter`'s, a shared module that answers otherwise each time, or on each side, it runs — its code keeps what a function of its writes between calls, `calls`",
    to: 'const renderedFilter = effectiveFilter;',
    what: 'a hook’s value a site is computed of, of a shared function whose module keeps a count between calls',
  },
  {
    beside: {
      'domain/todo-filter.ts':
        "import type { TodoFilter } from '@/navigation';\nconst seen = new Map<string, TodoFilter>();\nexport function normalizeFilter(value: string): TodoFilter {\n  seen.set(value, 'all');\n  return value === 'active' || value === 'done' ? value : 'all';\n}\n",
    },
    file: 'components/project-workspace.reactive.tsx',
    from: 'const renderedFilter = effectiveFilter;',
    marker: 'renderedFilter} />',
    reason:
      "In `useTodoFilter` (hooks/use-todo-filter.ts): `normalizeFilter` is `@/domain/todo-filter`'s, a shared module that answers otherwise each time, or on each side, it runs — its code keeps what a function of its writes between calls, `seen`",
    to: 'const renderedFilter = effectiveFilter;',
    what: 'a hook’s value a site is computed of, of a shared function whose module keeps a `Map` it sets between calls',
  },
  {
    beside: {
      'domain/todo-filter.ts':
        "import type { TodoFilter } from '@/navigation';\nconst clock = new Date(0);\nexport function normalizeFilter(value: string): TodoFilter {\n  clock.setUTCSeconds(clock.getUTCSeconds() + 1);\n  return value === 'active' || value === 'done' ? value : 'all';\n}\n",
    },
    file: 'components/project-workspace.reactive.tsx',
    from: 'const renderedFilter = effectiveFilter;',
    marker: 'renderedFilter} />',
    reason:
      "In `useTodoFilter` (hooks/use-todo-filter.ts): `normalizeFilter` is `@/domain/todo-filter`'s, a shared module that answers otherwise each time, or on each side, it runs — its code keeps what a function of its writes between calls, `clock`",
    to: 'const renderedFilter = effectiveFilter;',
    what: 'a hook’s value a site is computed of, of a shared function whose module keeps a date it sets in UTC between calls',
  },
  {
    beside: {
      'domain/todo-filter.ts':
        "import type { TodoFilter } from '@/navigation';\nconst view = new DataView(new ArrayBuffer(1));\nexport function normalizeFilter(value: string): TodoFilter {\n  view['setUint8'](0, view.getUint8(0) + 1);\n  return value === 'active' || value === 'done' ? value : 'all';\n}\n",
    },
    file: 'components/project-workspace.reactive.tsx',
    from: 'const renderedFilter = effectiveFilter;',
    marker: 'renderedFilter} />',
    reason:
      "In `useTodoFilter` (hooks/use-todo-filter.ts): `normalizeFilter` is `@/domain/todo-filter`'s, a shared module that answers otherwise each time, or on each side, it runs — its code keeps what a function of its writes between calls, `view`",
    to: 'const renderedFilter = effectiveFilter;',
    what: 'a hook’s value a site is computed of, of a shared function whose module keeps a `DataView` it writes between calls',
  },
  {
    beside: {
      'domain/todo-filter.ts':
        "import type { TodoFilter } from '@/navigation';\nconst word = /a/g;\nexport function normalizeFilter(value: string): TodoFilter {\n  return word.test(value) ? 'all' : value === 'active' || value === 'done' ? value : 'all';\n}\n",
    },
    file: 'components/project-workspace.reactive.tsx',
    from: 'const renderedFilter = effectiveFilter;',
    marker: 'renderedFilter} />',
    reason:
      "In `useTodoFilter` (hooks/use-todo-filter.ts): `normalizeFilter` is `@/domain/todo-filter`'s, a shared module that answers otherwise each time, or on each side, it runs — its code keeps what a function of its writes between calls, `word`",
    to: 'const renderedFilter = effectiveFilter;',
    what: 'a hook’s value a site is computed of, of a shared function whose module keeps a pattern of `g` it tests with between calls',
  },
  {
    beside: {
      'domain/todo-filter.ts':
        "import type { TodoFilter } from '@/navigation';\nconst counts = new Int32Array(1);\nexport function normalizeFilter(value: string): TodoFilter {\n  Atomics.add(counts, 0, 1);\n  return value === 'active' || value === 'done' ? value : 'all';\n}\n",
    },
    file: 'components/project-workspace.reactive.tsx',
    from: 'const renderedFilter = effectiveFilter;',
    marker: 'renderedFilter} />',
    reason:
      "In `useTodoFilter` (hooks/use-todo-filter.ts): `normalizeFilter` is `@/domain/todo-filter`'s, a shared module that answers otherwise each time, or on each side, it runs — its code reads `Atomics`, a global of chance, of the time or of where it runs",
    to: 'const renderedFilter = effectiveFilter;',
    what: 'a hook’s value a site is computed of, of a shared function whose module keeps a typed array `Atomics` adds to between calls',
  },
  {
    beside: {
      'domain/todo-filter.ts':
        "import type { TodoFilter } from '@/navigation';\nconst counter = { n: 0, bump(): number { return ++this.n; } };\nexport function normalizeFilter(value: string): TodoFilter {\n  return counter.bump() > 1 ? 'all' : value === 'active' || value === 'done' ? value : 'all';\n}\n",
    },
    file: 'components/project-workspace.reactive.tsx',
    from: 'const renderedFilter = effectiveFilter;',
    marker: 'renderedFilter} />',
    reason:
      "In `useTodoFilter` (hooks/use-todo-filter.ts): `normalizeFilter` is `@/domain/todo-filter`'s, a shared module that answers otherwise each time, or on each side, it runs — its code keeps what a function of its writes between calls, `counter`",
    to: 'const renderedFilter = effectiveFilter;',
    what: 'a hook’s value a site is computed of, of a shared function that calls a method of an object it keeps, which writes through `this`',
  },
  {
    beside: {
      'domain/todo-filter.ts':
        "import type { TodoFilter } from '@/navigation';\nclass Counter {\n  n = 0;\n  bump(): number {\n    this.n += 1;\n    return this.n;\n  }\n}\nconst counter = new Counter();\nexport function normalizeFilter(value: string): TodoFilter {\n  return counter.bump() > 1 ? 'all' : value === 'active' || value === 'done' ? value : 'all';\n}\n",
    },
    file: 'components/project-workspace.reactive.tsx',
    from: 'const renderedFilter = effectiveFilter;',
    marker: 'renderedFilter} />',
    reason:
      "In `useTodoFilter` (hooks/use-todo-filter.ts): `normalizeFilter` is `@/domain/todo-filter`'s, a shared module that answers otherwise each time, or on each side, it runs — its code keeps what a function of its writes between calls, `counter`",
    to: 'const renderedFilter = effectiveFilter;',
    what: 'a hook’s value a site is computed of, of a shared function that calls a method of what a class makes as it loads, which writes through `this`',
  },
  {
    beside: {
      'domain/todo-filter.ts':
        "import type { TodoFilter } from '@/navigation';\nclass Counter {\n  static n = 0;\n  static bump(): number {\n    this.n += 1;\n    return this.n;\n  }\n}\nexport function normalizeFilter(value: string): TodoFilter {\n  return Counter.bump() > 1 ? 'all' : value === 'active' || value === 'done' ? value : 'all';\n}\n",
    },
    file: 'components/project-workspace.reactive.tsx',
    from: 'const renderedFilter = effectiveFilter;',
    marker: 'renderedFilter} />',
    reason:
      "In `useTodoFilter` (hooks/use-todo-filter.ts): `normalizeFilter` is `@/domain/todo-filter`'s, a shared module that answers otherwise each time, or on each side, it runs — its code keeps what a function of its writes between calls, `Counter`",
    to: 'const renderedFilter = effectiveFilter;',
    what: 'a hook’s value a site is computed of, of a shared function that calls a class’s own method, which writes through `this`',
  },
  {
    beside: {
      'domain/todo-filter.ts':
        "import type { TodoFilter } from '@/navigation';\nconst log = {\n  items: [] as string[],\n  note(): void {\n    this.add('x');\n  },\n  add(item: string): void {\n    this.items.push(item);\n  },\n};\nexport function normalizeFilter(value: string): TodoFilter {\n  log.note();\n  return value === 'active' || value === 'done' ? value : 'all';\n}\n",
    },
    file: 'components/project-workspace.reactive.tsx',
    from: 'const renderedFilter = effectiveFilter;',
    marker: 'renderedFilter} />',
    reason:
      "In `useTodoFilter` (hooks/use-todo-filter.ts): `normalizeFilter` is `@/domain/todo-filter`'s, a shared module that answers otherwise each time, or on each side, it runs — its code keeps what a function of its writes between calls, `log`",
    to: 'const renderedFilter = effectiveFilter;',
    what: 'a hook’s value a site is computed of, of a shared function that calls a method of an object it keeps, which calls another that changes what `this` holds',
  },
  {
    beside: {
      'domain/todo-filter.ts':
        "import type { TodoFilter } from '@/navigation';\nexport function normalizeFilter(value: string): TodoFilter {\n  return typeof document === 'undefined' ? 'all' : value === 'active' || value === 'done' ? value : 'all';\n}\n",
    },
    file: 'components/project-workspace.reactive.tsx',
    from: 'const renderedFilter = effectiveFilter;',
    marker: 'renderedFilter} />',
    reason:
      "In `useTodoFilter` (hooks/use-todo-filter.ts): `normalizeFilter` is `@/domain/todo-filter`'s, a shared module that answers otherwise each time, or on each side, it runs — its code tests whether `document` is there, which tells where it runs",
    to: 'const renderedFilter = effectiveFilter;',
    what: 'a hook’s value a site is computed of, of a shared function that tests whether the page’s `document` is there',
  },
  {
    beside: {
      'domain/todo-filter.ts':
        "import type { TodoFilter } from '@/navigation';\nexport function normalizeFilter(value: string): TodoFilter {\n  return 'process' in globalThis ? 'all' : value === 'active' || value === 'done' ? value : 'all';\n}\n",
    },
    file: 'components/project-workspace.reactive.tsx',
    from: 'const renderedFilter = effectiveFilter;',
    marker: 'renderedFilter} />',
    reason:
      "In `useTodoFilter` (hooks/use-todo-filter.ts): `normalizeFilter` is `@/domain/todo-filter`'s, a shared module that answers otherwise each time, or on each side, it runs — its code tests whether the global object holds `process`, which tells where it runs",
    to: 'const renderedFilter = effectiveFilter;',
    what: 'a hook’s value a site is computed of, of a shared function that tests whether the global object holds `process`',
  },
  {
    beside: {
      'domain/todo-filter.ts':
        "import type { TodoFilter } from '@/navigation';\nexport function normalizeFilter(value: string): TodoFilter {\n  return globalThis.hasOwnProperty('window') ? 'all' : value === 'active' || value === 'done' ? value : 'all';\n}\n",
    },
    file: 'components/project-workspace.reactive.tsx',
    from: 'const renderedFilter = effectiveFilter;',
    marker: 'renderedFilter} />',
    reason:
      "In `useTodoFilter` (hooks/use-todo-filter.ts): `normalizeFilter` is `@/domain/todo-filter`'s, a shared module that answers otherwise each time, or on each side, it runs — its code reads `hasOwnProperty`, a global of chance, of the time or of where it runs",
    to: 'const renderedFilter = effectiveFilter;',
    what: 'a hook’s value a site is computed of, of a shared function that tests by `hasOwnProperty` what the global object holds',
  },
  {
    beside: {
      'domain/todo-filter.ts':
        "import type { TodoFilter } from '@/navigation';\nexport function normalizeFilter(value: string): TodoFilter {\n  return self === globalThis ? 'all' : value === 'active' || value === 'done' ? value : 'all';\n}\n",
    },
    file: 'components/project-workspace.reactive.tsx',
    from: 'const renderedFilter = effectiveFilter;',
    marker: 'renderedFilter} />',
    reason:
      "In `useTodoFilter` (hooks/use-todo-filter.ts): `normalizeFilter` is `@/domain/todo-filter`'s, a shared module that answers otherwise each time, or on each side, it runs — its code reads `self`, a global of chance, of the time or of where it runs",
    to: 'const renderedFilter = effectiveFilter;',
    what: 'a hook’s value a site is computed of, of a shared function that reads the global object by a name one side gives it',
  },
  {
    beside: {
      'domain/todo-filter.ts':
        "import type { TodoFilter } from '@/navigation';\nexport function normalizeFilter(value: string): TodoFilter {\n  return screen.width > 600 ? 'all' : value === 'active' || value === 'done' ? value : 'all';\n}\n",
    },
    file: 'components/project-workspace.reactive.tsx',
    from: 'const renderedFilter = effectiveFilter;',
    marker: 'renderedFilter} />',
    reason:
      "In `useTodoFilter` (hooks/use-todo-filter.ts): `normalizeFilter` is `@/domain/todo-filter`'s, a shared module that answers otherwise each time, or on each side, it runs — its code reads `screen`, a global of chance, of the time or of where it runs",
    to: 'const renderedFilter = effectiveFilter;',
    what: 'a hook’s value a site is computed of, of a shared function that reads the page’s `screen`',
  },
  {
    beside: {
      'domain/todo-filter.ts':
        "import type { TodoFilter } from '@/navigation';\nexport function normalizeFilter(value: string): TodoFilter {\n  return devicePixelRatio > 1 ? 'all' : value === 'active' || value === 'done' ? value : 'all';\n}\n",
    },
    file: 'components/project-workspace.reactive.tsx',
    from: 'const renderedFilter = effectiveFilter;',
    marker: 'renderedFilter} />',
    reason:
      "In `useTodoFilter` (hooks/use-todo-filter.ts): `normalizeFilter` is `@/domain/todo-filter`'s, a shared module that answers otherwise each time, or on each side, it runs — its code reads `devicePixelRatio`, a global of chance, of the time or of where it runs",
    to: 'const renderedFilter = effectiveFilter;',
    what: 'a hook’s value a site is computed of, of a shared function that reads a global of the page the list names not',
  },
  {
    beside: {
      'domain/todo-filter.ts':
        "import type { TodoFilter } from '@/navigation';\nexport function normalizeFilter(value: string): TodoFilter {\n  return Buffer.byteLength(value) > 8 ? 'all' : value === 'active' || value === 'done' ? value : 'all';\n}\n",
    },
    file: 'components/project-workspace.reactive.tsx',
    from: 'const renderedFilter = effectiveFilter;',
    marker: 'renderedFilter} />',
    reason:
      "In `useTodoFilter` (hooks/use-todo-filter.ts): `normalizeFilter` is `@/domain/todo-filter`'s, a shared module that answers otherwise each time, or on each side, it runs — its code reads `Buffer`, a global of chance, of the time or of where it runs",
    to: 'const renderedFilter = effectiveFilter;',
    what: 'a hook’s value a site is computed of, of a shared function that reads Node’s `Buffer`',
  },
  {
    beside: {
      'domain/todo-filter.ts':
        "import type { TodoFilter } from '@/navigation';\nconst ref = new WeakRef({});\nexport function normalizeFilter(value: string): TodoFilter {\n  return ref.deref() === undefined ? 'all' : value === 'active' || value === 'done' ? value : 'all';\n}\n",
    },
    file: 'components/project-workspace.reactive.tsx',
    from: 'const renderedFilter = effectiveFilter;',
    marker: 'renderedFilter} />',
    reason:
      "In `useTodoFilter` (hooks/use-todo-filter.ts): `normalizeFilter` is `@/domain/todo-filter`'s, a shared module that answers otherwise each time, or on each side, it runs — its code reads `WeakRef`, a global of chance, of the time or of where it runs",
    to: 'const renderedFilter = effectiveFilter;',
    what: 'a hook’s value a site is computed of, of a shared function that reads a weak reference, which answers as its engine collects',
  },
  {
    beside: {
      'domain/todo-filter.ts':
        "import type { TodoFilter } from '@/navigation';\nexport function normalizeFilter(value: string): TodoFilter {\n  Atomics.wait(new Int32Array(4), 0, 0);\n  return value === 'active' || value === 'done' ? value : 'all';\n}\n",
    },
    file: 'components/project-workspace.reactive.tsx',
    from: 'const renderedFilter = effectiveFilter;',
    marker: 'renderedFilter} />',
    reason:
      "In `useTodoFilter` (hooks/use-todo-filter.ts): `normalizeFilter` is `@/domain/todo-filter`'s, a shared module that answers otherwise each time, or on each side, it runs — its code reads `Atomics`, a global of chance, of the time or of where it runs",
    to: 'const renderedFilter = effectiveFilter;',
    what: 'a hook’s value a site is computed of, of a shared function that waits, which blocks where it runs',
  },
  {
    beside: {
      'domain/todo-filter.ts':
        "import type { TodoFilter } from '@/navigation';\nexport function normalizeFilter(value: string): TodoFilter {\n  return Atomics.isLockFree(8) ? 'all' : value === 'active' || value === 'done' ? value : 'all';\n}\n",
    },
    file: 'components/project-workspace.reactive.tsx',
    from: 'const renderedFilter = effectiveFilter;',
    marker: 'renderedFilter} />',
    reason:
      "In `useTodoFilter` (hooks/use-todo-filter.ts): `normalizeFilter` is `@/domain/todo-filter`'s, a shared module that answers otherwise each time, or on each side, it runs — its code reads `Atomics`, a global of chance, of the time or of where it runs",
    to: 'const renderedFilter = effectiveFilter;',
    what: 'a hook’s value a site is computed of, of a shared function that asks of `Atomics` what each engine answers of its own',
  },
  {
    beside: {
      'domain/todo-filter.ts':
        "import type { TodoFilter } from '@/navigation';\nexport function normalizeFilter(value: string): TodoFilter {\n  return new Date(0).toString().includes('GMT+') ? 'all' : value === 'active' || value === 'done' ? value : 'all';\n}\n",
    },
    file: 'components/project-workspace.reactive.tsx',
    from: 'const renderedFilter = effectiveFilter;',
    marker: 'renderedFilter} />',
    reason:
      "In `useTodoFilter` (hooks/use-todo-filter.ts): `normalizeFilter` is `@/domain/todo-filter`'s, a shared module that answers otherwise each time, or on each side, it runs — its code writes a date as text of the time zone where it runs",
    to: 'const renderedFilter = effectiveFilter;',
    what: 'a hook’s value a site is computed of, of a shared function that writes a date it makes as text',
  },
  {
    beside: {
      'domain/todo-filter.ts':
        "import type { TodoFilter } from '@/navigation';\nexport function normalizeFilter(value: string): TodoFilter {\n  return String(new Date(value)).startsWith('Thu') ? 'all' : value === 'active' || value === 'done' ? value : 'all';\n}\n",
    },
    file: 'components/project-workspace.reactive.tsx',
    from: 'const renderedFilter = effectiveFilter;',
    marker: 'renderedFilter} />',
    reason:
      "In `useTodoFilter` (hooks/use-todo-filter.ts): `normalizeFilter` is `@/domain/todo-filter`'s, a shared module that answers otherwise each time, or on each side, it runs — its code writes a date as text of the time zone where it runs",
    to: 'const renderedFilter = effectiveFilter;',
    what: 'a hook’s value a site is computed of, of a shared function that makes text of a date by `String`',
  },
  {
    beside: {
      'domain/todo-filter.ts':
        "import type { TodoFilter } from '@/navigation';\nconst box = { value: 'all' };\nexport function normalizeFilter(value: string): TodoFilter {\n  const frozen = Object.isFrozen(box);\n  Object.freeze(box);\n  return frozen ? 'all' : value === 'active' || value === 'done' ? value : 'all';\n}\n",
    },
    file: 'components/project-workspace.reactive.tsx',
    from: 'const renderedFilter = effectiveFilter;',
    marker: 'renderedFilter} />',
    reason:
      "In `useTodoFilter` (hooks/use-todo-filter.ts): `normalizeFilter` is `@/domain/todo-filter`'s, a shared module that answers otherwise each time, or on each side, it runs — its code calls `Object.isFrozen()` on what may be an input, whose flags differ between the browser's mutable value and the authority's frozen copy",
    to: 'const renderedFilter = effectiveFilter;',
    what: 'a hook’s value a site is computed of, of a shared function that freezes an object the module keeps, which it asks of',
  },
  {
    beside: {
      'domain/todo-filter.ts':
        "import type { TodoFilter } from '@/navigation';\nconst box = { value: 'all' };\nexport function normalizeFilter(value: string): TodoFilter {\n  Reflect.preventExtensions(box);\n  return value === 'active' || value === 'done' ? value : 'all';\n}\n",
    },
    file: 'components/project-workspace.reactive.tsx',
    from: 'const renderedFilter = effectiveFilter;',
    marker: 'renderedFilter} />',
    reason:
      "In `useTodoFilter` (hooks/use-todo-filter.ts): `normalizeFilter` is `@/domain/todo-filter`'s, a shared module that answers otherwise each time, or on each side, it runs — its code keeps what a function of its writes between calls, `box`",
    to: 'const renderedFilter = effectiveFilter;',
    what: 'a hook’s value a site is computed of, of a shared function that locks an object the module keeps through `Reflect`',
  },
  {
    beside: {
      'domain/todo-filter.ts':
        "import type { TodoFilter } from '@/navigation';\nconst pick = (value: string): string => value;\nexport function normalizeFilter(value: string): TodoFilter {\n  return pick.toString().includes('=>') ? 'all' : value === 'active' || value === 'done' ? value : 'all';\n}\n",
    },
    file: 'components/project-workspace.reactive.tsx',
    from: 'const renderedFilter = effectiveFilter;',
    marker: 'renderedFilter} />',
    reason:
      "In `useTodoFilter` (hooks/use-todo-filter.ts): `normalizeFilter` is `@/domain/todo-filter`'s, a shared module that answers otherwise each time, or on each side, it runs — its code reads `toString` of a function, which each side's bundle writes otherwise",
    to: 'const renderedFilter = effectiveFilter;',
    what: 'a hook’s value a site is computed of, of a shared function that reads the source of a function a constant holds',
  },
  {
    beside: {
      'domain/todo-filter.ts':
        "import type { TodoFilter } from '@/navigation';\nfunction pick(value: string): string {\n  return value;\n}\nexport function normalizeFilter(value: string): TodoFilter {\n  return String(pick).length > 40 ? 'all' : value === 'active' || value === 'done' ? value : 'all';\n}\n",
    },
    file: 'components/project-workspace.reactive.tsx',
    from: 'const renderedFilter = effectiveFilter;',
    marker: 'renderedFilter} />',
    reason:
      "In `useTodoFilter` (hooks/use-todo-filter.ts): `normalizeFilter` is `@/domain/todo-filter`'s, a shared module that answers otherwise each time, or on each side, it runs — its code writes a function as text, which each side's bundle writes otherwise",
    to: 'const renderedFilter = effectiveFilter;',
    what: 'a hook’s value a site is computed of, of a shared function that makes text of a function the module declares',
  },
  {
    beside: {
      'domain/todo-filter.ts':
        "import type { TodoFilter } from '@/navigation';\nclass Picker {}\nexport function normalizeFilter(value: string): TodoFilter {\n  return Picker.name === 'Picker' ? 'all' : value === 'active' || value === 'done' ? value : 'all';\n}\n",
    },
    file: 'components/project-workspace.reactive.tsx',
    from: 'const renderedFilter = effectiveFilter;',
    marker: 'renderedFilter} />',
    reason:
      "In `useTodoFilter` (hooks/use-todo-filter.ts): `normalizeFilter` is `@/domain/todo-filter`'s, a shared module that answers otherwise each time, or on each side, it runs — its code reads `name` of a function, which each side's bundle writes otherwise",
    to: 'const renderedFilter = effectiveFilter;',
    what: 'a hook’s value a site is computed of, of a shared function that reads the name of a class the module declares',
  },
  {
    beside: {
      'domain/todo-filter.ts':
        "import type { TodoFilter } from '@/navigation';\nconst params = new URLSearchParams();\nexport function normalizeFilter(value: string): TodoFilter {\n  params.append('v', value);\n  return params.getAll('v').length > 1 ? 'all' : value === 'active' || value === 'done' ? value : 'all';\n}\n",
    },
    file: 'components/project-workspace.reactive.tsx',
    from: 'const renderedFilter = effectiveFilter;',
    marker: 'renderedFilter} />',
    reason:
      "In `useTodoFilter` (hooks/use-todo-filter.ts): `normalizeFilter` is `@/domain/todo-filter`'s, a shared module that answers otherwise each time, or on each side, it runs — its code keeps what a function of its writes between calls, `params`",
    to: 'const renderedFilter = effectiveFilter;',
    what: 'a hook’s value a site is computed of, of a shared function that appends to a `URLSearchParams` the module keeps',
  },
  {
    beside: {
      'domain/todo-filter.ts':
        "import type { TodoFilter } from '@/navigation';\nconst controller = new AbortController();\nexport function normalizeFilter(value: string): TodoFilter {\n  const aborted = controller.signal.aborted;\n  controller.abort();\n  return aborted ? 'all' : value === 'active' || value === 'done' ? value : 'all';\n}\n",
    },
    file: 'components/project-workspace.reactive.tsx',
    from: 'const renderedFilter = effectiveFilter;',
    marker: 'renderedFilter} />',
    reason:
      "In `useTodoFilter` (hooks/use-todo-filter.ts): `normalizeFilter` is `@/domain/todo-filter`'s, a shared module that answers otherwise each time, or on each side, it runs — its code keeps what a function of its writes between calls, `controller`",
    to: 'const renderedFilter = effectiveFilter;',
    what: 'a hook’s value a site is computed of, of a shared function that aborts an `AbortController` the module keeps, which it asks of',
  },
  {
    beside: {
      'domain/todo-filter.ts':
        "import type { TodoFilter } from '@/navigation';\nconst stream = new ReadableStream();\nexport function normalizeFilter(value: string): TodoFilter {\n  const locked = stream.locked;\n  stream.getReader();\n  return locked ? 'all' : value === 'active' || value === 'done' ? value : 'all';\n}\n",
    },
    file: 'components/project-workspace.reactive.tsx',
    from: 'const renderedFilter = effectiveFilter;',
    marker: 'renderedFilter} />',
    reason:
      "In `useTodoFilter` (hooks/use-todo-filter.ts): `normalizeFilter` is `@/domain/todo-filter`'s, a shared module that answers otherwise each time, or on each side, it runs — its code keeps what a function of its writes between calls, `stream`",
    to: 'const renderedFilter = effectiveFilter;',
    what: 'a hook’s value a site is computed of, of a shared function that locks a stream the module keeps, which it asks of',
  },
  {
    beside: {
      'domain/todo-filter.ts':
        "import type { TodoFilter } from '@/navigation';\nconst box = { value: 'all' };\nconst freeze = Object.freeze;\nexport function normalizeFilter(value: string): TodoFilter {\n  const frozen = Object.isFrozen(box);\n  freeze(box);\n  return frozen ? 'all' : value === 'active' || value === 'done' ? value : 'all';\n}\n",
    },
    file: 'components/project-workspace.reactive.tsx',
    from: 'const renderedFilter = effectiveFilter;',
    marker: 'renderedFilter} />',
    reason:
      "In `useTodoFilter` (hooks/use-todo-filter.ts): `normalizeFilter` is `@/domain/todo-filter`'s, a shared module that answers otherwise each time, or on each side, it runs — its code calls `Object.isFrozen()` on what may be an input, whose flags differ between the browser's mutable value and the authority's frozen copy",
    to: 'const renderedFilter = effectiveFilter;',
    what: 'a hook’s value a site is computed of, of a shared function that freezes an object the module keeps by another name of `Object.freeze`',
  },
  {
    beside: {
      'domain/todo-filter.ts':
        "import type { TodoFilter } from '@/navigation';\nexport function normalizeFilter(value: string): TodoFilter {\n  return new File([], 'x').lastModified > 0 ? 'all' : value === 'active' || value === 'done' ? value : 'all';\n}\n",
    },
    file: 'components/project-workspace.reactive.tsx',
    from: 'const renderedFilter = effectiveFilter;',
    marker: 'renderedFilter} />',
    reason:
      "In `useTodoFilter` (hooks/use-todo-filter.ts): `normalizeFilter` is `@/domain/todo-filter`'s, a shared module that answers otherwise each time, or on each side, it runs — its code makes a `File` of no `lastModified`, which it takes of the time",
    to: 'const renderedFilter = effectiveFilter;',
    what: 'a hook’s value a site is computed of, of a shared function that makes a `File` of no `lastModified`',
  },
  {
    beside: {
      'domain/todo-filter.ts':
        "import type { TodoFilter } from '@/navigation';\nexport function normalizeFilter(value: string): TodoFilter {\n  return new Event('x').timeStamp > 0 ? 'all' : value === 'active' || value === 'done' ? value : 'all';\n}\n",
    },
    file: 'components/project-workspace.reactive.tsx',
    from: 'const renderedFilter = effectiveFilter;',
    marker: 'renderedFilter} />',
    reason:
      "In `useTodoFilter` (hooks/use-todo-filter.ts): `normalizeFilter` is `@/domain/todo-filter`'s, a shared module that answers otherwise each time, or on each side, it runs — its code reads an event's `timeStamp`, of the time it was made",
    to: 'const renderedFilter = effectiveFilter;',
    what: 'a hook’s value a site is computed of, of a shared function that reads the `timeStamp` of an event it makes',
  },
  {
    beside: {
      'domain/todo-filter.ts':
        "import type { TodoFilter } from '@/navigation';\nexport function normalizeFilter(value: string): TodoFilter {\n  return import.meta.url.length > 40 ? 'all' : value === 'active' || value === 'done' ? value : 'all';\n}\n",
    },
    file: 'components/project-workspace.reactive.tsx',
    from: 'const renderedFilter = effectiveFilter;',
    marker: 'renderedFilter} />',
    reason:
      "In `useTodoFilter` (hooks/use-todo-filter.ts): `normalizeFilter` is `@/domain/todo-filter`'s, a shared module that answers otherwise each time, or on each side, it runs — its code reads `import.meta`, of the bundle it runs in",
    to: 'const renderedFilter = effectiveFilter;',
    what: 'a hook’s value a site is computed of, of a shared function that reads `import.meta`',
  },
  {
    beside: {
      'domain/todo-filter.ts':
        "import type { TodoFilter } from '@/navigation';\nexport function normalizeFilter(value: string): TodoFilter {\n  return URL.createObjectURL(new Blob()).length > 40 ? 'all' : value === 'active' || value === 'done' ? value : 'all';\n}\n",
    },
    file: 'components/project-workspace.reactive.tsx',
    from: 'const renderedFilter = effectiveFilter;',
    marker: 'renderedFilter} />',
    reason:
      "In `useTodoFilter` (hooks/use-todo-filter.ts): `normalizeFilter` is `@/domain/todo-filter`'s, a shared module that answers otherwise each time, or on each side, it runs — its code calls `URL.createObjectURL()`, of chance or of the time",
    to: 'const renderedFilter = effectiveFilter;',
    what: 'a hook’s value a site is computed of, of a shared function that makes a URL of an object',
  },
  {
    beside: {
      'domain/todo-filter.ts':
        "import type { TodoFilter } from '@/navigation';\nconst word = /a/g;\nexport function normalizeFilter(value: string): TodoFilter {\n  return RegExp.prototype.test.call(word, value) ? 'all' : value === 'active' || value === 'done' ? value : 'all';\n}\n",
    },
    file: 'components/project-workspace.reactive.tsx',
    from: 'const renderedFilter = effectiveFilter;',
    marker: 'renderedFilter} />',
    reason:
      "In `useTodoFilter` (hooks/use-todo-filter.ts): `normalizeFilter` is `@/domain/todo-filter`'s, a shared module that answers otherwise each time, or on each side, it runs — its code keeps what a function of its writes between calls, `word`",
    to: 'const renderedFilter = effectiveFilter;',
    what: 'a hook’s value a site is computed of, of a shared function that tests a pattern of `g` the module keeps through `test` borrowed of `RegExp.prototype`',
  },
  {
    beside: {
      'domain/todo-filter.ts':
        "import type { TodoFilter } from '@/navigation';\nconst seen: string[] = [];\nexport function normalizeFilter(value: string): TodoFilter {\n  Array.prototype.push.call(seen, value);\n  return seen.length > 1 ? 'all' : value === 'active' || value === 'done' ? value : 'all';\n}\n",
    },
    file: 'components/project-workspace.reactive.tsx',
    from: 'const renderedFilter = effectiveFilter;',
    marker: 'renderedFilter} />',
    reason:
      "In `useTodoFilter` (hooks/use-todo-filter.ts): `normalizeFilter` is `@/domain/todo-filter`'s, a shared module that answers otherwise each time, or on each side, it runs — its code keeps what a function of its writes between calls, `seen`",
    to: 'const renderedFilter = effectiveFilter;',
    what: 'a hook’s value a site is computed of, of a shared function that pushes into an array the module keeps through `push` borrowed of `Array.prototype`',
  },
  {
    beside: {
      'domain/todo-filter.ts':
        "import type { TodoFilter } from '@/navigation';\nconst seen = new Map<string, number>();\nexport function normalizeFilter(value: string): TodoFilter {\n  Reflect.apply(Map.prototype.set, seen, [value, seen.size]);\n  return seen.size > 1 ? 'all' : value === 'active' || value === 'done' ? value : 'all';\n}\n",
    },
    file: 'components/project-workspace.reactive.tsx',
    from: 'const renderedFilter = effectiveFilter;',
    marker: 'renderedFilter} />',
    reason:
      "In `useTodoFilter` (hooks/use-todo-filter.ts): `normalizeFilter` is `@/domain/todo-filter`'s, a shared module that answers otherwise each time, or on each side, it runs — its code keeps what a function of its writes between calls, `seen`",
    to: 'const renderedFilter = effectiveFilter;',
    what: 'a hook’s value a site is computed of, of a shared function that sets a `Map` the module keeps through `Reflect.apply`',
  },
  {
    beside: {
      'domain/todo-filter.ts':
        "import type { TodoFilter } from '@/navigation';\nexport function normalizeFilter(value: string): TodoFilter {\n  try {\n    JSON.parse(value);\n  } catch (error) {\n    return (error as Error).message.includes('JSON') ? 'all' : value === 'active' || value === 'done' ? value : 'all';\n  }\n  return value === 'active' || value === 'done' ? value : 'all';\n}\n",
    },
    file: 'components/project-workspace.reactive.tsx',
    from: 'const renderedFilter = effectiveFilter;',
    marker: 'renderedFilter} />',
    reason:
      "In `useTodoFilter` (hooks/use-todo-filter.ts): `normalizeFilter` is `@/domain/todo-filter`'s, a shared module that answers otherwise each time, or on each side, it runs — its code reads `message` of an error it did not make, whose words each engine writes otherwise",
    to: 'const renderedFilter = effectiveFilter;',
    what: 'a hook’s value a site is computed of, of a shared function that reads the message of an error it catches',
  },
  {
    beside: {
      'domain/todo-filter.ts':
        "import type { TodoFilter } from '@/navigation';\nexport function normalizeFilter(value: string): TodoFilter {\n  try {\n    JSON.parse(value);\n  } catch (error) {\n    return String(error).length > 40 ? 'all' : value === 'active' || value === 'done' ? value : 'all';\n  }\n  return value === 'active' || value === 'done' ? value : 'all';\n}\n",
    },
    file: 'components/project-workspace.reactive.tsx',
    from: 'const renderedFilter = effectiveFilter;',
    marker: 'renderedFilter} />',
    reason:
      "In `useTodoFilter` (hooks/use-todo-filter.ts): `normalizeFilter` is `@/domain/todo-filter`'s, a shared module that answers otherwise each time, or on each side, it runs — its code writes an error it did not make as text, whose words each engine writes otherwise",
    to: 'const renderedFilter = effectiveFilter;',
    what: 'a hook’s value a site is computed of, of a shared function that makes text of an error it catches',
  },
  {
    beside: {
      'domain/todo-filter.ts':
        "import type { TodoFilter } from '@/navigation';\nexport function normalizeFilter(value: string): TodoFilter {\n  try {\n    JSON.parse(value);\n  } catch ({ message }) {\n    return String(message).length > 40 ? 'all' : value === 'active' || value === 'done' ? value : 'all';\n  }\n  return value === 'active' || value === 'done' ? value : 'all';\n}\n",
    },
    file: 'components/project-workspace.reactive.tsx',
    from: 'const renderedFilter = effectiveFilter;',
    marker: 'renderedFilter} />',
    reason:
      "In `useTodoFilter` (hooks/use-todo-filter.ts): `normalizeFilter` is `@/domain/todo-filter`'s, a shared module that answers otherwise each time, or on each side, it runs — its code writes an error it did not make as text, whose words each engine writes otherwise",
    to: 'const renderedFilter = effectiveFilter;',
    what: 'a hook’s value a site is computed of, of a shared function that takes apart the message of an error it catches',
  },
  {
    beside: {
      'domain/todo-filter.ts':
        "import type { TodoFilter } from '@/navigation';\nconst { Error: Base } = globalThis; class Failure extends Base {} function frames(error: Failure): string { return error.stack ?? ''; }\nexport function normalizeFilter(value: string): TodoFilter { return frames(new Failure('x')).length > 40 ? 'all' : value === 'active' || value === 'done' ? value : 'all'; }\n",
    },
    file: 'components/project-workspace.reactive.tsx',
    from: 'const renderedFilter = effectiveFilter;',
    marker: 'renderedFilter} />',
    reason: "no shared module of the application's",
    to: 'const renderedFilter = effectiveFilter;',
    what: 'PR479R6 existing refusal destructured constructor error',
  },
  {
    beside: {
      'domain/todo-filter.ts':
        "import type { TodoFilter } from '@/navigation';\ndeclare global { type Failure = Error } function frames(error: Failure): string { return error.stack ?? ''; }\nexport function normalizeFilter(value: string): TodoFilter { return frames(new Error('x')).length > 40 ? 'all' : value === 'active' || value === 'done' ? value : 'all'; }\n",
    },
    file: 'components/project-workspace.reactive.tsx',
    from: 'const renderedFilter = effectiveFilter;',
    marker: 'renderedFilter} />',
    reason: "no shared module of the application's",
    to: 'const renderedFilter = effectiveFilter;',
    what: 'PR479R6 existing refusal global augmentation error alias',
  },
  {
    beside: {
      'domain/todo-filter.ts':
        "import type { TodoFilter } from '@/navigation';\nexport function normalizeFilter(value: string): TodoFilter {\n  return Object.hasOwn(globalThis, 'window') ? 'all' : value === 'active' || value === 'done' ? value : 'all';\n}\n",
    },
    file: 'components/project-workspace.reactive.tsx',
    from: 'const renderedFilter = effectiveFilter;',
    marker: 'renderedFilter} />',
    reason:
      "In `useTodoFilter` (hooks/use-todo-filter.ts): `normalizeFilter` is `@/domain/todo-filter`'s, no shared module of the application's",
    to: 'const renderedFilter = effectiveFilter;',
    what: 'a hook’s value a site is computed of, of a shared function that asks `Object.hasOwn` whether the global object holds `window`, handing it on',
  },
  {
    beside: {
      'domain/todo-filter.ts':
        "import type { TodoFilter } from '@/navigation';\nexport function normalizeFilter(value: string): TodoFilter {\n  return Reflect.has(globalThis, 'window') ? 'all' : value === 'active' || value === 'done' ? value : 'all';\n}\n",
    },
    file: 'components/project-workspace.reactive.tsx',
    from: 'const renderedFilter = effectiveFilter;',
    marker: 'renderedFilter} />',
    reason:
      "In `useTodoFilter` (hooks/use-todo-filter.ts): `normalizeFilter` is `@/domain/todo-filter`'s, no shared module of the application's",
    to: 'const renderedFilter = effectiveFilter;',
    what: 'a hook’s value a site is computed of, of a shared function that asks `Reflect.has` whether the global object holds `window`, handing it on',
  },
  {
    beside: {
      'domain/todo-filter.ts':
        "import type { TodoFilter } from '@/navigation';\nexport function normalizeFilter(value: string): TodoFilter {\n  return WebAssembly.validate(new Uint8Array([0, 97, 115, 109])) ? 'all' : value === 'active' || value === 'done' ? value : 'all';\n}\n",
    },
    file: 'components/project-workspace.reactive.tsx',
    from: 'const renderedFilter = effectiveFilter;',
    marker: 'renderedFilter} />',
    reason:
      "In `useTodoFilter` (hooks/use-todo-filter.ts): `normalizeFilter` is `@/domain/todo-filter`'s, a shared module that answers otherwise each time, or on each side, it runs — its code reads `WebAssembly`, a global of chance, of the time or of where it runs",
    to: 'const renderedFilter = effectiveFilter;',
    what: 'a hook’s value a site is computed of, of a shared function that validates `WebAssembly` of the features each engine holds',
  },
  {
    beside: {
      'domain/todo-filter.ts':
        "import type { TodoFilter } from '@/navigation';\nlet n = 0;\nexport function normalizeFilter(value: string): TodoFilter {\n  [n] = [n + 1];\n  return n > 1 ? 'all' : value === 'active' || value === 'done' ? value : 'all';\n}\n",
    },
    file: 'components/project-workspace.reactive.tsx',
    from: 'const renderedFilter = effectiveFilter;',
    marker: 'renderedFilter} />',
    reason:
      "In `useTodoFilter` (hooks/use-todo-filter.ts): `normalizeFilter` is `@/domain/todo-filter`'s, a shared module that answers otherwise each time, or on each side, it runs — its code keeps what a function of its writes between calls, `n`",
    to: 'const renderedFilter = effectiveFilter;',
    what: 'a hook’s value a site is computed of, of a shared function that counts up a name the module keeps through an array it takes apart',
  },
  {
    beside: {
      'domain/todo-filter.ts':
        "import type { TodoFilter } from '@/navigation';\nlet n = 0;\nexport function normalizeFilter(value: string): TodoFilter {\n  ({ n } = { n: n + 1 });\n  return n > 1 ? 'all' : value === 'active' || value === 'done' ? value : 'all';\n}\n",
    },
    file: 'components/project-workspace.reactive.tsx',
    from: 'const renderedFilter = effectiveFilter;',
    marker: 'renderedFilter} />',
    reason:
      "In `useTodoFilter` (hooks/use-todo-filter.ts): `normalizeFilter` is `@/domain/todo-filter`'s, a shared module that answers otherwise each time, or on each side, it runs — its code keeps what a function of its writes between calls, `n`",
    to: 'const renderedFilter = effectiveFilter;',
    what: 'a hook’s value a site is computed of, of a shared function that counts up a name the module keeps through an object it takes apart',
  },
];

describe('the compiler refuses', () => {
  const fixture = compilerApplications();

  it.each(REFUSED)('$what', async (row) => {
    const { expected, refusal } = await refusedBy(row, fixture);

    expect(refusal).toMatchObject(expected);
  });
});
