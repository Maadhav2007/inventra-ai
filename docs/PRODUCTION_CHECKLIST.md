# INVENTRA AI — Production Deployment Checklist

## Security & Secrets
- [ ] `.env` files are excluded from Git (`.gitignore` verified)
- [ ] `SECRET_KEY` is a unique strong random value (48+ bytes)
- [ ] `APP_ENV=production` and `APP_DEBUG=false`
- [ ] `ALLOW_DEMO_DATA_IMPORT=false`
- [ ] `COOKIE_SECURE=true` and `COOKIE_SAMESITE=none` (for cross-site Netlify → Render/Railway HTTPS)
- [ ] `CORS_ORIGINS` and `FRONTEND_URL` match the exact Netlify HTTPS domain(s) (no `*`)
- [ ] Public `/uploads` static mount is disabled (verified: files served via authenticated org-checked route)
- [ ] Security headers (`X-Content-Type-Options`, `X-Frame-Options`, `HSTS`, `Referrer-Policy`) verified

## Database & Storage
- [ ] Managed MySQL 8+ provisioned with `utf8mb4_unicode_ci`
- [ ] TLS/CA certificate configured if required (`DB_SSL_CA`)
- [ ] `alembic upgrade head` succeeded against production MySQL
- [ ] Automated daily backups enabled & restore procedure tested
- [ ] Private S3 / Cloudflare R2 bucket configured (`STORAGE_PROVIDER=s3`) so uploads survive restarts

## Multi-Tenant Isolation & Smoke Tests
- [ ] Public landing page loads over HTTPS with zero fake stats
- [ ] Two independent test organisations registered and verified
- [ ] Cross-org IDOR tests pass (`404` on products/images/sales/POs/forecasts/imports, `403` on org switch)
- [ ] Refresh token rotation and logout revocation verified
- [ ] `/health` returns `200 ok` and `/ready` returns `200 ready`
- [ ] SPA refresh works on deep routes (e.g., `/app/forecasting`, `/app/inventory`)
- [ ] Mobile navigation drawer and responsive tables checked

## Monitoring & Operations
- [ ] Uptime monitor pointed at `/health` and `/ready`
- [ ] Optional SMTP configured & tested for password reset emails
- [ ] Rollback procedure reviewed
