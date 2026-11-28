// Schema + seed data. DDL PostgreSQL, SQLite இரண்டிலும் ஓடும்படி எழுதப்பட்டது:
// ids = TEXT (app உருவாக்கும் UUID), நேரம் = ISO TEXT, பணம் = paise INTEGER.
import type { Sql } from "./sql.js";

const DDL = [
  `CREATE TABLE IF NOT EXISTS products (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    category TEXT NOT NULL DEFAULT 'general',
    price_paise INTEGER NOT NULL CHECK (price_paise >= 0),
    stock INTEGER NOT NULL CHECK (stock >= 0),
    image_key TEXT,
    created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS orders (
    id TEXT PRIMARY KEY,
    customer_name TEXT NOT NULL,
    customer_email TEXT NOT NULL,
    total_paise INTEGER NOT NULL CHECK (total_paise >= 0),
    status TEXT NOT NULL,
    payment_ref TEXT,
    failure_reason TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS orders_created_at ON orders (created_at)`,
  `CREATE TABLE IF NOT EXISTS order_items (
    order_id TEXT NOT NULL REFERENCES orders (id),
    product_id TEXT NOT NULL REFERENCES products (id),
    quantity INTEGER NOT NULL CHECK (quantity > 0),
    unit_price_paise INTEGER NOT NULL,
    PRIMARY KEY (order_id, product_id)
  )`,
  `CREATE TABLE IF NOT EXISTS daily_reports (
    day TEXT PRIMARY KEY,
    orders_count INTEGER NOT NULL,
    paid_count INTEGER NOT NULL,
    failed_count INTEGER NOT NULL,
    revenue_paise INTEGER NOT NULL,
    generated_at TEXT NOT NULL
  )`,
];

// [id, name, description, category, price (paise), stock]
// "lamp-brass" stock 2, "saree-handloom" stock 0 — out-of-stock நிகழ்வுகளை எளிதில் உருவாக்க.
const SEED: [string, string, string, string, number, number][] = [
  ["coffee-filter", "Filter Coffee Beans 500g", "Medium roast, 80:20 coffee-chicory blend.", "grocery", 42000, 120],
  ["tea-jasmine", "Jasmine Green Tea", "Loose leaf, 100g tin.", "grocery", 35000, 80],
  ["bottle-steel", "Steel Water Bottle 1L", "Double-wall insulated, keeps cold for 24h.", "home", 89900, 45],
  ["lamp-brass", "Brass Oil Lamp", "Hand-polished, 6 inch.", "home", 149900, 2],
  ["kurta-cotton", "Cotton Kurta", "Breathable handloom cotton, sizes S-XL.", "fashion", 119900, 30],
  ["saree-handloom", "Handloom Silk Saree", "Limited weave, restock pending.", "fashion", 649900, 0],
  ["notebook-set", "Notebook Set (3)", "A5, 200 pages each, recycled paper.", "stationery", 24900, 200],
  ["mouse-wireless", "Wireless Mouse", "Silent clicks, 18-month battery.", "electronics", 79900, 60],
];

export async function migrate(sql: Sql): Promise<void> {
  for (const statement of DDL) await sql.run(statement);
  const now = new Date().toISOString();
  await sql.atomic(
    SEED.map(([id, name, description, category, price, stock]) => ({
      sql: `INSERT INTO products (id, name, description, category, price_paise, stock, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT (id) DO NOTHING`,
      params: [id, name, description, category, price, stock, now],
    })),
  );
}

/** ஒரு isolate / process-க்கு ஒருமுறை மட்டும் migrate (edge cold start-இலும்). */
const ready = new WeakMap<Sql, Promise<void>>();
export function ensureSchema(sql: Sql): Promise<void> {
  let promise = ready.get(sql);
  if (!promise) {
    promise = migrate(sql).catch((error) => {
      ready.delete(sql);
      throw error;
    });
    ready.set(sql, promise);
  }
  return promise;
}
