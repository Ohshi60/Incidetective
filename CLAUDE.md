# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project

Incidetective is a self-hosted incident investigation tool. Users create incidents, upload logs, view a deterministic analysis (Drain-based error clustering), then request an AI investigation from a local Ollama model. AI output is a hypothesis, never a confirmed root cause; keep the UI and prompts consistent with that.

Two separate npm projects: the backend at the repo root (Fastify + Drizzle/Postgres) and the frontend in `web/` (React 19 + Vite + Tailwind v4 + shadcn/ui + TanStack Query). Each has its own `package.json` and lockfile.

## Commands

Backend (repo root):

```bash
docker compose up -d postgres   # local dev DB on 127.0.0.1:5432
npx drizzle-kit migrate         # apply migrations in ./drizzle
npx drizzle-kit generate        # create a migration after editing src/db/schema.ts
npm run dev                     # tsx watch src/server.ts, API on :3000
npm run typecheck
npm run lint                    # ESLint; root config ignores web/
npm run build                   # tsc -p tsconfig.build.json -> dist/
npm test                        # vitest run
npx vitest run test/error-grouping.test.ts   # single file
npx vitest run -t "creates incident"         # single test by name
npx tsx scripts/seed.ts         # seed 3 demo incidents via the running API (append-only; never against prod)
npm run eval                    # app vs raw-paste baseline on eval/cases (needs Ollama, no DB); see eval/README.md
```

Changes to the analysis or AI prompt should be measured with `npm run eval` before and after, on the same model. Keep a change only if it scores better. The goal is output that beats pasting the raw logs into the same model.

Frontend (`web/`): `npm run dev`, `npm run build` (`tsc -b && vite build`), `npm run lint` (ESLint).

Each project has its own `eslint.config.js`, and ESLint 10 uses the nearest config for each file. The backend stays on TypeScript 6.0 because typescript-eslint doesn't support TypeScript 7.

Production: `docker compose -f compose.prod.yaml up -d --build` runs postgres, then `api`, then `web` (nginx, `${WEB_BIND:-127.0.0.1}:${WEB_PORT:-8080}`). The API applies Drizzle migrations on startup (`src/db/migrate.ts`, called from `src/server.ts`; tests don't go through it). Only `POSTGRES_PASSWORD` is required; `DATABASE_URL` defaults to the bundled Postgres, Ollama to `host.docker.internal`. Keep the compose file free of machine-specific values: everything comes from `.env`. `API_IMAGE`/`WEB_IMAGE` let a prebuilt image replace the local build (none are published yet).

`infra/terraform/` provisions a VM on the author's Proxmox homelab. It's one deployment target, not part of the app: the app must not depend on it, and running locally or with Compose never needs it.

## Testing

- Tests need Docker. `test/global-setup.ts` starts a throwaway `postgres:17` container with Testcontainers, runs the Drizzle migrations, and passes the URL through vitest `provide`/`inject`. `test/setup.ts` sets `DATABASE_URL` before `src/db/client.ts` is imported. Tests never touch the dev database.
- `fileParallelism: false`: all test files share one DB, and tests clear it with `db.delete(incidents)` in `beforeEach` (logs and diagnostics cascade).
- HTTP tests call `buildApp()` and use `app.inject(...)`, so no server is started.

## Architecture

Request flow (all routes are in `src/app.ts`; `src/server.ts` only listens):

1. **Ingestion**: `POST /incidents/:id/logs/import` (multipart, 25 MiB, one file; inserted in chunks of 1,000 rows in one transaction) → `src/evidence/log-ingestion.ts`. `parseLogContent` calls `parseLogs` (`log-parser.ts`), one format-agnostic importer: each line is read as JSON, then logfmt, then text with a timestamp near the start (ISO, syslog, Apache, Unix time; no timezone means UTC), using common field names and level words. Lines without a timestamp continue a plain-text entry (stack traces) but become their own entry after a structured one (foreign output, e.g. llama-server in Ollama's log). `service` defaults to the incident's service. Only a file with no timestamp at all throws `LogImportError` (a 400). Changes must keep existing eval cases and fixtures parsing identically; compare parsed output before and after.
2. **Storage**: `src/db/schema.ts` has five tables: `incidents`, `logs`, `diagnostic_evidence`, `service_notes` (setup notes per service name, `src/services/service-notes-store.ts`, `GET/PUT /services/:service/notes`), and `investigations` (AI runs, `src/investigations/investigation-store.ts`). Children cascade on incident delete. Timestamps use `mode: "string"`, so code compares ISO strings with `localeCompare` instead of using `Date`. Data access goes through the `*-store.ts` modules.
3. **Deterministic analysis**: `analyseIncident` (`src/analysis/incident-analysis.ts`) computes counts and the time range, then calls `groupErrors` (`error-grouping.ts`). `groupErrors` keeps one Drain `TemplateMiner` per `[service, errorCodes]` key, so errors with different Node error codes (ECONNREFUSED, ETIMEDOUT…) never merge. Codes that Drain masked are appended back to the pattern. `generateReport` (`analysis/reports/generate-report.ts`) turns the error groups into `findings`.
4. **AI investigation**: `POST /incidents/:id/ai-investigation` starts a background run and answers 202 with the saved run (409 with the running one if one is already running); the UI polls `GET /incidents/:id/ai-investigation` until it's `done` or `failed`. The run calls `src/ai/investigate.ts`. It builds evidence with stable IDs and makes one structured-output call through `src/ai/ollama.ts`, the only file that talks to Ollama:
   - `F1..F5`: the top 5 findings
   - `C1..C12`: `warn` logs from up to 5 minutes before any error
   - `D1..D2`: the last 2 uploaded diagnostic files, truncated head/tail

   The incident's service notes go in as `incident.setupNotes`. The answer has `ruledOut` (misleading evidence with reasons) before `hypotheses`: the model writes fields in schema order, so keep it first. `settleRuledOut()` resolves contradictions (hypothesis 1 wins; a later hypothesis resting only on ruled-out evidence is dropped).

   Afterward it validates the response, drops any `evidenceIds` that weren't supplied, and keeps at most `MAX_EVIDENCE_IDS` (4) per hypothesis; the prompt asks for 1–3, since the small model fills whatever cap it's given. Input sizes and model options (`num_ctx` 4096, 300s timeout) are tuned for CPU inference on a small model (default `qwen3:4b-instruct`), so be careful about growing the prompt. Every run is saved in `investigations` (status `running`/`done`/`failed`, the result as JSONB, which includes a snapshot of the cited findings so F IDs still resolve after the logs change); `GET /incidents/:id/ai-investigation` returns the newest one. On startup, `server.ts` marks runs left `running` as failed; `app.close()` waits for runs in progress. Ollama failures are saved as a failed run with the error message.

   The goal is to make the LLM provider swappable later. Ollama is the current backend, so keep new Ollama-specific code inside `src/ai/` instead of spreading it through routes or analysis.

Shared types live in `shared/types/*` and both projects import them by relative path. Backend imports need `.js` extensions (`module: nodenext`, `verbatimModuleSyntax`). Web imports omit the extension. The backend tsconfig is strict, including `noUncheckedIndexedAccess` and `exactOptionalPropertyTypes`.

Frontend calls go to `/api/*`. In dev the Vite proxy strips `/api` and forwards to `localhost:3000`. In prod nginx (`web/nginx.conf`) does the same to `api:3000` with a 330s read timeout to cover slow AI calls. API client functions live in `web/src/api/`, and `@/` aliases `web/src`. `web/src/components/ui/` contains generated shadcn components.

## Environment

Root `.env` (see `.env.example`): `DATABASE_URL`, `OLLAMA_BASE_URL`, `OLLAMA_MODEL`. Ollama often runs on a separate machine; set `OLLAMA_BASE_URL` in `.env` for Compose too.
