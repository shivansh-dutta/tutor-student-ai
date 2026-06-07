# WRAITH

An ambient AI that silently watches your screen every 30 seconds using the browser's screen capture API, builds up context with Gemini Vision, and answers questions without you needing to explain anything. "Why isn't this working?" — it already knows.

## Run & Operate

- `pnpm --filter @workspace/api-server run dev` — run the API server (port 8080)
- `pnpm --filter @workspace/wraith run dev` — run the frontend
- `pnpm run typecheck` — full typecheck across all packages
- `pnpm run build` — typecheck + build all packages
- `pnpm --filter @workspace/api-spec run codegen` — regenerate API hooks and Zod schemas from the OpenAPI spec
- Required env: `GEMINI_API_KEY` — Google Gemini API key for screen analysis and Q&A

## Stack

- pnpm workspaces, Node.js 24, TypeScript 5.9
- Frontend: React + Vite + Tailwind CSS + shadcn/ui
- API: Express 5
- AI: Google Gemini (`@google/genai`) — `gemini-2.5-flash` for both vision analysis and answers
- Validation: Zod (`zod/v4`), `drizzle-zod`
- API codegen: Orval (from OpenAPI spec)
- Build: esbuild (CJS bundle)

## Where things live

- `lib/api-spec/openapi.yaml` — API contract (source of truth)
- `lib/api-client-react/src/generated/` — generated React Query hooks
- `lib/api-zod/src/generated/` — generated Zod validation schemas
- `artifacts/api-server/src/routes/wraith/index.ts` — WRAITH backend routes + in-memory context store
- `artifacts/wraith/src/App.tsx` — full frontend (screen capture, context feed, chat)

## Architecture decisions

- **In-memory context store** — WRAITH keeps the last 40 snapshots in memory per server session. Good enough for a hackathon demo. The context resets on server restart.
- **Keyword-based retrieval** — without an embedding/vector store, context search uses keyword overlap with recency fallback. Swap `searchContext()` in the wraith route for a real vector index to improve semantic recall.
- **Single route file** — all WRAITH logic (store, analysis, ask, context) lives in one file for simplicity. Split when scaling.
- **20MB body limit** — screenshots at 1280×720 JPEG 0.5 quality are ~100–200KB; the 20MB limit gives plenty of headroom.
- **No database** — WRAITH does not persist context across restarts. The context is ephemeral by design for the demo use case.

## Product

**WRAITH Classroom** — an ambient AI whiteboard tutor for education.

- `/` — **Student view**: tldraw whiteboard canvas. WRAITH captures the canvas every 5 seconds → Gemini Vision analyzes what the student is working on → observations indexed in memory. Right sidebar shows WRAITH's live observations + chat.
- `/teacher` — **Teacher view**: real-time feed of WRAITH's observations across the session. Quick prompts + Ask WRAITH to understand where students are struggling.
- WRAITH detects confusion signals (repeated attempts, crossed-out work, stuck patterns) and surfaces them in both views.
- Ask any question — no context needed. WRAITH answers as a patient tutor who's been watching the whole time.

## User preferences

_Populate as you build — explicit user instructions worth remembering across sessions._

## Gotchas

- `GEMINI_API_KEY` must be set in Replit Secrets before the API server will start
- Context is in-memory — restarting the API server clears all observed history
- `getDisplayMedia` requires a user gesture; the Activate button handles this
- Screenshots are sent as base64 JPEG to the backend — the 20MB body limit in `app.ts` supports this

## Pointers

- See the `pnpm-workspace` skill for workspace structure, TypeScript setup, and package details
