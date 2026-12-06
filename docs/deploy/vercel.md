# Deploying Livon to Vercel

The Next.js web application and its API routes can be deployed to Vercel, paired with external managed services for PostgreSQL (PostGIS) and S3-compatible object storage.

## Architecture on Vercel

| Component | Where it runs | Notes |
| --- | --- | --- |
| Next.js App & API routes | Vercel | Uses `"build": "prisma generate && next build"`; standalone output is disabled when `VERCEL=1`. |
| PostgreSQL + PostGIS | External (e.g. Supabase, Neon) | Required. `prisma/schema.prisma` requires the `postgis` extension. |
| Object Storage | External (e.g. Cloudflare R2, Supabase Storage S3, AWS S3) | Required for uploads (`/api/upload`). |
| Redis | External (e.g. Upstash) — **optional** | Caching, rate limiting, and JWT revocation. App degrades gracefully if `REDIS_URL` is unset. |
| AI Sentiment Service (`ai-service/`) | External container host (e.g. Hugging Face Spaces, Railway, Render, Fly.io) — **optional** | `ai-service/Dockerfile` listens on port `7860`. If `AI_SERVICE_URL` / `AI_SERVICE_API_KEY` are unset, comment sentiment falls back to local keyword analysis. |

## Prerequisites

1. **PostgreSQL with PostGIS**:
   - Provision a managed Postgres database (such as **Supabase** or **Neon**).
   - Ensure the `postgis` extension is available/enabled in the database.
   - Note both the **pooled** connection string (`DATABASE_URL`) and the **direct** non-pooled connection string (`DIRECT_URL`) for Prisma migrations.
2. **S3-compatible Object Storage**:
   - Create a public-read bucket (e.g. `livon-media`) on **Cloudflare R2**, **Supabase Storage (S3 protocol)**, or **AWS S3**.
   - Obtain an access key/secret key with `PutObject` permission on the bucket.
   - Set `MEDIA_BASE_PATH` to the bucket's public HTTPS CDN URL (for example `https://pub-xxxx.r2.dev`). `next.config.ts` automatically registers `MEDIA_BASE_PATH` in `images.remotePatterns` at build time.
   - If using AWS S3 virtual-hosted-style URLs, set `S3_FORCE_PATH_STYLE=false` and leave `S3_ENDPOINT` unset.

## Step-by-Step Setup

1. **Import the repository in Vercel**
   - Framework Preset: **Next.js** (also set in `vercel.json`).
   - Root Directory: `.` (repository root).
   - Build Command: leave default (`npm run build`, which runs `prisma generate && next build`).
2. **Configure Environment Variables**
   - Copy the keys from [`.env.vercel.example`](../../.env.vercel.example) into **Vercel Project Settings -> Environment Variables**.
   - Make sure `NEXT_PUBLIC_APP_URL` and `MEDIA_BASE_PATH` are set before building, as `NEXT_PUBLIC_*` values and `next.config.ts` image patterns are evaluated at build time.
   - Generate `JWT_SECRET` with `openssl rand -hex 32`.
3. **Apply Database Migrations**
   - Run Prisma migrations from your local machine or a CI job using the direct database URL:
     ```sh
     DIRECT_URL="postgresql://..." npm run db:migrate
     ```
   - **Warning:** Do **not** put `prisma migrate deploy` into Vercel's default build command if Preview Deployments share the production database, as unmerged branch previews could alter the production schema. Run migrations explicitly for production releases or against isolated preview branches.
4. **Deploy**
   - Trigger a deployment from Vercel (or via `vercel --prod`).
   - `.vercelignore` automatically excludes `ai-service/`, `deploy/`, `docs/`, `tests/`, and Docker files from the deployment bundle.

## Upload Size Limit & Media Serving

- Vercel Serverless Functions enforce a **4.5 MB** request body limit. When `VERCEL=1`, `src/app/api/upload/route.ts` automatically defaults `MAX_UPLOAD_MB` to `4` MB (still overridable via `MAX_UPLOAD_MB`).
- Setting `MEDIA_BASE_PATH` to your bucket's public HTTPS URL serves images directly from object storage/CDN rather than proxying through Next.js `/media/*` rewrites.

## Post-Deploy Checks

1. Verify health check:
   ```sh
   curl https://<your-vercel-domain>/api/health
   ```
   Confirm `"database": "ok"` (and `"redis": "ok"` if configured, or `"disabled"` if omitted).
2. **Google OAuth**: Add `https://<your-vercel-domain>/api/auth/google/callback` to Authorized Redirect URIs in Google Cloud Console.
3. **Midtrans**: Update the Midtrans payment notification URL to `https://<your-vercel-domain>/api/finance/payments/webhook` (and `https://<your-vercel-domain>/api/donations/webhook` if using the legacy donations webhook) in the Midtrans dashboard.
