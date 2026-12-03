// Runtime-ஐப் பொறுத்து மாறுபவை (Edge அல்லது Node) ஒரே இடத்தில்.
import type { Sql } from "./db/sql.js";

export interface Realtime {
  publish(channel: string, data: unknown): Promise<unknown>;
  token(channel: string, ttlSeconds?: number): Promise<string>;
  url(channel: string, token: string): string;
}

/** Cache (Valkey / Redis, REDIS_URL) — products பட்டியல் */
export interface Cache {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, ttlSeconds: number): Promise<unknown>;
  del(key: string): Promise<unknown>;
}

/** Background jobs (BullMQ queue "shop-orders", REDIS_URL) */
export interface Jobs {
  enqueue(name: string, data: Record<string, unknown>): Promise<unknown>;
}

export interface Bucket {
  get(key: string): Promise<Response | null>;
}

export interface Config {
  /** 0..1 — போலிக் கட்டணம் மறுக்கப்படும் விகிதம். */
  paymentDeclineRate: number;
  /** போலிக் கட்டணச் செயலாக்க நேரம் (ms). */
  paymentDelayMs: number;
  /** BYOS cron endpoint-க்கான bearer secret (காலி = endpoint அணைப்பு). */
  cronSecret: string;
  /** Cross-origin frontend-க்கு (Edge Static) அனுமதிக்கப்பட்ட origins. */
  corsOrigins: string[];
  deploymentId: string;
  commitSha: string;
  /** Diagnostics-இல் காட்டப்படும் config key பெயர்கள் → உள்ளதா (மதிப்புகள் ஒருபோதும் இல்லை). */
  presentKeys: Record<string, boolean>;
}

export interface Platform {
  runtime: "edge" | "node";
  sql: Sql;
  config: Config;
  realtime?: Realtime;
  bucket?: Bucket;
  cache?: Cache;
  jobs?: Jobs;
  /** Response அனுப்பிய பின்னும் தொடரும் வேலை (edge: waitUntil). */
  defer(task: Promise<unknown>): void;
}

const KNOWN_KEYS = [
  "DATABASE_URL",
  "REDIS_URL",
  "PAYMENT_DECLINE_RATE",
  "PAYMENT_DELAY_MS",
  "CRON_SECRET",
  "CORS_ORIGINS",
  "OMZZA_DEPLOYMENT_ID",
  "OMZZA_GIT_COMMIT_SHA",
  "OMZZA_GIT_BRANCH",
];

export function readConfig(env: Record<string, unknown>): Config {
  const str = (key: string) => (typeof env[key] === "string" ? (env[key] as string).trim() : "");
  const num = (key: string, fallback: number, min: number, max: number) => {
    const value = Number(str(key));
    return str(key) !== "" && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
  };
  return {
    paymentDeclineRate: num("PAYMENT_DECLINE_RATE", 0.1, 0, 1),
    paymentDelayMs: num("PAYMENT_DELAY_MS", 1500, 0, 30_000),
    cronSecret: str("CRON_SECRET"),
    corsOrigins: str("CORS_ORIGINS").split(",").map((o) => o.trim()).filter(Boolean),
    deploymentId: str("OMZZA_DEPLOYMENT_ID"),
    commitSha: str("OMZZA_GIT_COMMIT_SHA"),
    presentKeys: Object.fromEntries(KNOWN_KEYS.map((key) => [key, str(key) !== ""])),
  };
}
