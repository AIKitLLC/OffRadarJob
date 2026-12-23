import type { ID1Database, ID1PreparedStatement } from "./types.js";

/** Invocation-local cap of D1 statements, including failed calls and batch entries. */
export function statementBudget(inner: ID1Database, limit: number) {
  let remaining = limit;
  const raw = new WeakMap<ID1PreparedStatement, ID1PreparedStatement>();
  const debit = (count: number) => {
    if (count > remaining) {
      remaining = 0;
      throw new Error("Directory D1 statement budget exhausted");
    }
    remaining -= count;
  };
  const wrap = (stmt: ID1PreparedStatement): ID1PreparedStatement => {
    const wrapped: ID1PreparedStatement = {
      bind: (...values) => wrap(stmt.bind(...values)),
      first: async <T>(column?: string) => { debit(1); return stmt.first<T>(column); },
      all: async <T>() => { debit(1); return stmt.all<T>(); },
      run: async () => { debit(1); return stmt.run(); },
    };
    raw.set(wrapped, stmt);
    return wrapped;
  };
  const db: ID1Database = {
    prepare: query => wrap(inner.prepare(query)),
    async batch(statements) {
      if (!inner.batch) throw new Error("Atomic D1 batch required");
      const unwrapped = statements.map(statement => {
        const value = raw.get(statement);
        if (!value) throw new Error("Unexpected unbudgeted D1 statement");
        return value;
      });
      debit(unwrapped.length);
      return inner.batch(unwrapped);
    },
    async exec() { throw new Error("Unbounded D1 exec disabled for directory work"); },
  };
  return { db, remaining: () => remaining };
}
