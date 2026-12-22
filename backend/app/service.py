from .providers import registry, models, key, ROOT, invoke, problem, hints
from sqlalchemy import create_engine, Column, String, JSON, select
from sqlalchemy.orm import Session, declarative_base
from pydantic import BaseModel, Field
import os, time, uuid, datetime, statistics, asyncio

url = os.getenv("DATABASE_URL", "sqlite:///./polygen.db").replace(
    "sqlite:///./", "sqlite:///" + ROOT.as_posix() + "/"
)
engine = create_engine(url)
Base = declarative_base()


class Record(Base):
    __tablename__ = "records"
    id = Column(String, primary_key=True)
    kind = Column(String)
    data = Column(JSON)


Base.metadata.create_all(engine)


def put(r, kind="history"):
    with Session(engine) as s:
        s.merge(Record(id=r["id"], kind=kind, data=r))
        s.commit()
    return r


def rows(kind="history"):
    with Session(engine) as s:
        return sorted(
            s.scalars(select(Record.data).where(Record.kind == kind)),
            key=lambda r: r["date"],
            reverse=True,
        )


def stamp():
    return dict(
        id=uuid.uuid4().hex,
        date=datetime.datetime.now(datetime.timezone.utc).isoformat(),
    )


class Query(BaseModel):
    task: str = "Chat"
    model: str = ""
    models: list[str] = Field(default_factory=list, max_length=10)
    prompt: str = Field("", max_length=100000)
    system: str = Field("", max_length=8000)
    file: str = Field("", pattern=r"^([/]api/media/[a-f0-9]{32}[.][a-z0-9]+)?$")
    messages: list[dict[str, str]] = []
    temperature: float = Field(0.7, ge=0, le=2)
    limit: int = Field(1024, ge=1, le=32000)
    words: int = Field(100, ge=25, le=500)
    size: str = "1024x1024"
    voice: str = Field("alloy", pattern="^[a-zA-Z0-9_-]+$")
    strategy: str = "Balanced"
    fallback: bool = False
    history: bool = True
    preview: bool = False


def change(q, **kwargs):
    return q.model_copy(update=kwargs)


def kind(q):
    return (
        q.task
        if q.task
        in [
            "Create image",
            "Describe image",
            "Transcribe",
            "Speech",
            "Create video",
            "Animate image",
            "Video summary",
        ]
        else "Text"
    )


def modality(q):
    return {
        "Create image": "Image",
        "Describe image": "Image",
        "Transcribe": "Audio",
        "Speech": "Audio",
        "Create video": "Video",
        "Animate image": "Video",
        "Video summary": "Video",
    }.get(q.task, "Text")


def rank(q):
    data = rows()[:500]
    options = []
    for m in models():
        p = registry[m["provider"]]
        if (
            kind(q) not in m["tasks"]
            or m.get("blocked")
            or not key(p)
            or p["status"] not in ["Verified", "Configured"]
        ):
            continue
        recent = [r for r in data if r.get("used") == m["id"]][:20]
        times = [r["ms"] for r in recent if r["status"] == "Completed"]
        options.append(
            dict(
                **m,
                ms=statistics.mean(times) if times else None,
                price=statistics.mean(m["rates"]) if None not in m["rates"] else None,
                failure=1 - len(times) / len(recent) if recent else None,
                score=0 if p["status"] == "Verified" else 0.01,
            )
        )
    w = {"Fastest": 0.8, "Cheapest": 0.2}.get(q.strategy, 0.5)
    for k, weight in [("ms", w), ("price", 1 - w)]:
        known = [x[k] for x in options if x[k] != None] or [1]
        for x in options:
            x["score"] += (
                weight
                * (x[k] if x[k] != None else statistics.mean(known))
                / (max(known) or 1)
            )
    for x in options:
        x["score"] = round(x["score"] + (x["failure"] or 0), 5)
    return sorted(options, key=lambda x: x["score"])


def cost(m, r):
    if any(r.get(k) == None for k in ["input", "output"]) or None in m["rates"]:
        return None
    return r["input"] * m["rates"][0] + r["output"] * m["rates"][1]


async def single(q, emit=None):
    start = time.monotonic()
    r = dict(
        **stamp(),
        task=q.task,
        modality=modality(q),
        requested=q.model,
        prompt=q.prompt,
        file=q.file,
        status="Failed",
        fallback=[],
        request=q.model_dump(exclude={"messages", "models"}),
    )
    options = rank(q)
    if q.model:
        options = [
            m for m in models() if m["id"] == q.model and kind(q) in m["tasks"]
        ] + [m for m in options if m["id"] != q.model and q.fallback]
    error = (
        "Model unavailable"
        if q.model
        else "No compatible provider ready. Check keys and connection status in Providers."
    )
    for m in options if q.fallback else options[:1]:
        p = registry[m["provider"]]
        r.update(provider=p["name"], used=m["id"])
        if not key(p):
            error = "Not configured · " + p["env"]
        else:
            try:
                result = await invoke(m, q, emit)
                r.update(result)
                r.setdefault("actual", m["id"])
                r.update(cost=cost(m, r), status="Completed")
                p["status"] = "Verified"
                m.pop("blocked", None)
                break
            except Exception as e:
                error = problem(e)
                if error in [
                    "Rate limited",
                    "Temporarily unavailable",
                    "Model unavailable",
                ]:
                    m["blocked"] = error
                if (
                    error not in ["Rate limited", "Temporarily unavailable"]
                    or len(p["models"]) == 1
                ) and error in [
                    "Invalid credentials",
                    "Rate limited",
                    "Insufficient credits",
                    "Temporarily unavailable",
                ]:
                    p["status"] = error
                if error not in [
                    "Invalid credentials",
                    "Rate limited",
                    "Insufficient credits",
                    "Model unavailable",
                    "Access denied",
                ]:
                    break
        if not q.fallback or m == options[-1]:
            break
        r["fallback"].append(m["id"] + " · " + error)
    if r["status"] == "Failed":
        r["error"] = (error + " " + hints.get(error, "")).strip()
    r["ms"] = round((time.monotonic() - start) * 1000)
    return put(r) if q.history else r


def valid(text, n):
    return 9 * n <= 10 * len(text.split()) <= 11 * n


async def generate(q, emit=None):
    if q.task not in ("Summary", "Video summary"):
        return await single(q, emit)
    source = q.prompt
    if q.file:
        task = {
            "mp3": "Transcribe",
            "wav": "Transcribe",
            "ogg": "Transcribe",
            "mp4": "Video summary",
            "webm": "Video summary",
            "mov": "Video summary",
        }.get(q.file.split(".")[-1], "Describe image")
        pre = await single(
            change(
                q,
                task=task,
                model=(
                    q.model
                    if any(m["id"] == q.model and task in m["tasks"] for m in models())
                    else ""
                ),
                prompt="",
                messages=[],
            )
        )
        if pre["status"] == "Failed":
            return pre
        source += "\n" + pre["text"]
    model = (
        q.model
        if any(m["id"] == q.model and "Text" in m["tasks"] for m in models())
        else ""
    )
    feedback = ""
    for attempt in range(4):
        r = await single(
            change(
                q,
                task="Summary",
                model=model,
                file="",
                messages=[],
                prompt=f"Summarize in exactly {q.words} words. Keep essential facts and context. Return only the summary. {feedback}\n{source}",
            )
        )
        if r["status"] == "Failed":
            return r
        count = len(r["text"].split())
        ok = valid(r["text"], q.words)
        r.update(
            prompt=q.prompt,
            file=q.file,
            target=q.words,
            count=count,
            attempt=attempt,
            status="Completed" if ok else "Failed",
            error=None if ok else "Outside ±10% word tolerance",
        )
        if q.history:
            put(r)
        if ok:
            break
        feedback = f"Previous length was {count} words. Adjust accordingly."
    return r


async def compare(q):
    return await asyncio.gather(*(generate(change(q, model=id)) for id in q.models))


stages = ["Transcribe", "Summary", "Visual prompt", "Create image", "Animate image"]


async def pipeline(w):
    q = Query(**w["request"])
    for i in range(len(w["steps"]), 5):
        w.update(status="Running", stage=stages[i])
        put(w, "workflow")
        prev = w["steps"][-1].get("text", "") if i else ""
        req = change(
            q,
            task=stages[i],
            model="",
            file=q.file if i == 0 else w["steps"][3]["media"] if i == 4 else "",
            prompt=(
                "Write a concise cinematic image prompt for: " + prev
                if i == 2
                else w["steps"][1]["text"] if i == 4 else prev
            ),
            messages=[],
        )
        try:
            r = await generate(req)
        except Exception:
            r = dict(status="Failed", error="Stage failed")
        w["steps"].append(r)
        if r["status"] == "Failed":
            w["status"] = "Failed"
            break
    else:
        w["status"] = "Completed"
    put(w, "workflow")
