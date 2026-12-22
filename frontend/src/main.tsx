import React, { useState, useEffect } from "react";
import { createRoot } from "react-dom/client";
import {
  BrowserRouter,
  NavLink,
  useLocation,
  useNavigate,
} from "react-router-dom";
import {
  LayoutGrid,
  Sparkles,
  Columns2,
  Waypoints,
  Workflow,
  History,
  ChartColumn,
  Blocks,
  Settings,
  Moon,
  Sun,
  PanelLeft,
  ArrowUpRight,
  AudioLines,
  Video,
  Image,
  Type,
  ArrowUp,
  Paperclip,
  SlidersHorizontal,
  Plus,
  X,
  Square,
  Zap,
  Clock,
  Wallet,
} from "lucide-react";
import { motion } from "framer-motion";
import "@fontsource-variable/inter";
import "./style.css";
import { api, Result, Stats, Reports, Pipeline, save, Media } from "./views";
const pages = [
  "Overview",
  "AI Playground",
  "Compare Models",
  "Smart Router",
  "Workflow Studio",
  "Generation History",
  "Analytics",
  "Providers",
  "Settings",
];
const paths = pages.map((x, i) =>
  i ? "/" + x.toLowerCase().replace(" ", "-") : "/",
);
const icons = [
  LayoutGrid,
  Sparkles,
  Columns2,
  Waypoints,
  Workflow,
  History,
  ChartColumn,
  Blocks,
  Settings,
];
const modes = {
  Text: [
    "Chat",
    "Question answering",
    "Content generation",
    "Translation",
    "Coding",
    "Custom",
    "Summary",
  ],
  Image: ["Create image", "Describe image"],
  Audio: ["Speech", "Transcribe"],
  Video: ["Create video", "Animate image", "Video summary"],
};
const initial = {
  temperature: 0.7,
  words: 100,
  stream: true,
  history: true,
  fallback: false,
  dark: false,
  model: "",
};
function App() {
  const i = Math.max(0, paths.indexOf(useLocation().pathname)),
    nav = useNavigate(),
    go = (n) => nav(paths[n]);
  const [prefs, P] = useState({
      ...initial,
      ...JSON.parse(localStorage.poly || "{}"),
    }),
    [list, L] = useState<any[]>([]),
    [rows, H] = useState<any[]>([]),
    [closed, C] = useState(innerWidth < 800),
    [note, N] = useState(""),
    [busy, B] = useState(false),
    [out, O] = useState<any[]>([]),
    [rank, R] = useState<any[]>([]),
    [q, Q] = useState<any>({
      ...prefs,
      prompt: "",
      task: "Chat",
      system: "",
      limit: 1024,
      file: "",
      voice: "alloy",
      size: "1024x1024",
      strategy: "Balanced",
    }),
    [choices, D] = useState<string[]>([]),
    [partial, S] = useState(""),
    [chat, T] = useState<any[]>([]);
  const abort = React.useRef<AbortController | null>(null);
  const refresh = () =>
    Promise.all([api("providers").then(L), api("history").then(H)]).catch((e) =>
      N(e.message),
    );
  useEffect(() => {
    refresh();
  }, []);
  useEffect(() => {
    localStorage.poly = JSON.stringify(prefs);
    document.documentElement.classList.toggle("dark", prefs.dark);
  }, [prefs]);
  useEffect(() => {
    if (note) {
      let t = setTimeout(() => N(""), 5500);
      return () => clearTimeout(t);
    }
  }, [note]);
  const update = (x) => Q((a) => ({ ...a, ...x })),
    pref = (x) => {
      P({ ...prefs, ...x });
      update(x);
    };
  const mode = Object.keys(modes).find((m) => modes[m].includes(q.task))!,
    kind = mode === "Text" ? "Text" : q.task;
  const ready = (p) =>
    ["Configured", "Verified"].includes(p.status) &&
    p.models.some((m) => !m.blocked);
  const usable = list
    .filter(ready)
    .sort(
      (a, b) =>
        Number(b.status === "Verified") - Number(a.status === "Verified"),
    );
  const models = usable.flatMap((p) => p.models.filter((m) => !m.blocked)),
    available = models.filter((m) => m.tasks.includes(kind)),
    model = available.find((m) => m.id === q.model) || available[0],
    providers = list.filter((p) =>
      p.models.some((m) => m.tasks.includes(kind)),
    ),
    connected = list.filter((p) => p.status === "Verified").length;
  useEffect(() => {
    D((prev) => prev.filter((id) => available.some((m) => m.id === id)));
  }, [list, kind]);
  const select = (label, value, options, fn) => (
    <label className={label === "Model" ? "model-field" : ""}>
      {label}
      <select
        title={value}
        value={value || ""}
        onChange={(e) => fn(e.target.value)}
      >
        {(!value || !options.length) && (
          <option disabled value="">
            No ready model - check Providers
          </option>
        )}
        {options.map((x) => {
          const p = label.toLowerCase().includes("provider")
            ? list.find((item) => item.name === x)
            : null;
          const disabled =
            p &&
            (!ready(p) ||
              (label === "Provider" &&
                !available.some((m) => m.provider === p.name)));
          return (
            <option disabled={!!disabled} value={x} key={x}>
              {x}
              {disabled
                ? " - " + (ready(p) ? "No ready models" : p.status)
                : ""}
            </option>
          );
        })}
      </select>
      {label.toLowerCase().includes("model") && value && (
        <small className="full-model">{value}</small>
      )}
    </label>
  );
  const words = (
    <label>
      Summary target · ±10%
      <div className="row">
        <input
          type="range"
          min="25"
          max="500"
          value={q.words}
          onChange={(e) =>
            i === 8
              ? pref({ words: +e.target.value })
              : update({ words: +e.target.value })
          }
        />
        <input
          style={{ width: 85 }}
          type="number"
          min="25"
          max="500"
          value={q.words}
          onChange={(e) =>
            i === 8
              ? pref({ words: +e.target.value })
              : update({ words: +e.target.value })
          }
        />
      </div>
    </label>
  );
  async function upload(file) {
    if (!file) return;
    let data = new FormData();
    data.append("file", file);
    try {
      update(await api("upload", data));
    } catch (e: any) {
      N(e.message);
    }
  }
  async function run(action = "generate", extra: any = {}) {
    if (busy) return;
    const body = {
      ...q,
      model: model?.id || "",
      models: choices,
      messages: q.task === "Chat" ? chat : [],
      ...extra,
    };
    if (!body.prompt.trim() && !body.file)
      return N("Add a prompt or attachment first.");
    if (action === "generate" && !model)
      return N("No provider ready for this task. Check Providers.");
    if (
      action === "compare" &&
      choices.some((id) => !available.some((m) => m.id === id))
    )
      return N("A selected model is unavailable. Select again.");
    if (action === "compare" && choices.length < 3)
      return N("Select at least three models.");
    if (i === 0) go(1);
    B(true);
    O([]);
    S("");
    abort.current = new AbortController();
    try {
      let data: any;
      if (
        action === "generate" &&
        q.stream &&
        kind === "Text" &&
        q.task !== "Summary"
      ) {
        let res = await fetch("/api/generate/stream", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
          signal: abort.current.signal,
        });
        if (!res.ok) throw Error("Check model, prompt and settings.");
        let reader = res.body!.pipeThrough(new TextDecoderStream()).getReader(),
          buffer = "";
        while (true) {
          let { done, value } = await reader.read();
          if (done) break;
          buffer += value;
          let lines = buffer.split("\n");
          buffer = lines.pop()!;
          for (let line of lines) {
            let v = JSON.parse(line);
            if (v.delta) S((a) => a + v.delta);
            else data = v;
          }
        }
      } else data = await api(action, body, abort.current.signal);
      if (data.ranking) {
        R(data.ranking);
        if (!data.ranking.length)
          N("No available models for this task. Check Providers.");
        data = data.result;
        if (!data) return;
      }
      O(Array.isArray(data) ? data : [data]);
      if (
        body.task === "Chat" &&
        action === "generate" &&
        data.status === "Completed"
      ) {
        T([
          ...chat,
          { role: "user", content: body.prompt },
          { role: "assistant", content: data.text },
        ]);
        update({ prompt: "" });
      }
    } catch (e: any) {
      N(
        e.name === "AbortError"
          ? "Stopped waiting. Provider charges may apply."
          : e.message,
      );
    } finally {
      B(false);
      S("");
      refresh();
    }
  }
  const reopen = (r) => {
    go(1);
    update({
      ...r.request,
      prompt: r.prompt,
      file: r.file,
      model: r.requested,
    });
    O([r]);
    T([]);
  };
  const props = {
    notify: N,
    reopen,
    summary: (r) => {
      go(1);
      run("summarize", {
        prompt: r.media ? "" : r.text,
        file: r.media || "",
        task: "Summary",
        model: "",
        messages: [],
      });
    },
    refresh,
  };
  const task = (task) => {
    update({ task, file: "", model: prefs.model });
    D([]);
    T([]);
    O([]);
    R([]);
  };
  const link = (n) => {
    let Icon = icons[n];
    return (
      <NavLink
        key={n}
        to={paths[n]}
        title={pages[n]}
        onClick={() => {
          if (innerWidth < 800) C(true);
        }}
      >
        <Icon size={18} />
        <span>{pages[n]}</span>
      </NavLink>
    );
  };
  const test = async (p) => {
    try {
      N("Checking " + p.name + "…");
      N((await api("providers/" + p.name + "/test", {})).status);
      refresh();
    } catch (e: any) {
      N(e.message);
    }
  };
  const quick = (n, Icon, sub) => (
    <button className="quick" onClick={() => go(n)}>
      <Icon />
      <div>
        {pages[n]}
        <small>{sub}</small>
      </div>
      <ArrowUpRight />
    </button>
  );
  return (
    <div className={closed ? "closed" : ""}>
      <aside>
        <strong>
          <svg width="34" height="36" viewBox="0 0 34 36">
            <path fill="#ff7f66" d="M2 9 17 1 32 9 17 18Z" />
            <path fill="#6a4c93" d="M2 12 15 20V35L2 27Z" />
            <path fill="#ff9f66" d="M18 20 32 12V22L18 30Z" />
          </svg>
          <span>PolyGen</span>
        </strong>
        {pages.slice(0, 8).map((_, n) => (
          <React.Fragment key={n}>
            {[0, 3, 5].includes(n) && (
              <small>
                {{ 0: "Main", 3: "Intelligence", 5: "Workspace" }[n]}
              </small>
            )}
            {link(n)}
          </React.Fragment>
        ))}
        <div style={{ marginTop: "auto" }} />
        {link(8)}
        <button onClick={() => pref({ dark: !prefs.dark })}>
          {prefs.dark ? <Sun /> : <Moon />}
          <span>{prefs.dark ? "Light" : "Dark"} mode</span>
        </button>
        <button onClick={() => go(7)}>
          <b style={{ color: connected ? "green" : "#ff9f66" }}>●</b>
          <span>{connected} providers verified</span>
        </button>
      </aside>
      <main>
        <header>
          <button aria-label="Toggle navigation" onClick={() => C(!closed)}>
            <PanelLeft />
          </button>
          Workspace / <b>{pages[i]}</b>
          <button style={{ marginLeft: "auto" }} onClick={() => go(7)}>
            <Blocks /> {connected} / {list.length} verified
          </button>
        </header>
        <motion.section
          key={i}
          initial={{ opacity: 0, y: 5 }}
          animate={{ opacity: 1, y: 0 }}
        >
          {i === 0 ? (
            <center>
              <h1>
                What will you <em>create today?</em>
              </h1>
              <p>One portal, every model. Start with an idea.</p>
            </center>
          ) : (
            <h1>{pages[i]}</h1>
          )}
          {i <= 3 && (
            <>
              <div className="tabs">
                {Object.keys(modes).map((m, n) => {
                  let Icon = [Type, Image, AudioLines, Video][n];
                  return (
                    <button
                      key={m}
                      className={m === mode ? "active" : ""}
                      onClick={() => task(modes[m][0])}
                    >
                      <Icon />
                      {m}
                    </button>
                  );
                })}
              </div>
              <article
                className="composer"
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  upload(e.dataTransfer.files[0]);
                }}
              >
                <div className="grid">
                  {select("Task", q.task, modes[mode], task)}
                  {i === 3 ? (
                    select(
                      "Strategy",
                      q.strategy,
                      ["Balanced", "Fastest", "Cheapest"],
                      (strategy) => update({ strategy }),
                    )
                  ) : i === 2 ? (
                    <details>
                      <summary>
                        {choices.length} selected · Choose models
                      </summary>
                      {!available.length && (
                        <p>No models ready. Check provider configuration.</p>
                      )}
                      {available.map((m) => (
                        <label key={m.id}>
                          <input
                            type="checkbox"
                            checked={choices.includes(m.id)}
                            onChange={() =>
                              D(
                                choices.includes(m.id)
                                  ? choices.filter((x) => x !== m.id)
                                  : [...choices, m.id],
                              )
                            }
                          />
                          {m.id}
                        </label>
                      ))}
                    </details>
                  ) : (
                    <>
                      {select(
                        "Provider",
                        model?.provider,
                        providers.map((p) => p.name),
                        (p) =>
                          update({
                            model: available.find((m) => m.provider === p).id,
                          }),
                      )}
                      {select(
                        "Model",
                        model?.id,
                        available
                          .filter((m) => m.provider === model?.provider)
                          .map((m) => m.id),
                        (model) => update({ model }),
                      )}
                    </>
                  )}
                </div>
                {chat.map((x, n) => (
                  <p key={n}>
                    <b>{x.role}</b> {x.content}
                  </p>
                ))}
                <textarea
                  placeholder="Describe what you’d like to create…"
                  value={q.prompt}
                  onChange={(e) => update({ prompt: e.target.value })}
                  onKeyDown={(e) => {
                    if (e.ctrlKey && e.key === "Enter")
                      document.getElementById("send")?.click();
                  }}
                />
                {q.file && (
                  <>
                    <Media src={q.file} />
                    <button onClick={() => update({ file: "" })}>
                      <X />
                      Remove
                    </button>
                  </>
                )}
                {q.task === "Speech" && (
                  <label>
                    Voice or ElevenLabs voice ID
                    <input
                      value={q.voice}
                      onChange={(e) => update({ voice: e.target.value })}
                    />
                  </label>
                )}
                {q.task === "Create image" &&
                  select(
                    "Resolution",
                    q.size,
                    ["1024x1024", "1536x1024", "1024x1536"],
                    (size) => update({ size }),
                  )}
                {q.task.includes("ummary") && words}
                <details>
                  <summary>
                    <SlidersHorizontal size={15} /> Advanced settings
                  </summary>
                  <div className="grid">
                    <label>
                      System instructions
                      <input
                        value={q.system}
                        onChange={(e) => update({ system: e.target.value })}
                      />
                    </label>
                    <label>
                      Temperature {q.temperature}
                      <input
                        type="range"
                        max="2"
                        step=".1"
                        value={q.temperature}
                        onChange={(e) =>
                          update({ temperature: +e.target.value })
                        }
                      />
                    </label>
                    <label>
                      Output tokens
                      <input
                        type="number"
                        value={q.limit}
                        onChange={(e) => update({ limit: +e.target.value })}
                      />
                    </label>
                    {words}
                  </div>
                </details>
                <div className="row">
                  <label className="btn">
                    <Paperclip />
                    Attach
                    <input
                      hidden
                      type="file"
                      onChange={(e) => upload(e.target.files?.[0])}
                    />
                  </label>
                  <button
                    onClick={() =>
                      run("summarize", { task: "Summary", messages: [] })
                    }
                  >
                    Summarise input
                  </button>
                  <button
                    onClick={() => {
                      update({ prompt: "", file: "" });
                      O([]);
                      T([]);
                    }}
                  >
                    Clear
                  </button>
                  {i === 3 && (
                    <button onClick={() => run("route", { preview: true })}>
                      Rank models
                    </button>
                  )}
                  {busy ? (
                    <button onClick={() => abort.current?.abort()}>
                      <Square />
                      Stop
                    </button>
                  ) : (
                    <button
                      id="send"
                      className="primary"
                      onClick={() =>
                        run(
                          i === 2 ? "compare" : i === 3 ? "route" : "generate",
                        )
                      }
                    >
                      {["Generate", "Generate", "Compare", "Route"][i]}
                      <ArrowUp />
                    </button>
                  )}
                </div>
              </article>
              {i === 3 && (
                <article>
                  Lower scores win. Latency and price weights are 80/20 for
                  speed, 20/80 for cost and equal for balance. Unknown values
                  use the candidate average. Failures add a penalty.
                  {rank.map((m) => (
                    <p key={m.id}>
                      {m.id} · {m.score} · {m.ms ?? "N/A"} ms · $
                      {m.price ?? "N/A"} per token · failure{" "}
                      {m.failure ?? "N/A"}
                    </p>
                  ))}
                </article>
              )}
              {busy && (
                <article className="pulse">
                  {partial || "Waiting for provider…"}
                </article>
              )}
              <div className="grid">
                {out.map((r, n) => (
                  <Result key={n} r={r} {...props} />
                ))}
              </div>
              {out.length > 1 && (
                <article>
                  {["ms", "cost", "total"].map((k) => (
                    <p key={k}>
                      Lowest {k} ·{" "}
                      {out
                        .filter((r) => r[k] != null && r.status === "Completed")
                        .sort((a, b) => a[k] - b[k])[0]?.actual || "N/A"}
                    </p>
                  ))}
                  <table>
                    <tbody>
                      {out.map((r) => (
                        <tr key={r.id}>
                          {[r.actual, r.ms, r.cost, r.total].map((v, n) => (
                            <td key={n}>{v ?? "N/A"}</td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {["json", "csv"].map((f) => (
                    <button key={f} onClick={() => save(out, f)}>
                      Export {f}
                    </button>
                  ))}
                </article>
              )}
            </>
          )}
          {i === 0 && (
            <>
              <div className="grid">
                {quick(2, Columns2, "Compare responses side by side")}
                {quick(4, Workflow, "Turn speech into a video")}
              </div>
              <Stats rows={rows} connected={connected} />
              <div className="grid">
                <article>
                  <h2>Recent generations</h2>
                  {rows.slice(0, 4).map((r) => (
                    <button key={r.id} onClick={() => reopen(r)}>
                      {r.task} · {r.prompt.slice(0, 35)}
                    </button>
                  ))}
                  {!rows.length && (
                    <p>Your first saved generation will appear here.</p>
                  )}
                </article>
                <article>
                  <h2>Provider availability</h2>
                  <p>
                    {list
                      .filter((p) => p.status === "Verified")
                      .map((p) => p.name)
                      .join(", ") ||
                      "Add an API key and test your connection to get started."}
                  </p>
                  <button onClick={() => go(7)}>
                    <Plus />
                    Manage providers
                  </button>
                </article>
              </div>
            </>
          )}
          {i === 4 && <Pipeline {...{ q, upload, words, ...props }} />}
          {[5, 6].includes(i) && (
            <Reports {...{ rows, analytics: i === 6, ...props }} />
          )}
          {i === 7 && (
            <div className="grid">
              {list.map((p) => (
                <article key={p.name}>
                  <h2>{p.name}</h2>
                  <p>{p.status}</p>
                  {p.hint && <p>{p.hint}</p>}
                  {[...new Set<string>(p.models.flatMap((m) => m.tasks))].join(
                    " · ",
                  )}
                  <details>
                    <summary>{p.models.length} models</summary>
                    {p.models.map((m) => (
                      <p key={m.id}>
                        {m.id}
                        {m.blocked
                          ? " - " + m.blocked + " (retest to refresh)"
                          : ""}
                      </p>
                    ))}
                  </details>
                  <p>Set {p.env} in .env and restart.</p>
                  <a href={p.url} target="_blank" rel="noreferrer">
                    Get API key ↗
                  </a>
                  <button onClick={() => test(p)}>Test Connection</button>
                </article>
              ))}
            </div>
          )}
          {i === 8 && (
            <article>
              {select(
                "Default provider",
                models.find((m) => m.id === prefs.model)?.provider ||
                  usable[0]?.name,
                list.map((p) => p.name),
                (p) =>
                  pref({ model: models.find((m) => m.provider === p)?.id }),
              )}
              {select(
                "Default model",
                models.find((m) => m.id === prefs.model)?.id || models[0]?.id,
                models.map((m) => m.id),
                (model) => pref({ model }),
              )}
              {words}
              <label>
                Temperature {prefs.temperature}
                <input
                  type="range"
                  max="2"
                  step=".1"
                  value={prefs.temperature}
                  onChange={(e) => pref({ temperature: +e.target.value })}
                />
              </label>
              {["dark", "stream", "history", "fallback"].map((k) => (
                <label key={k}>
                  <input
                    type="checkbox"
                    checked={prefs[k]}
                    onChange={() => pref({ [k]: !prefs[k] })}
                  />
                  {
                    {
                      dark: "Dark mode",
                      stream: "Stream text",
                      history: "Save history",
                      fallback: "Allow cross-provider fallback on rejection",
                    }[k]
                  }
                </label>
              ))}
            </article>
          )}
        </motion.section>
      </main>
      {note && <output>{note}</output>}
    </div>
  );
}
createRoot(document.getElementById("root")!).render(
  <BrowserRouter>
    <App />
  </BrowserRouter>,
);
