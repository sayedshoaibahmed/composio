import Link from "next/link";
import { Finder, type Entry } from "@/components/research";
import { engineName } from "@/lib/engine";
import { findToolkit, TOOLKITS } from "@/lib/find";
import { approvalLabel, day, DIFFICULTY, evidence, minutes, wait } from "@/lib/format";
import type { Guide } from "@/lib/schema";
import { canSave, libraryGuides, liveGuides } from "@/lib/store";

export const dynamic = "force-dynamic";
const ORDER = { easy: 0, moderate: 1, hard: 2, blocked: 3 };

function Table({ guides, caption }: { guides: Guide[]; caption: string }) {
  return (
    <div className="scroll">
      <table>
        <caption>{caption}</caption>
        <thead><tr><th scope="col">App</th><th scope="col">Difficulty</th><th scope="col">Your own account</th><th scope="col">Any customer</th><th scope="col">Quotes found</th></tr></thead>
        <tbody>
          {guides.map((g) => {
            const e = evidence(g);
            const { ownAccount: a, customers: c } = g.timeline;
            return (
              <tr key={g.slug}>
                <th scope="row"><Link href={`/g/${g.slug}`}>{g.app.name}</Link></th>
                <td><span className="diff" data-d={g.difficulty}>{DIFFICULTY[g.difficulty]}</span></td>
                <td>{g.oauthSupport === "yes" ? minutes(a.handsOnMinutes) : "Not possible"}</td>
                <td>{approvalLabel(g)}{g.oauthSupport === "yes" && <><br /><span className="dim">wait: {wait(c.waitDays)}</span></>}</td>
                <td className="num">{e.confirmed} of {g.claims.length}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export default async function Home() {
  const library = (await libraryGuides()).sort((a, b) => ORDER[a.difficulty] - ORDER[b.difficulty]);
  // The library is on disk, so it should open even when live storage is down.
  const live = await liveGuides().catch((e) => (console.error("[home] live guides:", e), []));
  const all = [...library, ...live];
  const bySlug = new Map(all.map((g) => [findToolkit(g.slug)?.slug ?? findToolkit(g.app.name)?.slug, g.slug]));
  const entries: Entry[] = TOOLKITS.map((t) => ({ ...t, guide: bySlug.get(t.slug) ?? null }));
  return (
    <>
      <section className="hero">
        <h1>Will your OAuth app take an hour or a month?</h1>
        <p className="lede">Look up an app your users want to connect. See the wait, the work and the usual blockers before you start, then follow the steps.</p>
        <Finder entries={entries} live={engineName() !== "none" && canSave} />
      </section>
      <Table guides={library} caption="Library, easiest first" />
      {live.length > 0 && <><Table guides={live.slice(0, 20)} caption="Researched live by the agent" /><p className="dim">Newest {day(live[0].meta.createdAt)}. Live guides pass the same automatic checks, but nobody has reviewed them.</p></>}
    </>
  );
}
