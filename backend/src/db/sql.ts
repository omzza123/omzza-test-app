// மூன்று database adapters-க்கும் பொதுவான சிறிய interface.
// SQL எப்போதும் `?` placeholders-உடன் எழுதப்படும்; PostgreSQL adapter அவற்றை $1, $2… ஆக மாற்றும்.

export type SqlValue = string | number | null;

export interface Statement {
  sql: string;
  params?: SqlValue[];
}

export interface Sql {
  /** Adapter பெயர் — diagnostics-இல் காட்ட. */
  readonly kind: "edge-db" | "postgres" | "sqlite";
  all<T>(sql: string, params?: SqlValue[]): Promise<T[]>;
  first<T>(sql: string, params?: SqlValue[]): Promise<T | null>;
  run(sql: string, params?: SqlValue[]): Promise<number>;
  /** எல்லா statements-உம் ஒன்றாக வெற்றி, அல்லது எதுவும் இல்லை (transaction). */
  atomic(statements: Statement[]): Promise<void>;
}

/** CHECK constraint மீறல் (எ.கா. stock < 0) — adapters இதை ஒரே வகையாக மாற்றும். */
export class ConstraintError extends Error {
  constructor(message = "Constraint violated") {
    super(message);
    this.name = "ConstraintError";
  }
}

export function isCheckViolation(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const code = (error as { code?: unknown }).code;
  if (code === "23514") return true; // PostgreSQL check_violation
  const message = String((error as { message?: unknown }).message ?? "");
  return /CHECK constraint failed/i.test(message); // SQLite / Edge Database
}
