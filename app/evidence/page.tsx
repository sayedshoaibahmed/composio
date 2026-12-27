import type { Metadata } from "next";
import Link from "next/link";
import { day, evidence } from "@/lib/format";
import { libraryGuides, liveGuides } from "@/lib/store";

export const metadata: Metadata = { title: "How we check" };
export const dynamic = "force-dynamic";

export default async function Evidence() {
  const guides = [...(await libraryGuides()), ...(await liveGuides().catch(() => []))];
  return (
    <article className="guide">
      <header><h1>How we check</h1><p className="lede">The agent that writes a guide does not get to say its facts are true. Separate code checks them.</p></header>
      <section><h2>What happens to every guide</h2><ol>
        <li>An agent reads the provider's documentation and writes the guide. Each documented fact needs a page address and a short exact quote.</li>
        <li>Code re-opens every cited page and searches for the quote. Words that only match across separate sentences or table cells do not count. It also requests the developer portal, authorize and token endpoints with a made-up client id.</li>
        <li>Facts that fail go back to the agent once, to correct, re-source or mark as judgement. The checks then run again.</li>
        <li>Whatever still fails stays visible, labelled on the guide.</li>
      </ol></section>
      <section><h2>What this does not prove</h2><p>A quote match shows the source says something. It does not show that the agent read it correctly, or that the provider behaves that way today. We have not registered apps or gone through reviews, so time estimates marked as ours are judgement.</p></section>
      <section><h2>Results by guide</h2><div className="scroll"><table>
        <thead><tr><th scope="col">Guide</th><th scope="col">Quote found</th><th scope="col">Unreadable</th><th scope="col">Not found</th><th scope="col">Judgement</th><th scope="col">Checked</th></tr></thead>
        <tbody>{guides.map((g) => { const e = evidence(g); return <tr key={g.slug}><th scope="row"><Link href={`/g/${g.slug}#evidence`}>{g.app.name}</Link></th><td className="num">{e.confirmed}</td><td className="num">{e.unreachable}</td><td className="num">{e.quote_missing}</td><td className="num">{e.inferred}</td><td>{day(g.verification.checkedAt)}</td></tr>; })}</tbody>
      </table></div></section>
      {guides.some((g) => g.meta.corrections.length > 0) && <section><h2>What review corrected</h2>{guides.filter((g) => g.meta.corrections.length).map((g) => <div key={g.slug}><h3>{g.app.name}</h3><ul>{g.meta.corrections.map((c) => <li key={c.note}>{c.note}</li>)}</ul></div>)}</section>}
    </article>
  );
}
