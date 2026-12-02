# AGENTS.md

Project guide for AI coding agents working in **Amigo de Natal**.

## Overview
**Amigo de Natal** is a free Brazilian Secret Santa web app supporting three modes (`SECRETO`, `ONCA`, `CHOCOLATE`) with WhatsApp-first invite links, 4-digit PIN recovery, AI-generated reveal roasts/clues/forfeits (`CHAOS_REVEAL`), and Amazon / Mercado Livre affiliate search links.

## Tech Stack
- **Framework**: Next.js 16 (App Router, Turbopack, standalone output) + React 19 + TypeScript 5 + Tailwind CSS v4
- **Database**: PostgreSQL 18 + `pgvector` (`drizzle-orm` + `postgres` driver)
- **AI**: `@google/genai` (`gemini-2.5-flash-lite` primary, `gemini-2.5-flash` fallback, `gemini-embedding-001` 768-dim embeddings)
- **Observability**: `langfuse` (v3 SDK, fail-open when keys are unset) + `/painel-secreto` founder metrics
- **Testing**: `vitest` (`npm test`)

## Key Directories & Files
- `src/app/` — Next.js App Router pages & API routes:
  - `src/app/page.tsx` + `src/components/HeroModeCards.tsx`: Landing page & room creation (supports custom budget or `0` = `"Valor livre"`).
  - `src/app/sala/[slug]/page.tsx` + `src/components/RoomClient.tsx`: Participant room (join, draw status, reveal, affiliate shop links).
  - `src/app/sala/[slug]/admin/page.tsx` + `src/components/AdminClient.tsx`: Organizer admin panel (exclusions, run/reset draw, participant management).
  - `src/app/api/rooms/[slug]/reveal/route.ts`: Reveal endpoint calling `getOrCreateChaosReveal` and building affiliate links.
  - `src/app/api/rooms/[slug]/draw/route.ts`: Executes derangement draw (`computeDrawAssignments`).
  - `src/app/painel-secreto/page.tsx` + `src/app/api/founder/metrics/route.ts`: Internal metrics dashboard.
- `src/db/`:
  - `schema.ts`: Drizzle schema (`groups`, `participants`, `exclusions`, `assignments`, `payments`, `tagEmbeddings`, `aiTemplatePool`, `aiGenerations`, `analyticsEvents`).
  - `migrate.ts` / `migrate.mjs`: Drizzle migration runners (`migrate.mjs` runs automatically on container boot via `Dockerfile`).
- `src/lib/`:
  - `ai.ts`: `pgvector` semantic template pool, `tag_embeddings` cache, `{{NOME}}` placeholder rendering, concurrency semaphore, retry/backoff, and `hotloadChaosTemplate`.
  - `langfuse.ts`: Singleton fail-open Langfuse client (`getLangfuseClient`, `flushLangfuse`).
  - `affiliates.ts`: Amazon BR & Mercado Livre search URL builders (omits price filter when `budgetCents <= 0`).
  - `draw.ts`: Derangement draw algorithm respecting exclusions and avoiding reciprocal pairs when possible.
  - `phone.ts` & `pin.ts`: BR phone normalization, HMAC-SHA256 hashing (no plaintext phones stored), and scrypt 4-digit PIN hashing with 5-attempt lockout.
  - `types.ts`: `MODE_CONFIG` (`suggestedTags`, mode metadata) and `formatBrlFromCents`.
- `scripts/hotload-ai.ts`: Resumable, rate-limited CLI script (`npm run ai:hotload`) to pre-populate `ai_template_pool`.
- `drizzle/`: SQL migrations (`0000`–`0003`) + `meta/_journal.json`. Note: migrations `0002` and `0003` were authored directly in SQL and registered in `_journal.json`.

## Important Conventions
- **All features are free**: `vipUnlocked` defaults to `true` and `/api/rooms/[slug]/vip` has no paywall check.
- **Flexible budget**: `budgetCents = 0` means `"Valor livre"` (no price cap in UI or affiliate links).
- **AI Cache Rules**:
  - Always use `{{NOME}}` in AI prompts and replace dynamically via `renderChaosPayload`.
  - Never persist `fallback-local` payloads to `ai_generations` or `ai_template_pool`.
  - Always exclude `templateId`s already used by the same `groupId` when querying `ai_template_pool`.
- **Verification**: Run `npm test` and `npx tsc --noEmit` after changes. (`next lint` was removed in Next 16.)
