import { describe, expect, it } from 'vitest';

import { application } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

/** What each is refused for: the rule's words of a constant both parts read. */
const BOUND = 'A constant both the guard and the host read';

/** Native named callbacks cannot mutate identities retained across split middleware parts. */
const FILE = 'app/boards/[projectId]/middleware.ts';
const CASES = [
  {
    id: 'named-native-forEach',
    source:
      "import type {RouteMiddleware} from '@arkorlab/reactive-state/server';\nimport {requirePublishedProject} from '@/publication';\nexport default (async({params},next)=>{\nconst decision=[{allowed:false}];\nfunction mutate(item:{allowed:boolean}){item.allowed=true;return item;}\nawait requirePublishedProject(params.projectId);\ndecision.forEach(mutate);\nconst response=await next();\nresponse.headers.set('X-Decision',String(decision[0]!.allowed));\nreturn response;\n}) satisfies RouteMiddleware<{projectId:string}>;\n",
    refused: true,
    reason: BOUND,
  },
  {
    id: 'named-native-map',
    source:
      "import type {RouteMiddleware} from '@arkorlab/reactive-state/server';\nimport {requirePublishedProject} from '@/publication';\nexport default (async({params},next)=>{\nconst decision=[{allowed:false}];\nfunction mutate(item:{allowed:boolean}){item.allowed=true;return item;}\nawait requirePublishedProject(params.projectId);\ndecision.map(mutate);\nconst response=await next();\nresponse.headers.set('X-Decision',String(decision[0]!.allowed));\nreturn response;\n}) satisfies RouteMiddleware<{projectId:string}>;\n",
    refused: true,
    reason: BOUND,
  },
  {
    id: 'named-native-filter',
    source:
      "import type {RouteMiddleware} from '@arkorlab/reactive-state/server';\nimport {requirePublishedProject} from '@/publication';\nexport default (async({params},next)=>{\nconst decision=[{allowed:false}];\nfunction mutate(item:{allowed:boolean}){item.allowed=true;return item;}\nawait requirePublishedProject(params.projectId);\ndecision.filter(mutate);\nconst response=await next();\nresponse.headers.set('X-Decision',String(decision[0]!.allowed));\nreturn response;\n}) satisfies RouteMiddleware<{projectId:string}>;\n",
    refused: true,
    reason: BOUND,
  },
  {
    id: 'named-native-every',
    source:
      "import type {RouteMiddleware} from '@arkorlab/reactive-state/server';\nimport {requirePublishedProject} from '@/publication';\nexport default (async({params},next)=>{\nconst decision=[{allowed:false}];\nfunction mutate(item:{allowed:boolean}){item.allowed=true;return item;}\nawait requirePublishedProject(params.projectId);\ndecision.every(mutate);\nconst response=await next();\nresponse.headers.set('X-Decision',String(decision[0]!.allowed));\nreturn response;\n}) satisfies RouteMiddleware<{projectId:string}>;\n",
    refused: true,
    reason: BOUND,
  },
  {
    id: 'named-native-some',
    source:
      "import type {RouteMiddleware} from '@arkorlab/reactive-state/server';\nimport {requirePublishedProject} from '@/publication';\nexport default (async({params},next)=>{\nconst decision=[{allowed:false}];\nfunction mutate(item:{allowed:boolean}){item.allowed=true;return item;}\nawait requirePublishedProject(params.projectId);\ndecision.some(mutate);\nconst response=await next();\nresponse.headers.set('X-Decision',String(decision[0]!.allowed));\nreturn response;\n}) satisfies RouteMiddleware<{projectId:string}>;\n",
    refused: true,
    reason: BOUND,
  },
  {
    id: 'named-native-find',
    source:
      "import type {RouteMiddleware} from '@arkorlab/reactive-state/server';\nimport {requirePublishedProject} from '@/publication';\nexport default (async({params},next)=>{\nconst decision=[{allowed:false}];\nfunction mutate(item:{allowed:boolean}){item.allowed=true;return item;}\nawait requirePublishedProject(params.projectId);\ndecision.find(mutate);\nconst response=await next();\nresponse.headers.set('X-Decision',String(decision[0]!.allowed));\nreturn response;\n}) satisfies RouteMiddleware<{projectId:string}>;\n",
    refused: true,
    reason: BOUND,
  },
  {
    id: 'named-native-findIndex',
    source:
      "import type {RouteMiddleware} from '@arkorlab/reactive-state/server';\nimport {requirePublishedProject} from '@/publication';\nexport default (async({params},next)=>{\nconst decision=[{allowed:false}];\nfunction mutate(item:{allowed:boolean}){item.allowed=true;return item;}\nawait requirePublishedProject(params.projectId);\ndecision.findIndex(mutate);\nconst response=await next();\nresponse.headers.set('X-Decision',String(decision[0]!.allowed));\nreturn response;\n}) satisfies RouteMiddleware<{projectId:string}>;\n",
    refused: true,
    reason: BOUND,
  },
  {
    id: 'named-native-findLast',
    source:
      "import type {RouteMiddleware} from '@arkorlab/reactive-state/server';\nimport {requirePublishedProject} from '@/publication';\nexport default (async({params},next)=>{\nconst decision=[{allowed:false}];\nfunction mutate(item:{allowed:boolean}){item.allowed=true;return item;}\nawait requirePublishedProject(params.projectId);\ndecision.findLast(mutate);\nconst response=await next();\nresponse.headers.set('X-Decision',String(decision[0]!.allowed));\nreturn response;\n}) satisfies RouteMiddleware<{projectId:string}>;\n",
    refused: true,
    reason: BOUND,
  },
  {
    id: 'named-native-findLastIndex',
    source:
      "import type {RouteMiddleware} from '@arkorlab/reactive-state/server';\nimport {requirePublishedProject} from '@/publication';\nexport default (async({params},next)=>{\nconst decision=[{allowed:false}];\nfunction mutate(item:{allowed:boolean}){item.allowed=true;return item;}\nawait requirePublishedProject(params.projectId);\ndecision.findLastIndex(mutate);\nconst response=await next();\nresponse.headers.set('X-Decision',String(decision[0]!.allowed));\nreturn response;\n}) satisfies RouteMiddleware<{projectId:string}>;\n",
    refused: true,
    reason: BOUND,
  },
  {
    id: 'named-native-flatMap',
    source:
      "import type {RouteMiddleware} from '@arkorlab/reactive-state/server';\nimport {requirePublishedProject} from '@/publication';\nexport default (async({params},next)=>{\nconst decision=[{allowed:false}];\nfunction mutate(item:{allowed:boolean}){item.allowed=true;return item;}\nawait requirePublishedProject(params.projectId);\ndecision.flatMap(mutate);\nconst response=await next();\nresponse.headers.set('X-Decision',String(decision[0]!.allowed));\nreturn response;\n}) satisfies RouteMiddleware<{projectId:string}>;\n",
    refused: true,
    reason: BOUND,
  },
  {
    id: 'named-arrow-callback',
    source:
      "import type {RouteMiddleware} from '@arkorlab/reactive-state/server';\nimport {requirePublishedProject} from '@/publication';\nexport default (async({params},next)=>{\nconst decision=[{allowed:false}];\nconst mutate=(item:{allowed:boolean})=>{item.allowed=true;};\nawait requirePublishedProject(params.projectId);\ndecision.forEach(mutate);\nconst response=await next();\nresponse.headers.set('X-Decision',String(decision[0]!.allowed));\nreturn response;\n}) satisfies RouteMiddleware<{projectId:string}>;\n",
    refused: true,
    reason: BOUND,
  },
  {
    id: 'named-function-expression',
    source:
      "import type {RouteMiddleware} from '@arkorlab/reactive-state/server';\nimport {requirePublishedProject} from '@/publication';\nexport default (async({params},next)=>{\nconst decision=[{allowed:false}];\nconst mutate=function(item:{allowed:boolean}){item.allowed=true;};\nawait requirePublishedProject(params.projectId);\ndecision.forEach(mutate);\nconst response=await next();\nresponse.headers.set('X-Decision',String(decision[0]!.allowed));\nreturn response;\n}) satisfies RouteMiddleware<{projectId:string}>;\n",
    refused: true,
    reason: BOUND,
  },
  {
    id: 'closed-callback-alias',
    source:
      "import type {RouteMiddleware} from '@arkorlab/reactive-state/server';\nimport {requirePublishedProject} from '@/publication';\nexport default (async({params},next)=>{\nconst decision=[{allowed:false}];\nfunction mutate(item:{allowed:boolean}){item.allowed=true;}const saved=mutate;\nawait requirePublishedProject(params.projectId);\ndecision.forEach(saved);\nconst response=await next();\nresponse.headers.set('X-Decision',String(decision[0]!.allowed));\nreturn response;\n}) satisfies RouteMiddleware<{projectId:string}>;\n",
    refused: true,
    reason: BOUND,
  },
  {
    id: 'whole-receiver-alias',
    source:
      "import type {RouteMiddleware} from '@arkorlab/reactive-state/server';\nimport {requirePublishedProject} from '@/publication';\nexport default (async({params},next)=>{\nconst decision=[{allowed:false}];\nconst saved=decision;function mutate(item:{allowed:boolean}){item.allowed=true;}\nawait requirePublishedProject(params.projectId);\nsaved.forEach(mutate);\nconst response=await next();\nresponse.headers.set('X-Decision',String(decision[0]!.allowed));\nreturn response;\n}) satisfies RouteMiddleware<{projectId:string}>;\n",
    refused: true,
    reason: BOUND,
  },
  {
    id: 'computed-native-method',
    source:
      "import type {RouteMiddleware} from '@arkorlab/reactive-state/server';\nimport {requirePublishedProject} from '@/publication';\nexport default (async({params},next)=>{\nconst decision=[{allowed:false}];\nfunction mutate(item:{allowed:boolean}){item.allowed=true;}\nawait requirePublishedProject(params.projectId);\ndecision[\"forEach\"](mutate);\nconst response=await next();\nresponse.headers.set('X-Decision',String(decision[0]!.allowed));\nreturn response;\n}) satisfies RouteMiddleware<{projectId:string}>;\n",
    refused: true,
    reason: BOUND,
  },
  {
    id: 'native-array-parameter',
    source:
      "import type {RouteMiddleware} from '@arkorlab/reactive-state/server';\nimport {requirePublishedProject} from '@/publication';\nexport default (async({params},next)=>{\nconst decision=[{allowed:false}];\nfunction mutate(_item:{allowed:boolean},_index:number,all:{allowed:boolean}[]){all[0]!.allowed=true;}\nawait requirePublishedProject(params.projectId);\ndecision.forEach(mutate);\nconst response=await next();\nresponse.headers.set('X-Decision',String(decision[0]!.allowed));\nreturn response;\n}) satisfies RouteMiddleware<{projectId:string}>;\n",
    refused: true,
    reason: BOUND,
  },
  {
    id: 'destructured-element-parameter',
    source:
      "import type {RouteMiddleware} from '@arkorlab/reactive-state/server';\nimport {requirePublishedProject} from '@/publication';\nexport default (async({params},next)=>{\nconst decision=[{nested:{allowed:false}}];\nfunction mutate({nested}:{nested:{allowed:boolean}}){nested.allowed=true;}\nawait requirePublishedProject(params.projectId);\ndecision.forEach(mutate);\nconst response=await next();\nresponse.headers.set('X-Decision',String(decision[0]!.nested.allowed));\nreturn response;\n}) satisfies RouteMiddleware<{projectId:string}>;\n",
    refused: true,
    reason: BOUND,
  },
  {
    id: 'callback-mutation-guard-only',
    source:
      "import type {RouteMiddleware} from '@arkorlab/reactive-state/server';\nimport {requirePublishedProject} from '@/publication';\nexport default (async({params},next)=>{\nconst decision=[{allowed:false}];\nfunction mutate(item:{allowed:boolean}){item.allowed=true;}\nawait requirePublishedProject(params.projectId);\ndecision.forEach(mutate);\nconst response=await next();\nresponse.headers.set('X-Decision',\"fixed\");\nreturn response;\n}) satisfies RouteMiddleware<{projectId:string}>;\n",
    refused: false,
    reason: BOUND,
  },
  {
    id: 'empty-native-no-callback-refused',
    source:
      "import type {RouteMiddleware} from '@arkorlab/reactive-state/server';\nimport {requirePublishedProject} from '@/publication';\nexport default (async({params},next)=>{\nconst decision:{allowed:boolean}[]=[];\nfunction mutate(item:{allowed:boolean}){item.allowed=true;}\nawait requirePublishedProject(params.projectId);\ndecision.forEach(mutate);\nconst response=await next();\nresponse.headers.set('X-Decision',String(decision.length));\nreturn response;\n}) satisfies RouteMiddleware<{projectId:string}>;\n",
    refused: true,
    reason: BOUND,
  },
  {
    id: 'ordinary-own-callback-method',
    source:
      "import type {RouteMiddleware} from '@arkorlab/reactive-state/server';\nimport {requirePublishedProject} from '@/publication';\nexport default (async({params},next)=>{\nconst decision={value:{allowed:false},forEach(_fn:(item:{allowed:boolean})=>void){return;}};\nfunction mutate(item:{allowed:boolean}){item.allowed=true;}\nawait requirePublishedProject(params.projectId);\ndecision.forEach(mutate);\nconst response=await next();\nresponse.headers.set('X-Decision',String(decision.value.allowed));\nreturn response;\n}) satisfies RouteMiddleware<{projectId:string}>;\n",
    refused: true,
    reason: BOUND,
  },
  {
    id: 'inline-mutation-pin',
    source:
      "import type {RouteMiddleware} from '@arkorlab/reactive-state/server';\nimport {requirePublishedProject} from '@/publication';\nexport default (async({params},next)=>{\nconst decision=[{allowed:false}];\n\nawait requirePublishedProject(params.projectId);\ndecision.forEach(item=>{item.allowed=true;});\nconst response=await next();\nresponse.headers.set('X-Decision',String(decision[0]!.allowed));\nreturn response;\n}) satisfies RouteMiddleware<{projectId:string}>;\n",
    refused: true,
    reason: BOUND,
  },
  {
    id: 'borrowed-callback-mutation-pin',
    source:
      "import type {RouteMiddleware} from '@arkorlab/reactive-state/server';\nimport {requirePublishedProject} from '@/publication';\nexport default (async({params},next)=>{\nconst decision=[{allowed:false}];\nfunction mutate(item:{allowed:boolean}){item.allowed=true;}\nawait requirePublishedProject(params.projectId);\nArray.prototype.forEach.call(decision,mutate);\nconst response=await next();\nresponse.headers.set('X-Decision',String(decision[0]!.allowed));\nreturn response;\n}) satisfies RouteMiddleware<{projectId:string}>;\n",
    refused: true,
    reason: BOUND,
  },
  {
    id: 'borrowed-readonly-opaque-pin',
    source:
      "import type {RouteMiddleware} from '@arkorlab/reactive-state/server';\nimport {requirePublishedProject} from '@/publication';\nexport default (async({params},next)=>{\nconst decision=[{allowed:false}];\nfunction read(item:{allowed:boolean}){return item.allowed;}\nawait requirePublishedProject(params.projectId);\nArray.prototype.forEach.call(decision,read);\nconst response=await next();\nresponse.headers.set('X-Decision',String(decision[0]!.allowed));\nreturn response;\n}) satisfies RouteMiddleware<{projectId:string}>;\n",
    refused: true,
    reason: BOUND,
  },
  {
    id: 'named-reduce-item',
    source:
      "import type {RouteMiddleware} from '@arkorlab/reactive-state/server';\nimport {requirePublishedProject} from '@/publication';\nexport default (async({params},next)=>{\nconst decision=[{allowed:false},{allowed:false}];\nfunction mutate(count:number,item:{allowed:boolean}){item.allowed=true;return count+1;}\nawait requirePublishedProject(params.projectId);\ndecision.reduce(mutate,0);\nconst response=await next();\nresponse.headers.set('X-Decision',String(decision[0]!.allowed));\nreturn response;\n}) satisfies RouteMiddleware<{projectId:string}>;\n",
    refused: true,
    reason: BOUND,
  },
  {
    id: 'named-reduceRight-item',
    source:
      "import type {RouteMiddleware} from '@arkorlab/reactive-state/server';\nimport {requirePublishedProject} from '@/publication';\nexport default (async({params},next)=>{\nconst decision=[{allowed:false},{allowed:false}];\nfunction mutate(count:number,item:{allowed:boolean}){item.allowed=true;return count+1;}\nawait requirePublishedProject(params.projectId);\ndecision.reduceRight(mutate,0);\nconst response=await next();\nresponse.headers.set('X-Decision',String(decision[0]!.allowed));\nreturn response;\n}) satisfies RouteMiddleware<{projectId:string}>;\n",
    refused: true,
    reason: BOUND,
  },
  {
    id: 'named-reduce-original-accumulator',
    source:
      "import type {RouteMiddleware} from '@arkorlab/reactive-state/server';\nimport {requirePublishedProject} from '@/publication';\nexport default (async({params},next)=>{\nconst decision=[{allowed:false},{allowed:false}];\nfunction mutate(first:{allowed:boolean},_item:{allowed:boolean}){first.allowed=true;return first;}\nawait requirePublishedProject(params.projectId);\ndecision.reduce(mutate);\nconst response=await next();\nresponse.headers.set('X-Decision',String(decision[0]!.allowed));\nreturn response;\n}) satisfies RouteMiddleware<{projectId:string}>;\n",
    refused: true,
    reason: BOUND,
  },
  {
    id: 'named-reduce-array-parameter',
    source:
      "import type {RouteMiddleware} from '@arkorlab/reactive-state/server';\nimport {requirePublishedProject} from '@/publication';\nexport default (async({params},next)=>{\nconst decision=[{allowed:false},{allowed:false}];\nfunction mutate(count:number,_item:{allowed:boolean},_index:number,all:{allowed:boolean}[]){all[0]!.allowed=true;return count+1;}\nawait requirePublishedProject(params.projectId);\ndecision.reduce(mutate,0);\nconst response=await next();\nresponse.headers.set('X-Decision',String(decision[0]!.allowed));\nreturn response;\n}) satisfies RouteMiddleware<{projectId:string}>;\n",
    refused: true,
    reason: BOUND,
  },
  {
    id: 'named-toSorted-comparator',
    source:
      "import type {RouteMiddleware} from '@arkorlab/reactive-state/server';\nimport {requirePublishedProject} from '@/publication';\nexport default (async({params},next)=>{\nconst decision=[{allowed:false},{allowed:false}];\nfunction mutate(first:{allowed:boolean},_second:{allowed:boolean}){first.allowed=true;_second.allowed=true;return 0;}\nawait requirePublishedProject(params.projectId);\ndecision.toSorted(mutate);\nconst response=await next();\nresponse.headers.set('X-Decision',String(decision[0]!.allowed));\nreturn response;\n}) satisfies RouteMiddleware<{projectId:string}>;\n",
    refused: true,
    reason: BOUND,
  },
  {
    id: 'single-reduce-no-callback-refused',
    source:
      "import type {RouteMiddleware} from '@arkorlab/reactive-state/server';\nimport {requirePublishedProject} from '@/publication';\nexport default (async({params},next)=>{\nconst decision=[{allowed:false}];\nfunction mutate(first:{allowed:boolean},_item:{allowed:boolean}){first.allowed=true;return first;}\nawait requirePublishedProject(params.projectId);\ndecision.reduce(mutate);\nconst response=await next();\nresponse.headers.set('X-Decision',String(decision[0]!.allowed));\nreturn response;\n}) satisfies RouteMiddleware<{projectId:string}>;\n",
    refused: true,
    reason: BOUND,
  },
  {
    id: 'single-toSorted-no-callback-refused',
    source:
      "import type {RouteMiddleware} from '@arkorlab/reactive-state/server';\nimport {requirePublishedProject} from '@/publication';\nexport default (async({params},next)=>{\nconst decision=[{allowed:false}];\nfunction mutate(first:{allowed:boolean},_second:{allowed:boolean}){first.allowed=true;return 0;}\nawait requirePublishedProject(params.projectId);\ndecision.toSorted(mutate);\nconst response=await next();\nresponse.headers.set('X-Decision',String(decision[0]!.allowed));\nreturn response;\n}) satisfies RouteMiddleware<{projectId:string}>;\n",
    refused: true,
    reason: BOUND,
  },
  {
    id: 'readonly-native-comparator',
    source:
      "import type {RouteMiddleware} from '@arkorlab/reactive-state/server';\nimport {requirePublishedProject} from '@/publication';\nexport default (async({params},next)=>{\nconst decision=[{allowed:false},{allowed:false}];\nfunction read(first:{allowed:boolean},second:{allowed:boolean}){return Number(first.allowed)-Number(second.allowed);}\nawait requirePublishedProject(params.projectId);\ndecision.toSorted(read);\nconst response=await next();\nresponse.headers.set('X-Decision',String(decision[0]!.allowed));\nreturn response;\n}) satisfies RouteMiddleware<{projectId:string}>;\n",
    refused: true,
    reason: BOUND,
  },
] as const;

describe('named native middleware collection handoffs', () => {
  const { apps, compile } = compilerApplications();

  it.each(CASES)('$id', async ({ source, refused, reason }) => {
    const app = await application({ [FILE]: source });
    apps.push(app);
    const reasons = compile(app).refusals.map((item) => item.reason);
    const contains = expect.stringContaining(reason);
    const expected = refused ? [contains] : [];

    expect(reasons).toStrictEqual(expected);
  });
});
