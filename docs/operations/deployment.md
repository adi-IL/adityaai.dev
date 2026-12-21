# Deploy

## Where it lives

| Layer | Location |
| --- | --- |
| Source | [github.com/adi-IL/adityaai.dev](https://github.com/adi-IL/adityaai.dev), branch `main` |
| CI | `.github/workflows/ci.yml` |
| Hosting | Vercel project `adityaai.dev` |
| Vercel alias | https://adityaaidev.vercel.app |
| Canonical host | https://www.adityaai.dev |
| Local | `http://localhost:3000` |
| Vertex project | `GCP_PROJECT_ID` / `GOOGLE_CLOUD_PROJECT`. Required for Vertex. No hardcoded default. |
| Vertex region | `global` unless `GCP_LOCATION` is set |

Related apps, not this repo:

| Product | URL |
| --- | --- |
| FRIDAY | https://friday.adityaai.dev |
| Sentinel | https://sentinel.adityaai.dev |
| MidSphere | https://midsphere.vercel.app |

## Production path

```
push to main
        │
        ▼
GitHub Actions ci.yml: npm ci → lint → build → test:upgrades → test → artifact & dist guard
        │
        ▼
Vercel
  1. npm install
  2. prebuild → scripts/generate-articles-meta.mjs
  3. vite build → dist/
  4. scripts/prerender.mjs → per-route HTML, sitemap.xml, llms.txt
  5. compile api/*.ts
        │
        ▼
CDN static (dist/**) + serverless /api/*
```

`vercel.json`: Vite, `outputDirectory` `dist`. Rewrites send `/api/*` to functions and essay, project, `/about`, and `/upstream` paths to prerendered HTML. Missing essay or project slugs return HTTP 404 (no SPA catch-all soft-200). Permanent redirects map `/essays` to `/articles`, `/projects/opalserve` to `/projects`, and `/articles/44_arc_agi_3_failure_architecture` to `/articles/the-verification-gap`. `api/chat.ts` bundles `src/content/**` and `scripts/articles-meta.json` (`functions.includeFiles`) so active-page essay and project context can read the markdown at runtime. Headers: CSP, HSTS, `X-Frame-Options: DENY`, long cache for hashed assets.

Pushes to `main` run CI, then Vercel Git integration deploys production. PRs get preview deploys. There is no `VERCEL_TOKEN` step in this repo.

## CI

On push to `main` and on every PR (`ubuntu-24.04`, matrix Node 20 / 22 / 24):

`npm ci` → `npm run lint` → `npm run build` → `npm run test:upgrades` → `npm test`, then `git diff --exit-code` on `scripts/articles-meta.json` and `public/llms.txt` plus `dist/` artifact and `upstream-guard.mjs` checks. `test:upgrades` is the dedicated upgrade gate: route-aware chat recovery, limiter fallback plus health/vitals, and the post-build bundle graph and entry-size budget.

`package.json` `engines.node` is `>=20.0.0`.

## Environment

Set these in Vercel project env (Production / Preview / Development). After a change, redeploy.

Email: `RESEND_API_KEY`, optional `NOTIFY_EMAIL`, `RESEND_AUDIENCE_ID`, `SUBSCRIBE_SECRET`, `APP_URL`.

Rate limits: optional `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`. When both are set, limits are shared across isolates. Missing or failing Redis falls back to per-isolate memory.

Chat: `GCP_PROJECT_ID` (or aliases listed in [local run](../user/local.md)), `GCP_LOCATION`, `GCP_CREDENTIALS_JSON`, optional `GEMINI_API_KEY`, `GEMINI_MODEL`, `CHAT_ENABLE_SEARCH`.

Do not commit values. `.env*` is gitignored except `.env.example`.

## Operator commands

```bash
vercel link          # once, from repo root
git push origin main # CI then Vercel prod
vercel --prod        # manual, skips CI
vercel ls
vercel inspect <deployment-url>
```

## Domains

Prerender and SEO emit `https://www.adityaai.dev` as canonical. `public/robots.txt` points at `https://www.adityaai.dev/sitemap.xml`. Attach `www.adityaai.dev` and the apex in Vercel Domains if they are not already on the project.

## Not deployed from this repo

FRIDAY, Sentinel, and MidSphere app code. Local-only: `node_modules/`, `.env.local`, `.vercel/`.
