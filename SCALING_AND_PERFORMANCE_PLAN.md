# Amigo de Natal — VPS Capacity & Scaling Plan

Reference capacity assessment and optimization roadmap for **Hostinger KVM 2 (`2 vCPU`, `8 GB RAM`, `100 GB disk`, `8 TB bandwidth`, Campinas-BR)** running Ubuntu 24.04 + Coolify + Traefik + Docker.

---

## 1. Current Hardware Headroom

- **Shared Host:** `2 vCPU / 8 GB RAM / 100 GB disk` shared between Coolify, Traefik, PostgreSQL, `amigo-de-natal`, and any co-located projects.
- **Estimated usable headroom for `amigo-de-natal`:** ~`1.5 vCPU` and `4–6 GB RAM`.
- **Bandwidth (`8 TB/month`):** Supports **15M+ visits/month** at ~300–500 KB/visit — not a bottleneck.

## 2. Estimated Throughput by Endpoint (Origin)

| Workload | Primary Bottleneck | Est. Capacity (1.5–2 vCPU) |
| :--- | :--- | :--- |
| Static pages (`/`, `/privacidade`, `/meus-grupos`) & `/_next/static/*` | Origin Node.js until offloaded to Cloudflare | ~800–1,500 req/s on origin; **10k+ req/s** behind Cloudflare |
| Room SSR & `GET /api/rooms/[slug]` | PostgreSQL queries (`max: 25` pool) | ~150–300 req/s (higher with metadata cache) |
| `POST /api/rooms` & `POST /api/rooms/[slug]/join` | `scrypt` PIN hashing (now async on libuv thread pool) | ~40–80 req/s without blocking event loop |
| `GET /api/rooms/[slug]/reveal` | DB queries + Gemini API on first reveal | ~40–80 req/s (cached in `ai_generations`); capped by Gemini free-tier RPM/RPD on first reveals |
| `GET /api/rooms/[slug]/story-card` | `ImageResponse` PNG rendering | ~5–15 req/s uncached; **unlimited** once cached by Cloudflare |
| `POST /api/analytics/track` | PostgreSQL `INSERT` | ~200–400 req/s (bots filtered before DB insert) |

---

## 3. Optimization & Scaling To-Do List

### Phase 1 — Cloudflare Edge Caching (Zero Code Risk, Biggest Traffic Multiplier)
- [ ] **Enable Cloudflare Proxy (Orange Cloud)** for `amigodenatal.com.br` and `www.amigodenatal.com.br` with SSL/TLS set to **Full (Strict)** (Traefik/Coolify Let's Encrypt on origin).
- [ ] **Configure Cloudflare Cache Rules:**
  - Cache `/_next/static/*` and `/sw.js` at Edge (`Respect Existing Headers` or `Edge TTL: 1 year`).
  - Cache static pages (`/`, `/privacidade`, `/meus-grupos`) at Edge (`Cache Everything`, `Edge TTL: 1 hour`, `Browser TTL: 5 minutes`).
  - Cache `/api/rooms/*/story-card` at Edge (`Respect Existing Headers` — origin now sends `s-maxage=86400, stale-while-revalidate=604800`).
  - **Bypass cache** for all other `/api/*` routes and `/painel-secreto`.
- [ ] **Enable Brotli compression, HTTP/3 (QUIC), and Tiered Cache** in Cloudflare (free tier).
- [ ] **Add Cloudflare Rate Limiting (free rule)** on `POST /api/rooms`, `POST /api/rooms/*/join`, and `POST /api/analytics/track` to stop bots/abuse before hitting the VPS.

### Phase 2 — Application & Database Optimizations (Implemented in Codebase)
- [x] **Async PIN hashing (`src/lib/pin.ts`):** Replaced blocking `scryptSync` with `promisify(scrypt)` so PIN hashing/verification runs on the libuv worker pool instead of stalling the Node.js event loop.
- [x] **Story Card HTTP caching (`src/app/api/rooms/[slug]/story-card/route.tsx`):** Added `Cache-Control: public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800`.
- [x] **Room metadata cache (`src/app/sala/[slug]/page.tsx`):** Wrapped `generateMetadata` group lookup in `unstable_cache` (60s TTL) to absorb WhatsApp/social link-preview bursts.
- [x] **DB pool & parallel queries (`src/db/index.ts`, `src/app/api/rooms/[slug]/route.ts`, `reveal/route.ts`):** Increased `postgres` pool `max` from `10` to `25` and parallelized independent queries with `Promise.all`.
- [x] **Bot filtering on analytics (`src/app/api/analytics/track/route.ts`):** Skips DB `INSERT` for known crawler/link-preview user agents.

### Phase 3 — VPS, Docker & Coolify Hardening
- [ ] **Set Coolify container resource limits:**
  - Next.js app container: `1.5 GB` RAM limit (or `1 GB` × 2 replicas behind Traefik to utilize both vCPUs), `1.5 vCPU` limit.
  - PostgreSQL container: `1–1.5 GB` RAM limit.
- [ ] **Tune PostgreSQL memory settings** (for a 1–1.5 GB container): `shared_buffers = 256MB`, `effective_cache_size = 768MB`, `work_mem = 8MB`.
- [ ] **Set `NODE_OPTIONS="--max-old-space-size=1024"`** on the Next.js container so V8 GCs before hitting the Docker OOM limit.
- [ ] **Configure 2–4 GB Swap on the VPS** (`fallocate -l 4G /swapfile` etc.) to absorb sudden memory spikes.
- [ ] **Offload Docker builds to GitHub Actions (GHCR):** Build images in CI and have Coolify pull pre-built images so `next build` doesn't contend with production traffic on 8 GB RAM.
- [ ] **Periodic maintenance:** Schedule `docker image prune -f` and log rotation so 100 GB disk stays healthy.
- [ ] *(Optional, only if scaling to multiple replicas)* Add a lightweight Redis container (~64–128 MB RAM) for shared rate limiting.

### Phase 4 — Load Test & Verification
- [ ] **Verify Cloudflare Edge HITs:** Check `cf-cache-status: HIT` on `/`, `/_next/static/*`, and `/api/rooms/<slug>/story-card`.
- [ ] **Run a load test** (e.g., `k6` or `oha`) against `/`, `/sala/<slug>`, and `/api/rooms/<slug>` while monitoring `docker stats` on the VPS to confirm CPU and RAM stay below 75%.
