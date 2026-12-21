import { describe, expect, it } from 'vitest';

import { ChildStore } from '../src/authority/child-store.ts';
import { Database } from '../src/authority/database.ts';
import { nodeSql } from '../src/authority/node-sql.ts';

const KEPT_CHILDREN = 10_000;

describe('authority shared-child storage', () => {
  it('keeps the newest generation when all children were given at the same time', () => {
    const sql = nodeSql(':memory:');
    try {
      const database = new Database(sql);
      const children = new ChildStore(sql, () => 0);
      database.transaction(() => {
        sql.run(
          `WITH RECURSIVE entries(number) AS (
             VALUES (1) UNION ALL SELECT number + 1 FROM entries WHERE number < ?
           )
           INSERT INTO children (key, generation, digest, given)
           SELECT 'child-' || number, number, 'old', 0 FROM entries`,
          KEPT_CHILDREN,
        );
        sql.run("INSERT INTO meta VALUES ('child_generation', ?)", String(KEPT_CHILDREN));
      });

      expect(children.give('new-child', 'new')).toBe(KEPT_CHILDREN + 1);
      expect(children.kept('new-child')).toStrictEqual({
        digest: 'new',
        generation: KEPT_CHILDREN + 1,
      });
      expect(children.kept('child-1')).toBeUndefined();
    } finally {
      sql.close();
    }
  });
});
