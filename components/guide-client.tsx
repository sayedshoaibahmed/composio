"use client";
import { useEffect, useState, type ReactNode } from "react";
import { RunPanel, useResearch } from "./research";

export function CopyButton({ text, label, primary }: { text: string | null; label: string; primary?: boolean }) {
  const [state, setState] = useState("");
  return (
    <button className={primary ? "" : "quiet"} onClick={async () => {
      try { await navigator.clipboard.writeText(text ?? location.href.split("#")[0]); setState("Copied"); } catch { setState("Copy failed"); }
      setTimeout(() => setState(""), 2000);
    }}><span aria-live="polite">{state || label}</span></button>
  );
}

export type StepView = { title: string; actor: "agent" | "human" | "together"; actorLabel: string; body: ReactNode };

export function Steps({ slug, groups }: { slug: string; groups: { heading: string; steps: StepView[] }[] }) {
  const key = `progress:${slug}`;
  const all = groups.flatMap((g) => g.steps.map((s) => s.title));
  const [done, setDone] = useState<string[]>([]);
  useEffect(() => { try { const v = JSON.parse(localStorage.getItem(key) ?? "[]"); if (Array.isArray(v)) setDone(v); } catch {} }, [key]);
  const next = all.find((t) => !done.includes(t));
  const toggle = (t: string) => setDone((d) => {
    const v = d.includes(t) ? d.filter((x) => x !== t) : [...d, t];
    try { localStorage.setItem(key, JSON.stringify(v)); } catch {}
    return v;
  });
  const n = all.filter((t) => done.includes(t)).length;
  return (
    <>
      <p className="progress" aria-live="polite">{n === 0 ? "Tick steps off as you go. Progress stays in this browser." : next ? `${n} of ${all.length} done. Next: ${next}` : "All steps done."}</p>
      {groups.filter((g) => g.steps.length).map((g) => (
        <section key={g.heading}>
          <h3 className="stage-head">{g.heading}</h3>
          <ol className="steps">
            {g.steps.map((s) => (
              <li key={s.title} data-done={done.includes(s.title)} data-next={s.title === next}>
                <input type="checkbox" checked={done.includes(s.title)} onChange={() => toggle(s.title)} aria-label={`Done: ${s.title}`} />
                <div><h4>{s.title}</h4><span className="actor" data-a={s.actor}>{s.actorLabel}</span>{s.body}</div>
              </li>
            ))}
          </ol>
        </section>
      ))}
    </>
  );
}

export function Again({ app }: { app: string }) {
  const { run, error, start } = useResearch();
  if (run) return <RunPanel run={run} />;
  return <><button className="quiet" onClick={() => start(app, true)}>Research it again</button>{error && <p className="error" role="alert">{error}</p>}</>;
}
