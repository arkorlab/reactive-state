import { and, eq } from 'drizzle-orm';
import { useReactiveState } from '@arkorlab/reactive-state';
import { requireUser } from '@/auth';
import { requireOwnProjectNote } from '@/hub-access';
import { db } from '@/db';
import { projectNotes } from '@/schema';
import { TextInput } from '@/ui';

export default async function OwnProjectNote({ projectId }: { projectId: string }) {
  const user = await requireUser();
  const note = await requireOwnProjectNote(user, projectId);
  // The row is the user's own: a note of another user's is no row of the condition, read or written.
  const own = db.projectNotes.where(
    and(eq(projectNotes.id, note.id), eq(projectNotes.userId, user.id)),
  );
  const [memo, setMemo] = useReactiveState(own.memo);
  const [draft, setDraft] = useReactiveState('');
  const [noteUser] = useReactiveState(user.id);
  return (
    <section data-testid="own-project-note" data-note-user={noteUser}>
      <h3>自分だけのメモ</h3>
      <TextInput aria-label="自分の永続メモ" value={memo} onChange={setMemo} />
      <label>
        このブラウザーだけの下書き
        <textarea
          data-testid="own-note-draft"
          value={draft}
          onChange={event => setDraft(event.currentTarget.value)}
        />
      </label>
    </section>
  );
}
