// in-memory SQLite (Edge Database-இன் அதே dialect) மீது முழு app சோதனை.
import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import { createApp } from "../src/app.js";
import { sqlite } from "../src/db/sqlite.js";
import { readConfig, type Platform } from "../src/platform.js";

let deferred: Promise<unknown>[];
let app: ReturnType<typeof createApp>;

function setup(env: Record<string, string> = {}) {
  deferred = [];
  const platform: Platform = {
    runtime: "node",
    sql: sqlite(":memory:"),
    config: readConfig({ PAYMENT_DELAY_MS: "0", PAYMENT_DECLINE_RATE: "0", ...env }),
    defer: (task) => void deferred.push(task),
  };
  app = createApp(() => platform);
}

const json = (body: unknown) => ({ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const order = (email: string, items: { productId: string; quantity: number }[]) =>
  app.request("/api/orders", json({ customer: { name: "Test User", email }, items }));
const stockOf = async (id: string) => ((await (await app.request(`/api/products/${id}`)).json()) as any).product.stock;

describe("omzza-test-app", () => {
  beforeEach(() => setup());

  it("health + seeded products", async () => {
    assert.equal((await app.request("/api/health")).status, 200);
    const { products } = (await (await app.request("/api/products")).json()) as any;
    assert.equal(products.length, 8);
  });

  it("paid order reduces stock and masks email", async () => {
    const res = await order("buyer+approve@example.com", [{ productId: "coffee-filter", quantity: 2 }]);
    assert.equal(res.status, 201);
    const { order: created } = (await res.json()) as any;
    assert.equal(created.status, "pending");
    assert.equal(created.total_paise, 84000);
    await Promise.all(deferred);
    const { order: done } = (await (await app.request(`/api/orders/${created.id}`)).json()) as any;
    assert.equal(done.status, "paid");
    assert.match(done.payment_ref, /^sim_[0-9a-f]{32}$/);
    assert.equal(done.customer_email, "b***@example.com");
    assert.equal(await stockOf("coffee-filter"), 118);
  });

  it("declined payment restores stock", async () => {
    const res = await order("buyer+decline@example.com", [{ productId: "lamp-brass", quantity: 2 }]);
    const { order: created } = (await res.json()) as any;
    assert.equal(await stockOf("lamp-brass"), 0);
    await Promise.all(deferred);
    const { order: done } = (await (await app.request(`/api/orders/${created.id}`)).json()) as any;
    assert.equal(done.status, "payment_failed");
    assert.equal(await stockOf("lamp-brass"), 2);
  });

  it("out of stock is atomic (409, nothing reserved)", async () => {
    const res = await order("a@example.com", [
      { productId: "coffee-filter", quantity: 1 },
      { productId: "saree-handloom", quantity: 1 },
    ]);
    assert.equal(res.status, 409);
    assert.equal(((await res.json()) as any).error, "out_of_stock");
    assert.equal(await stockOf("coffee-filter"), 120);
    const { orders } = (await (await app.request("/api/orders")).json()) as any;
    assert.equal(orders.length, 0);
  });

  it("validation errors", async () => {
    assert.equal((await order("not-an-email", [{ productId: "coffee-filter", quantity: 1 }])).status, 400);
    assert.equal((await order("a@example.com", [{ productId: "nope", quantity: 1 }])).status, 400);
    assert.equal((await order("a@example.com", [{ productId: "coffee-filter", quantity: 11 }])).status, 400);
  });

  it("payment exception marks order as error and restores stock", async () => {
    const { order: created } = (await (await order("x+crash@example.com", [{ productId: "notebook-set", quantity: 1 }])).json()) as any;
    await Promise.all(deferred);
    const { order: done } = (await (await app.request(`/api/orders/${created.id}`)).json()) as any;
    assert.equal(done.status, "error");
    assert.equal(await stockOf("notebook-set"), 200);
  });

  it("unhandled error returns 500 with request id", async () => {
    const res = await app.request("/api/diagnostics/error");
    assert.equal(res.status, 500);
    assert.ok(((await res.json()) as any).requestId);
  });

  it("env diagnostics never return values", async () => {
    setup({ CRON_SECRET: "super-secret-value-123" });
    const text = await (await app.request("/api/diagnostics/env")).text();
    assert.ok(!text.includes("super-secret-value-123"));
    assert.equal(JSON.parse(text).keys.CRON_SECRET, true);
  });

  it("cron endpoint requires the secret and builds the report", async () => {
    setup({ CRON_SECRET: "s3cret-token-abcdef" });
    const day = new Date().toISOString().slice(0, 10);
    const { order: created } = (await (await order("p+approve@example.com", [{ productId: "tea-jasmine", quantity: 1 }])).json()) as any;
    await Promise.all(deferred);
    assert.ok(created.id);
    assert.equal((await app.request(`/api/cron/daily-report?day=${day}`, { method: "POST" })).status, 401);
    const res = await app.request(`/api/cron/daily-report?day=${day}`, {
      method: "POST",
      headers: { authorization: "Bearer s3cret-token-abcdef" },
    });
    assert.equal(res.status, 200);
    const { report } = (await res.json()) as any;
    assert.deepEqual([report.orders_count, report.paid_count, report.revenue_paise], [1, 1, 35000]);
  });

  it("cron endpoint is disabled without a secret", async () => {
    assert.equal((await app.request("/api/cron/daily-report", { method: "POST", headers: { authorization: "Bearer " } })).status, 401);
  });
});

describe("cache + queue (REDIS_URL)", () => {
  it("products come from the cache after the first read; an order clears it and queues a confirmation", async () => {
    const store = new Map<string, string>();
    const jobs: { name: string; data: Record<string, unknown> }[] = [];
    const platform: Platform = {
      runtime: "node",
      sql: sqlite(":memory:"),
      config: readConfig({ PAYMENT_DELAY_MS: "0", PAYMENT_DECLINE_RATE: "0" }),
      defer: () => undefined,
      cache: { get: async (k) => store.get(k) ?? null, set: async (k, v) => store.set(k, v), del: async (k) => store.delete(k) },
      jobs: { enqueue: async (name, data) => jobs.push({ name, data }) },
    };
    app = createApp(() => platform);
    assert.equal((await app.request("/api/products")).headers.get("x-cache"), "miss");
    assert.equal((await app.request("/api/products")).headers.get("x-cache"), "hit");
    const res = await order("buyer+approve@example.com", [{ productId: "coffee-filter", quantity: 1 }]);
    assert.equal(res.status, 201);
    const { order: created } = (await res.json()) as any;
    assert.equal((await app.request("/api/products")).headers.get("x-cache"), "miss");
    assert.deepEqual(jobs, [{ name: "order-placed", data: { orderId: created.id, totalPaise: created.total_paise } }]);
  });

  it("without REDIS_URL nothing changes", async () => {
    setup();
    assert.equal((await app.request("/api/products")).headers.get("x-cache"), "off");
  });
});
