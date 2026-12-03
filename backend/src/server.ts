// Node.js entry (AWS EC2 / BYOS, local development).
//   DATABASE_URL உள்ளது → PostgreSQL;  இல்லை → SQLITE_PATH (இயல்பு ./data/dev.sqlite)
//   STATIC_DIR உள்ளது → frontend dist-ஐயும் இதே process serve செய்யும் (nginx இல்லாத systemd / pm2 முறைகளுக்கு)
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { createApp } from "./app.js";
import type { Sql } from "./db/sql.js";
import { log } from "./log.js";
import { readConfig, type Platform } from "./platform.js";

const env = process.env as Record<string, string | undefined>;

async function openDatabase(): Promise<Sql & { close(): unknown }> {
  if (env.DATABASE_URL) {
    const { postgres } = await import("./db/postgres.js");
    return postgres(env.DATABASE_URL);
  }
  const { sqlite } = await import("./db/sqlite.js");
  return sqlite(env.SQLITE_PATH || "./data/dev.sqlite");
}

const sql = await openDatabase();
const pending = new Set<Promise<unknown>>();
const platform: Platform = {
  runtime: "node",
  sql,
  config: readConfig(env),
  defer(task) {
    const tracked = task.catch((error: unknown) => {
      log("error", "background.failed", { message: error instanceof Error ? error.message : String(error) });
    });
    pending.add(tracked);
    void tracked.finally(() => pending.delete(tracked));
  },
};

// REDIS_URL (OmzzaCloud Cache — Valkey / Redis): products cache + BullMQ queue "shop-orders" (worker இதே process-இல்)
const closers: Array<() => Promise<unknown>> = [];
if (env.REDIS_URL) {
  const { Redis } = await import("ioredis");
  const { Queue, Worker } = await import("bullmq");
  const redis = new Redis(env.REDIS_URL, { maxRetriesPerRequest: null, lazyConnect: false });
  redis.on("error", (error) => log("warn", "cache.error", { message: error.message }));
  platform.cache = {
    get: (key) => redis.get(key),
    set: (key, value, ttl) => redis.set(key, value, "EX", ttl),
    del: (key) => redis.del(key),
  };
  const connection = { url: env.REDIS_URL };
  const queue = new Queue("shop-orders", { connection, defaultJobOptions: { removeOnComplete: 200, removeOnFail: 500, attempts: 3 } });
  platform.jobs = { enqueue: (name, data) => queue.add(name, data) };
  // போலி "உறுதிப்படுத்தல் மின்னஞ்சல்" — உண்மையான email இல்லை; log மட்டும் (OmzzaCloud Queues-இல் job நிலைகள் தெரியும்)
  const worker = new Worker("shop-orders", async (job) => {
    await new Promise((r) => setTimeout(r, 200));
    log("info", "jobs.order_placed", { jobId: job.id, orderId: job.data?.orderId });
    return { confirmed: true };
  }, { connection, concurrency: 4 });
  worker.on("failed", (job, error) => log("warn", "jobs.failed", { jobId: job?.id, message: error.message }));
  closers.push(() => worker.close(), () => queue.close(), () => redis.quit());
}

const app = createApp(() => platform);

if (env.STATIC_DIR) {
  const spa = serveStatic({ root: env.STATIC_DIR, path: "index.html" });
  app.use("/*", serveStatic({ root: env.STATIC_DIR }));
  // SPA fallback — /api/* தவிர (தெரியாத API path-க்கு JSON 404 வர வேண்டும்)
  app.get("*", (c, next) => (c.req.path.startsWith("/api/") ? next() : spa(c, next)));
}

const port = Number(env.PORT || 3000);
const hostname = env.HOST || "127.0.0.1";
const server = serve({ fetch: app.fetch, port, hostname }, (info) => {
  log("info", "server.started", { port: info.port, hostname, database: sql.kind, static: Boolean(env.STATIC_DIR) });
});

// systemd / pm2 / docker stop → பின்னணிக் கட்டணங்கள் முடியும் வரை காத்திருந்து மூடுதல்
let closing = false;
async function shutdown(signal: string) {
  if (closing) return;
  closing = true;
  log("info", "server.stopping", { signal, pendingTasks: pending.size });
  server.close();
  await Promise.race([Promise.allSettled([...pending]), new Promise((r) => setTimeout(r, 10_000))]);
  await Promise.allSettled(closers.map((close) => close()));
  await sql.close();
  process.exit(0);
}
process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));
