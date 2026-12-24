# Google Search Console & SEO Setup Guide — INVENTRA AI

> **Important:** Publishing a sitemap and SEO metadata does **not** guarantee immediate appearance or ranking in Google Search. Indexing depends on Google's crawling, site quality evaluation, and time (typically days to weeks after verification).

## 1. Replace Placeholder Domain
Once you have your live HTTPS domain (e.g., your Vercel subdomain `https://inventra-ai.vercel.app` or a purchased custom domain like `https://inventraai.com`), replace `https://inventraai.com` in:
- `frontend/index.html` (`<link rel="canonical">` and `og:url`)
- `frontend/public/robots.txt` (`Sitemap:` URL)
- `frontend/public/sitemap.xml` (`<loc>` URLs)

Rebuild and redeploy the frontend.

## 2. Verify Ownership in Google Search Console
1. Open https://search.google.com/search-console
2. Click **Add property** → choose **URL prefix** (or **Domain** if using a custom domain).
3. Verify ownership via **DNS TXT record** (recommended for custom domains) or **HTML meta tag** (paste into `frontend/index.html`).

## 3. Submit XML Sitemap
1. Inside Search Console, open **Sitemaps**.
2. Enter `sitemap.xml` and click **Submit**.
3. Confirm status updates to **Success** once Google crawls your public pages (`/`, `/features`, `/how-it-works`, `/about`, `/contact`).

## 4. Verify Private Routes Stay Excluded
Confirm in **URL Inspection** that `/app`, `/login`, `/register`, `/onboarding`, and `/api/` are blocked via `robots.txt` and `noindex, nofollow` meta tags.
