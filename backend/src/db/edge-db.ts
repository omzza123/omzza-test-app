// Omzza Edge Database binding (`env.DB`, SQLite dialect) adapter.
// Binding-இன் வகைகளை இங்கேயே குறைந்தபட்சமாக வரையறுக்கிறோம் — வெளிப்புற types package தேவையில்லை.
import { ConstraintError, isCheckViolation, type Sql, type SqlValue, type Statement } from "./sql.js";

interface PreparedStatement {
  bind(...values: SqlValue[]): PreparedStatement;
  all<T>(): Promise<{ results: T[] }>;
  first<T>(): Promise<T | null>;
  run(): Promise<{ meta?: { changes?: number } }>;
}

export interface EdgeDatabase {
  prepare(sql: string): PreparedStatement;
  batch(statements: PreparedStatement[]): Promise<unknown[]>;
}

export function edgeDb(db: EdgeDatabase): Sql {
  const prepare = (sql: string, params: SqlValue[] = []) => db.prepare(sql).bind(...params);
  return {
    kind: "edge-db",
    async all<T>(sql: string, params?: SqlValue[]) {
      return (await prepare(sql, params).all<T>()).results;
    },
    async first<T>(sql: string, params?: SqlValue[]) {
      return prepare(sql, params).first<T>();
    },
    async run(sql: string, params?: SqlValue[]) {
      return (await prepare(sql, params).run()).meta?.changes ?? 0;
    },
    async atomic(statements: Statement[]) {
      try {
        // batch() ஒரே transaction-ஆக ஓடும்; ஒன்று தோற்றால் எல்லாம் rollback.
        await db.batch(statements.map((s) => prepare(s.sql, s.params)));
      } catch (error) {
        if (isCheckViolation(error)) throw new ConstraintError();
        throw error;
      }
    },
  };
}
