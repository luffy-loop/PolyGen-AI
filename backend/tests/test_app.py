import asyncio, pytest
from fastapi.testclient import TestClient
from backend.app import service as s, main as a
from backend.app.providers import problem
from sqlalchemy import create_engine

client = TestClient(a.app)


@pytest.fixture(autouse=True)
def isolated(monkeypatch, tmp_path):
    monkeypatch.setattr(s, "engine", create_engine("sqlite:///" + str(tmp_path / "db")))
    monkeypatch.setattr(a, "engine", s.engine)
    s.Base.metadata.create_all(s.engine)
    for p in s.registry.values():
        monkeypatch.delenv(p["env"], raising=False)
        monkeypatch.setitem(p, "status", "Configured")


def test_providers():
    assert len(client.get("/api/providers").json()) == len(s.registry)
    assert all(
        "Speech" in m["tasks"] for m in client.get("/api/models?task=Speech").json()
    )
    assert all(m["provider"] in s.registry and m["tasks"] for m in s.models())


def test_errors():
    assert (
        client.post("/api/upload", files={"file": ("x.png", b"evil")}).status_code
        == 415
    )
    assert client.post("/api/generate", json={"words": 9}).status_code == 422
    assert client.get("/api/history/missing").status_code == 404
    assert (
        problem(type("E", (Exception,), {"status_code": 401})())
        == "Invalid credentials"
    )


def test_missing():
    r = client.post(
        "/api/generate", json={"prompt": "hi", "model": s.models()[0]["id"]}
    ).json()
    assert "Not configured" in r["error"]
    assert client.get("/api/history/" + r["id"]).json() == r
    assert client.delete("/api/history/" + r["id"]).json()


def test_summary(monkeypatch):
    monkeypatch.setenv("GROQ_API_KEY", "mock")
    calls = []

    async def mock(*args):
        calls.append(1)
        return dict(text="word " * (91 if len(calls) == 4 else 88))

    monkeypatch.setattr(s, "invoke", mock)
    r = client.post("/api/summarize", json={"prompt": "hi"}).json()
    assert (
        r["count"] == 91
        and r["attempt"] == 3
        and s.valid("a " * 110, 100)
        and not s.valid("a " * 111, 100)
    )


def test_compare(monkeypatch):
    ids = [m["id"] for m in s.models() if "Text" in m["tasks"]][:3]
    for k in ["GROQ", "OPENAI", "ANTHROPIC"]:
        monkeypatch.setenv(k + "_API_KEY", "mock")
    arrived = []

    async def mock(m, *args):
        arrived.append(1)
        await asyncio.sleep(0.05)
        assert len(arrived) >= 3
        if m["id"] == ids[0]:
            raise type("E", (Exception,), {"status_code": 401})()
        return dict(text="ok")

    monkeypatch.setattr(s, "invoke", mock)
    r = client.post("/api/compare", json={"prompt": "hello", "models": ids}).json()
    assert [x["status"] for x in r] == ["Failed", "Completed", "Completed"]
    assert len(s.rank(s.Query())) == 2
    assert client.post(
        "/api/generate", json={"model": ids[0], "fallback": True, "prompt": "hi"}
    ).json()["fallback"]
    assert s.cost({"rates": [1, 2]}, dict(input=3, output=2)) == 7


def test_pipeline():
    w = dict(**s.stamp(), request={}, steps=[])
    asyncio.run(s.pipeline(w))
    assert w["status"] == "Failed" and w["stage"] == "Transcribe"


def test_qualified_and_redaction():
    from backend.app.providers import qualified

    assert qualified("groq", "groq/openai/gpt-oss-20b") == "groq/openai/gpt-oss-20b"
    assert (
        qualified("gemini", "models/gemini-flash-latest")
        == "gemini/gemini-flash-latest"
    )
    for p in client.get("/api/providers").json():
        assert set(p) == {"name", "env", "url", "status", "models", "hint"}
    assert client.get("/api/health").json()["providers"] == len(s.registry)


def test_keyless_modalities():
    for task in ["Create image", "Speech", "Create video"]:
        result = client.post(
            "/api/generate", json={"task": task, "prompt": "test"}
        ).json()
        assert result["status"] == "Failed"
    assert client.get("/api/analytics").json()["total"] == 3
    assert (
        client.post("/api/route", json={"prompt": "test", "preview": True}).json()[
            "ranking"
        ]
        == []
    )
