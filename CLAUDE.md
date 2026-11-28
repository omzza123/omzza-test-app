# omzza-test-app: Claude வழிகாட்டி

OmzzaCloud-ஐச் சோதிக்கும் e-commerce demo (விவரம்: `README.md`; திட்டம்: OmzzaCloud repo `documents/test-projects-plan.md`).

- **மொழி:** விளக்கங்கள், பதில்கள் தமிழில். Code, commands ஆங்கிலத்தில். Code comments தமிழில். UI உரை ஆங்கிலம் (i18n இல்லை).
- **Commit / push:** பயனர் கேட்டால் மட்டும்.
- **ஒரே code, மூன்று runtimes:** `backend/src/index.ts` (Omzza Edge), `server.ts` (Node / EC2). Edge bundle-இல் `pg`, `node:sqlite`, `@hono/node-server` சேரக் கூடாது. அவற்றை `server.ts` அல்லது `db/postgres.ts` / `db/sqlite.ts`-இல் மட்டும் import செய்யவும். Native modules (`sharp`, `bcrypt`, `better-sqlite3`) கூடாது.
- **SQL:** `?` placeholders; PostgreSQL, SQLite இரண்டிலும் ஓட வேண்டும் (ids TEXT, நேரம் ISO TEXT, பணம் paise INTEGER). பல மாற்றங்கள் → `sql.atomic([...])`.
- **பணம் போலியானது:** உண்மையான payment / SMS / email சேவைகளைச் சேர்க்கக் கூடாது.
- **Secrets:** env-இல் மட்டும். Logs, API responses-இல் மதிப்புகள் கூடாது; emails `maskEmail`. Random: `crypto.getRandomValues` / `randomUUID`.
- **சரிபார்ப்பு:** `npm test`, `npm run typecheck`, `npm run build`. UI மாற்றம் → 390 / 768 / 1366px (page-இல் பக்கவாட்டு scroll இல்லை, tables உள்ளே scroll).
