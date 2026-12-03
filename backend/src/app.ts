// Hono routes — Edge (index.ts), Node (server.ts) இரண்டும் இதே app-ஐப் பயன்படுத்தும்.
import { Hono, type Context } from "hono";
import { cors } from "hono/cors";
import { ensureSchema } from "./db/schema.js";
import { log } from "./log.js";
import type { Platform } from "./platform.js";
import {
  ShopError,
  createOrder,
  generateDailyReport,
  getOrder,
  getProduct,
  listProducts,
  listReports,
  orderChannel,
  recentOrders,
  yesterdayUtc,
} from "./shop.js";

type Env = { Variables: { platform: Platform; requestId: string } };
export type PlatformResolver = (c: Context) => Platform | Promise<Platform>;

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const PRODUCTS_KEY = "shop:products:v1";

function safeEqual(a: string, b: string): boolean {
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return diff === 0;
}

const clampInt = (value: string | undefined, fallback: number, min: number, max: number) => {
  const n = Number.parseInt(value ?? "", 10);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
};

export function createApp(resolve: PlatformResolver) {
  const app = new Hono<Env>();

  // Request id + platform + schema; ஒவ்வொரு request-க்கும் ஒரு access log வரி
  app.use("/api/*", async (c, next) => {
    const started = Date.now();
    const requestId = c.req.header("x-request-id")?.slice(0, 64) || crypto.randomUUID();
    c.set("requestId", requestId);
    const platform = await resolve(c);
    c.set("platform", platform);
    await ensureSchema(platform.sql);
    await next();
    c.header("x-request-id", requestId);
    const status = c.res.status;
    const level = status >= 500 ? "error" : status >= 400 ? "warn" : c.req.path === "/api/health" ? "debug" : "info";
    log(level, "http.request", { method: c.req.method, path: c.req.path, status, durationMs: Date.now() - started, requestId });
  });

  // Edge Static frontend வேறு origin-இல் இருந்தால் மட்டும் (CORS_ORIGINS)
  app.use("/api/*", async (c, next) => {
    const allowed = c.get("platform").config.corsOrigins;
    if (!allowed.length) return next();
    return cors({ origin: (origin) => (allowed.includes(origin) ? origin : null), maxAge: 600 })(c, next);
  });

  app.onError((error, c) => {
    if (error instanceof ShopError) return c.json({ error: error.code, message: error.message }, error.status);
    const requestId = c.get("requestId");
    log("error", "http.unhandled", {
      method: c.req.method,
      path: c.req.path,
      requestId,
      message: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack?.split("\n").slice(0, 6).join(" | ") : undefined,
    });
    return c.json({ error: "internal_error", message: "Something went wrong.", requestId }, 500);
  });

  app.notFound((c) => c.json({ error: "not_found", message: "Not found." }, 404));

  // ── Diagnostics ────────────────────────────────────────────────────────────
  app.get("/api/health", (c) => {
    const { runtime, config } = c.get("platform");
    return c.json({
      status: "ok",
      runtime,
      deploymentId: config.deploymentId || null,
      commit: config.commitSha ? config.commitSha.slice(0, 7) : null,
      time: new Date().toISOString(),
    });
  });

  app.get("/api/diagnostics/env", (c) => {
    const p = c.get("platform");
    return c.json({
      runtime: p.runtime,
      database: p.sql.kind,
      bindings: { DB: p.sql.kind === "edge-db", BUCKET: Boolean(p.bucket), REALTIME: Boolean(p.realtime) },
      // பெயர்களும் உள்ளதா என்பதும் மட்டும் — மதிப்புகள் ஒருபோதும் இல்லை
      keys: p.config.presentKeys,
    });
  });

  app.get("/api/diagnostics/db", async (c) => {
    const { sql } = c.get("platform");
    const started = Date.now();
    const counts = await sql.first<Record<string, number | string>>(
      "SELECT (SELECT COUNT(*) FROM products) AS products, (SELECT COUNT(*) FROM orders) AS orders",
    );
    return c.json({
      database: sql.kind,
      latencyMs: Date.now() - started,
      products: Number(counts?.products ?? 0),
      orders: Number(counts?.orders ?? 0),
    });
  });

  app.get("/api/diagnostics/slow", async (c) => {
    const ms = clampInt(c.req.query("ms"), 2000, 0, 10_000);
    await new Promise((resolve) => setTimeout(resolve, ms));
    if (ms >= 1000) log("warn", "diagnostics.slow_request", { ms, requestId: c.get("requestId") });
    return c.json({ sleptMs: ms });
  });

  app.get("/api/diagnostics/error", () => {
    throw new Error("Intentional test error from /api/diagnostics/error");
  });

  app.post("/api/diagnostics/log", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { level?: string; message?: string };
    const level = body.level === "error" || body.level === "warn" || body.level === "debug" ? body.level : "info";
    const message = String(body.message ?? "test log line").slice(0, 500);
    log(level, "diagnostics.manual", { message, requestId: c.get("requestId") });
    return c.json({ logged: true, level });
  });

  // ── Products ───────────────────────────────────────────────────────────────
  // Cache (REDIS_URL): products பட்டியல் 15 s — `x-cache: hit | miss` (சோதனைக்கு); order-க்குப் பின் நீக்கம் (stock மாறும்)
  app.get("/api/products", async (c) => {
    const { sql, cache } = c.get("platform");
    const cached = cache ? await cache.get(PRODUCTS_KEY).catch(() => null) : null;
    if (cached) return c.body(cached, 200, { "content-type": "application/json", "x-cache": "hit" });
    const body = JSON.stringify({ products: await listProducts(sql) });
    if (cache) await cache.set(PRODUCTS_KEY, body, 15).catch(() => undefined);
    return c.body(body, 200, { "content-type": "application/json", "x-cache": cache ? "miss" : "off" });
  });

  app.get("/api/products/:id", async (c) => {
    const product = await getProduct(c.get("platform").sql, c.req.param("id"));
    if (!product) throw new ShopError(404, "not_found", "Product not found.");
    return c.json({ product });
  });

  // Bucket-இல் `products/<id>.jpg` (அல்லது image_key) — இல்லையெனில் 404, frontend placeholder காட்டும்
  app.get("/api/products/:id/image", async (c) => {
    const { sql, bucket } = c.get("platform");
    const product = await getProduct(sql, c.req.param("id"));
    if (!product || !bucket) return c.body(null, 404, { "cache-control": "public, max-age=300" });
    const object = await bucket.get(product.image_key || `products/${product.id}.jpg`);
    if (!object) return c.body(null, 404, { "cache-control": "public, max-age=300" });
    return new Response(object.body, {
      headers: {
        "content-type": object.headers.get("content-type") || "image/jpeg",
        "cache-control": "public, max-age=3600",
      },
    });
  });

  // ── Orders ─────────────────────────────────────────────────────────────────
  app.post("/api/orders", async (c) => {
    const body = await c.req.json().catch(() => {
      throw new ShopError(400, "invalid_json", "Request body must be JSON.");
    });
    const platform = c.get("platform");
    const order = await createOrder(platform, body);
    // Stock மாறியது → products cache நீக்கம்; order உறுதிப்படுத்தல் queue-இல் (REDIS_URL இருந்தால்)
    await platform.cache?.del(PRODUCTS_KEY).catch(() => undefined);
    await platform.jobs?.enqueue("order-placed", { orderId: order.id, totalPaise: order.total_paise }).catch((error: unknown) => {
      log("warn", "jobs.enqueue_failed", { message: error instanceof Error ? error.message : String(error) });
    });
    return c.json({ order: { id: order.id, status: order.status, total_paise: order.total_paise } }, 201);
  });

  app.get("/api/orders", async (c) => {
    const limit = clampInt(c.req.query("limit"), 20, 1, 100);
    return c.json({ orders: await recentOrders(c.get("platform").sql, limit) });
  });

  app.get("/api/orders/:id", async (c) => {
    const order = await getOrder(c.get("platform").sql, c.req.param("id"));
    if (!order) throw new ShopError(404, "not_found", "Order not found.");
    return c.json({ order });
  });

  // Order நிலை live updates — Realtime இல்லையெனில் frontend polling செய்யும்
  app.get("/api/orders/:id/live", async (c) => {
    const { realtime, sql } = c.get("platform");
    const id = c.req.param("id");
    if (!(await sql.first("SELECT id FROM orders WHERE id = ?", [id]))) throw new ShopError(404, "not_found", "Order not found.");
    if (!realtime) return c.json({ mode: "poll", intervalMs: 2000 });
    const channel = orderChannel(id);
    const token = await realtime.token(channel, 900);
    return c.json({ mode: "realtime", url: realtime.url(channel, token) });
  });

  // ── Reports / cron ─────────────────────────────────────────────────────────
  app.get("/api/reports", async (c) => {
    const limit = clampInt(c.req.query("limit"), 14, 1, 90);
    return c.json({ reports: await listReports(c.get("platform").sql, limit) });
  });

  // BYOS: system cron `curl -H "Authorization: Bearer $CRON_SECRET"`; Edge: scheduled() (index.ts)
  app.post("/api/cron/daily-report", async (c) => {
    const { config, sql } = c.get("platform");
    const given = c.req.header("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
    if (!config.cronSecret || !safeEqual(given, config.cronSecret)) {
      log("warn", "cron.unauthorized", { requestId: c.get("requestId") });
      return c.json({ error: "unauthorized", message: "Unauthorized." }, 401);
    }
    const day = c.req.query("day") ?? yesterdayUtc();
    if (!DAY.test(day)) throw new ShopError(400, "invalid_day", "day must be YYYY-MM-DD.");
    return c.json({ report: await generateDailyReport(sql, day) });
  });

  return app;
}
