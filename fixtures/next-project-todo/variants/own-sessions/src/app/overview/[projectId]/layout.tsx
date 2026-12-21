import Link from 'next/link';
import { type ReactNode, Suspense } from 'react';

// The overview around its page: a link to the project's totals, which a prefetch carries — the root
// the deployment's cache keeps — and which this page does not show.
export default function Layout({ children, params }: {
  children: ReactNode;
  params: Promise<{ projectId: string }>;
}) {
  return (
    <main>
      <h1>プロジェクトの概要</h1>
      {children}
      <Suspense fallback={null}>
        <SummaryLink params={params} />
      </Suspense>
    </main>
  );
}

async function SummaryLink({ params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await params;
  return (
    <p>
      <Link data-testid="summary-link" href={`/summary/${projectId}`} prefetch>
        集計を見る
      </Link>
    </p>
  );
}
