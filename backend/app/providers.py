import os, base64, asyncio, uuid, mimetypes
from pathlib import Path
import httpx
from dotenv import load_dotenv

ROOT = Path(__file__).resolve().parents[2]
load_dotenv(ROOT / ".env", override=True, encoding="utf-8-sig", interpolate=False)
os.environ["LITELLM_LOCAL_MODEL_COST_MAP"] = "True"
import litellm as ll

ll.suppress_debug_info = True
ll.turn_off_message_logging = True
ll.drop_params = True
media = ROOT / "media"
media.mkdir(exist_ok=True)


def store(data, ext):
    name = uuid.uuid4().hex + "." + ext
    (media / name).write_bytes(data)
    return "/api/media/" + name


def path(file):
    return media / Path(file).name


def inline(file):
    return (
        "data:"
        + mimetypes.guess_type(file)[0]
        + ";base64,"
        + base64.b64encode(path(file).read_bytes()).decode()
    )


registry = {}


def qualified(prefix, raw):
    raw = raw.removeprefix("models/")
    while raw.startswith(prefix + "/"):
        raw = raw[len(prefix) + 1 :]
    return prefix + "/" + raw


def register(name, prefix, dashboard, endpoint, models):
    env = name.upper().replace(" ", "") + "_API_KEY"
    registry[name] = dict(
        name=name,
        env=env,
        url="https://" + dashboard,
        endpoint="https://" + endpoint,
        status="Configured" if (os.getenv(env) or "").strip() else "Not configured",
        models=[],
    )
    for model, tasks in models.items():
        add(name, qualified(prefix, model), tasks)


def add(name, id, tasks, pricing=None):
    info = ll.model_cost.get(id) or ll.model_cost.get(id.split("/", 1)[1], {})
    rates = pricing or [info.get(k + "_cost_per_token") for k in ["input", "output"]]
    registry[name]["models"].append(
        dict(
            id=id,
            provider=name,
            tasks=tasks,
            stream="Text" in tasks,
            usage="Text" in tasks,
            rates=rates if "Text" in tasks else [None, None],
        )
    )


t = ["Text"]
v = t + ["Describe image"]
register(
    "Groq",
    "groq",
    "console.groq.com/keys",
    "api.groq.com/openai/v1/models",
    {"openai/gpt-oss-20b": t, "whisper-large-v3": ["Transcribe"]},
)
register(
    "OpenAI",
    "openai",
    "platform.openai.com/api-keys",
    "api.openai.com/v1/models",
    {
        "gpt-4o-mini": v,
        "gpt-image-2": ["Create image"],
        "gpt-4o-mini-tts": ["Speech"],
        "whisper-1": ["Transcribe"],
    },
)
register(
    "Anthropic",
    "anthropic",
    "console.anthropic.com/settings/keys",
    "api.anthropic.com/v1/models",
    {"claude-sonnet-4-6": v},
)
register(
    "Gemini",
    "gemini",
    "aistudio.google.com/apikey",
    "generativelanguage.googleapis.com/v1beta/models",
    {"gemini-2.5-flash": v + ["Video summary"]},
)
register("xAI", "xai", "console.x.ai", "api.x.ai/v1/models", {"grok-4": t})
register(
    "Mistral",
    "mistral",
    "console.mistral.ai/api-keys",
    "api.mistral.ai/v1/models",
    {"mistral-small-latest": t},
)
register(
    "DeepSeek",
    "deepseek",
    "platform.deepseek.com/api_keys",
    "api.deepseek.com/models",
    {"deepseek-flash": t},
)
register(
    "OpenRouter",
    "openrouter",
    "openrouter.ai/settings/keys",
    "openrouter.ai/api/v1/key",
    {"openai/gpt-4o-mini": v},
)
register(
    "ElevenLabs",
    "elevenlabs",
    "elevenlabs.io/app/settings/api-keys",
    "api.elevenlabs.io/v1/models",
    {"eleven_multilingual_v2": ["Speech"]},
)
register(
    "Runway",
    "runway",
    "dev.runwayml.com",
    "api.dev.runwayml.com/v1/organization",
    {"gen4.5": ["Create video"], "gen4_turbo": ["Animate image"]},
)


def models():
    return [
        m for p in registry.values() for m in p["models"] if m.get("available", True)
    ]


def key(p):
    return (os.getenv(p["env"]) or "").strip()


def headers(p):
    k = key(p)
    return {
        "Anthropic": {"x-api-key": k, "anthropic-version": "2023-06-01"},
        "Gemini": {"x-goog-api-key": k},
        "ElevenLabs": {"xi-api-key": k},
        "Runway": {"Authorization": f"Bearer {k}", "X-Runway-Version": "2024-11-06"},
    }.get(p["name"], {"Authorization": f"Bearer {k}"})


def problem(e):
    code = getattr(getattr(e, "response", None), "status_code", None) or getattr(
        e, "status_code", 0
    )
    response = getattr(e, "response", None)
    message = (
        response.text if isinstance(response, httpx.Response) else str(e)
    ).lower()
    if "missing_permissions" in message:
        return "Access denied"
    if any(
        s in message
        for s in [
            "insufficient_quota",
            "insufficient balance",
            "insufficient credits",
            "no credits",
            "out of credits",
            "quota_exceeded",
            "insufficient funds",
            "doesn't have any credits",
        ]
    ):
        return "Insufficient credits"
    return {
        401: "Invalid credentials",
        403: "Access denied",
        402: "Insufficient credits",
        429: "Rate limited",
        400: "Check request parameters",
        404: "Model unavailable",
        422: "Check request parameters",
    }.get(code, "Temporarily unavailable")


hints = {
    "Invalid credentials": "Check or replace the key in the root .env and restart.",
    "Access denied": "Check key permissions, organization access and billing.",
    "Rate limited": "Wait for the rate limit to reset, then test again.",
    "Insufficient credits": "Check the provider account balance and spending limit.",
    "Temporarily unavailable": "Check network connectivity and retry the connection test.",
    "Model unavailable": "Refresh the provider catalog and choose another model.",
    "Not configured": "Supply the indicated key in the root .env and restart.",
    "Check request parameters": "Check the model, input format, length and generation settings.",
}


async def check(p):
    if not key(p):
        p["status"] = "Not configured"
        return
    try:
        async with httpx.AsyncClient(timeout=12, headers=headers(p)) as c:
            res = (await c.get(p["endpoint"])).raise_for_status().json()
            name = p["name"]
            if name == "OpenRouter":
                res = (
                    (await c.get("https://openrouter.ai/api/v1/models"))
                    .raise_for_status()
                    .json()
                )
            if name in ("Runway", "ElevenLabs"):
                for m in p["models"]:
                    m.pop("blocked", None)
                p["status"] = "Verified"
                return
            prefix = p["name"].lower()
            items = res.get("data", res.get("models", []))
            catalog = {
                qualified(prefix, x.get("id") or x.get("name", "")): x for x in items
            }
            if not catalog:
                p["status"] = "Temporarily unavailable"
                return
            for m in p["models"]:
                m.pop("blocked", None)
                m["available"] = m["id"] in catalog
            known = {m["id"] for m in models()}
            for id, item in catalog.items():
                if any(
                    token in id.lower()
                    for token in (
                        "prompt-guard",
                        "safeguard",
                        "-tts",
                        "-image",
                        "-audio",
                        "-transcribe",
                        "-embedding",
                        "-realtime",
                    )
                ):
                    continue
                if name == "OpenRouter" and id.split("/")[1].lower() in {
                    "cohere",
                    "huggingface",
                }:
                    continue
                if id in known:
                    continue
                info = ll.model_cost.get(id) or ll.model_cost.get(
                    id.split("/", 1)[1], {}
                )
                if name == "OpenRouter":
                    a = item.get("architecture", {})
                    if "text" in a.get("output_modalities", []) and "text" in a.get(
                        "input_modalities", []
                    ):
                        rates = [
                            float(item["pricing"].get(k, -1) or 0)
                            for k in ["prompt", "completion"]
                        ]
                        add(
                            name,
                            id,
                            v if "image" in a["input_modalities"] else t,
                            rates if min(rates) >= 0 else None,
                        )
                elif info.get("mode") == "chat" and (
                    not info.get("litellm_provider")
                    or info["litellm_provider"] == prefix
                ):
                    add(name, id, v if info.get("supports_vision") else t)
            p["status"] = "Verified"
    except Exception as e:
        p["status"] = problem(e)


async def invoke(m, q, emit=None):
    p = registry[m["provider"]]
    id = m["id"]
    raw = id.split("/", 1)[1]
    opts = dict(model=id, api_key=key(p), num_retries=0, timeout=100)
    async with httpx.AsyncClient(headers=headers(p), timeout=120) as c:
        if q.task == "Transcribe":
            with path(q.file).open("rb") as f:
                r = await ll.atranscription(file=f, **opts)
            return dict(text=r.text)
        if q.task == "Create image":
            r = (
                (
                    await c.post(
                        "https://api.openai.com/v1/images/generations",
                        json=dict(model=raw, prompt=q.prompt, size=q.size),
                    )
                )
                .raise_for_status()
                .json()
            )
            return dict(media=store(base64.b64decode(r["data"][0]["b64_json"]), "png"))
        if q.task == "Speech":
            if m["provider"] == "ElevenLabs":
                voice = q.voice
                if voice == "alloy":
                    voice = (
                        (await c.get("https://api.elevenlabs.io/v1/voices"))
                        .raise_for_status()
                        .json()["voices"][0]["voice_id"]
                    )
                r = await c.post(
                    "https://api.elevenlabs.io/v1/text-to-speech/" + voice,
                    json=dict(text=q.prompt, model_id=raw),
                )
            else:
                r = await c.post(
                    "https://api.openai.com/v1/audio/speech",
                    json=dict(model=raw, input=q.prompt, voice=q.voice),
                )
            return dict(media=store(r.raise_for_status().content, "mp3"))
        if m["provider"] == "Runway":
            base = "https://api.dev.runwayml.com/v1/"
            data = dict(model=raw, promptText=q.prompt, ratio="1280:720", duration=5)
            if q.task == "Animate image":
                data["promptImage"] = inline(q.file)
            job = (
                (
                    await c.post(
                        base
                        + (
                            "image_to_video"
                            if "promptImage" in data
                            else "text_to_video"
                        ),
                        json=data,
                    )
                )
                .raise_for_status()
                .json()["id"]
            )
            for n in range(90):
                await asyncio.sleep(min(2**n, 5))
                r = (await c.get(base + "tasks/" + job)).raise_for_status().json()
                if r["status"] == "SUCCEEDED":
                    async with httpx.AsyncClient(timeout=90) as download:
                        return dict(
                            media=store(
                                (await download.get(r["output"][0]))
                                .raise_for_status()
                                .content,
                                "mp4",
                            )
                        )
                if r["status"] in ("FAILED", "CANCELED"):
                    break
            raise TimeoutError()
        if q.task == "Video summary":
            data = dict(
                contents=[
                    dict(
                        parts=[
                            dict(text="Describe the video and transcribe its speech."),
                            dict(
                                inline_data=dict(
                                    mime_type=mimetypes.guess_type(q.file)[0],
                                    data=inline(q.file).split(",")[1],
                                )
                            ),
                        ]
                    )
                ]
            )
            r = (
                (
                    await c.post(
                        "https://generativelanguage.googleapis.com/v1beta/models/"
                        + raw
                        + ":generateContent",
                        json=data,
                    )
                )
                .raise_for_status()
                .json()
            )
            return dict(text=r["candidates"][0]["content"]["parts"][0]["text"])
    content = q.prompt
    if q.task == "Describe image":
        content = [
            dict(type="text", text=q.prompt or "Describe this image in detail"),
            dict(type="image_url", image_url=dict(url=inline(q.file))),
        ]
    messages = (
        ([dict(role="system", content=q.system)] if q.system else [])
        + q.messages
        + [dict(role="user", content=content)]
    )
    r = await ll.acompletion(
        **opts,
        messages=messages,
        temperature=q.temperature,
        max_tokens=q.limit,
        stream=bool(emit),
        **({"stream_options": {"include_usage": True}} if emit else {}),
    )
    if emit:
        chunks = []
        async for chunk in r:
            chunks.append(chunk)
            if chunk.choices:
                await emit(dict(delta=chunk.choices[0].delta.content or ""))
        r = ll.stream_chunk_builder(chunks, messages=messages)
    text = r.choices[0].message.content
    if not text:
        raise ValueError()
    u = getattr(r, "usage", None)
    return dict(
        text=text,
        actual=r.model or id,
        input=getattr(u, "prompt_tokens", None),
        output=getattr(u, "completion_tokens", None),
        total=getattr(u, "total_tokens", None),
    )
