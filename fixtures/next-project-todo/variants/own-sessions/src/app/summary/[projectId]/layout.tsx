import Link from 'next/link';
import { type ReactNode, Suspense } from 'react';

// The totals' page around it: a link to the project's overview, which the router keeps this page
// hidden behind as it goes there.
export default function Layout({ children, params }: {
  children: ReactNode;
  params: Promise<{ projectId: string }>;
}) {
  return (
    <>
      {children}
      <Suspense fallback={null}>
        <OverviewLink params={params} />
      </Suspense>
    </>
  );
}

async function OverviewLink({ params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await params;
  return (
    <p>
      <Link data-testid="overview-link" href={`/overview/${projectId}`}>
        概要へ
      </Link>
    </p>
  );
}
