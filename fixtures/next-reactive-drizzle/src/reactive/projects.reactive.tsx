import { requireUser } from '@arkorlab/reactive-state/server';
import { asc, eq, sql } from 'drizzle-orm';
import Link from 'next/link';

import { createProject } from '@/actions/projects';
import { orm } from '@/db';
import { members, projects, tasks } from '@/schema';

export default async function Projects() {
  const user = await requireUser();
  const mine = await orm
    .select({
      id: projects.id,
      title: projects.title,
      role: members.role,
      open: sql<number>`count(${tasks.id}) filter (where not ${tasks.done})`.mapWith(Number),
    })
    .from(members)
    .innerJoin(projects, eq(projects.id, members.projectId))
    .leftJoin(tasks, eq(tasks.projectId, projects.id))
    .where(eq(members.userId, user.id))
    .groupBy(projects.id, members.role)
    .orderBy(asc(projects.title));

  return (
    <main>
      <h1>{user.id}&apos;s projects</h1>
      <ul className="projects">
        {mine.map((project) => (
          <li key={project.id}>
            <Link href={`/projects/${project.id}`}>{project.title}</Link> — {project.open} open (
            {project.role})
          </li>
        ))}
      </ul>
      <form action={createProject} className="add">
        <input name="title" aria-label="New project" required maxLength={200} />
        <button type="submit">Create</button>
      </form>
    </main>
  );
}
