// Local development / tests — Node.js built-in `node:sqlite` (Node 22.13+).
// Edge Database-இன் அதே SQLite dialect என்பதால் edge SQL-ஐ local-இலேயே சோதிக்கலாம்.
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { ConstraintError, isCheckViolation, type Sql, type SqlValue, type Statement } from "./sql.js";

export function sqlite(path: string): Sql & { close(): void } {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec("PRAGMA foreign_keys = ON");
  const wrap = <T>(fn: () => T): T => {
    try {
      return fn();
    } catch (error) {
      if (isCheckViolation(error)) throw new ConstraintError();
      throw error;
    }
  };
  return {
    kind: "sqlite",
    async all<T>(sql: string, params: SqlValue[] = []) {
      return wrap(() => db.prepare(sql).all(...params) as T[]);
    },
    async first<T>(sql: string, params: SqlValue[] = []) {
      return wrap(() => (db.prepare(sql).get(...params) as T | undefined) ?? null);
    },
    async run(sql: string, params: SqlValue[] = []) {
      return wrap(() => Number(db.prepare(sql).run(...params).changes));
    },
    async atomic(statements: Statement[]) {
      wrap(() => {
        db.exec("BEGIN");
        try {
          for (const s of statements) db.prepare(s.sql).run(...(s.params ?? []));
          db.exec("COMMIT");
        } catch (error) {
          db.exec("ROLLBACK");
          throw error;
        }
      });
    },
    close: () => db.close(),
  };
}
