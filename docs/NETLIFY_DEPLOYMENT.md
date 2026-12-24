# INVENTRA AI — Netlify Cloud Deployment Guide

This guide deploys **INVENTRA AI** as a permanent, public HTTPS web application that stays online 24/7 even when your personal computer is switched off.

> **Important:** Deploying the React frontend to **Netlify** does **not** automatically deploy the Python FastAPI backend or MySQL database. Use the hybrid cloud architecture below so every component runs on infrastructure built for it.

---

## Cloud Architecture

```mermaid
flowchart LR
    U["Users (Chrome, Edge, Mobile, Tablet)"] -->|HTTPS| N["Netlify CDN (React + Vite SPA)"]
    N -->|REST API + JWT + Cookies| B["Render / Railway (FastAPI + Gunicorn/Uvicorn)"]
    N <-->|WSS Live Updates| B
    B -->|TLS + Connection Pool| DB["Managed MySQL 8+ (Persistent Cloud DB)"]
    B -->|Signed URLs / Private Keys| S3["Private S3 / Cloudflare R2 (CSVs & Images)"]
    B -->|Optional| SMTP["SMTP Email Provider (Reset & Invites)"]
```

---

## Step 1: Push Your Code to GitHub

1. Install Git on Windows if not installed:
   ```powershell
   winget install --id Git.Git -e
   ```
2. Create a new repository on GitHub (e.g., `inventra-ai`).
3. From `c:\Users\Maadhav\project\stockwise-ai` run:
   ```powershell
   git init
   git add .
   git status   # Confirm backend/.env is NOT listed!
   git commit -m "Initial INVENTRA AI cloud-ready release"
   git branch -M main
   git remote add origin https://github.com/<YOUR_USERNAME>/inventra-ai.git
   git push -u origin main
   ```

---

## Step 2: Provision Persistent Managed MySQL 8+

Choose any managed MySQL 8+ provider (e.g., **Aiven for MySQL**, **Railway MySQL**, **TiDB Cloud**, **DigitalOcean Managed MySQL**, or **AWS RDS**):

1. Create a MySQL 8+ instance and a database named `inventra_ai` (or keep the default database name provided by your host).
2. Copy the connection details into SQLAlchemy URL format:
   ```text
   mysql+pymysql://<USER>:<PASSWORD>@<HOST>:<PORT>/<DATABASE>?charset=utf8mb4
   ```
3. Enable **automated daily backups** in your provider console.

---

## Step 3: Deploy the FastAPI Backend (Render or Railway)

### Option A — Render (recommended)
1. Sign in to https://render.com and click **New → Blueprint**.
2. Connect your GitHub repository (`render.yaml` is detected automatically).
3. Configure environment variables:
   - `DATABASE_URL` = your managed MySQL 8+ URL from Step 2
   - `FRONTEND_URL` = your Netlify URL (fill in after Step 4, e.g. `https://inventra-ai.netlify.app`)
   - `CORS_ORIGINS` = your Netlify URL (exact origin, no trailing slash)
   - `CORS_ALLOW_ORIGIN_REGEX` = optional preview regex `^https://[a-z0-9-]+--<YOUR_SITE>\.netlify\.app$`
   - `COOKIE_SECURE` = `true`
   - `COOKIE_SAMESITE` = `none`
   - `ALLOW_DEMO_DATA_IMPORT` = `false`
   - `S3_*` variables for persistent private uploads (recommended — see Step 5)
4. Verify your deployed backend URLs:
   - `https://<YOUR_BACKEND_DOMAIN>/health` → `{"status":"ok","app":"INVENTRA AI",...}`
   - `https://<YOUR_BACKEND_DOMAIN>/ready` → `{"status":"ready","database":"connected"}`

### Option B — Railway
1. Create a project from your GitHub repo (`railway.json` uses `backend/Dockerfile`).
2. Add the same environment variables above.
3. Generate a public HTTPS domain in **Settings → Networking**.

---

## Step 4: Deploy the Frontend on Netlify

1. Sign in to https://www.netlify.com/ and click **Add new site → Import an existing project**.
2. Choose **GitHub** and select your `inventra-ai` repository.
3. Select branch: **`main`**.
4. Confirm build settings (auto-loaded from root [`netlify.toml`](../netlify.toml)):
   - **Base directory:** `frontend`
   - **Build command:** `npm run build`
   - **Publish directory:** `dist`
5. Open **Site configuration → Environment variables** and add:
   ```text
   VITE_API_BASE_URL=https://<YOUR_BACKEND_DOMAIN>/api/v1
   VITE_WS_BASE_URL=wss://<YOUR_BACKEND_DOMAIN>/api/v1
   ```
   *(Never use `127.0.0.1` or `localhost` here.)*
6. Click **Deploy site**.
7. Copy your assigned Netlify HTTPS URL (e.g., `https://inventra-ai.netlify.app`).
8. **Important:** Go back to your Render/Railway backend settings and set `FRONTEND_URL` and `CORS_ORIGINS` to that exact Netlify HTTPS URL, then redeploy the backend.

### SPA Routing & Security Headers Included
- `netlify.toml` and `frontend/public/_redirects` rewrite every path (`/* → /index.html 200`), so refreshing `/app`, `/app/inventory`, `/app/forecasting`, or `/login` never returns a 404.
- `netlify.toml` sets `HSTS`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy`, immutable caching for `/assets/*`, `no-cache` for `/index.html`, and `X-Robots-Tag: noindex, nofollow` on `/app/*`, `/login`, `/register`, and `/onboarding`.

---

## Step 5: Configure Private Cloud Storage (S3 / Cloudflare R2)

Cloud containers use ephemeral disks. For permanent CSV imports and product images across restarts:
```text
STORAGE_PROVIDER=s3
S3_BUCKET_NAME=<PRIVATE_BUCKET_NAME>
S3_REGION=auto
S3_ENDPOINT_URL=https://<ACCOUNT_ID>.r2.cloudflarestorage.com   # Cloudflare R2 only
S3_ACCESS_KEY_ID=<ACCESS_KEY>
S3_SECRET_ACCESS_KEY=<SECRET_KEY>
S3_SIGNED_URL_EXPIRE_SECONDS=900
```

---

## Step 6: Custom Domain & Google Search Visibility

1. In Netlify **Domain management → Add custom domain**, add an available domain (check availability before purchasing — e.g., `inventraai.com` or an alternative) and configure the DNS record shown by Netlify. HTTPS is issued automatically via Let's Encrypt.
2. Update `FRONTEND_URL` and `CORS_ORIGINS` on your backend to match the custom domain.
3. Replace `https://inventraai.com` in:
   - `frontend/index.html`
   - `frontend/public/robots.txt`
   - `frontend/public/sitemap.xml`
4. Redeploy Netlify and submit `sitemap.xml` in Google Search Console (see [GOOGLE_SEARCH_CONSOLE.md](GOOGLE_SEARCH_CONSOLE.md)).

---

## Step 7: Live End-to-End Verification

1. Open your live `https://...netlify.app` URL on both a **desktop** and a **mobile phone**.
2. Register a new user and create **Organisation A**; add a product, adjust stock, record a sale.
3. Refresh the browser and log in from your **phone** — verify the exact same stock balance and revenue appear persistently.
4. Register a second user and create **Organisation B** — verify Organisation B sees zero data from Organisation A.
5. Check deep-route refresh (`/app/inventory`, `/app/forecasting`, `/login`) returns the page with no 404.
