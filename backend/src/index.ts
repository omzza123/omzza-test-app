// Omzza Edge entry (Edge Full Stack). OmzzaCloud build இதைத் தானாகக் கண்டறியும் (src/index.ts).
// Bindings: DB (Edge Database), BUCKET, REALTIME — OmzzaCloud project settings-இல் இணைத்தால் மட்டும்.
import { createApp } from "./app.js";
import { edgeDb, type EdgeDatabase } from "./db/edge-db.js";
import { ensureSchema } from "./db/schema.js";
import type { Sql } from "./db/sql.js";
import { log } from "./log.js";
import { readConfig, type Bucket, type Platform, type Realtime } from "./platform.js";
import { generateDailyReport, yesterdayUtc } from "./shop.js";

interface EdgeEnv extends Record<string, unknown> {
  DB?: EdgeDatabase;
  BUCKET?: Bucket;
  REALTIME?: Realtime;
}

interface ExecutionContext {
  waitUntil(promise: Promise<unknown>): void;
}

// Binding object-க்கு ஒரே Sql wrapper — schema migrate ஒரு isolate-க்கு ஒருமுறை மட்டும்
const sqlCache = new WeakMap<EdgeDatabase, Sql>();

function platformFor(env: EdgeEnv, ctx: ExecutionContext): Platform {
  if (!env.DB) throw new Error("Edge Database binding (DB) is not connected to this project.");
  let sql = sqlCache.get(env.DB);
  if (!sql) {
    sql = edgeDb(env.DB);
    sqlCache.set(env.DB, sql);
  }
  return {
    runtime: "edge",
    sql,
    config: readConfig(env),
    bucket: env.BUCKET,
    realtime: env.REALTIME,
    defer: (task) => ctx.waitUntil(task),
  };
}

const app = createApp((c) => platformFor(c.env as EdgeEnv, c.executionCtx as unknown as ExecutionContext));

export default {
  fetch: (request: Request, env: EdgeEnv, ctx: ExecutionContext) => app.fetch(request, env, ctx as never),

  // OmzzaCloud cron job (path காலியாக) → நேற்றைய விற்பனை அறிக்கை
  async scheduled(event: { cron: string }, env: EdgeEnv, ctx: ExecutionContext) {
    const platform = platformFor(env, ctx);
    await ensureSchema(platform.sql);
    log("info", "cron.started", { job: "daily-report", schedule: event.cron });
    await generateDailyReport(platform.sql, yesterdayUtc());
  },
};
