# omzza-test-app: Test Shop

OmzzaCloud-இன் deployment அம்சங்களைச் சோதிக்க உருவாக்கிய சிறிய **e-commerce demo**: products, cart, orders, **போலிக் கட்டணம்**.
உண்மையான payment / SMS / email சேவை எதுவும் அழைக்கப்படுவதில்லை. OmzzaCloud code-ஐ இது சாராது.

திட்டம்: OmzzaCloud repo-வின் `documents/test-projects-plan.md`.

## Stack
| | |
|---|---|
| Runtime | Node.js 22 LTS (`.nvmrc`), npm workspaces |
| Frontend | `frontend/`: Vite + React, hash routing (`#/…`), static `dist/` |
| Backend | `backend/`: Hono. Edge entry `src/index.ts` (`export default`, `scheduled()`), Node entry `src/server.ts` |
| Database | Edge: `env.DB` (Edge Database, SQLite). EC2: PostgreSQL (`DATABASE_URL`). Local: `node:sqlite` (`SQLITE_PATH`) |

ஒரே SQL மூன்று adapters-இலும் ஓடும் (`backend/src/db/`). Schema + 8 seed products முதல் request-இல் தானாக உருவாகும்.

## Local
```powershell
npm install
npm test                 # backend tests (in-memory SQLite)
npm run dev:backend      # http://127.0.0.1:3000  (./backend/data/dev.sqlite)
npm run dev:frontend     # http://localhost:5180  (/api → 3000)
```

## OmzzaCloud-இல் மூன்று deploy வழிகள்
| # | OmzzaCloud பகுதி | அமைப்பு |
|---|---|---|
| 1 | **Edge Static** | Root directory `frontend`, build `npm run build`, output `dist`. Backend வேறு இடத்தில் இருந்தால்: env `VITE_API_BASE_URL=https://<backend>` + backend-இல் `CORS_ORIGINS=https://<static site>` |
| 2 | **Edge Full Stack** | Frontend `frontend`, backend `backend` (entry `src/index.ts` தானாக), routes `/api/*`. Project-இல் **Edge Database இணைக்க வேண்டும்** (`DB`). விருப்பம்: Bucket (`products/<id>.jpg` படங்கள்), Realtime (order நிலை live), Cron (path காலி → `scheduled()` → நேற்றைய அறிக்கை) |
| 3 | **BYOS (AWS EC2)** | `deploy/`-இல் உள்ள கோப்புகள், கீழே |

### EC2 (BYOS) முறைகள்
| Capability | கோப்பு | குறிப்பு |
|---|---|---|
| docker | `deploy/docker-compose.yml` + `deploy/Dockerfile` | app + Postgres; app `127.0.0.1:3000` மட்டும். OmzzaCloud deploy type `compose` |
| systemd | `deploy/test-shop.service` | `/etc/test-shop.env` (chmod 600), hardening உடன் |
| process-manager | `deploy/ecosystem.config.cjs` | pm2 |
| web-server | `deploy/nginx.conf` | `frontend/dist` + `/api` → 3000. TLS 1.2+ மட்டும் |
| cron | `deploy/crontab.example` | `POST /api/cron/daily-report` + `Authorization: Bearer $CRON_SECRET` |

Env மாறிகள்: `deploy/.env.example`. மதிப்புகள் `deploy/.env` அல்லது `/etc/test-shop.env`-இல் மட்டும் (git-இல் இல்லை).

## சோதனைக் கருவிகள்
- **Checkout email tags:** `you+approve@…` (எப்போதும் ஏற்பு), `+decline` (மறுப்பு), `+slow` (6 விநாடி), `+crash` (exception → order `error`). மற்றவை: `PAYMENT_DECLINE_RATE` (இயல்பு 0.1).
- **Out of stock:** "Brass Oil Lamp" stock 2, "Handloom Silk Saree" stock 0.
- **Diagnostics பக்கம் (`#/diagnostics`):** `/api/health`, `/api/diagnostics/env` (key பெயர்கள் மட்டும், மதிப்புகள் இல்லை), `/api/diagnostics/db`, `/api/diagnostics/slow?ms=`, `/api/diagnostics/error` (வேண்டுமென்றே 500), `POST /api/diagnostics/log`.

## Logs (admin-core analysis-க்கு)
ஒரு வரிக்கு ஒரு JSON object: `{"level","event",…,"at"}`. Emails எப்போதும் masked (`a***@example.com`).

| event | level |
|---|---|
| `http.request` (method, path, status, durationMs, requestId) | 5xx error / 4xx warn / மற்றவை info |
| `order.created`, `payment.succeeded`, `report.generated` | info |
| `order.out_of_stock`, `payment.declined`, `cron.unauthorized`, `diagnostics.slow_request` | warn |
| `http.unhandled`, `payment.exception`, `order.update_failed`, `db.pool_error` | error |

## API
| Method | Path | |
|---|---|---|
| GET | `/api/products`, `/api/products/:id`, `/api/products/:id/image` | |
| POST | `/api/orders` | `{customer:{name,email}, items:[{productId, quantity}]}` → 201 `pending`; கட்டணம் பின்னணியில் |
| GET | `/api/orders?limit=`, `/api/orders/:id`, `/api/orders/:id/live` | live: `realtime` (WebSocket URL) அல்லது `poll` |
| GET | `/api/reports` | தினசரி அறிக்கைகள் |
| POST | `/api/cron/daily-report?day=YYYY-MM-DD` | `CRON_SECRET` bearer |
