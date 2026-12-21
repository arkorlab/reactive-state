import { Suspense } from 'react';
import { KeptSummary } from '@/fixture/kept-summary';

// The project's totals alone, as a root the deployment's cache keeps (`KeptSummary`).
export default function Page({ params }: { params: Promise<{ projectId: string }> }) {
  return (
    <main>
      <h1>集計</h1>
      <Suspense fallback={<p>集計を読み込み中...</p>}>
        <Summary params={params} />
      </Suspense>
    </main>
  );
}

async function Summary({ params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await params;
  return <KeptSummary projectId={projectId} />;
}
