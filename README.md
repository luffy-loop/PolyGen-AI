# PolyGen — One Portal, Every Model

A local, single-user AI workspace for comparing models, creating media and turning spoken ideas into short videos.

## Start on Windows

Use Node 24, npm and Python 3.12. From E:\PolyGen, skip the installation steps when the environment already exists.

```powershell
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r backend\requirements.txt
npm.cmd ci --prefix frontend
if (!(Test-Path .env)) { Copy-Item .env.example .env }
powershell -NoProfile -ExecutionPolicy Bypass -File .\start.ps1
```

Open http://localhost:5173. The API normally uses http://localhost:8000 and Swagger uses http://localhost:8000/docs. Check the terminal for alternate ports if occupied. Stop with Ctrl+C. To reload .env when using the launcher run `powershell -NoProfile -ExecutionPolicy Bypass -File .\start.ps1 -Restart`. A separately launched Uvicorn must be stopped in its own terminal before restarting. For manual launch run `.\.venv\Scripts\python.exe -m uvicorn backend.app.main:app --host 127.0.0.1 --port 8000` in the repository root and `npm.cmd run dev --prefix frontend` in another terminal. The root .env takes priority over inherited variables. Never put credentials in .env.example.

Edit only the root .env for credentials. Copy the required variables from .env.example and restart. Use Providers → Test connection after each change. Start with GROQ_API_KEY, GEMINI_API_KEY and OPENROUTER_API_KEY. Use OPENAI_API_KEY for image creation and RUNWAY_API_KEY for video. Provider plans, model access and credits vary. Testing credentials does not prove a specific generation will work.

## Architecture

```mermaid
flowchart LR
 UI[React + Vite] -->|/api proxy| API[FastAPI + Pydantic]
 API --> S[Routing and orchestration]
 S --> L[LiteLLM and HTTPX]
 L --> P[Provider APIs]
 S --> D[SQLAlchemy + SQLite]
 API --> F[Local media]
```

The TypeScript UI uses React Router, Tailwind, Inter, Lucide, Framer Motion, Recharts and Markdown with syntax highlighting. FastAPI streams newline-delimited JSON. Generate with Ctrl+Enter. Use Reopen to edit an earlier prompt and generate again.

## Baseline adapter coverage

|Provider|Enabled tasks|
|---|---|
|Groq|Text, transcription|
|OpenAI|Text, vision, images, speech, transcription|
|Anthropic|Text, vision|
|Gemini|Text, vision, video understanding|
|xAI|Text|
|Mistral|Text|
|DeepSeek|Text|
|OpenRouter|Text, vision|
|ElevenLabs|Speech|
|Runway|Text or image to video|

Connection checks can extend the catalog using recognized chat model metadata. Static defaults may not be available to your account. Choose another model if rejected.

## API and routing

See /docs for request schemas. GET /api/health, /api/providers, /api/models, /api/history and /api/analytics expose status and records. POST /api/upload accepts multipart file up to 15 MiB. Pass its file reference to POST /api/generate, /api/generate/stream, /api/summarize, /api/compare or /api/route. Compare accepts 3–10 model IDs. Example generation body follows.

```json
{"model":"groq/openai/gpt-oss-20b","task":"Chat","prompt":"Explain a solar eclipse."}
```

The router filters by credentials, status and task. It uses up to 20 recent requests per model in the last 500 records. Mean successful latency and mean input/output token price are divided by their respective maxima. Unknown values use the candidate mean. Speed weights latency at 80%, balanced at 50% and cheapest at 20%. Add the observed failure fraction and 0.01 for unverified credentials. Unavailable providers are excluded. Lowest score wins. With no evidence, ties follow registry order. Enable fallback to allow another provider after a rejection. Retest rate-limited providers after cooldown.

POST /api/workflows starts transcription, summary, visual prompt, image and animation. GET /api/workflows/{id} returns progress. POST /api/workflows/{id}/retry retries the failed stage. Completed results persist. Summary validation counts whitespace-separated words and requests up to three revisions outside ±10%. Revisions and media preprocessing can incur additional charges.

## Verification

```powershell
.\.venv\Scripts\python.exe -m pytest backend/tests -q
npm.cmd test --prefix frontend
npm.cmd run lint --prefix frontend
npm.cmd run build --prefix frontend
Invoke-RestMethod http://localhost:5173/api/health
```

## Troubleshooting and limits

- Keep services on loopback. No authentication or per-user isolation. Prompts, saved workflows and media are local plaintext. Deleting a history row leaves media and workflows intact.
- Missing or expired keys require a restart after editing .env. Check model availability, upload type and credits if a generation fails. Video summarization uses Gemini directly. Large inline inputs can exceed provider limits.
- Estimated spend uses known token rates only. Media pricing, cached tokens and some streaming usage may be unavailable. Workflow totals cover returned stages and can omit refinements. Stopping a request does not guarantee remote cancellation.
- Jobs run in process. Restarting during a workflow can leave it marked running. Check provider dashboards before repeating paid requests.
- Paid generation and visual browser checks still need verification. Dynamic discovery is partial. Model and API versions can change.

## Five-minute demo

1. First minute — test configured providers and stream a short creative brief.
2. Second minute — compare three models, inspect response times and export CSV.
3. Third minute — request a 100-word summary and inspect validation.
4. Fourth minute — start a short audio workflow using funded accounts. Show intermediate outputs.
5. Fifth minute — inspect routing scores, history and real usage charts. Return to the video if ready.
