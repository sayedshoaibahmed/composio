"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import type { JobEvent } from "@/lib/jobs";

export type Entry = { name: string; slug: string; managed: boolean; guide: string | null };
type Stage = "research" | "check" | "repair";
type Run = { app: string; started: number; stage: Stage; log: { kind: string; text: string }[]; checked: { confirmed: number; total: number } | null; repaired: boolean };

async function follow(app: string, refresh: boolean, signal: AbortSignal, on: (e: JobEvent) => void) {
  const res = await fetch("/api/generate", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ app, refresh }), signal });
  if (!res.ok || !res.body) throw new Error((await res.json().catch(() => null))?.message ?? "The server did not accept the request. Try again.");
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let rest = "";
  let ended = false;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    const lines = (rest + value).split("\n");
    rest = lines.pop()!;
    for (const l of lines) if (l.trim()) {
      const e = JSON.parse(l) as JobEvent;
      ended ||= e.type === "done" || e.type === "error";
      on(e);
    }
  }
  if (!ended) throw new Error("The connection closed early. Submit the app again to pick up where it left off.");
}

export function useResearch() {
  const router = useRouter();
  const [run, setRun] = useState<Run | null>(null);
  const [error, setError] = useState<string | null>(null);
  const abort = useRef<AbortController | null>(null);
  useEffect(() => () => abort.current?.abort(), []);

  async function start(app: string, refresh = false) {
    abort.current?.abort();
    const ctl = (abort.current = new AbortController());
    setError(null);
    setRun({ app, started: Date.now(), stage: "research", log: [], checked: null, repaired: false });
    try {
      await follow(app, refresh, ctl.signal, (e) => {
        if (e.type === "done") { setRun(null); router.push(`/g/${e.slug}`); router.refresh(); }
        else if (e.type === "error") { setError(e.message); setRun(null); }
        else setRun((r) => r && (
          e.type === "stage" ? { ...r, stage: e.stage, repaired: r.repaired || e.stage === "repair" }
          : e.type === "checked" ? { ...r, checked: { confirmed: e.confirmed, total: e.total } }
          : { ...r, log: [...r.log, { kind: e.kind, text: e.text }] }));
      });
    } catch (e) {
      if (ctl.signal.aborted) return;
      setError(e instanceof TypeError ? "Could not reach the server. Check your connection and try again." : e instanceof Error ? e.message : "Something went wrong.");
      setRun(null);
    }
  }
  return { run, error, setError, start };
}

const VERB: Record<string, string> = { search: "Searched", open: "Opened", note: "" };

export function RunPanel({ run }: { run: Run }) {
  const [now, setNow] = useState(run.started);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []); // the form that had focus is gone
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  const secs = Math.max(0, Math.floor((now - run.started) / 1000));
  const order: Stage[] = ["research", "check", "repair"];
  const label: Record<Stage, string> = { research: "Read the provider's documentation", check: "Re-open every cited page and test the endpoints", repair: "Send failed facts back to the agent" };
  const at = order.indexOf(run.stage);
  return (
    <section className="run" aria-label={`Researching ${run.app}`}>
      <div className="run-head"><h2 ref={heading} tabIndex={-1}>Researching {run.app}</h2><span className="num">{Math.floor(secs / 60)}:{String(secs % 60).padStart(2, "0")}</span></div>
      <p className="dim">This usually takes a few minutes. The guide is saved even if you leave this page.</p>
      <ol className="stages" aria-live="polite">
        {order.filter((s) => s !== "repair" || run.repaired).map((s) => {
          const i = order.indexOf(s);
          return <li key={s} data-state={i < at ? "done" : i === at ? "now" : "next"}>{label[s]}{s === "check" && run.checked ? `: ${run.checked.confirmed} of ${run.checked.total} quotes found` : ""}</li>;
        })}
      </ol>
      {run.log.length > 0 && <ul className="log">{run.log.slice(-8).map((l, i) => <li key={run.log.length + i}><span>{VERB[l.kind]}</span> {l.text}</li>)}</ul>}
    </section>
  );
}

export function Finder({ entries, live }: { entries: Entry[]; live: boolean }) {
  const [q, setQ] = useState("");
  const { run, error, setError, start } = useResearch();
  const term = q.trim().toLowerCase();
  const hits = useMemo(() => {
    if (term.length < 2) return [];
    const rank = (e: Entry) => { const n = e.name.toLowerCase(); return n === term ? 0 : n.startsWith(term) ? 1 : n.includes(term) ? 2 : 9; };
    return entries.map((e) => [rank(e), e] as const).filter(([r]) => r < 9).sort((a, b) => a[0] - b[0] || Number(!!b[1].guide) - Number(!!a[1].guide) || a[1].name.length - b[1].name.length).slice(0, 6).map(([, e]) => e);
  }, [term, entries]);

  if (run) return <RunPanel run={run} />;
  return (
    <div className="finder">
      <form onSubmit={(e) => { e.preventDefault(); if (q.trim().length < 2) setError("Enter a product name or website."); else start(q.trim()); }}>
        <label htmlFor="app">App name or website</label>
        <div className="field">
          <input id="app" value={q} onChange={(e) => { setQ(e.target.value); setError(null); }} maxLength={100} placeholder="Xero, or klaviyo.com" autoComplete="off" spellCheck={false} aria-describedby="app-msg" />
          <button type="submit">Get the guide</button>
        </div>
      </form>
      <p id="app-msg" className={error ? "error" : "dim"} role={error ? "alert" : undefined}>
        {error ?? (live ? "If we don't have it yet, an agent researches it while you watch." : "Search the guides below. The agent that researches new apps is off on this public site and runs locally.")}
      </p>
      {hits.length > 0 && (
        <ul className="hits" aria-label="Matching apps">
          {hits.map((h) => (
            <li key={h.slug}>
              <span><strong>{h.name}</strong> <span className="dim">{h.managed ? "Composio has a managed app" : "Bring your own app"}</span></span>
              {h.guide ? <Link href={`/g/${h.guide}`}>Open guide</Link> : live ? <button className="link" onClick={() => start(h.name)}>Research it</button> : <span className="dim">No guide yet</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
