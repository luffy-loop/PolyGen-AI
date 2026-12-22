from fastapi import FastAPI, UploadFile, HTTPException, BackgroundTasks
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from .service import *
from .providers import check, media, store, path
import filetype, json, logging, re

app = FastAPI(title="PolyGen")
app.add_middleware(
    CORSMiddleware,
    allow_origins=[os.getenv("FRONTEND_URL", "http://localhost:5173")],
    allow_methods=["GET", "POST", "DELETE"],
    allow_headers=["Content-Type"],
)
app.mount("/api/media", StaticFiles(directory=media))


@app.exception_handler(Exception)
async def error(req, e):
    logging.error(json.dumps(dict(error=type(e).__name__)))
    return JSONResponse({"detail": "Request failed"}, 500)


@app.get("/api/health")
def health():
    return {
        "status": "ok",
        "app": "polygen",
        "pid": os.getpid(),
        "providers": len(registry),
    }


def public_provider(p):
    return dict(
        name=p["name"],
        env=p["env"],
        url=p["url"],
        status=p["status"],
        hint=hints.get(p["status"], ""),
        models=[m for m in p["models"] if m.get("available", True)],
    )


@app.get("/api/providers")
def providers():
    return [public_provider(p) for p in registry.values()]


@app.post("/api/providers/{provider}/test")
async def test(provider: str):
    if provider not in registry:
        raise HTTPException(404, "Unknown provider")
    p = registry[provider]
    await check(p)
    return public_provider(p)


@app.get("/api/models")
def catalog(task: str = ""):
    return [m for m in models() if not task or task in m["tasks"]]


@app.post("/api/upload")
async def upload(file: UploadFile):
    data = await file.read(15 * 1024 * 1024 + 1)
    if len(data) > 15 * 1024 * 1024:
        raise HTTPException(413, "15 MB maximum")
    ext = filetype.guess_extension(data)
    if ext not in ["jpg", "png", "webp", "mp3", "wav", "ogg", "mp4", "webm", "mov"]:
        raise HTTPException(415, "Unsupported file type")
    return dict(file=store(data, ext))


def validate(q):
    if q.file and not path(q.file).is_file():
        raise HTTPException(404, "Missing upload")
    if not q.prompt.strip() and not q.file:
        raise HTTPException(422, "Add input")
    ext = q.file.split(".")[-1]
    for tasks, allowed in [
        (["Transcribe"], ["wav", "mp3", "ogg"]),
        (["Describe image", "Animate image"], ["jpg", "png", "webp"]),
        (["Video summary"], ["mp4", "mov", "webm"]),
    ]:
        if q.task in tasks and ext not in allowed:
            raise HTTPException(422, "Attach a compatible file")


@app.post("/api/generate")
async def run(q: Query):
    validate(q)
    return await generate(q)


@app.post("/api/summarize")
async def summary(q: Query):
    return await run(change(q, task="Summary"))


@app.post("/api/compare")
async def comparison(q: Query):
    validate(q)
    if len(set(q.models)) < 3:
        raise HTTPException(422, "Choose three models")
    return await compare(q)


@app.post("/api/route")
async def route(q: Query):
    validate(q)
    ranking = rank(q)
    return dict(
        ranking=ranking,
        result=None if q.preview else await generate(change(q, model="")),
    )


@app.post("/api/generate/stream")
async def stream(q: Query):
    validate(q)

    async def events():
        queue = asyncio.Queue()

        async def worker():
            try:
                await queue.put(await generate(q, queue.put))
            finally:
                await queue.put(None)

        task = asyncio.create_task(worker())
        try:
            while (event := await queue.get()) is not None:
                yield json.dumps(event) + "\n"
        finally:
            task.cancel()

    return StreamingResponse(events(), media_type="application/x-ndjson")


@app.get("/api/history")
def history():
    return rows()


@app.get("/api/analytics")
def analytics():
    data = rows()
    return dict(
        total=len(data),
        success=sum(r["status"] == "Completed" for r in data),
        records=data,
    )


def find(id, kind="history"):
    with Session(engine) as s:
        rec = s.get(Record, id)
        if not rec or rec.kind != kind:
            raise HTTPException(404, "Record missing")
        return rec.data


@app.get("/api/history/{id}")
def detail(id: str):
    return find(id)


@app.delete("/api/history/{id}")
def delete(id: str):
    find(id)
    with Session(engine) as s:
        s.delete(s.get(Record, id))
        s.commit()
    return True


@app.post("/api/workflows")
async def start(q: Query, bg: BackgroundTasks):
    validate(change(q, task="Transcribe"))
    w = put(
        dict(**stamp(), steps=[], request=q.model_dump(), status="Running"), "workflow"
    )
    bg.add_task(pipeline, w)
    return w


@app.get("/api/workflows/{id}")
def workflow(id: str):
    return find(id, "workflow")


@app.post("/api/workflows/{id}/retry")
async def retry(id: str, bg: BackgroundTasks):
    w = workflow(id)
    if w["status"] != "Failed":
        raise HTTPException(409, "No failed stage")
    w["steps"].pop()
    w["status"] = "Running"
    put(w, "workflow")
    bg.add_task(pipeline, w)
    return w
