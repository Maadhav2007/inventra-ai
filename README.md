# INVENTRA AI
### Smart Inventory Management. Intelligent Business Decisions.

**Multi-Tenant AI-Powered Inventory Management & Predictive Analytics Platform**

---

## Brand & Platform Overview

**INVENTRA AI** transforms traditional inventory tracking into an intelligent, real-time, cloud-ready web application. Businesses can sign up independently, create isolated organisation workspaces, track stock movements atomically in MySQL 8+, forecast demand with real ML models, automate reorder recommendations, monitor FEFO batch expirations, and detect anomalies.

### Public Website Pages (Search-Engine Friendly)
- `/` — Home (overview, value proposition, architecture)
- `/features` — Full capabilities breakdown
- `/how-it-works` — 4-step workflow
- `/about` — About INVENTRA AI & zero-fake-data philosophy
- `/contact` — Persistent contact inquiry form (`POST /api/v1/public/contact`)

### Auth & Protected Multi-Tenant Workspace (`noindex`)
- `/login`, `/register`, `/forgot-password`, `/reset-password`, `/onboarding`
- `/app` — Dashboard, Products, Inventory, Sales, Suppliers, Purchase Orders, AI Forecasting, Smart Reorder, Expiry Management, Anomaly Detection, Analytics, Notifications, Settings

---

## Architecture & Tech Stack

- **Frontend:** React 18, TypeScript, Vite, Tailwind CSS, React Router, Axios, Recharts, Lucide React (`netlify.toml` + `frontend/public/_redirects` for **Netlify**, plus `frontend/vercel.json` for Vercel)
- **Backend:** Python 3.12, FastAPI, Gunicorn/Uvicorn, SQLAlchemy 2.0, Alembic, JWT + rotating SHA-256 refresh tokens, Argon2 password hashing (`backend/Dockerfile`, `render.yaml`, `railway.json`)
- **Database:** MySQL 8.4+ (`utf8mb4_unicode_ci`) — **32 tables** (31 multi-tenant core + `contact_messages`)
- **Private File Storage:** `local_private` (outside public static mounts, served only through authenticated org-checked routes) **OR** private AWS S3 / Cloudflare R2 / Backblaze B2 object storage
- **AI / ML:** Pandas, NumPy, SciPy, **XGBoost**, OLS/Ridge Regression, Moving Average, Modified Z-Score (MAD), and auto-enabled `scikit-learn` Random Forest / Isolation Forest

---

## Local Development

```powershell
cd c:\Users\Maadhav\project\stockwise-ai
.\scripts\start-dev.ps1
```
Then open `http://127.0.0.1:5173`. (Backend API docs: `http://127.0.0.1:8000/docs`.)

---

## Cloud Deployment & Google Search Visibility

1. **Netlify Frontend + Cloud Backend Deployment (Public HTTPS URL):** Follow [docs/NETLIFY_DEPLOYMENT.md](docs/NETLIFY_DEPLOYMENT.md) (primary Netlify guide with architecture diagram) or [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).
2. **Pre-Launch Verification:** Check [docs/PRODUCTION_CHECKLIST.md](docs/PRODUCTION_CHECKLIST.md).
3. **Google Search Console & Sitemap:** Follow [docs/GOOGLE_SEARCH_CONSOLE.md](docs/GOOGLE_SEARCH_CONSOLE.md).

---

## Verification

- `frontend`: `npm run build` (`tsc -b && vite build`) — builds cleanly with `robots.txt`, `sitemap.xml`, and `favicon.svg` in `dist/`.
- `backend`: `python tests/test_multitenant_prod.py` — 35+ live multi-tenant isolation, RBAC, auth rotation, private image, ML forecasting, and security checks against MySQL 8.4.9.

---

## Known Limitations

- Cloud hosting accounts (GitHub, Vercel, Render/Railway, Managed MySQL, S3/R2, custom domain DNS) are not connected to this local machine; public deployment requires your manual account setup following `docs/DEPLOYMENT.md`.
- SMTP email delivery requires `SMTP_*` env vars (without it, password resets and contact form inquiries are stored safely without exposing reset tokens).
- In-memory rate limiting is per worker process (use Redis when running multiple replicas).
