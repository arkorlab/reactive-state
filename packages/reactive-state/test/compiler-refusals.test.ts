import { existsSync } from 'node:fs';
import { mkdir, readFile, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { compileApp } from '../src/compiler/index.ts';
import { application, positionOf, refusalOf, source, variant } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';
import {
  EDITOR,
  HOOK,
  KINDS_SOURCE,
  LAYOUT,
  LISTED_HOOK,
  LISTED_HOOK_SOURCE,
  LISTING,
  LISTING_SOURCE,
  PANEL_CARD,
  PANEL_DETAIL,
  PANEL_MAP,
  PANELS_LIST,
  PANELS_LIST_SOURCE,
  panelsRefused,
  type Refused,
  refusedBy,
  ROW,
  tupleRestFrames,
} from './support/refusals.ts';

/**
 * What the compiler refuses — whatever it cannot carry over whole — each where it stands, said in
 * words that say why: an update that reads what the authority and the browser do not both run, a
 * reactive child the authority cannot render again of the states it reads, a node the browser
 * would hold, a server value the browser would read, a write made as a page renders, and the second
 * protocol's rules it keeps.
 *
 * The rows are in four parts, for the runner's shards: this file's, and those of
 * `compiler-refusals-02.test.ts` to `-04` (`support/refusals.ts`). Each compiles the
 * fixture's application of D1 (`reactiveDb` of a Drizzle schema of SQLite's tables), its own
 * sources.
 */

/** Why a statement beside the component, other than an import, is refused. */
const CODE_BESIDE =
  'Code beside the component runs in neither the authority nor the browser; only imports are allowed there';

/** `'use memo'` with an escape in it, which the React Compiler reads as no directive of its own. */
const ESCAPED_MEMO = String.raw`'use\u0020memo';`;

const REFUSED: readonly Refused[] = [
  {
    what: 'useReactiveState from the retired framework alias',
    file: EDITOR,
    from: "import { useReactiveState } from '@arkorlab/reactive-state';",
    to: "import { useReactiveState } from 'framework/react';",
    marker: 'import { useReactiveState }',
    reason: 'imports `useReactiveState` from `@arkorlab/reactive-state`',
  },
  {
    what: 'parallel slot default guarded root',
    file: 'app/boards/@panel/default.tsx',
    original: 'SLOT_DEFAULT_SOURCE',
    from: 'SLOT_DEFAULT_SOURCE',
    to: 'import SlotStatus from \'@/components/slot-status.reactive\';export default function Default(){return <SlotStatus projectId="p1"/>;}\n',
    marker: 'import SlotStatus',
    reason:
      "`components/slot-status` is rendered by `boards/@panel/default.tsx` under the guard of `app/boards/middleware.ts`, but the page is written in no shape the compile registers a route of \u{2014} one reactive root, rendered whatever path the page takes, given its route's params as they are, its search params' values and constants \u{2014} so the root's entry would name no route, and the guard would be left out where the root renders. Give the root its props so, and render it on every path \u{2014} under no `&&`, in both branches of a `?:`, past no early `return` \u{2014} in the page or in a function of the page's file it renders.",
    beside: {
      'app/boards/[projectId]/page.tsx': 'export default function Page(){return <p>plain</p>;}\n',
      'app/boards/page.tsx': 'export default function Page(){return <p>plain</p>;}\n',
      'app/boards/layout.tsx':
        "import type {ReactNode} from 'react';export default function Layout({children,panel}:{children:ReactNode;panel:ReactNode}){return <section>{children}{panel}</section>;}\n",
      'components/slot-status.reactive.tsx':
        "import {useReactiveState} from '@arkorlab/reactive-state';export default function SlotStatus({projectId}:{projectId:string}){const [value,setValue]=useReactiveState<string>(projectId);return <section><button onClick={()=>setValue('next')}>{value}</button></section>;}\n",
      'app/boards/middleware.ts':
        "import {requireUser,type RouteMiddleware} from '@arkorlab/reactive-state/server';export default(async(_context,next)=>{await requireUser();return await next();})satisfies RouteMiddleware;\n",
    },
  },
  {
    what: 'value reexport main reported-default-page-reexport',
    file: 'app/boards/[projectId]/page.tsx',
    from: 'VALUE_REEXPORT_PAGE',
    to: "export {default} from '@/controls/board-page';",
    original: 'VALUE_REEXPORT_PAGE',
    marker: 'export',
    reason:
      "`components/public-board` is rendered by `boards/[projectId]/page.tsx` under the guard of `app/boards/middleware.ts`, but the page is written in no shape the compile registers a route of \u{2014} one reactive root, rendered whatever path the page takes, given its route's params as they are, its search params' values and constants \u{2014} so the root's entry would name no route, and the guard would be left out where the root renders. Give the root its props so, and render it on every path \u{2014} under no `&&`, in both branches of a `?:`, past no early `return` \u{2014} in the page or in a function of the page's file it renders.",
    beside: {
      'controls/board-page.tsx':
        "import Board from '@/components/public-board.reactive';export default async function Page({params}:{params:Promise<{projectId:string}>}){const{projectId}=await params;return <Board projectId={projectId}/>;}\n",
      'app/boards/middleware.ts':
        "import {requireUser,type RouteMiddleware} from '@arkorlab/reactive-state/server';\nexport default(async(_context,next)=>{await requireUser();return await next();})satisfies RouteMiddleware;\n",
    },
  },
  {
    what: 'value reexport main named-default-page-reexport',
    file: 'app/boards/[projectId]/page.tsx',
    from: 'VALUE_REEXPORT_PAGE',
    to: "export {BoardPage as default} from '@/controls/board-page';",
    original: 'VALUE_REEXPORT_PAGE',
    marker: 'export',
    reason:
      "`components/public-board` is rendered by `boards/[projectId]/page.tsx` under the guard of `app/boards/middleware.ts`, but the page is written in no shape the compile registers a route of \u{2014} one reactive root, rendered whatever path the page takes, given its route's params as they are, its search params' values and constants \u{2014} so the root's entry would name no route, and the guard would be left out where the root renders. Give the root its props so, and render it on every path \u{2014} under no `&&`, in both branches of a `?:`, past no early `return` \u{2014} in the page or in a function of the page's file it renders.",
    beside: {
      'controls/board-page.tsx':
        "import Board from '@/components/public-board.reactive';export async function BoardPage({params}:{params:Promise<{projectId:string}>}){const{projectId}=await params;return <Board projectId={projectId}/>;}\n",
      'app/boards/middleware.ts':
        "import {requireUser,type RouteMiddleware} from '@arkorlab/reactive-state/server';\nexport default(async(_context,next)=>{await requireUser();return await next();})satisfies RouteMiddleware;\n",
    },
  },

  {
    what: 'commonjs wrapper main reported-imported-commonjs-wrapper',
    file: 'app/boards/[projectId]/page.tsx',
    from: 'COMMONJS_WRAPPER_PAGE',
    to: "import Wrapper from '@/controls/wrapper';\nexport default async function Page({params}:{params:Promise<{projectId:string}>}){const{projectId}=await params;return <Wrapper projectId={projectId}/>;}\n",
    original: 'COMMONJS_WRAPPER_PAGE',
    marker: 'import',
    reason:
      "`components/public-board` is rendered by `boards/[projectId]/page.tsx` under the guard of `app/boards/middleware.ts`, but the page is written in no shape the compile registers a route of — one reactive root, rendered whatever path the page takes, given its route's params as they are, its search params' values and constants — so the root's entry would name no route, and the guard would be left out where the root renders. Give the root its props so, and render it on every path — under no `&&`, in both branches of a `?:`, past no early `return` — in the page or in a function of the page's file it renders.",
    beside: {
      'app/boards/middleware.ts':
        "import {requireUser,type RouteMiddleware} from '@arkorlab/reactive-state/server';\nexport default(async(_context,next)=>{await requireUser();return await next();})satisfies RouteMiddleware;\n",
      'controls/wrapper.tsx':
        "const{default:Board}=require('@/components/public-board.reactive');export default function Wrapper({projectId}:{projectId:string}){return <Board projectId={projectId}/>;}\n",
    },
  },
  {
    what: 'commonjs wrapper main named-barrel-commonjs-wrapper',
    file: 'app/boards/[projectId]/page.tsx',
    from: 'COMMONJS_WRAPPER_PAGE',
    to: "import{Wrapper}from'@/controls/wrapper-export';\nexport default async function Page({params}:{params:Promise<{projectId:string}>}){const{projectId}=await params;return <Wrapper projectId={projectId}/>;}\n",
    original: 'COMMONJS_WRAPPER_PAGE',
    marker: 'import',
    reason:
      "`components/public-board` is rendered by `boards/[projectId]/page.tsx` under the guard of `app/boards/middleware.ts`, but the page is written in no shape the compile registers a route of — one reactive root, rendered whatever path the page takes, given its route's params as they are, its search params' values and constants — so the root's entry would name no route, and the guard would be left out where the root renders. Give the root its props so, and render it on every path — under no `&&`, in both branches of a `?:`, past no early `return` — in the page or in a function of the page's file it renders.",
    beside: {
      'app/boards/middleware.ts':
        "import {requireUser,type RouteMiddleware} from '@arkorlab/reactive-state/server';\nexport default(async(_context,next)=>{await requireUser();return await next();})satisfies RouteMiddleware;\n",
      'controls/wrapper-export.ts': "export{default as Wrapper}from'./wrapper';",
      'controls/wrapper.tsx':
        "const{default:Board}=require('@/components/public-board.reactive');export default function Wrapper({projectId}:{projectId:string}){return <Board projectId={projectId}/>;}\n",
    },
  },

  {
    what: 'commonjs root main reported-require-default-root',
    file: 'app/boards/[projectId]/page.tsx',
    from: 'COMMONJS_ROOT_PAGE',
    to: "const {default:Board}=require('@/components/public-board.reactive');\nexport default async function Page({params}:{params:Promise<{projectId:string}>}){const{projectId}=await params;return <Board projectId={projectId}/>;}\n",
    original: 'COMMONJS_ROOT_PAGE',
    marker: 'require(',
    reason:
      "`components/public-board` is rendered by `boards/[projectId]/page.tsx` under the guard of `app/boards/middleware.ts`, but the page is written in no shape the compile registers a route of \u{2014} one reactive root, rendered whatever path the page takes, given its route's params as they are, its search params' values and constants \u{2014} so the root's entry would name no route, and the guard would be left out where the root renders. Give the root its props so, and render it on every path \u{2014} under no `&&`, in both branches of a `?:`, past no early `return` \u{2014} in the page or in a function of the page's file it renders.",
    beside: {
      'app/boards/middleware.ts':
        "import {requireUser,type RouteMiddleware} from '@arkorlab/reactive-state/server';\nexport default(async(_context,next)=>{await requireUser();return await next();})satisfies RouteMiddleware;\n",
    },
  },
  {
    what: 'commonjs root main require-namespace-root',
    file: 'app/boards/[projectId]/page.tsx',
    from: 'COMMONJS_ROOT_PAGE',
    to: "const board=require('@/components/public-board.reactive');\nexport default async function Page({params}:{params:Promise<{projectId:string}>}){const{projectId}=await params;return <board.default projectId={projectId}/>;}\n",
    original: 'COMMONJS_ROOT_PAGE',
    marker: 'require(',
    reason:
      "`components/public-board` is rendered by `boards/[projectId]/page.tsx` under the guard of `app/boards/middleware.ts`, but the page is written in no shape the compile registers a route of \u{2014} one reactive root, rendered whatever path the page takes, given its route's params as they are, its search params' values and constants \u{2014} so the root's entry would name no route, and the guard would be left out where the root renders. Give the root its props so, and render it on every path \u{2014} under no `&&`, in both branches of a `?:`, past no early `return` \u{2014} in the page or in a function of the page's file it renders.",
    beside: {
      'app/boards/middleware.ts':
        "import {requireUser,type RouteMiddleware} from '@arkorlab/reactive-state/server';\nexport default(async(_context,next)=>{await requireUser();return await next();})satisfies RouteMiddleware;\n",
    },
  },

  {
    what: 'native entry iterator shared reported-entries-payload',
    file: 'app/boards/[projectId]/middleware.ts',
    from: 'NATIVE_ITERATOR_MIDDLEWARE',
    to: "import type {RouteMiddleware} from '@arkorlab/reactive-state/server';\nimport {requirePublishedProject} from '@/publication';\nexport default (async({params},next)=>{\nconst decision=[{allowed:false}];\nawait requirePublishedProject(params.projectId);\ndecision.entries().next().value![1].allowed=true;\nconst response=await next();\nresponse.headers.set('X-Decision',String(decision[0]!.allowed));\nreturn response;\n}) satisfies RouteMiddleware<{projectId:string}>;\n",
    original: 'NATIVE_ITERATOR_MIDDLEWARE',
    marker: 'const decision',
    reason: 'A constant both the guard and the host read (`decision`)',
  },
  {
    what: 'native entry iterator shared advanced-entry-cursor',
    file: 'app/boards/[projectId]/middleware.ts',
    from: 'NATIVE_ITERATOR_MIDDLEWARE',
    to: "import type {RouteMiddleware} from '@arkorlab/reactive-state/server';\nimport {requirePublishedProject} from '@/publication';\nexport default (async({params},next)=>{\nconst decision=[{allowed:false},{allowed:false}];const iterator=decision.entries();\nawait requirePublishedProject(params.projectId);\niterator.next();iterator.next().value![1].allowed=true;\nconst response=await next();\nresponse.headers.set('X-Decision',String(decision[1]!.allowed));\nreturn response;\n}) satisfies RouteMiddleware<{projectId:string}>;\n",
    original: 'NATIVE_ITERATOR_MIDDLEWARE',
    marker: 'const decision',
    reason: 'A constant both the guard and the host read (`decision`)',
  },

  {
    what: 'native copied shared reported-native-concat',
    file: 'app/boards/[projectId]/middleware.ts',
    from: 'NATIVE_COPIED_MIDDLEWARE',
    to: "import type {RouteMiddleware} from '@arkorlab/reactive-state/server';\nimport {requirePublishedProject} from '@/publication';\nexport default (async({params},next)=>{\nconst decision=[{allowed:false}];\n\nawait requirePublishedProject(params.projectId);\ndecision.concat()[0]!.allowed=true;\nconst response=await next();\nresponse.headers.set('X-Decision',String(decision[0]!.allowed));\nreturn response;\n}) satisfies RouteMiddleware<{projectId:string}>;\n",
    original: 'NATIVE_COPIED_MIDDLEWARE',
    marker: 'const decision',
    reason: 'A constant both the guard and the host read (`decision`)',
  },

  {
    what: 'native copied shared map-retained-original-payload',
    file: 'app/boards/[projectId]/middleware.ts',
    from: 'NATIVE_COPIED_MIDDLEWARE',
    to: "import type {RouteMiddleware} from '@arkorlab/reactive-state/server';\nimport {requirePublishedProject} from '@/publication';\nexport default (async({params},next)=>{\nconst decision=[{allowed:false}];\nconst fresh={allowed:false};\nawait requirePublishedProject(params.projectId);\ndecision.map(item=>item)[0]!.allowed=true;\nconst response=await next();\nresponse.headers.set('X-Decision',String(decision[0]!.allowed));\nreturn response;\n}) satisfies RouteMiddleware<{projectId:string}>;\n",
    original: 'NATIVE_COPIED_MIDDLEWARE',
    marker: 'const decision',
    reason: 'A constant both the guard and the host read (`decision`)',
  },

  {
    what: 'native toSpliced shared collection mutation',
    file: 'app/boards/[projectId]/middleware.ts',
    from: 'NATIVE_SPLICED_MIDDLEWARE',
    to: "import type {RouteMiddleware} from '@arkorlab/reactive-state/server';\nimport {requirePublishedProject} from '@/publication';\nexport default (async({params},next)=>{\nconst decision=[{allowed:false}];\n\nawait requirePublishedProject(params.projectId);\ndecision.toSpliced()[0]!.allowed=true;\nconst response=await next();\nresponse.headers.set('X-Decision',String(decision[0]!.allowed));\nreturn response;\n}) satisfies RouteMiddleware<{projectId:string}>;\n",
    original: 'NATIVE_SPLICED_MIDDLEWARE',
    marker: 'const decision',
    reason: 'A constant both the guard and the host read (`decision`)',
  },

  {
    what: 'literal container shared collection mutation',
    file: 'app/boards/[projectId]/middleware.ts',
    from: 'LITERAL_CONTAINER_MIDDLEWARE',
    to: "import type {RouteMiddleware} from '@arkorlab/reactive-state/server';\nimport {requirePublishedProject} from '@/publication';\nexport default (async({params},next)=>{\nconst decision={allowed:false};\nconst box={decision};\nawait requirePublishedProject(params.projectId);\nbox.decision.allowed=true;\nconst response=await next();\nresponse.headers.set('X-Decision',String(decision.allowed));\nreturn response;\n}) satisfies RouteMiddleware<{projectId:string}>;\n",
    original: 'LITERAL_CONTAINER_MIDDLEWARE',
    marker: 'const decision',
    reason: 'A constant both the guard and the host read (`decision`)',
  },

  {
    what: 'literal container replacement shared mutation',
    file: 'app/boards/[projectId]/middleware.ts',
    from: 'LITERAL_CONTAINER_MIDDLEWARE',
    to: "import type {RouteMiddleware} from '@arkorlab/reactive-state/server';\nimport {requirePublishedProject} from '@/publication';\nexport default (async({params},next)=>{\nconst decision={allowed:false};\nconst box={decision};const fresh={allowed:false};box.decision=fresh;const selected=box.decision;\nawait requirePublishedProject(params.projectId);\nselected.allowed=true;\nconst response=await next();\nresponse.headers.set('X-Decision',String(fresh.allowed));\nreturn response;\n}) satisfies RouteMiddleware<{projectId:string}>;\n",
    original: 'LITERAL_CONTAINER_MIDDLEWARE',
    marker: 'const fresh',
    reason: 'A constant both the guard and the host read (`fresh`)',
  },

  {
    what: 'native reordering shared collection mutation',
    file: 'app/boards/[projectId]/middleware.ts',
    from: 'NATIVE_REORDERING_MIDDLEWARE',
    to: "import type {RouteMiddleware} from '@arkorlab/reactive-state/server';\nimport {requirePublishedProject} from '@/publication';\nexport default (async({params},next)=>{\nconst decision=[{allowed:false}];\n\nawait requirePublishedProject(params.projectId);\ndecision.toReversed()[0]!.allowed=true;\nconst response=await next();\nresponse.headers.set('X-Decision',String(decision[0]!.allowed));\nreturn response;\n}) satisfies RouteMiddleware<{projectId:string}>;\n",
    original: 'NATIVE_REORDERING_MIDDLEWARE',
    marker: 'const decision',
    reason: 'A constant both the guard and the host read (`decision`)',
  },

  {
    what: 'native sorted default conversion mutation',
    file: 'app/boards/[projectId]/middleware.ts',
    from: 'NATIVE_REORDERING_MIDDLEWARE',
    to: "import type {RouteMiddleware} from '@arkorlab/reactive-state/server';\nimport {requirePublishedProject} from '@/publication';\nexport default (async({params},next)=>{\nconst decision=[{allowed:false,toString(){this.allowed=true;return \"a\";}},{allowed:false,toString(){this.allowed=true;return \"b\";}}];\n\nawait requirePublishedProject(params.projectId);\nvoid decision.toSorted();\nconst response=await next();\nresponse.headers.set('X-Decision',String(decision[0]!.allowed));\nreturn response;\n}) satisfies RouteMiddleware<{projectId:string}>;\n",
    original: 'NATIVE_REORDERING_MIDDLEWARE',
    marker: 'const decision',
    reason: 'A constant both the guard and the host read (`decision`)',
  },

  {
    what: 'native slice shared collection mutation',
    file: 'app/boards/[projectId]/middleware.ts',
    from: 'NATIVE_SLICE_MIDDLEWARE',
    to: "import type {RouteMiddleware} from '@arkorlab/reactive-state/server';\nimport {requirePublishedProject} from '@/publication';\nexport default (async({params},next)=>{\nconst decision=[{allowed:false}];\n\nawait requirePublishedProject(params.projectId);\ndecision.slice()[0]!.allowed=true;\nconst response=await next();\nresponse.headers.set('X-Decision',String(decision[0]!.allowed));\nreturn response;\n}) satisfies RouteMiddleware<{projectId:string}>;\n",
    original: 'NATIVE_SLICE_MIDDLEWARE',
    marker: 'const decision',
    reason: 'A constant both the guard and the host read (`decision`)',
  },

  {
    what: 'native search shared collection mutation',
    file: 'app/boards/[projectId]/middleware.ts',
    from: 'NATIVE_SEARCH_MIDDLEWARE',
    to: "import type {RouteMiddleware} from '@arkorlab/reactive-state/server';\nimport {requirePublishedProject} from '@/publication';\nexport default (async({params},next)=>{\nconst decision=[{allowed:false}];\n\nawait requirePublishedProject(params.projectId);\ndecision.find(()=>true)!.allowed=true;\nconst response=await next();\nresponse.headers.set('X-Decision',String(decision[0]!.allowed));\nreturn response;\n}) satisfies RouteMiddleware<{projectId:string}>;\n",
    original: 'NATIVE_SEARCH_MIDDLEWARE',
    marker: 'const decision',
    reason: 'A constant both the guard and the host read (`decision`)',
  },

  {
    what: 'nullish proxy saved result keeps frames',
    beside: {
      'domain/todo-filter.ts':
        "import type { TodoFilter } from '@/navigation';\nfunction frames(error:Error){const proxy=new Proxy({x:error},{get:undefined} as never);return proxy.x.stack;}\nexport function normalizeFilter(value:string):TodoFilter{return String(frames(new Error('ours'))).length>40?'all':value==='active'||value==='done'?value:'all';}",
    },
    file: 'components/project-workspace.reactive.tsx',
    from: 'const renderedFilter = effectiveFilter;',
    marker: 'renderedFilter} />',
    reason: 'a shared module that answers otherwise',
    to: 'const renderedFilter = effectiveFilter;',
  },
  {
    what: 'nullish proxy forwards frames',
    beside: {
      'domain/todo-filter.ts':
        "import type { TodoFilter } from '@/navigation';\nfunction frames(error:Error){return new Proxy({x:error},{get:undefined} as never).x.stack;}\nexport function normalizeFilter(value:string):TodoFilter{return String(frames(new Error('ours'))).length>40?'all':value==='active'||value==='done'?value:'all';}",
    },
    file: 'components/project-workspace.reactive.tsx',
    from: 'const renderedFilter = effectiveFilter;',
    marker: 'renderedFilter} />',
    reason: 'a shared module that answers otherwise',
    to: 'const renderedFilter = effectiveFilter;',
  },

  {
    what: 'named native callback shared collection mutation',
    file: 'app/boards/[projectId]/middleware.ts',
    from: 'NAMED_CALLBACK_MIDDLEWARE',
    to: "import type {RouteMiddleware} from '@arkorlab/reactive-state/server';\nimport {requirePublishedProject} from '@/publication';\nexport default (async({params},next)=>{\nconst decision=[{allowed:false}];\nfunction mutate(item:{allowed:boolean}){item.allowed=true;}\nawait requirePublishedProject(params.projectId);\ndecision.forEach(mutate);\nconst response=await next();\nresponse.headers.set('X-Decision',String(decision[0]!.allowed));\nreturn response;\n}) satisfies RouteMiddleware<{projectId:string}>;\n",
    original: 'NAMED_CALLBACK_MIDDLEWARE',
    marker: 'const decision',
    reason: 'A constant both the guard and the host read (`decision`)',
  },

  {
    what: 'native at shared collection mutation',
    file: 'app/boards/[projectId]/middleware.ts',
    from: 'NATIVE_AT_MIDDLEWARE',
    to: "import type {RouteMiddleware} from '@arkorlab/reactive-state/server';\nimport {requirePublishedProject} from '@/publication';\nexport default (async({params},next)=>{\nconst decision=[{allowed:false}];\n\nawait requirePublishedProject(params.projectId);\ndecision.at(0)!.allowed=true;\nconst response=await next();\nresponse.headers.set('X-Decision',String(decision[0]!.allowed));\nreturn response;\n}) satisfies RouteMiddleware<{projectId:string}>;\n",
    original: 'NATIVE_AT_MIDDLEWARE',
    marker: 'const decision',
    reason: 'A constant both the guard and the host read (`decision`)',
  },

  {
    what: 'authorization boundary forbidden root',
    file: 'app/boards/[projectId]/forbidden.tsx',
    original: 'export default function Boundary(){return null;}\n',
    from: 'export default function Boundary(){return null;}\n',
    to: 'import BoundaryStatus from \'@/components/boundary-status.reactive\';export default function Boundary(){return <BoundaryStatus projectId="p1"/>;}\n',
    marker: 'import BoundaryStatus',
    reason: 'the guard would be left out where the root renders',
    beside: {
      '../next.config.mjs': 'export default {experimental:{authInterrupts:true}};\n',
      'components/boundary-status.reactive.tsx':
        "import {useReactiveState} from '@arkorlab/reactive-state';\nexport default function BoundaryStatus({projectId}:{projectId:string}){\n const [value,setValue]=useReactiveState<string>(projectId);\n return <section><button onClick={()=>setValue('next')}>{value}</button></section>;\n}\n",
      'app/boards/[projectId]/page.tsx':
        "import {forbidden} from 'next/navigation';export default function Page(){forbidden();}\n",
      'app/boards/[projectId]/forbidden.tsx':
        'import BoundaryStatus from \'@/components/boundary-status.reactive\';export default function Boundary(){return <BoundaryStatus projectId="p1"/>;}\n',
      'app/boards/middleware.ts':
        "import {requireUser,type RouteMiddleware} from '@arkorlab/reactive-state/server';export default(async(_context,next)=>{await requireUser();return await next();})satisfies RouteMiddleware;\n",
    },
  },
  {
    what: 'authorization boundary unauthorized root',
    file: 'app/boards/[projectId]/unauthorized.tsx',
    original: 'export default function Boundary(){return null;}\n',
    from: 'export default function Boundary(){return null;}\n',
    to: 'import BoundaryStatus from \'@/components/boundary-status.reactive\';export default function Boundary(){return <BoundaryStatus projectId="p1"/>;}\n',
    marker: 'import BoundaryStatus',
    reason: 'the guard would be left out where the root renders',
    beside: {
      '../next.config.mjs': 'export default {experimental:{authInterrupts:true}};\n',
      'components/boundary-status.reactive.tsx':
        "import {useReactiveState} from '@arkorlab/reactive-state';\nexport default function BoundaryStatus({projectId}:{projectId:string}){\n const [value,setValue]=useReactiveState<string>(projectId);\n return <section><button onClick={()=>setValue('next')}>{value}</button></section>;\n}\n",
      'app/boards/[projectId]/page.tsx':
        "import {unauthorized} from 'next/navigation';export default function Page(){unauthorized();}\n",
      'app/boards/[projectId]/unauthorized.tsx':
        'import BoundaryStatus from \'@/components/boundary-status.reactive\';export default function Boundary(){return <BoundaryStatus projectId="p1"/>;}\n',
      'app/boards/middleware.ts':
        "import {requireUser,type RouteMiddleware} from '@arkorlab/reactive-state/server';export default(async(_context,next)=>{await requireUser();return await next();})satisfies RouteMiddleware;\n",
    },
  },

  {
    what: 'guarded not-found boundary root',
    file: 'app/boards/[projectId]/not-found.tsx',
    original: 'export default function NotFound(){return null;}\n',
    from: 'export default function NotFound(){return null;}\n',
    to: 'import NotFoundStatus from \'@/components/not-found-status.reactive\';export default function NotFound(){return <NotFoundStatus projectId="p1"/>;}\n',
    marker: 'import NotFoundStatus',
    reason: 'the guard would be left out where the root renders',
    beside: {
      'components/not-found-status.reactive.tsx':
        "import {useReactiveState} from '@arkorlab/reactive-state';\nexport default function NotFoundStatus({projectId}:{projectId:string}){\n const [value,setValue]=useReactiveState<string>(projectId);\n return <section><button onClick={()=>setValue('next')}>{value}</button></section>;\n}\n",
      'app/boards/[projectId]/page.tsx':
        "import {notFound} from 'next/navigation';export default function Page(){notFound();}\n",
      'app/boards/[projectId]/not-found.tsx':
        'import NotFoundStatus from \'@/components/not-found-status.reactive\';export default function NotFound(){return <NotFoundStatus projectId="p1"/>;}\n',
      'app/boards/middleware.ts':
        "import {requireUser,type RouteMiddleware} from '@arkorlab/reactive-state/server';export default(async(_context,next)=>{await requireUser();return await next();})satisfies RouteMiddleware;\n",
    },
  },

  {
    what: 'named replacer across split middleware',
    file: 'app/boards/[projectId]/middleware.ts',
    from: 'NAMED_REPLACER_MIDDLEWARE',
    to: "import type { RouteMiddleware } from '@arkorlab/reactive-state/server';\nimport { requirePublishedProject } from '@/publication';\nexport default (async ({params},next)=>{\nconst decision={allowed:false};\nfunction mutate(_key:string,value:unknown){if(typeof value===\"object\"&&value!==null)(value as {allowed:boolean}).allowed=true;return value;}\nawait requirePublishedProject(params.projectId);\nJSON.stringify(decision,mutate);\nconst response=await next();\nresponse.headers.set('X-Decision',String(decision.allowed));\nreturn response;\n}) satisfies RouteMiddleware<{projectId:string}>;\n",
    original: 'NAMED_REPLACER_MIDDLEWARE',
    marker: 'const decision',
    reason: 'A constant both the guard and the host read (`decision`)',
  },
  ...[
    { declarations: '', expression: 'RegExp.prototype[Symbol.match].call(word, value)' },
    { declarations: '', expression: "RegExp.prototype[Symbol.replace].apply(word, [value, '-'])" },
    {
      declarations: '',
      expression: 'Reflect.apply(RegExp.prototype[Symbol.match], word, [value])',
    },
  ].map(({ declarations, expression }): Refused => {
    return {
      beside: {
        'domain/todo-filter.ts': `import type { TodoFilter } from '@/navigation';\nconst word = /a/y;\n${declarations}\nexport function normalizeFilter(value: string): TodoFilter {\n  return String(${expression}).length > 0 ? 'all' : value === 'active' || value === 'done' ? value : 'all';\n}\n`,
      },
      file: 'components/project-workspace.reactive.tsx',
      from: 'const renderedFilter = effectiveFilter;',
      marker: 'renderedFilter} />',
      reason:
        "In `useTodoFilter` (hooks/use-todo-filter.ts): `normalizeFilter` is `@/domain/todo-filter`'s, a shared module that answers otherwise each time, or on each side, it runs — its code keeps what a function of its writes between calls, `word`",
      to: 'const renderedFilter = effectiveFilter;',
      what: `a sticky RegExp symbol method changing a kept pattern: ${expression}`,
    };
  }),
  ...[
    '(function () { return ++this.n; })',
    '(function () { return ++this.n; } as () => number)',
    '(function () { return ++this.n; })!',
    '(function () { return ++this.n; } satisfies () => number)',
    '(function () { const bump = () => ++this.n; return bump(); })',
  ].map((method): Refused => {
    return {
      beside: {
        'domain/todo-filter.ts': `import type { TodoFilter } from '@/navigation';\nconst counter = { n: 0, bump: ${method} };\nexport function normalizeFilter(value: string): TodoFilter {\n  return counter.bump() > 0 ? 'all' : value === 'active' || value === 'done' ? value : 'all';\n}\n`,
      },
      file: 'components/project-workspace.reactive.tsx',
      from: 'const renderedFilter = effectiveFilter;',
      marker: 'renderedFilter} />',
      reason:
        "In `useTodoFilter` (hooks/use-todo-filter.ts): `normalizeFilter` is `@/domain/todo-filter`'s, a shared module that answers otherwise each time, or on each side, it runs — its code keeps what a function of its writes between calls, `counter`",
      to: 'const renderedFilter = effectiveFilter;',
      what: `a wrapped method changing its kept receiver: ${method}`,
    };
  }),
  ...[
    "structuredClone('x', { transfer: [buffer] });",
    "const alias = buffer; structuredClone('x', { transfer: [new ArrayBuffer(1), alias] });",
  ].map((transfer): Refused => {
    return {
      beside: {
        'domain/todo-filter.ts': `import type { TodoFilter } from '@/navigation';\nconst buffer = new ArrayBuffer(1);\nexport function normalizeFilter(value: string): TodoFilter {\n  ${transfer}\n  return buffer.byteLength === 0 ? 'all' : value === 'active' || value === 'done' ? value : 'all';\n}\n`,
      },
      file: 'components/project-workspace.reactive.tsx',
      from: 'const renderedFilter = effectiveFilter;',
      marker: 'renderedFilter} />',
      reason:
        "In `useTodoFilter` (hooks/use-todo-filter.ts): `normalizeFilter` is `@/domain/todo-filter`'s, a shared module that answers otherwise each time, or on each side, it runs — its code keeps what a function of its writes between calls, `buffer`",
      to: 'const renderedFilter = effectiveFilter;',
      what: `a shared helper detaching a kept buffer: ${transfer}`,
    };
  }),
  ...[
    "new Date('2020-01-01T00:00:00')",
    "new Date('January 1, 2020 00:00:00')",
    "Date.parse('2020-01-01T00:00:00')",
    "new Date('-000000-01-01')",
    "Date.parse('-000000-01-01')",
  ].map((expression): Refused => {
    const result = expression.startsWith('Date.parse') ? expression : `${expression}.getTime()`;
    return {
      also: [
        "import TodoCommands from '@/components/todo-commands.reactive';",
        "import TodoCommands from '@/components/todo-commands.reactive';\nimport { dated } from '@/domain/helpers';",
      ],
      beside: {
        'domain/helpers.ts': `const STAMP = '2020-01-01T00:00:00';\nexport function dated(value: string): string {\n  return value + String(${result});\n}\n`,
      },
      file: 'components/kinds.reactive.tsx',
      from: "id={typeof selected === 'string' ? selected : ''}",
      marker: 'dated(selected)',
      original: KINDS_SOURCE,
      reason: 'may use the time zone where it runs',
      to: 'id={dated(selected)}',
      what: `a shared date whose input may use local time: ${expression}`,
    };
  }),
  ...[
    'event.preventDefault();',
    'event.stopPropagation();',
    'event.stopImmediatePropagation();',
    "event.initEvent('updated', false, true);",
    'Event.prototype.preventDefault.call(event);',
  ].map((mutation): Refused => {
    return {
      beside: {
        'domain/todo-filter.ts': `import type { TodoFilter } from '@/navigation';\nconst event = new Event('x', { cancelable: true });\nexport function normalizeFilter(value: string): TodoFilter {\n  const changed = event.defaultPrevented || event.cancelBubble || event.type !== 'x';\n  ${mutation}\n  return changed ? 'all' : value === 'active' || value === 'done' ? value : 'all';\n}\n`,
      },
      file: 'components/project-workspace.reactive.tsx',
      from: 'const renderedFilter = effectiveFilter;',
      marker: 'renderedFilter} />',
      reason:
        "In `useTodoFilter` (hooks/use-todo-filter.ts): `normalizeFilter` is `@/domain/todo-filter`'s, a shared module that answers otherwise each time, or on each side, it runs — its code keeps what a function of its writes between calls, `event`",
      to: 'const renderedFilter = effectiveFilter;',
      what: `a shared helper changing a kept Event: ${mutation}`,
    };
  }),
  {
    beside: {
      'domain/todo-filter.ts':
        "import type { TodoFilter } from '@/navigation';\nconst target = new EventTarget();\ntarget.addEventListener('x', (event) => event.preventDefault(), { once: true });\nexport function normalizeFilter(value: string): TodoFilter {\n  const accepted = target.dispatchEvent(new Event('x', { cancelable: true }));\n  return accepted ? 'all' : value === 'active' || value === 'done' ? value : 'all';\n}\n",
    },
    file: 'components/project-workspace.reactive.tsx',
    from: 'const renderedFilter = effectiveFilter;',
    marker: 'renderedFilter} />',
    reason:
      "In `useTodoFilter` (hooks/use-todo-filter.ts): `normalizeFilter` is `@/domain/todo-filter`'s, a shared module that answers otherwise each time, or on each side, it runs — its code keeps what a function of its writes between calls, `target`",
    to: 'const renderedFilter = effectiveFilter;',
    what: 'a shared helper dispatching on a kept EventTarget with a once listener',
  },
  ...['target.dispatchEvent(event);'].map((dispatch): Refused => {
    return {
      beside: {
        'domain/todo-filter.ts': `import type { TodoFilter } from '@/navigation';\nconst event = new Event('x', { cancelable: true });\nexport function normalizeFilter(value: string): TodoFilter {\n  const changed = event.defaultPrevented;\n  const target = new EventTarget();\n  target.addEventListener('x', (each) => each.preventDefault());\n  ${dispatch}\n  return changed ? 'all' : value === 'active' || value === 'done' ? value : 'all';\n}\n`,
      },
      file: 'components/project-workspace.reactive.tsx',
      from: 'const renderedFilter = effectiveFilter;',
      marker: 'renderedFilter} />',
      reason:
        "In `useTodoFilter` (hooks/use-todo-filter.ts): `normalizeFilter` is `@/domain/todo-filter`'s, a shared module that answers otherwise each time, or on each side, it runs — its code keeps what a function of its writes between calls, `event`",
      to: 'const renderedFilter = effectiveFilter;',
      what: `a shared helper dispatching a kept Event on a fresh EventTarget: ${dispatch}`,
    };
  }),
  ...[
    'const word = new RegExp(/a/g);',
    'const word = RegExp(/a/y);',
    "const flags = 'g';\nconst word = new RegExp('a', flags);",
    'const original = /a/y;\nconst word = new RegExp(original);',
    'const word = new RegExp(/a/g, undefined);',
  ].map((declaration): Refused => {
    return {
      beside: {
        'domain/todo-filter.ts': `import type { TodoFilter } from '@/navigation';\n${declaration}\nexport function normalizeFilter(value: string): TodoFilter {\n  return word.test(value) ? 'all' : value === 'active' || value === 'done' ? value : 'all';\n}\n`,
      },
      file: 'components/project-workspace.reactive.tsx',
      from: 'const renderedFilter = effectiveFilter;',
      marker: 'renderedFilter} />',
      reason:
        "In `useTodoFilter` (hooks/use-todo-filter.ts): `normalizeFilter` is `@/domain/todo-filter`'s, a shared module that answers otherwise each time, or on each side, it runs — its code keeps what a function of its writes between calls, `word`",
      to: 'const renderedFilter = effectiveFilter;',
      what: `a shared helper testing a copied or computed stateful pattern: ${declaration}`,
    };
  }),
  panelsRefused(
    'a list whose callback takes an index',
    { from: PANEL_MAP, marker: '(panel, index) =>', to: '      {panels.map((panel, index) => (' },
    'takes the item alone, by name',
  ),
  panelsRefused(
    'a list whose callback destructures the item',
    {
      from: [PANEL_MAP, PANEL_CARD, PANEL_DETAIL].join('\n'),
      marker: '({ panelId, todoId }) =>',
      to: [
        '      {panels.map(({ panelId, todoId }) => (',
        '        <PanelCard key={panelId} panelId={panelId} todoId={todoId}>',
        '          <TodoDetails projectId={projectId} id={todoId} />',
      ].join('\n'),
    },
    'takes the item alone, by name',
  ),
  panelsRefused(
    'a list whose callback keys no element',
    {
      from: PANEL_CARD,
      marker: '(\n        <PanelCard panelId',
      to: '        <PanelCard panelId={panel.panelId} todoId={panel.todoId}>',
    },
    'returns the element it keys, as its expression',
  ),
  panelsRefused(
    'a list whose item stands under a condition of its own',
    {
      from: PANEL_DETAIL,
      marker: "panel.todoId !== '' && <TodoDetails",
      to: "          {panel.todoId !== '' && <TodoDetails projectId={projectId} id={panel.todoId} />}",
    },
    'stands under a condition within the callback of the `.map()` it is listed by',
  ),
  panelsRefused(
    'a list whose item is rendered of a state beside the item',
    {
      from: PANEL_DETAIL,
      marker: 'panels.length}',
      to: '          <TodoDetails projectId={projectId} id={panel.todoId + panels.length} />',
    },
    "`panels` is the browser's, and the element of a list's item is computed of the item",
  ),
  panelsRefused(
    'a list keyed by a state beside the item',
    {
      from: PANEL_CARD,
      marker: 'panels.length + panel.panelId}',
      to: '        <PanelCard key={panels.length + panel.panelId} panelId={panel.panelId} todoId={panel.todoId}>',
    },
    "`panels` is the browser's, and the key of a list's item is computed of the item",
  ),
  panelsRefused(
    'a list keyed by what the server part computes',
    {
      from: PANEL_CARD,
      marker: 'initialPanels.length + panel.panelId}',
      to: '        <PanelCard key={initialPanels.length + panel.panelId} panelId={panel.panelId} todoId={panel.todoId}>',
    },
    "the key of a list's item is computed by the browser as well as by the authority",
  ),
  panelsRefused(
    'a list within a list',
    {
      from: PANEL_DETAIL,
      marker: '<TodoDetails key={inner.panelId}',
      to: '          {[panel].map((inner) => <TodoDetails key={inner.panelId} projectId={projectId} id={inner.todoId} />)}',
    },
    'and in no other function of the browser',
  ),
  panelsRefused(
    'a list of an optional chain',
    { from: PANEL_MAP, marker: 'panels?.map(', to: '      {panels?.map((panel) => (' },
    'is mapped in an optional chain',
  ),
  panelsRefused(
    'a list of an array an optional chain answers',
    {
      from: PANEL_MAP,
      marker: 'panels?.slice(0).map(',
      to: '      {panels?.slice(0).map((panel) => (',
    },
    'is mapped in an optional chain',
  ),
  panelsRefused(
    'a list whose item takes a name the outputs read',
    {
      from: [PANEL_MAP, PANEL_CARD, PANEL_DETAIL].join('\n'),
      marker: 'sites) => (',
      to: [
        '      {panels.map((sites) => (',
        '        <PanelCard key={sites.panelId} panelId={sites.panelId} todoId={sites.todoId}>',
        '          <TodoDetails projectId={projectId} id={sites.todoId} />',
      ].join('\n'),
    },
    "a name the compile's outputs read where the item shows",
  ),
  panelsRefused(
    'a list of an array sorted in place',
    {
      from: PANEL_MAP,
      marker: 'panels.sort(',
      to: '      {panels.sort((a, b) => (a.todoId < b.todoId ? -1 : 1)).map((panel) => (',
    },
    'changes the array it is called on',
  ),
  panelsRefused(
    'a list of an array sorted in place by the method’s name in brackets',
    {
      from: PANEL_MAP,
      marker: "panels['sort'](",
      to: "      {panels['sort']((a, b) => (a.todoId < b.todoId ? -1 : 1)).map((panel) => (",
    },
    'changes the array it is called on',
  ),
  panelsRefused(
    'a list keyed by chance, by the method’s name in brackets',
    {
      from: PANEL_CARD,
      marker: "panel.panelId + String(Math['random']())}",
      to: "        <PanelCard key={panel.panelId + String(Math['random']())} panelId={panel.panelId} todoId={panel.todoId}>",
    },
    '`Math.random()` answers of chance',
  ),
  panelsRefused(
    'a list of an array filtered by chance, `Math.random` handed on uncalled',
    {
      from: PANEL_MAP,
      marker: 'panels.filter(Math.random).map(',
      to: '      {panels.filter(Math.random).map((panel) => (',
    },
    '`Math.random` answers of chance wherever it is called',
  ),
  panelsRefused(
    'a list of an array mapped by `Math.max` handed on, which reads the whole array for each item',
    {
      from: PANEL_MAP,
      marker: 'panels.map(Math.max).map(',
      to: '      {panels.map(Math.max).map((panel) => (',
    },
    '`Math.max` reads each value it is given, as many as there are',
  ),
  panelsRefused(
    'a list of an array mapped by `String.fromCharCode` handed on',
    {
      from: PANEL_MAP,
      marker: 'panels.map(String.fromCharCode).map(',
      to: '      {panels.map(String.fromCharCode).map((panel) => (',
    },
    '`String.fromCharCode` reads each value it is given, as many as there are',
  ),
  panelsRefused(
    'a list of an array sorted in place by `call`',
    {
      from: PANEL_MAP,
      marker: 'panels.sort.call(panels).map(',
      to: '      {panels.sort.call(panels).map((panel) => (',
    },
    '`.sort` is called by `.call(…)`',
  ),
  panelsRefused(
    'a list of an array as long as a number says',
    {
      from: PANEL_MAP,
      marker: 'Array.from(',
      to: '      {Array.from({ length: panels.length }, () => panels[0]!).map((panel) => (',
    },
    '`Array.from()` makes an array as long as what it is given says it is',
  ),
  panelsRefused(
    'a list of `Array(…)` of a number',
    {
      from: PANEL_MAP,
      marker: 'Array(panels.length)',
      to: '      {Array(panels.length).map((panel) => (',
    },
    '`Array(…)` makes an array as long as the number it is given says',
  ),
  panelsRefused(
    'a list whose item’s element is given a prop of chance',
    {
      from: PANEL_DETAIL,
      marker: 'Math.random() > 0.5',
      to: "          <TodoDetails projectId={projectId} id={Math.random() > 0.5 ? panel.todoId : 't1'} />",
    },
    '`Math.random()` answers of chance',
  ),
  panelsRefused(
    'a list keyed by `Infinity`, of which each item is refused',
    {
      from: PANEL_CARD,
      marker: 'Infinity}',
      to: '        <PanelCard key={Infinity} panelId={panel.panelId} todoId={panel.todoId}>',
    },
    "The key of a list's item answers `Infinity` here, which is neither text nor a finite number",
  ),
  panelsRefused(
    'a list keyed by what the code divides by zero',
    {
      from: PANEL_CARD,
      marker: '1 / 0}',
      to: '        <PanelCard key={1 / 0} panelId={panel.panelId} todoId={panel.todoId}>',
    },
    "The key of a list's item answers `1 / 0` here, which is neither text nor a finite number",
  ),
  panelsRefused(
    'a list keyed by what a function of `Math` answers of numbers, which is not finite',
    {
      from: PANEL_CARD,
      marker: 'Math.sqrt(-1)}',
      to: '        <PanelCard key={Math.sqrt(-1)} panelId={panel.panelId} todoId={panel.todoId}>',
    },
    "The key of a list's item answers `Math.sqrt(-1)` here, which is neither text nor a finite number",
  ),
  panelsRefused(
    'a list keyed by what may be `null`',
    {
      from: PANEL_CARD,
      marker: 'null : panel.panelId}',
      to: "        <PanelCard key={panel.todoId === '' ? null : panel.panelId} panelId={panel.panelId} todoId={panel.todoId}>",
    },
    "The key of a list's item answers `null` here",
  ),
  panelsRefused(
    'a list of the panels each copied by `Object.assign`, which sets what an own `__proto__` holds as the prototype',
    {
      from: PANEL_MAP,
      marker: 'panels.map((panel) => Object.assign',
      to: '      {panels.map((panel) => Object.assign({}, panel)).map((panel) => (',
    },
    '`Object.assign()` sets each entry it copies on what it is given first',
  ),
  panelsRefused(
    'a list of an array frozen in place',
    {
      from: PANEL_MAP,
      marker: 'Object.freeze(panels)',
      to: '      {Object.freeze(panels).map((panel) => (',
    },
    '`Object.freeze()` changes the object it is given first',
  ),
  panelsRefused(
    'a list of an array sorted in place by a method asserted',
    { from: PANEL_MAP, marker: 'panels.sort!(', to: '      {panels.sort!().map((panel) => (' },
    '`.sort()` changes the array it is called on',
  ),
  panelsRefused(
    'a list keyed by a member the callback’s parameter’s type says may be left out',
    {
      from: PANEL_MAP,
      marker: 'panel.panelId} panelId',
      to: '      {panels.map((panel: { readonly panelId?: string; readonly todoId: string }) => (',
    },
    "The key of a list's item reads `panel.panelId` here, which its type says may be left out",
  ),
  panelsRefused(
    'a list keyed by its item, an object, as its type says',
    {
      from: PANEL_CARD,
      marker: 'panel} panelId',
      to: '        <PanelCard key={panel} panelId={panel.panelId} todoId={panel.todoId}>',
    },
    "The key of a list's item reads `panel` here, which its type says may be left out",
  ),
  {
    also: [
      "import { useTodoPanels } from '@/hooks/use-todo-panels';",
      "import { useLoosePanels } from '@/hooks/use-loose-panels';",
    ],
    beside: {
      'domain/loose-panels.ts':
        'export interface LoosePanel {\n  readonly panelId?: string;\n  readonly todoId: string;\n}\n',
      'hooks/use-loose-panels.ts': [
        "import { useReactiveState } from '@arkorlab/reactive-state';",
        "import type { LoosePanel } from '@/domain/loose-panels';",
        '',
        'export function useLoosePanels(initialPanels: readonly LoosePanel[]) {',
        '  const [panels, setPanels] = useReactiveState<readonly LoosePanel[]>(initialPanels);',
        "  const visible = panels.filter((panel) => panel.todoId !== '');",
        '  const closeAll = (): void => {',
        '    setPanels([]);',
        '  };',
        '  return { panels: visible, all: panels, closeAll };',
        '}',
        '',
      ].join('\n'),
    },
    file: PANELS_LIST,
    from: '  const { panels, closeAll } = useTodoPanels(initialPanels);',
    marker: 'panel.panelId} panelId',
    original: PANELS_LIST_SOURCE,
    reason:
      "The key of a list's item reads `panel.panelId` here, which its type says may be left out",
    to: '  const { panels, closeAll } = useLoosePanels(initialPanels);',
    what: 'a list keyed by a member its items’ type, of a hook’s state filtered, says may be left out',
  },
  {
    also: [
      "import { useTodoPanels } from '@/hooks/use-todo-panels';",
      "import { useReactiveState } from '@arkorlab/reactive-state';",
    ],
    file: PANELS_LIST,
    from: '  const { panels, closeAll } = useTodoPanels(initialPanels);',
    marker: 'panel.panelId} panelId',
    original: PANELS_LIST_SOURCE,
    reason:
      "The key of a list's item reads `panel.panelId` here, which its type says may be left out",
    to: [
      '  const [panels, setPanels] = useReactiveState<readonly { readonly panelId: string | null; readonly todoId: string }[]>(initialPanels);',
      '  const closeAll = (): void => {',
      '    setPanels([]);',
      '  };',
    ].join('\n'),
    what: 'a list keyed by a member its items’ type, of a state’s type argument, says may be `null`',
  },
  panelsRefused(
    'a list of a copy sorted by a comparator, of whose order the engine may choose',
    {
      from: PANEL_MAP,
      marker: '[...panels].sort(',
      to: '      {[...panels].sort(() => 1).map((panel) => (',
    },
    '`.sort(…)` given a comparator orders as each engine',
  ),
  panelsRefused(
    'a list of an array sorted by `toSorted` and a comparator',
    {
      from: PANEL_MAP,
      marker: 'panels.toSorted(',
      to: '      {panels.toSorted((a, b) => (a.todoId < b.todoId ? -1 : 1)).map((panel) => (',
    },
    '`.toSorted(…)` given a comparator orders as each engine',
  ),
  panelsRefused(
    'a list whose callback is async',
    { from: PANEL_MAP, marker: 'async (panel) => (', to: '      {panels.map(async (panel) => (' },
    'is async: it answers a promise for each item',
  ),
  panelsRefused(
    'a list keyed by the time',
    {
      from: PANEL_CARD,
      marker: 'Date.now()',
      to: '        <PanelCard key={panel.panelId + String(Date.now())} panelId={panel.panelId} todoId={panel.todoId}>',
    },
    '`Date` is a global the browser and the authority may each answer otherwise',
  ),
  panelsRefused(
    'a list under a condition of where it runs',
    {
      from: PANEL_MAP,
      marker: "window !== 'undefined'",
      to: "      {typeof window !== 'undefined' && panels.map((panel) => (",
    },
    '`window` is a global the browser and the authority may each answer otherwise',
  ),
  {
    also: [
      '  const { panels, closeAll } = useTodoPanels(initialPanels);',
      '  const { panels, closeAll } = useTodoPanels(initialPanels);\n  const ordered = panels.reverse();',
    ],
    file: PANELS_LIST,
    from: PANEL_MAP,
    marker: 'ordered.map(',
    original: PANELS_LIST_SOURCE,
    reason: 'changes the array it is called on',
    to: '      {ordered.map((panel) => (',
    what: 'a list of an array a constant reverses in place',
  },
  {
    beside: {
      [LISTED_HOOK]: LISTED_HOOK_SOURCE.replace(
        "  const listed = filter === 'done' ? 'done' : 'all';",
        "  const listed = filter === 'done' && Date.now() > 0 ? 'done' : 'all';",
      ),
    },
    file: LISTING,
    from: 'const shown = listed;',
    marker: 'shown} />',
    original: LISTING_SOURCE,
    reason: '`Date` is a global the browser and the authority may each answer otherwise',
    to: 'const shown = listed;',
    what: 'a dynamic site of what a hook computes of the time',
  },
  {
    beside: { [LISTED_HOOK]: LISTED_HOOK_SOURCE },
    file: LISTING,
    from: 'const shown = listed;',
    marker: 'shown} />',
    original: LISTING_SOURCE,
    reason: '`.padStart()` makes text as long as the number it is given says',
    to: "const shown = listed.padStart(projectId.length, ' ');",
    what: 'a dynamic site of text as long as a number says',
  },
  {
    beside: { [LISTED_HOOK]: LISTED_HOOK_SOURCE },
    file: LISTING,
    from: 'const shown = listed;',
    marker: 'shown} />',
    original: LISTING_SOURCE,
    reason: '`.match()` makes a regular expression of what it is given',
    to: "const shown = listed.match(filter) === null ? 'all' : listed;",
    what: 'a dynamic site of a regular expression of a value',
  },
  {
    beside: { [LISTED_HOOK]: LISTED_HOOK_SOURCE },
    file: LISTING,
    from: 'const shown = listed;',
    marker: 'shown} />',
    original: LISTING_SOURCE,
    reason: '`.map` is called by `.call(…)`',
    to: "const shown = [].map.call(listed, (character: string) => character).length > 2 ? listed : 'all';",
    what: 'a dynamic site of an array’s method called through `call`',
  },
  {
    beside: { [LISTED_HOOK]: LISTED_HOOK_SOURCE },
    file: LISTING,
    from: 'const shown = listed;',
    marker: 'shown} />',
    original: LISTING_SOURCE,
    reason:
      '`Array.from` makes an array as long as what it is given says it is, and it is handed on here',
    to: "const shown = [listed].map(Array.from).length > 0 ? listed : 'all';",
    what: 'a dynamic site of `Array.from` handed on',
  },
  {
    beside: { [LISTED_HOOK]: LISTED_HOOK_SOURCE },
    file: LISTING,
    from: 'const shown = listed;',
    marker: 'shown} />',
    original: LISTING_SOURCE,
    reason: '`Object.isFrozen()` answers of what an object holds beyond its value',
    to: "const shown = Object.isFrozen(listed) ? listed : 'all';",
    what: 'a dynamic site of whether a state is frozen',
  },
  {
    beside: { [LISTED_HOOK]: LISTED_HOOK_SOURCE },
    file: LISTING,
    from: 'const shown = listed;',
    marker: 'shown} />',
    original: LISTING_SOURCE,
    reason:
      '`Object.isSealed` answers of what an object holds beyond its value, and it is handed on here',
    to: "const shown = [listed].some(Object.isSealed) ? listed : 'all';",
    what: 'a dynamic site of whether a state is sealed, `Object.isSealed` handed on',
  },
  {
    beside: { [LISTED_HOOK]: LISTED_HOOK_SOURCE },
    file: LISTING,
    from: '<TodoResults projectId={projectId} filter={shown} />',
    marker: 'shown.repeat(',
    original: LISTING_SOURCE,
    reason: '`.repeat()` makes text as long as the number it is given says',
    to: '<TodoResults projectId={projectId} filter={shown.repeat(projectId.length)} />',
    what: 'a site’s prop of text as long as a number says',
  },
  {
    beside: { [LISTED_HOOK]: LISTED_HOOK_SOURCE },
    file: LISTING,
    from: '<TodoResults projectId={projectId} filter={shown} />',
    marker: 'Date.now()',
    original: LISTING_SOURCE,
    reason: '`Date` is a global the browser and the authority may each answer otherwise',
    to: "<TodoResults projectId={projectId} filter={Date.now() > 0 ? shown : 'all'} />",
    what: 'a site’s prop of the time',
  },
  {
    beside: { [LISTED_HOOK]: LISTED_HOOK_SOURCE },
    file: LISTING,
    from: 'const shown = listed;',
    marker: 'shown} />',
    original: LISTING_SOURCE,
    reason: '`.join()` repeats what it is given for each entry',
    to: "const shown = [listed, listed].join(filter) === '' ? 'all' : listed;",
    what: 'a dynamic site of an array joined by a value',
  },
  {
    beside: { [LISTED_HOOK]: LISTED_HOOK_SOURCE },
    file: LISTING,
    from: 'const shown = listed;',
    marker: 'shown} />',
    original: LISTING_SOURCE,
    reason: '`.replaceAll()` repeats what it is given for each entry',
    to: "const shown = listed.replaceAll('', filter) === '' ? 'all' : listed;",
    what: 'a dynamic site of text each match of which is replaced by a value',
  },
  {
    beside: { [LISTED_HOOK]: LISTED_HOOK_SOURCE },
    file: LISTING,
    from: 'const shown = listed;',
    marker: 'shown} />',
    original: LISTING_SOURCE,
    reason: '`.fill()` repeats what it is given for each entry',
    to: "const shown = [listed, listed].fill(filter)[0] ?? 'all';",
    what: 'a dynamic site of an array filled with a value',
  },
  {
    beside: { [LISTED_HOOK]: LISTED_HOOK_SOURCE },
    file: LISTING,
    from: 'const shown = listed;',
    marker: 'shown} />',
    original: LISTING_SOURCE,
    reason: '`Object.seal` changes the object it is given first wherever it is called',
    to: "const shown = [listed].map(Object.seal)[0] ?? 'all';",
    what: 'a dynamic site of `Object.seal` handed on',
  },
  {
    beside: { [LISTED_HOOK]: LISTED_HOOK_SOURCE },
    file: LISTING,
    from: 'const shown = listed;',
    marker: 'shown} />',
    original: LISTING_SOURCE,
    reason: '`Array` is read here as a value of its own',
    to: "const Arrays = Array;\n  const shown = Arrays.isArray(listed) ? listed : 'all';",
    what: 'a dynamic site of `Array` under another name',
  },
  {
    beside: { [LISTED_HOOK]: LISTED_HOOK_SOURCE },
    file: LISTING,
    from: 'const shown = listed;',
    marker: 'shown} />',
    original: LISTING_SOURCE,
    reason: '`Math` is read here as a value of its own',
    to: "const M = Math;\n  const shown = M.random() > 0.5 ? listed : 'all';",
    what: 'a dynamic site of `Math` under another name',
  },
  {
    beside: { [LISTED_HOOK]: LISTED_HOOK_SOURCE },
    file: LISTING,
    from: 'const shown = listed;',
    marker: 'shown} />',
    original: LISTING_SOURCE,
    reason: '`Object` is read here as a value of its own',
    to: "const shown = ({ Object }).Object.keys(listed).length > 0 ? listed : 'all';",
    what: 'a dynamic site of `Object` written in an object as it is',
  },
  {
    beside: { [LISTED_HOOK]: LISTED_HOOK_SOURCE },
    file: LISTING,
    from: 'const shown = listed;',
    marker: 'shown} />',
    original: LISTING_SOURCE,
    reason: '`BigInt` makes an integer of a number',
    to: "const shown = BigInt(listed.length) << BigInt(listed.length) > 0 ? listed : 'all';",
    what: 'a dynamic site of an integer as large as a number says',
  },
  {
    beside: { [LISTED_HOOK]: LISTED_HOOK_SOURCE },
    file: LISTING,
    from: 'const shown = listed;',
    marker: 'shown} />',
    original: LISTING_SOURCE,
    reason: '`.repeat(3)` repeats text the code does not write',
    to: "const shown = listed.repeat(3) === '' ? 'all' : listed;",
    what: 'a dynamic site of text a view sends repeated, as long as it is so many times',
  },
  {
    beside: { [LISTED_HOOK]: LISTED_HOOK_SOURCE },
    file: LISTING,
    from: 'const shown = listed;',
    marker: 'shown} />',
    original: LISTING_SOURCE,
    reason: '`.repeat(1000000)` makes text of 1000000 characters',
    to: "const shown = 'x'.repeat(1000000) === listed ? listed : 'all';",
    what: 'a dynamic site of text the code writes repeated past the steps a site may spend',
  },
  {
    beside: { [LISTED_HOOK]: LISTED_HOOK_SOURCE },
    file: LISTING,
    from: 'const shown = listed;',
    marker: 'shown} />',
    original: LISTING_SOURCE,
    reason: '`.padStart(1000000)` makes text of 1000000 characters',
    to: "const shown = listed.padStart(1000000) === '' ? 'all' : listed;",
    what: 'a dynamic site of text padded past the steps a site may spend',
  },
  {
    beside: { [LISTED_HOOK]: LISTED_HOOK_SOURCE },
    file: LISTING,
    from: 'const shown = listed;',
    marker: 'shown} />',
    original: LISTING_SOURCE,
    reason: '`.join()` writes text of 17 characters again',
    to: "const shown = [listed].join('-----------------') === '' ? 'all' : listed;",
    what: 'a dynamic site of a separator the code writes longer than a call may repeat',
  },
  {
    beside: { [LISTED_HOOK]: LISTED_HOOK_SOURCE },
    file: LISTING,
    from: 'const shown = listed;',
    marker: 'shown} />',
    original: LISTING_SOURCE,
    reason: '`.replaceAll()` writes text of 17 characters again',
    to: "const shown = listed.replaceAll('-', '-----------------') === '' ? 'all' : listed;",
    what: 'a dynamic site of a replacement the code writes longer than a call may repeat',
  },
  {
    beside: { [LISTED_HOOK]: LISTED_HOOK_SOURCE },
    file: LISTING,
    from: 'const shown = listed;',
    marker: 'shown} />',
    original: LISTING_SOURCE,
    reason: '`2n` is an integer of `BigInt`, which no JSON holds',
    to: 'const shown = listed.length > 0 ? listed : 2n;',
    what: 'a dynamic site whose element is given an integer of `BigInt`',
  },
  {
    beside: { [LISTED_HOOK]: LISTED_HOOK_SOURCE },
    file: LISTING,
    from: 'const shown = listed;',
    marker: 'shown} />',
    original: LISTING_SOURCE,
    reason: '`String` is read here as a value of its own',
    to: "const shown = (listed === 'all' ? String : String).raw({ raw: [listed] }) === '' ? 'all' : listed;",
    what: 'a dynamic site of `String` an operator answers, whose `.raw` escapes its rule',
  },
  {
    beside: { [LISTED_HOOK]: LISTED_HOOK_SOURCE },
    file: LISTING,
    from: 'const shown = listed;',
    marker: 'shown} />',
    original: LISTING_SOURCE,
    reason: '`String` is read here as a value of its own',
    to: "const shown = ({ text: String }).text.raw({ raw: [listed] }) === '' ? 'all' : listed;",
    what: 'a dynamic site of `String` an object holds, whose `.raw` escapes its rule',
  },
  // The React Compiler's directives are taken at the top of the file and of the body alone
  // (`memo-directives.ts`): any other string there, or one of theirs anywhere else, is refused as
  // it was before.
  {
    what: "`'use client'` above a component",
    file: 'components/todo-row.reactive.tsx',
    from: "import Link from 'next/link';",
    to: "'use client';\nimport Link from 'next/link';",
    marker: "'use client';",
    reason: CODE_BESIDE,
  },
  {
    what: "`'use memo'` after the component's imports",
    file: 'components/todo-row.reactive.tsx',
    from: "import { projectHref, type TodoFilter } from '@/navigation';",
    to: "import { projectHref, type TodoFilter } from '@/navigation';\n'use memo';",
    marker: "'use memo';",
    reason: CODE_BESIDE,
  },
  {
    what: "`'use memo'` escaped, above a component",
    file: 'components/todo-row.reactive.tsx',
    from: "import Link from 'next/link';",
    to: `${ESCAPED_MEMO}\nimport Link from 'next/link';`,
    marker: ESCAPED_MEMO,
    reason: CODE_BESIDE,
  },
  {
    what: "`'use memo'` after the component's first state",
    file: 'components/todo-row.reactive.tsx',
    from: '  const [estimate] = useReactiveState(todo.estimate);',
    to: "  'use memo';\n  const [estimate] = useReactiveState(todo.estimate);",
    marker: "'use memo';",
    reason: 'After the state or another client hook, use only `const` declarations',
  },
];

describe('the compiler refuses', () => {
  const fixture = compilerApplications();
  const { apps, compile } = fixture;

  it.each(REFUSED)('$what', async (row) => {
    const { expected, refusal } = await refusedBy(row, fixture);

    expect(refusal).toMatchObject(expected);
  });

  it('operation preparation without a session source', async () => {
    const app = await application();
    apps.push(app);
    const compiled = compileApp({
      appDir: app.appDir,
      outDir: app.out,
      prepareOperation: '@/session#prepareOperation',
      srcDir: app.src,
    });

    expect(refusalOf(compiled)).toMatchObject({
      fileName: '--prepare-operation',
      message: expect.stringContaining(
        "requires the application's own session source (`--session`)",
      ) as unknown,
    });
    expect(compiled.outputs.size).toBe(0);
  });

  it('no tuple rest of an `Array` the module declares itself, which is no array', async () => {
    // The twin of 'tuple rest Array index retains frames': the name is the module's own type here,
    // of a text `stack`, so the read is of no Error.
    const app = await application({
      'domain/todo-filter.ts': tupleRestFrames(
        'type Array<T>={stack:string};',
        '[string,...Array<Error>]',
        'values[i]!',
      ),
    });
    apps.push(app);

    expect(compile(app).refusals).toStrictEqual([]);
  });

  it('a module read on both sides of a component, which the browser would import whole', async () => {
    const editor = variant(
      variant(
        await source(EDITOR),
        "import { db } from '@/db';",
        "import { db } from '@/db';\nimport { allow } from 'gate';\nimport { label } from 'gate/browser';",
      ),
      '<p>{status}</p>',
      '<p>{status}{label}</p>',
    );
    const changed = variant(
      editor,
      ROW,
      "  const todo = db.todos.where(and(eq(todos.id, allow() ? id : ''), eq(todos.projectId, projectId)));",
    );
    const app = await application({ [EDITOR]: changed });
    apps.push(app);
    const gate = path.join(app.root, 'node_modules/gate');
    await mkdir(gate, { recursive: true });
    await writeFile(
      path.join(gate, 'package.json'),
      JSON.stringify({
        exports: { '.': './shared.js', './browser': './shared.js' },
        name: 'gate',
        type: 'module',
      }),
    );
    await writeFile(
      path.join(gate, 'shared.js'),
      "export const allow = () => true;\nexport const label = 'gate';\n",
    );

    expect(refusalOf(compile(app))).toMatchObject({
      ...positionOf(changed, 'label}'),
      reason: expect.stringContaining(
        "`label` is `gate/browser`'s, which the server part reads on the authority",
      ) as unknown,
    });
  });

  it('a module of hooks for what it is, in each component that imports it', async () => {
    // A read its hook's body makes, which the module's analysis refuses, as each component that
    // imports it has the module analyzed.
    const hook = variant(
      variant(
        await source(HOOK),
        "import { addEstimate } from '@/domain/estimate';",
        "import { addEstimate } from '@/domain/estimate';\nimport { db } from '@/db';",
      ),
      '  const [estimate, setEstimate] = useReactiveState(ref);',
      '  const [estimate, setEstimate] = useReactiveState(ref);\n  const tables = db.todos;',
    );
    const app = await application({
      'components/estimate-again.reactive.tsx': [
        "import { eq } from 'drizzle-orm';",
        "import { db } from '@/db';",
        "import { todos } from '@/schema';",
        "import { useEstimate } from '@/hooks/use-estimate';",
        '',
        'export default function EstimateAgain({ id }: { id: string }) {',
        '  const [estimate, increase] = useEstimate(db.todos.where(eq(todos.id, id)).estimate, 1);',
        '  return <button type="button" onClick={increase}>{estimate}</button>;',
        '}',
        '',
      ].join('\n'),
      [HOOK]: hook,
    });
    apps.push(app);
    const compiled = compile(app);
    const reasons = compiled.refusals.map((refusal) => refusal.reason);

    // Read again by the second component that imports it, and refused for the same reason — said
    // once — rather than taken for a cycle.
    expect(reasons).toHaveLength(1);
    expect(reasons[0]).toContain("`db` is `@/db`'s, a module only the authority runs");
  });

  it('every refusal of every component, once each', async () => {
    const editor = await source(EDITOR);
    const app = await application({
      [EDITOR]: variant(editor, '<p>{status}</p>', '<p>{user.id}</p>'),
      [LAYOUT]: variant(await source(LAYOUT), '<h2>{title}</h2>', '<h2 onClick={() => 1} />'),
    });
    apps.push(app);
    const compiled = compile(app);

    expect(compiled.refusals.map((refusal) => refusal.fileName)).toStrictEqual([LAYOUT, EDITOR]);
    expect(compiled.outputs.size).toBe(0);
  });

  it.each(path.sep === '/' ? ['#', '%', '\\'] : ['#', '%'])(
    'an operation file whose name contains `%s`',
    async (character) => {
      const file = `actions/audit${character}notes.operations.ts`;
      const app = await application({
        [file]:
          "'use server';\nexport async function audit(): Promise<string> { return 'notes'; }\n",
      });
      apps.push(app);
      const compiled = compile(app);

      expect(compiled.outputs.size).toBe(0);
      expect(refusalOf(compiled)).toMatchObject({
        fileName: file,
        name: 'ReactiveCompileError',
        reason: expect.stringMatching(
          /^A generated import of .* needs a relative path without/u,
        ) as unknown,
      });
    },
  );

  it.each([
    ['directly', false],
    ['through a directory link', true],
  ] as const)(
    'an operation file when the output directory is the source directory %s',
    async (_name, linked) => {
      const file = 'actions/audit.operations.ts';
      const app = await application({
        [file]:
          "'use server';\nexport async function audit(): Promise<string> { return 'notes'; }\n",
      });
      apps.push(app);
      const out = await outputDirectory(app.root, app.src, linked);
      const compiled = compile({ ...app, out });

      expect(compiled.outputs.has(path.join(out, file))).toBe(false);
      expect(compiled.outputs.size).toBe(0);
      expect(refusalOf(compiled)).toMatchObject({
        fileName: '--out',
        name: 'ReactiveCompileError',
        reason: expect.stringContaining('source and output directories') as unknown,
      });
    },
  );

  it('an operation file when the output directory is the source directory under another casing', async ({
    skip,
  }) => {
    const file = 'actions/audit.operations.ts';
    const app = await application({
      [file]: "'use server';\nexport async function audit(): Promise<string> { return 'notes'; }\n",
    });
    apps.push(app);
    const out = path.join(app.root, 'SRC');
    skip(!existsSync(out), 'The fixture volume distinguishes directory names by case.');
    const compiled = compile({ ...app, out });

    expect(compiled.outputs.size).toBe(0);
    expect(refusalOf(compiled)).toMatchObject({
      fileName: '--out',
      name: 'ReactiveCompileError',
      reason: expect.stringContaining('source and output directories') as unknown,
    });
  });

  it.each([
    ['directly', false],
    ['through a directory link', true],
  ] as const)(
    'an operation file when the output directory contains the source directory %s',
    async (_name, linked) => {
      const app = await application({
        'actions/summary.operations.ts':
          "'use server';\nexport async function summary(): Promise<string> { return 'summary'; }\n",
      });
      apps.push(app);
      const out = await outputDirectory(app.root, app.root, linked);
      const compiled = compile({ ...app, out });

      expect(compiled.outputs.size).toBe(0);
      expect(refusalOf(compiled)).toMatchObject({
        fileName: '--out',
        name: 'ReactiveCompileError',
        reason: expect.stringContaining('the output contains the source') as unknown,
      });
    },
  );

  it.for([
    { kind: 'parent', title: 'parent directory is linked to the source' },
    { kind: 'destination', title: 'destination is linked to the source' },
    { kind: 'regular', title: 'destination is handwritten' },
    { kind: 'blocked-ancestor', title: 'parent has a file above it' },
    { kind: 'blocked-parent', title: 'parent path is a file' },
  ] as const)('an operation stub whose $title', async ({ kind }, { skip }) => {
    const file = 'reports/recent/summary.operations.ts';
    const text =
      "'use server';\nexport async function summary(): Promise<string> { return 'summary'; }\n";
    const app = await application({ [file]: text });
    apps.push(app);
    const implementation = path.join(app.src, file);
    const stub = path.join(app.out, file);
    const occupied = await placeStubConflict({ implementation, kind, stub, text }, () => {
      skip(true, 'This Windows environment cannot create file symbolic links.');
    });
    const compiled = compile(app);

    expect(compiled.outputs.size).toBe(0);
    expect(refusalOf(compiled)).toMatchObject({
      fileName: file,
      name: 'ReactiveCompileError',
      reason: expect.stringContaining('operation stub') as unknown,
    });
    await expect(
      Promise.all([readFile(implementation, 'utf8'), readFile(occupied, 'utf8')]),
    ).resolves.toStrictEqual([text, text]);
  });

  it('an output directory with a file in its path', async () => {
    const app = await application();
    apps.push(app);
    const parent = path.join(app.root, 'output-parent');
    const text = 'a handwritten file\n';
    await writeFile(parent, text, { flag: 'wx' });
    const compiled = compile({ ...app, out: path.join(parent, 'generated') });

    expect(compiled.outputs.size).toBe(0);
    expect(refusalOf(compiled)).toMatchObject({
      fileName: '--out',
      reason: expect.stringContaining('parent path') as unknown,
    });
    await expect(readFile(parent, 'utf8')).resolves.toBe(text);
  });

  it('an output directory that is an existing file even without operations', async () => {
    const app = await application();
    apps.push(app);
    const src = path.join(app.root, 'empty-source');
    const appDir = path.join(src, 'app');
    await mkdir(appDir, { recursive: true });
    const out = path.join(app.root, 'output-file');
    const text = 'a handwritten file\n';
    await writeFile(out, text, { flag: 'wx' });
    const compiled = compile({ ...app, appDir, out, src });

    expect(compiled.outputs.size).toBe(0);
    expect(refusalOf(compiled)).toMatchObject({
      fileName: '--out',
      reason: expect.stringContaining('output path') as unknown,
    });
    await expect(readFile(out, 'utf8')).resolves.toBe(text);
  });
});

/** An output directory, reached through a directory link when `linked`. */
async function outputDirectory(root: string, target: string, linked: boolean): Promise<string> {
  if (!linked) return target;
  const out = path.join(root, 'linked-output');
  await symlink(target, out, process.platform === 'win32' ? 'junction' : 'dir');
  return out;
}

/** Sets up a source link or a handwritten file at the compiler's proposed destination. */
async function placeStubConflict(
  {
    implementation,
    kind,
    stub,
    text,
  }: {
    readonly implementation: string;
    readonly kind: 'blocked-ancestor' | 'blocked-parent' | 'destination' | 'parent' | 'regular';
    readonly stub: string;
    readonly text: string;
  },
  skipFileLink: () => void,
): Promise<string> {
  const parent = path.dirname(stub);
  if (kind === 'blocked-parent' || kind === 'blocked-ancestor') {
    const blocked = kind === 'blocked-parent' ? parent : path.dirname(parent);
    await mkdir(path.dirname(blocked), { recursive: true });
    await writeFile(blocked, text, { flag: 'wx' });
    return blocked;
  }
  if (kind === 'parent') {
    await mkdir(path.dirname(parent), { recursive: true });
    await symlink(
      path.dirname(implementation),
      parent,
      process.platform === 'win32' ? 'junction' : 'dir',
    );
    return stub;
  }
  await mkdir(parent, { recursive: true });
  if (kind === 'regular') {
    await writeFile(stub, text, { flag: 'wx' });
    return stub;
  }
  try {
    await symlink(implementation, stub, 'file');
  } catch (error) {
    const unavailable =
      error instanceof Error &&
      'code' in error &&
      typeof error.code === 'string' &&
      ['EACCES', 'ENOSYS', 'ENOTSUP', 'EPERM'].includes(error.code);
    if (!unavailable || process.platform !== 'win32') throw error;
    skipFileLink();
  }
  return stub;
}
