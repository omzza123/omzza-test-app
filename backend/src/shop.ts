// கடையின் business logic — runtime-ஐச் சாராதது (Platform மூலம் மட்டும்).
import { ConstraintError, type Sql } from "./db/sql.js";
import { log, maskEmail } from "./log.js";
import { charge } from "./payment.js";
import type { Platform } from "./platform.js";

export interface Product {
  id: string;
  name: string;
  description: string;
  category: string;
  price_paise: number;
  stock: number;
  image_key: string | null;
}

export type OrderStatus = "pending" | "paid" | "payment_failed" | "error";

export interface Order {
  id: string;
  customer_name: string;
  customer_email: string;
  total_paise: number;
  status: OrderStatus;
  payment_ref: string | null;
  failure_reason: string | null;
  created_at: string;
  updated_at: string;
}

export interface OrderItem {
  product_id: string;
  name: string;
  quantity: number;
  unit_price_paise: number;
}

export class ShopError extends Error {
  constructor(
    readonly status: 400 | 404 | 409,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/;

export const orderChannel = (orderId: string) => `order-${orderId}`;

export function listProducts(sql: Sql): Promise<Product[]> {
  return sql.all<Product>(
    "SELECT id, name, description, category, price_paise, stock, image_key FROM products ORDER BY category, name",
  );
}

export function getProduct(sql: Sql, id: string): Promise<Product | null> {
  return sql.first<Product>(
    "SELECT id, name, description, category, price_paise, stock, image_key FROM products WHERE id = ?",
    [id],
  );
}

interface OrderInput {
  name: string;
  email: string;
  items: { productId: string; quantity: number }[];
}

function parseOrderInput(body: unknown): OrderInput {
  const b = (body ?? {}) as Record<string, unknown>;
  const customer = (b.customer ?? {}) as Record<string, unknown>;
  const name = typeof customer.name === "string" ? customer.name.trim() : "";
  const email = typeof customer.email === "string" ? customer.email.trim().toLowerCase() : "";
  if (name.length < 1 || name.length > 80) throw new ShopError(400, "invalid_name", "Enter a name (1-80 characters).");
  if (!EMAIL.test(email)) throw new ShopError(400, "invalid_email", "Enter a valid email address.");
  if (!Array.isArray(b.items) || b.items.length < 1 || b.items.length > 20) {
    throw new ShopError(400, "invalid_items", "An order needs 1-20 items.");
  }
  const merged = new Map<string, number>();
  for (const raw of b.items as unknown[]) {
    const item = (raw ?? {}) as Record<string, unknown>;
    const productId = typeof item.productId === "string" ? item.productId : "";
    const quantity = item.quantity;
    if (!productId || typeof quantity !== "number" || !Number.isInteger(quantity) || quantity < 1 || quantity > 10) {
      throw new ShopError(400, "invalid_items", "Each item needs a product and a quantity between 1 and 10.");
    }
    merged.set(productId, (merged.get(productId) ?? 0) + quantity);
  }
  for (const quantity of merged.values()) {
    if (quantity > 10) throw new ShopError(400, "invalid_items", "At most 10 of the same product per order.");
  }
  return { name, email, items: [...merged].map(([productId, quantity]) => ({ productId, quantity })) };
}

/** Order உருவாக்கம்: stock ஒதுக்கீடு உடனே (atomic), கட்டணம் பின்னணியில் (defer). */
export async function createOrder(platform: Platform, body: unknown): Promise<Order> {
  const input = parseOrderInput(body);
  const { sql } = platform;
  const ids = input.items.map((i) => i.productId);
  const products = await sql.all<Product>(
    `SELECT id, name, price_paise, stock FROM products WHERE id IN (${ids.map(() => "?").join(", ")})`,
    ids,
  );
  const byId = new Map(products.map((p) => [p.id, p]));
  const missing = ids.filter((id) => !byId.has(id));
  if (missing.length) throw new ShopError(400, "unknown_product", `Unknown product: ${missing.join(", ")}`);

  const total = input.items.reduce((sum, i) => sum + byId.get(i.productId)!.price_paise * i.quantity, 0);
  const now = new Date().toISOString();
  const order: Order = {
    id: crypto.randomUUID(),
    customer_name: input.name,
    customer_email: input.email,
    total_paise: total,
    status: "pending",
    payment_ref: null,
    failure_reason: null,
    created_at: now,
    updated_at: now,
  };

  try {
    await sql.atomic([
      {
        sql: `INSERT INTO orders (id, customer_name, customer_email, total_paise, status, created_at, updated_at)
              VALUES (?, ?, ?, ?, 'pending', ?, ?)`,
        params: [order.id, order.customer_name, order.customer_email, total, now, now],
      },
      ...input.items.flatMap((i) => [
        {
          sql: "INSERT INTO order_items (order_id, product_id, quantity, unit_price_paise) VALUES (?, ?, ?, ?)",
          params: [order.id, i.productId, i.quantity, byId.get(i.productId)!.price_paise],
        },
        // stock < 0 ஆனால் CHECK constraint → முழு transaction rollback → ConstraintError
        { sql: "UPDATE products SET stock = stock - ? WHERE id = ?", params: [i.quantity, i.productId] },
      ]),
    ]);
  } catch (error) {
    if (error instanceof ConstraintError) {
      const short = input.items.filter((i) => byId.get(i.productId)!.stock < i.quantity).map((i) => i.productId);
      log("warn", "order.out_of_stock", { products: short, customer: maskEmail(input.email) });
      throw new ShopError(409, "out_of_stock", "Some items are out of stock. Update your cart and try again.");
    }
    throw error;
  }

  log("info", "order.created", { orderId: order.id, totalPaise: total, items: input.items.length, customer: maskEmail(input.email) });
  platform.defer(processPayment(platform, order, input.items));
  return order;
}

async function processPayment(platform: Platform, order: Order, items: OrderInput["items"]): Promise<void> {
  const { sql, config } = platform;
  const started = Date.now();
  let status: OrderStatus;
  let reason: string | null = null;
  let reference: string | null = null;
  try {
    const result = await charge(order.customer_email, config.paymentDelayMs, config.paymentDeclineRate);
    if (result.ok) {
      status = "paid";
      reference = result.reference;
    } else {
      status = "payment_failed";
      reason = result.reason;
    }
  } catch (error) {
    status = "error";
    reason = "payment_exception";
    log("error", "payment.exception", { orderId: order.id, message: error instanceof Error ? error.message : String(error) });
  }

  const now = new Date().toISOString();
  const update = {
    sql: "UPDATE orders SET status = ?, payment_ref = ?, failure_reason = ?, updated_at = ? WHERE id = ? AND status = 'pending'",
    params: [status, reference, reason, now, order.id],
  };
  try {
    if (status === "paid") {
      await sql.atomic([update]);
    } else {
      // கட்டணம் தோல்வி → ஒதுக்கிய stock திரும்ப
      await sql.atomic([
        update,
        ...items.map((i) => ({ sql: "UPDATE products SET stock = stock + ? WHERE id = ?", params: [i.quantity, i.productId] })),
      ]);
    }
  } catch (error) {
    log("error", "order.update_failed", { orderId: order.id, message: error instanceof Error ? error.message : String(error) });
    return;
  }

  const durationMs = Date.now() - started;
  if (status === "paid") log("info", "payment.succeeded", { orderId: order.id, totalPaise: order.total_paise, durationMs });
  else if (status === "payment_failed") log("warn", "payment.declined", { orderId: order.id, reason, durationMs });

  if (platform.realtime) {
    await platform.realtime.publish(orderChannel(order.id), { orderId: order.id, status }).catch((error: unknown) => {
      log("warn", "realtime.publish_failed", { orderId: order.id, message: error instanceof Error ? error.message : String(error) });
    });
  }
}

export async function getOrder(sql: Sql, id: string): Promise<(Order & { items: OrderItem[] }) | null> {
  const order = await sql.first<Order>("SELECT * FROM orders WHERE id = ?", [id]);
  if (!order) return null;
  const items = await sql.all<OrderItem>(
    `SELECT oi.product_id, p.name, oi.quantity, oi.unit_price_paise
       FROM order_items oi JOIN products p ON p.id = oi.product_id
      WHERE oi.order_id = ? ORDER BY p.name`,
    [id],
  );
  return { ...order, customer_email: maskEmail(order.customer_email), items };
}

export async function recentOrders(sql: Sql, limit: number) {
  const rows = await sql.all<Order>(
    "SELECT id, customer_name, customer_email, total_paise, status, failure_reason, created_at FROM orders ORDER BY created_at DESC LIMIT ?",
    [limit],
  );
  return rows.map((o) => ({ ...o, customer_email: maskEmail(o.customer_email) }));
}

export interface DailyReport {
  day: string;
  orders_count: number;
  paid_count: number;
  failed_count: number;
  revenue_paise: number;
  generated_at: string;
}

/** UTC நாள் (YYYY-MM-DD) அறிக்கை — மீண்டும் ஓட்டினால் மேலெழுதும் (idempotent). */
export async function generateDailyReport(sql: Sql, day: string): Promise<DailyReport> {
  const start = `${day}T00:00:00.000Z`;
  const next = new Date(Date.parse(start) + 86_400_000).toISOString();
  const row = await sql.first<Record<string, number | string | null>>(
    `SELECT COUNT(*) AS orders_count,
            SUM(CASE WHEN status = 'paid' THEN 1 ELSE 0 END) AS paid_count,
            SUM(CASE WHEN status IN ('payment_failed', 'error') THEN 1 ELSE 0 END) AS failed_count,
            SUM(CASE WHEN status = 'paid' THEN total_paise ELSE 0 END) AS revenue_paise
       FROM orders WHERE created_at >= ? AND created_at < ?`,
    [start, next],
  );
  // PostgreSQL COUNT / SUM → bigint (string) அல்லது null; Number()-ஆக மாற்றுகிறோம்
  const n = (key: string) => Number(row?.[key] ?? 0);
  const report: DailyReport = {
    day,
    orders_count: n("orders_count"),
    paid_count: n("paid_count"),
    failed_count: n("failed_count"),
    revenue_paise: n("revenue_paise"),
    generated_at: new Date().toISOString(),
  };
  await sql.run(
    `INSERT INTO daily_reports (day, orders_count, paid_count, failed_count, revenue_paise, generated_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT (day) DO UPDATE SET orders_count = excluded.orders_count, paid_count = excluded.paid_count,
       failed_count = excluded.failed_count, revenue_paise = excluded.revenue_paise, generated_at = excluded.generated_at`,
    [report.day, report.orders_count, report.paid_count, report.failed_count, report.revenue_paise, report.generated_at],
  );
  log("info", "report.generated", { ...report });
  return report;
}

export function listReports(sql: Sql, limit: number): Promise<DailyReport[]> {
  return sql.all<DailyReport>("SELECT * FROM daily_reports ORDER BY day DESC LIMIT ?", [limit]);
}

/** Cron-க்கு: நேற்றைய (UTC) நாள். */
export function yesterdayUtc(now = new Date()): string {
  return new Date(now.getTime() - 86_400_000).toISOString().slice(0, 10);
}
