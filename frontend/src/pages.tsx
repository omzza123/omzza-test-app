import { useCallback, useEffect, useState, type FormEvent } from "react";
import { ApiError, api, imageUrl, rupees, type DailyReport, type Order, type OrderSummary, type Product } from "./api";
import type { useCart } from "./cart";

type CartApi = ReturnType<typeof useCart>;

function useLoad<T>(load: () => Promise<T>, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reload = useCallback(() => {
    setError(null);
    load().then(setData, (e: unknown) => setError(e instanceof Error ? e.message : String(e)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  useEffect(reload, [reload]);
  return { data, error, reload };
}

const STATUS_LABEL: Record<string, string> = {
  pending: "Processing payment",
  paid: "Paid",
  payment_failed: "Payment failed",
  error: "Error",
};

function Status({ status }: { status: string }) {
  return <span className={`status status-${status}`}>{STATUS_LABEL[status] ?? status}</span>;
}

function ErrorBox({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="alert alert-error" role="alert">
      <span>{message}</span>
      {onRetry && (
        <button className="btn btn-small" onClick={onRetry}>
          Retry
        </button>
      )}
    </div>
  );
}

function ProductImage({ product }: { product: Product }) {
  const [failed, setFailed] = useState(false);
  if (failed) {
    const hue = [...product.id].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) % 360, 7);
    return (
      <div className="product-image placeholder" style={{ background: `hsl(${hue} 45% 88%)`, color: `hsl(${hue} 45% 30%)` }}>
        {product.name
          .split(" ")
          .slice(0, 2)
          .map((w) => w[0])
          .join("")}
      </div>
    );
  }
  return <img className="product-image" src={imageUrl(product.id)} alt="" loading="lazy" onError={() => setFailed(true)} />;
}

// ── Shop ───────────────────────────────────────────────────────────────────
export function ShopPage({ cart }: { cart: CartApi }) {
  const { data, error, reload } = useLoad(() => api<{ products: Product[] }>("/api/products"));
  if (error) return <ErrorBox message={error} onRetry={reload} />;
  if (!data) return <p className="muted">Loading products…</p>;
  return (
    <>
      <h1>Products</h1>
      <div className="grid">
        {data.products.map((p) => {
          const inCart = cart.cart[p.id] ?? 0;
          const soldOut = p.stock === 0;
          return (
            <article key={p.id} className="card product">
              <ProductImage product={p} />
              <div className="product-body">
                <span className="chip">{p.category}</span>
                <h2>{p.name}</h2>
                <p className="muted">{p.description}</p>
                <div className="product-footer">
                  <strong>{rupees(p.price_paise)}</strong>
                  <span className={p.stock <= 3 ? "stock low" : "stock"}>{soldOut ? "Out of stock" : `${p.stock} left`}</span>
                </div>
                <button className="btn" disabled={soldOut || inCart >= 10} onClick={() => cart.add(p.id)}>
                  {inCart ? `Add another (${inCart} in cart)` : "Add to cart"}
                </button>
              </div>
            </article>
          );
        })}
      </div>
    </>
  );
}

// ── Cart + checkout ────────────────────────────────────────────────────────
export function CartPage({ cart }: { cart: CartApi }) {
  const { data, error, reload } = useLoad(() => api<{ products: Product[] }>("/api/products"));
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  if (error) return <ErrorBox message={error} onRetry={reload} />;
  if (!data) return <p className="muted">Loading cart…</p>;

  const byId = new Map(data.products.map((p) => [p.id, p]));
  const lines = Object.entries(cart.cart)
    .map(([id, quantity]) => ({ product: byId.get(id), quantity }))
    .filter((l): l is { product: Product; quantity: number } => Boolean(l.product));
  const total = lines.reduce((sum, l) => sum + l.product.price_paise * l.quantity, 0);

  async function checkout(event: FormEvent) {
    event.preventDefault();
    setSubmitting(true);
    setSubmitError(null);
    try {
      const { order } = await api<{ order: { id: string } }>("/api/orders", {
        method: "POST",
        body: JSON.stringify({
          customer: { name, email },
          items: lines.map((l) => ({ productId: l.product.id, quantity: l.quantity })),
        }),
      });
      cart.clear();
      window.location.hash = `#/orders/${order.id}`;
    } catch (e) {
      setSubmitError(e instanceof ApiError || e instanceof Error ? e.message : String(e));
      if (e instanceof ApiError && e.code === "out_of_stock") reload();
    } finally {
      setSubmitting(false);
    }
  }

  if (!lines.length) {
    return (
      <>
        <h1>Cart</h1>
        <p className="muted">
          Your cart is empty. <a href="#/">Browse products</a>
        </p>
      </>
    );
  }

  return (
    <>
      <h1>Cart</h1>
      <div className="checkout">
        <div className="card">
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Product</th>
                  <th>Price</th>
                  <th>Qty</th>
                  <th>Subtotal</th>
                </tr>
              </thead>
              <tbody>
                {lines.map(({ product, quantity }) => (
                  <tr key={product.id}>
                    <td>
                      {product.name}
                      {product.stock < quantity && <div className="stock low">Only {product.stock} in stock</div>}
                    </td>
                    <td>{rupees(product.price_paise)}</td>
                    <td>
                      <div className="qty">
                        <button className="btn btn-small" aria-label="Decrease" onClick={() => cart.setQuantity(product.id, quantity - 1)}>
                          −
                        </button>
                        <span>{quantity}</span>
                        <button
                          className="btn btn-small"
                          aria-label="Increase"
                          disabled={quantity >= 10}
                          onClick={() => cart.setQuantity(product.id, quantity + 1)}
                        >
                          +
                        </button>
                      </div>
                    </td>
                    <td>{rupees(product.price_paise * quantity)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="total">
            Total <strong>{rupees(total)}</strong>
          </p>
        </div>

        <form className="card form" onSubmit={checkout}>
          <h2>Checkout</h2>
          <label>
            Name
            <input value={name} onChange={(e) => setName(e.target.value)} required maxLength={80} autoComplete="name" />
          </label>
          <label>
            Email
            <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="email" />
          </label>
          <p className="hint">
            Test tags in the email: <code>you+approve@…</code> always pays, <code>+decline</code> always fails, <code>+slow</code>{" "}
            takes 6 s, <code>+crash</code> raises an error.
          </p>
          {submitError && <ErrorBox message={submitError} />}
          <button className="btn btn-primary" disabled={submitting}>
            {submitting ? "Placing order…" : `Pay ${rupees(total)} (simulated)`}
          </button>
        </form>
      </div>
    </>
  );
}

// ── One order (live status) ────────────────────────────────────────────────
export function OrderPage({ id }: { id: string }) {
  const [order, setOrder] = useState<Order | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<"realtime" | "poll" | null>(null);

  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let socket: WebSocket | undefined;

    const fetchOrder = async () => {
      try {
        const { order } = await api<{ order: Order }>(`/api/orders/${id}`);
        if (stopped) return order;
        setOrder(order);
        setError(null);
        return order;
      } catch (e) {
        if (!stopped) setError(e instanceof Error ? e.message : String(e));
        return null;
      }
    };
    const poll = async (intervalMs: number) => {
      const current = await fetchOrder();
      if (!stopped && (!current || current.status === "pending")) timer = setTimeout(() => poll(intervalMs), intervalMs);
    };

    (async () => {
      const first = await fetchOrder();
      if (stopped || !first || first.status !== "pending") return;
      try {
        const live = await api<{ mode: "realtime"; url: string } | { mode: "poll"; intervalMs: number }>(`/api/orders/${id}/live`);
        if (stopped) return;
        if (live.mode === "realtime") {
          setMode("realtime");
          socket = new WebSocket(live.url);
          socket.onmessage = () => void fetchOrder(); // செய்தி வந்தால் சமீபத்திய நிலையை மீண்டும் படி
          socket.onerror = () => {
            setMode("poll");
            void poll(2000);
          };
          timer = setTimeout(() => void poll(3000), 3000); // socket அமைதியாகத் தோற்றாலும் நிலை புதுப்பிக்க
        } else {
          setMode("poll");
          void poll(live.intervalMs);
        }
      } catch {
        setMode("poll");
        void poll(2000);
      }
    })();

    return () => {
      stopped = true;
      clearTimeout(timer);
      socket?.close();
    };
  }, [id]);

  if (error && !order) return <ErrorBox message={error} />;
  if (!order) return <p className="muted">Loading order…</p>;
  return (
    <>
      <h1>Order</h1>
      <div className="card order">
        <div className="order-head">
          <code className="order-id">{order.id}</code>
          <Status status={order.status} />
        </div>
        {order.status === "pending" && (
          <p className="muted">Waiting for the payment result{mode ? ` (${mode === "realtime" ? "live" : "polling"})` : ""}…</p>
        )}
        {order.failure_reason && <p className="alert alert-error">Reason: {order.failure_reason.replace(/_/g, " ")}</p>}
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Product</th>
                <th>Qty</th>
                <th>Price</th>
              </tr>
            </thead>
            <tbody>
              {order.items.map((i) => (
                <tr key={i.product_id}>
                  <td>{i.name}</td>
                  <td>{i.quantity}</td>
                  <td>{rupees(i.unit_price_paise * i.quantity)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="total">
          Total <strong>{rupees(order.total_paise)}</strong>
        </p>
        <dl className="meta">
          <dt>Customer</dt>
          <dd>
            {order.customer_name} ({order.customer_email})
          </dd>
          <dt>Placed</dt>
          <dd>{new Date(order.created_at).toLocaleString()}</dd>
          {order.payment_ref && (
            <>
              <dt>Payment ref</dt>
              <dd>
                <code>{order.payment_ref}</code>
              </dd>
            </>
          )}
        </dl>
      </div>
    </>
  );
}

// ── Recent orders ──────────────────────────────────────────────────────────
export function OrdersPage() {
  const { data, error, reload } = useLoad(() => api<{ orders: OrderSummary[] }>("/api/orders?limit=50"));
  return (
    <>
      <div className="page-head">
        <h1>Recent orders</h1>
        <button className="btn btn-small" onClick={reload}>
          Refresh
        </button>
      </div>
      {error && <ErrorBox message={error} onRetry={reload} />}
      {!data && !error && <p className="muted">Loading…</p>}
      {data && !data.orders.length && <p className="muted">No orders yet.</p>}
      {data && data.orders.length > 0 && (
        <div className="card table-wrap">
          <table>
            <thead>
              <tr>
                <th>Placed</th>
                <th>Customer</th>
                <th>Total</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {data.orders.map((o) => (
                <tr key={o.id}>
                  <td>
                    <a href={`#/orders/${o.id}`}>{new Date(o.created_at).toLocaleString()}</a>
                  </td>
                  <td>{o.customer_email}</td>
                  <td>{rupees(o.total_paise)}</td>
                  <td>
                    <Status status={o.status} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

// ── Daily reports (cron output) ────────────────────────────────────────────
export function ReportsPage() {
  const { data, error, reload } = useLoad(() => api<{ reports: DailyReport[] }>("/api/reports"));
  return (
    <>
      <div className="page-head">
        <h1>Daily sales reports</h1>
        <button className="btn btn-small" onClick={reload}>
          Refresh
        </button>
      </div>
      <p className="muted">Generated by the scheduled job for the previous UTC day.</p>
      {error && <ErrorBox message={error} onRetry={reload} />}
      {data && !data.reports.length && <p className="muted">No reports yet — the scheduled job has not run.</p>}
      {data && data.reports.length > 0 && (
        <div className="card table-wrap">
          <table>
            <thead>
              <tr>
                <th>Day</th>
                <th>Orders</th>
                <th>Paid</th>
                <th>Failed</th>
                <th>Revenue</th>
              </tr>
            </thead>
            <tbody>
              {data.reports.map((r) => (
                <tr key={r.day}>
                  <td>{r.day}</td>
                  <td>{r.orders_count}</td>
                  <td>{r.paid_count}</td>
                  <td>{r.failed_count}</td>
                  <td>{rupees(r.revenue_paise)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

// ── Diagnostics ────────────────────────────────────────────────────────────
type Check = { label: string; path: string; method?: "GET" | "POST"; body?: unknown };
const CHECKS: Check[] = [
  { label: "Health", path: "/api/health" },
  { label: "Environment", path: "/api/diagnostics/env" },
  { label: "Database", path: "/api/diagnostics/db" },
  { label: "Slow request (2 s)", path: "/api/diagnostics/slow?ms=2000" },
  { label: "Server error (500)", path: "/api/diagnostics/error" },
  { label: "Write a warning log", path: "/api/diagnostics/log", method: "POST", body: { level: "warn", message: "manual warning from diagnostics page" } },
];

export function DiagnosticsPage() {
  const [results, setResults] = useState<Record<string, { status: number | string; ms: number; body: string }>>({});

  async function run(check: Check) {
    const started = performance.now();
    try {
      const response = await fetch(`${(import.meta.env.VITE_API_BASE_URL ?? "").replace(/\/+$/, "")}${check.path}`, {
        method: check.method ?? "GET",
        headers: { "content-type": "application/json" },
        body: check.body ? JSON.stringify(check.body) : undefined,
      });
      const text = await response.text();
      let pretty = text;
      try {
        pretty = JSON.stringify(JSON.parse(text), null, 2);
      } catch {
        /* JSON அல்ல */
      }
      setResults((r) => ({ ...r, [check.path]: { status: response.status, ms: Math.round(performance.now() - started), body: pretty } }));
    } catch (e) {
      setResults((r) => ({ ...r, [check.path]: { status: "network error", ms: Math.round(performance.now() - started), body: String(e) } }));
    }
  }

  return (
    <>
      <div className="page-head">
        <h1>Diagnostics</h1>
        <button className="btn btn-small" onClick={() => CHECKS.forEach((c) => void run(c))}>
          Run all
        </button>
      </div>
      <p className="muted">Each check calls the backend once and shows the raw response. Secrets are never returned.</p>
      <div className="diag">
        {CHECKS.map((check) => {
          const result = results[check.path];
          const ok = typeof result?.status === "number" && result.status < 400;
          return (
            <div key={check.path} className="card diag-item">
              <div className="diag-head">
                <div>
                  <strong>{check.label}</strong>
                  <div className="muted">
                    <code>
                      {check.method ?? "GET"} {check.path}
                    </code>
                  </div>
                </div>
                <button className="btn btn-small" onClick={() => void run(check)}>
                  Run
                </button>
              </div>
              {result && (
                <>
                  <p className={ok ? "diag-ok" : "diag-bad"}>
                    {result.status} · {result.ms} ms
                  </p>
                  <pre>{result.body}</pre>
                </>
              )}
            </div>
          );
        })}
      </div>
    </>
  );
}
