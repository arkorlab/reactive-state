import { type ReactNode, Suspense } from 'react';

import Projects from '@/reactive/projects.reactive';

export default function Home(): ReactNode {
  return (
    <Suspense fallback={<p>Loading projects…</p>}>
      <Projects />
    </Suspense>
  );
}
