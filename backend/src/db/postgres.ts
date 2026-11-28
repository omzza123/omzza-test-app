// PostgreSQL adapter (EC2 / BYOS) — `DATABASE_URL`.
import pg from "pg";
import { ConstraintError, isCheckViolation, type Sql, type SqlValue, type Statement } from "./sql.js";

/** `?` → `$1, $2…` (SQL-இல் string literals-க்குள் `?` பயன்படுத்துவதில்லை). */
function numbered(sql: string): string {
  let index = 0;
  return sql.replace(/\?/g, () => `$${++index}`);
}

export function postgres(connectionString: string): Sql & { close(): Promise<void> } {
  const pool = new pg.Pool({ connectionString, max: 10, idleTimeoutMillis: 30_000 });
  pool.on("error", (error) => {
    console.error(JSON.stringify({ level: "error", event: "db.pool_error", message: error.message, at: new Date().toISOString() }));
  });
  return {
    kind: "postgres",
    async all<T>(sql: string, params: SqlValue[] = []) {
      return (await pool.query(numbered(sql), params)).rows as T[];
    },
    async first<T>(sql: string, params: SqlValue[] = []) {
      return ((await pool.query(numbered(sql), params)).rows[0] as T | undefined) ?? null;
    },
    async run(sql: string, params: SqlValue[] = []) {
      return (await pool.query(numbered(sql), params)).rowCount ?? 0;
    },
    async atomic(statements: Statement[]) {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        for (const s of statements) await client.query(numbered(s.sql), s.params ?? []);
        await client.query("COMMIT");
      } catch (error) {
        await client.query("ROLLBACK").catch(() => {});
        if (isCheckViolation(error)) throw new ConstraintError();
        throw error;
      } finally {
        client.release();
      }
    },
    close: () => pool.end(),
  };
}
