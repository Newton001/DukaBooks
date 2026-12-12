# Deploying Duka Books

Two targets are prepared. **Choose one before the first production deploy** (brief section 4). Nothing has been deployed.

## Option A: self-hosted (Docker behind a reverse proxy)

1. Build the image. `NEXT_PUBLIC_*` values are baked into the browser bundle at build time:
   ```sh
   docker build -t duka-books-web \
     --build-arg NEXT_PUBLIC_SUPABASE_URL=https://<project>.supabase.co \
     --build-arg NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=sb_publishable_... \
     --build-arg NEXT_PUBLIC_APP_URL=https://books.example.co.ke \
     --build-arg APP_VERSION=$(git rev-parse --short HEAD) .
   ```
2. Put the runtime secrets in a root-only env file outside the repo, for example `/etc/duka-books/web.env` (mode 600):
   ```
   APP_ENV=production
   NEXT_PUBLIC_SUPABASE_URL=...
   NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=...
   NEXT_PUBLIC_APP_URL=https://books.example.co.ke
   SUPABASE_SECRET_KEY=sb_secret_...
   ```
3. Run it on localhost only, with the proxy in front:
   ```sh
   docker run -d --name duka-books --restart unless-stopped \
     --env-file /etc/duka-books/web.env -p 127.0.0.1:3000:3000 duka-books-web
   ```
4. Reverse proxy with TLS. Caddy example:
   ```
   books.example.co.ke {
     encode zstd gzip
     reverse_proxy 127.0.0.1:3000
   }
   ```
5. Health check: `GET /api/health` (also the container `HEALTHCHECK`).

Pros: full control, predictable cost, can sit close to Kenyan users. Cons: you run patching, TLS, logs and uptime monitoring.

## Option B: Vercel

1. Import the GitHub repo. Root directory `apps/web`. Framework preset Next.js. Install command `pnpm install --frozen-lockfile` (run from the repo root, which Vercel detects for pnpm workspaces).
2. Add the environment variables above for Production and Preview (use a separate Supabase project for Preview).
3. Add the custom domain and point DNS at Vercel.

Pros: no servers to run, preview deploys per pull request. Cons: usage-based cost, a paid plan for a commercial product, and functions run outside Kenya (no Kenyan region).

## Both

- Database migrations are applied with the Supabase CLI (`supabase db push`), never by the app. Destructive migrations need the owner's approval first.
- Monitoring and error tracking are set up in M8.
