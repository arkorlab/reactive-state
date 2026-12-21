import { Suspense } from 'react';
import BoardContents from '@/components/board-contents.reactive';
import PersonalWorkspace from '@/components/personal-workspace.reactive';

// Suspense controls pending UI, not authorization or whether a subtree may be shared.
export default function HubContents({ projectId }: { projectId: string }) {
  return (
    <main data-testid="hub" data-project-id={projectId}>
      <BoardContents projectId={projectId} />
      <Suspense fallback={
        <p role="status" data-testid="personal-pending">自分の作業スペースを読み込み中...</p>
      }>
        <PersonalWorkspace projectId={projectId} />
      </Suspense>
    </main>
  );
}
