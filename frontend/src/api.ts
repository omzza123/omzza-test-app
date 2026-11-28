// Backend API client. VITE_API_BASE_URL காலி = அதே origin (/api) — Edge Full Stack, BYOS.
// Edge Static (frontend மட்டும்) deploy-இல் backend URL-ஐ இங்கே அமைக்கவும் (+ backend CORS_ORIGINS).
const BASE = (import.meta.env.VITE_API_BASE_URL ?? "").replace(/\/+$/, "");

export interface Product {
  id: string;
  name: string;
  description: string;
  category: string;
  price_paise: number;
  stock: number;
}

export type OrderStatus = "pending" | "paid" | "payment_failed" | "error";

export interface OrderSummary {
  id: string;
  customer_name: string;
  customer_email: string;
  total_paise: number;
  status: OrderStatus;
  failure_reason: string | null;
  created_at: string;
}

export interface Order extends OrderSummary {
  payment_ref: string | null;
  updated_at: string;
  items: { product_id: string; name: string; quantity: number; unit_price_paise: number }[];
}

export interface DailyReport {
  day: string;
  orders_count: number;
  paid_count: number;
  failed_count: number;
  revenue_paise: number;
  generated_at: string;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${BASE}${path}`, {
    ...init,
    headers: { "content-type": "application/json", ...(init?.headers ?? {}) },
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new ApiError(response.status, body.error ?? "http_error", body.message ?? `Request failed (HTTP ${response.status}).`);
  }
  return body as T;
}

export const imageUrl = (productId: string) => `${BASE}/api/products/${encodeURIComponent(productId)}/image`;

export const rupees = (paise: number) =>
  new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" }).format(paise / 100);
