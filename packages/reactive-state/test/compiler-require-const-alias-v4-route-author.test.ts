import { describe, expect, it } from 'vitest';

import { application } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';
/** Transitive native module loads retain the original guarded root association. */
interface Case {
  readonly id: string;
  readonly expected: boolean;
  readonly files: Readonly<Record<string, string>>;
}
const CASES: readonly Case[] = [
  {
    id: 'native-const-alias',
    expected: true,
    files: {
      'app/boards/[projectId]/page.tsx':
        "import Wrapper from '@/controls/wrapper';\nexport default async function Page({params}:{params:Promise<{projectId:string}>}){const{projectId}=await params;return <Wrapper projectId={projectId}/>;}\n",
      'app/boards/middleware.ts':
        "import {requireUser,type RouteMiddleware} from '@arkorlab/reactive-state/server';\nexport default(async(_context,next)=>{await requireUser();return await next();})satisfies RouteMiddleware;\n",
      'controls/wrapper.tsx':
        "const load=require;const{default:Board}=load('@/components/public-board.reactive');export default function Wrapper({projectId}:{projectId:string}){return <Board projectId={projectId}/>;}\n",
    },
  },
  {
    id: 'shadowed-const-alias',
    expected: false,
    files: {
      'app/boards/[projectId]/page.tsx':
        "import Wrapper from '@/controls/wrapper';\nexport default async function Page({params}:{params:Promise<{projectId:string}>}){const{projectId}=await params;return <Wrapper projectId={projectId}/>;}\n",
      'app/boards/middleware.ts':
        "import {requireUser,type RouteMiddleware} from '@arkorlab/reactive-state/server';\nexport default(async(_context,next)=>{await requireUser();return await next();})satisfies RouteMiddleware;\n",
      'controls/wrapper.tsx':
        "function require(_name:string){return{default:({projectId}:{projectId:string})=><p>{projectId}</p>};}\nconst load=require;const{default:Board}=load('@/components/public-board.reactive');export default function Wrapper({projectId}:{projectId:string}){return <Board projectId={projectId}/>;}\n",
    },
  },
];

describe('constant require alias root association', () => {
  const { apps, compile } = compilerApplications();

  it.each(CASES.filter(({ expected }) => expected))('$id', async ({ files }) => {
    const app = await application(files);
    apps.push(app);
    const refusals = compile(app).refusals;

    expect(refusals).toHaveLength(1);
    expect(refusals[0]?.fileName).toBe('controls/wrapper.tsx');
    expect(refusals[0]?.reason).toMatch(/the guard would be left out where the root renders/u);
    expect(refusals[0]?.reason).toContain('`require` is read here otherwise than to call it');
  });

  it.each(CASES.filter(({ expected }) => !expected))('$id', async ({ files }) => {
    const app = await application(files);
    apps.push(app);

    expect(compile(app).refusals).toStrictEqual([]);
  });
});
