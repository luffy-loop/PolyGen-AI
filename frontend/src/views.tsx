import { useState, useEffect } from "react";
import Markdown from "react-markdown";
import highlight from "rehype-highlight";
import "highlight.js/styles/github-dark.css";
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  Tooltip,
  YAxis,
} from "recharts";
import { Copy, Download, RotateCcw, Trash, ArrowDown } from "lucide-react";
export async function api(path, data?: any, signal?: AbortSignal) {
  const form = data instanceof FormData;
  const r = await fetch("/api/" + path, {
    signal,
    method: data === "DELETE" ? "DELETE" : data ? "POST" : "GET",
    headers: form ? {} : { "Content-Type": "application/json" },
    body: data === "DELETE" ? undefined : form ? data : JSON.stringify(data),
  });
  const v = await r.json();
  if (!r.ok)
    throw Error(
      typeof v.detail === "string" ? v.detail : "Check input and settings",
    );
  return v;
}
function download(href, name) {
  let a = document.createElement("a");
  a.href = href;
  a.download = name;
  a.click();
}
export function save(data, f = "txt") {
  let keys = Object.keys(data[0] || {}),
    csv = (v) =>
      '"' +
      String(v ?? "")
        .replace(/^[=+@-]/, "'$&")
        .replaceAll('"', '""') +
      '"';
  let content =
    f === "csv"
      ? [
          keys.join(","),
          ...data.map((r) =>
            keys
              .map((k) =>
                csv(typeof r[k] === "object" ? JSON.stringify(r[k]) : r[k]),
              )
              .join(","),
          ),
        ].join("\n")
      : f === "json"
        ? JSON.stringify(data, null, 2)
        : data;
  let url = URL.createObjectURL(new Blob([content]));
  download(url, "polygen." + f);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export function Media({ src }) {
  return /mp3|wav|ogg/.test(src) ? (
    <audio controls src={src} />
  ) : /mp4|webm|mov/.test(src) ? (
    <video controls src={src} />
  ) : (
    <img alt="Attachment" src={src} />
  );
}
export function Result({ r, summary, reopen, notify, ...rest }: any) {
  return (
    <article>
      <h2>
        {r.provider} · {r.status}
      </h2>
      <small>{r.actual || r.requested || "Automatic selection"}</small>
      {r.fallback?.length > 0 && <p>Fallback from {r.fallback.join(", ")}</p>}
      {r.error && <b>{r.error}</b>}
      {r.target && (
        <p>
          {r.count} / {r.target} words · {r.attempt} refinements
        </p>
      )}
      {r.text && (
        <div className="markdown">
          <Markdown rehypePlugins={[highlight]}>{r.text}</Markdown>
        </div>
      )}
      {r.media && <Media src={r.media} />}
      <p>
        {r.ms ?? "N/A"} ms · {r.input ?? "N/A"} in · {r.output ?? "N/A"} out ·{" "}
        {r.total ?? "N/A"} tokens ·{" "}
        {r.cost == null ? "N/A" : "$" + r.cost.toFixed(6)}
      </p>
      <div className="row">
        {r.text && (
          <button
            onClick={() =>
              navigator.clipboard.writeText(r.text).then(() => notify("Copied"))
            }
          >
            <Copy />
            Copy
          </button>
        )}
        {(r.text || r.media) && (
          <>
            <button
              onClick={() =>
                r.media
                  ? download(r.media, r.media.split("/").pop())
                  : save(r.text)
              }
            >
              <Download />
              Save
            </button>
            <button onClick={() => summary(r)}>Summarise</button>
          </>
        )}
        {r.request && (
          <button onClick={() => reopen(r)}>
            <RotateCcw />
            Reopen
          </button>
        )}
      </div>
    </article>
  );
}
function total(rows, k) {
  let values = rows.map((r) => r[k]).filter((x) => x != null);
  return values.length ? values.reduce((a, b) => a + b, 0) : null;
}
export function Stats({ rows, connected }: any) {
  let success = rows.filter((x) => x.status === "Completed").length;
  return (
    <div className="grid stats">
      {Object.entries({
        ...(connected != null
          ? { Verified: connected }
          : {
              Successful: success,
              Failed: rows.length - success,
              "Success rate": rows.length
                ? Math.round((success / rows.length) * 100) + "%"
                : "—",
              "Known tokens": total(rows, "total") ?? "—",
            }),
        Generations: rows.length,
        "Avg. latency": rows.length
          ? Math.round(total(rows, "ms") / rows.length) + " ms"
          : "—",
        "Known spend":
          total(rows, "cost") == null
            ? "—"
            : "$" + total(rows, "cost").toFixed(5),
      }).map(([k, v]) => (
        <article key={k}>
          <small>{k}</small>
          <h2>{String(v)}</h2>
        </article>
      ))}
    </div>
  );
}
export function Reports(props: any) {
  const { rows, analytics, refresh } = props,
    [filters, F] = useState<any>({}),
    [reverse, A] = useState(false);
  const data = rows.filter((r) =>
    Object.entries(filters).every(
      ([k, v]: any) =>
        !v ||
        (k === "From"
          ? r.date.slice(0, 10) >= v
          : k === "Until"
            ? r.date.slice(0, 10) <= v
            : k === "Search"
              ? [r.prompt, r.text, r.actual]
                  .join(" ")
                  .toLowerCase()
                  .includes(v.toLowerCase())
              : r[k] === v),
    ),
  );
  if (reverse) data.reverse();
  return (
    <>
      <article className="grid">
        {["Search", "provider", "modality", "From", "Until"].map((k) => (
          <label key={k}>
            {k}
            {["provider", "modality"].includes(k) ? (
              <select onChange={(e) => F({ ...filters, [k]: e.target.value })}>
                <option value="">All</option>
                {Array.from(
                  new Set<string>(rows.map((r) => r[k]).filter(Boolean)),
                ).map((x) => (
                  <option key={x}>{x}</option>
                ))}
              </select>
            ) : (
              <input
                type={k === "Search" ? "search" : "date"}
                onChange={(e) => F({ ...filters, [k]: e.target.value })}
              />
            )}
          </label>
        ))}
      </article>
      {!data.length ? (
        <article>
          Nothing to show yet. Generate content or adjust your filters.
        </article>
      ) : (
        <>
          {analytics && (
            <>
              <Stats rows={data} />
              <div className="grid">
                {[
                  ["provider", "Requests"],
                  ["modality", "Requests"],
                  ["actual", "Requests"],
                  ["actual", "ms"],
                  ["day", "Requests"],
                  ["day", "ms"],
                  ["day", "cost"],
                ].map(([k, y], i) => {
                  let groups: any = {};
                  for (let r of data) {
                    let name =
                      k === "day" ? r.date.slice(0, 10) : r[k] || "Unknown";
                    (groups[name] ??= []).push(r);
                  }
                  let chart = Object.keys(groups)
                    .map((name) => ({
                      name,
                      value:
                        y === "Requests"
                          ? groups[name].length
                          : y === "ms"
                            ? total(groups[name], y) / groups[name].length
                            : total(groups[name], y),
                    }))
                    .filter((x) => x.value != null)
                    .sort((a, b) =>
                      k === "day"
                        ? a.name.localeCompare(b.name)
                        : b.value - a.value,
                    );
                  return (
                    <article key={i}>
                      <h2>
                        {y === "ms" ? "Average latency (ms)" : y} by{" "}
                        {k === "actual" ? "model" : k}
                      </h2>
                      {chart.length ? (
                        <ResponsiveContainer width="100%" height={200}>
                          <BarChart data={chart}>
                            <XAxis dataKey="name" fontSize={10} />
                            <YAxis width={38} />
                            <Tooltip />
                            <Bar
                              dataKey="value"
                              fill={["#ff9f66", "#6a4c93", "#ff7f66"][i % 3]}
                              radius={6}
                            />
                          </BarChart>
                        </ResponsiveContainer>
                      ) : (
                        "No known values"
                      )}
                    </article>
                  );
                })}
              </div>
            </>
          )}
          <div className="row">
            <button onClick={() => A(!reverse)}>
              {reverse ? "Oldest" : "Newest"} first
            </button>
            <button onClick={() => save(data, "json")}>Export history</button>
          </div>
          {data.slice(0, analytics ? 5 : undefined).map((r) => (
            <details key={r.id}>
              <summary>
                {new Date(r.date).toLocaleString()} · {r.provider} · {r.task} ·{" "}
                {r.prompt.slice(0, 60)}
              </summary>
              <p>{r.prompt}</p>
              <Result {...props} r={r} />
              <button
                onClick={async () => {
                  if (confirm("Delete this record?")) {
                    await api("history/" + r.id, "DELETE");
                    refresh();
                  }
                }}
              >
                <Trash />
                Delete
              </button>
            </details>
          ))}
        </>
      )}
    </>
  );
}
export function Pipeline(props: any) {
  const [w, W] = useState<any>(),
    [id, I] = useState(localStorage.workflow || "");
  useEffect(() => {
    if (!id) return;
    let timer;
    let active = true;
    async function poll() {
      try {
        let v = await api("workflows/" + id);
        if (!active) return;
        W(v);
        if (v.status === "Running") timer = setTimeout(poll, 1500);
        else props.refresh();
      } catch (e: any) {
        props.notify(e.message);
      }
    }
    poll();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [id, w?.status]);
  async function start(retry) {
    try {
      let v = await api(
        retry ? "workflows/" + id + "/retry" : "workflows",
        props.q,
      );
      W(v);
      I(v.id);
      localStorage.workflow = v.id;
    } catch (e: any) {
      props.notify(e.message);
    }
  }
  return (
    <>
      <article>
        <h2>Speech to video</h2>
        <input
          type="file"
          accept="audio/*"
          onChange={(e) => props.upload(e.target.files?.[0])}
        />
        {props.q.file && <Media src={props.q.file} />}
        {props.words}
        <button
          className="primary"
          disabled={w?.status === "Running"}
          onClick={() => start(false)}
        >
          Start workflow
        </button>
      </article>
      {w && (
        <p>
          {w.status} · {total(w.steps, "ms") || 0} ms recorded ·{" "}
          {w.steps.length && w.steps.every((r) => r.cost != null)
            ? "$" + total(w.steps, "cost")
            : "Cost N/A"}
        </p>
      )}
      {["Transcription", "Summary", "Visual prompt", "Image", "Video"].map(
        (s, i) => (
          <div key={s}>
            {i > 0 && <ArrowDown />}
            <article
              className={
                w?.stage && w.steps.length === i && w.status === "Running"
                  ? "pulse"
                  : ""
              }
            >
              <h2>
                0{i + 1} · {s}
              </h2>
              {w?.steps[i] ? (
                <Result {...props} r={w.steps[i]} />
              ) : w?.steps.length === i && w.status === "Running" ? (
                "Running"
              ) : (
                "Pending"
              )}
              {w?.steps[i]?.status === "Failed" && (
                <button onClick={() => start(true)}>Retry stage</button>
              )}
            </article>
          </div>
        ),
      )}
    </>
  );
}
