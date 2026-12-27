import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { cache } from "react";
import { Again, CopyButton, Steps, type StepView } from "@/components/guide-client";
import { engineName } from "@/lib/engine";
import { findToolkit, TOOLKITS_DATE } from "@/lib/find";
import { ACTOR, approvalLabel, day, DIFFICULTY, evidence, minutes, RESULT, siteUrl, wait } from "@/lib/format";
import { agentBrief } from "@/lib/markdown";
import type { Guide } from "@/lib/schema";
import { canSave, getGuide } from "@/lib/store";

type Props = { params: Promise<{ slug: string }> };
const load = cache(getGuide);

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const g = await load((await params).slug);
  return g ? { title: `${g.app.name} OAuth setup`, description: g.headline, openGraph: { title: `${g.app.name}: OAuth setup and approval`, description: g.headline } } : { title: "Guide not found" };
}

function Refs({ ids, g }: { ids: string[]; g: Guide }) {
  return <>{ids.map((id) => {
    const i = g.claims.findIndex((c) => c.id === id);
    const r = g.verification.claims[id]?.result ?? "quote_missing";
    return i < 0 ? null : <a key={id} className="ref" data-r={r} href={`#${id}`} aria-label={`Source ${i + 1}: ${RESULT[r]}`} title={`${RESULT[r]}: ${g.claims[i].text}`}>{i + 1}</a>;
  })}</>;
}

const Url = ({ href }: { href: string | null }) => href === null ? <>Not found</> : /[{}<>]/.test(href) ? <code>{href}</code> : <a href={href} rel="noreferrer">{href}</a>;

export default async function GuidePage({ params }: Props) {
  const g = await load((await params).slug);
  if (!g) notFound();
  const url = `${siteUrl((await headers()).get("host"))}/g/${g.slug}`;
  const kit = findToolkit(g.slug) ?? findToolkit(g.app.name);
  const { ownAccount: a, customers: c } = g.timeline;
  const e = evidence(g);
  const by = (x: string) => g.steps.filter((s) => s.actor === x).length;
  const view = (stage: string): StepView[] => g.steps.filter((s) => s.stage === stage).map((s) => ({
    title: s.title, actor: s.actor, actorLabel: ACTOR[s.actor],
    body: <>
      <p>{s.detail} <Refs ids={s.claimIds} g={g} /></p>
      <p className="dim">{s.why}</p>
      <p className="done-when"><b>Done when</b> {s.doneWhen}</p>
      {s.link && <p><Url href={s.link} /></p>}
    </>,
  }));

  return (
    <article className="guide">
      <header>
        <p><span className="diff" data-d={g.difficulty}>{DIFFICULTY[g.difficulty]}</span> <span className="dim">{approvalLabel(g)}</span></p>
        <h1>{g.app.name}</h1>
        <p className="lede">{g.headline}</p>
        <div className="actions">
          <CopyButton text={agentBrief(g, url)} label="Copy brief for your agent" primary />
          <CopyButton text={null} label="Copy link" />
          <a className="button quiet" href={`/g/${g.slug}/guide.md`}>Open as Markdown</a>
        </div>
      </header>

      {g.oauthSupport !== "yes" && <p className="notice" data-tone="stop">{g.oauthSupport === "no" ? "We found no way for outside developers to register an OAuth app here. The steps below are the best alternative." : "We could not establish whether outside developers can register an OAuth app here."}</p>}

      {g.oauthSupport === "yes" && <section className="path" aria-label="Timeline">
        <div>
          <h2>Connect your own account</h2>
          <p className="big">{minutes(a.handsOnMinutes)}</p>
          <p>Wait: {wait(a.waitDays)}</p>
          <p className="dim">{a.note} <Refs ids={a.claimIds} g={g} /></p>
        </div>
        <div data-wait={!c.waitDays || c.waitDays.max > 0}>
          <h2>Open it to any customer</h2>
          <p className="big">{c.waitDays === null ? "Wait unknown" : c.waitDays.max === 0 ? "No wait" : `Wait ${wait(c.waitDays)}`}</p>
          <p>Further work: {minutes(c.handsOnMinutes)}</p>
          <p className="dim">{c.waitDays && c.waitDays.max > 0 && (c.basis === "documented" && c.claimIds.some((id) => g.verification.claims[id]?.result === "confirmed") ? "Wait comes from a cited source. " : "Wait is our estimate, not a provider promise. ")}{c.note} <Refs ids={c.claimIds} g={g} /></p>
        </div>
      </section>}

      <section>
        <h2>Do you need to do this now?</h2>
        <p>{g.approvalNote}</p>
        <p>{kit?.managed
          ? <>Composio lists its own managed OAuth app for {kit.name}, so you can start connecting users through it before finishing this. Register your own when you need your name on the consent screen, other scopes, or your own rate limits.</>
          : kit ? <>Composio supports {kit.name} but has no managed OAuth app for it, so you need your own from the start.</>
          : <>This app is not in Composio's OAuth directory, so plan on your own OAuth app.</>} <a href="https://docs.composio.dev/toolkits/managed-auth" rel="noreferrer">Directory</a> <span className="dim">as of {day(TOOLKITS_DATE)}</span></p>
      </section>

      {g.prerequisites.length > 0 && <section><h2>Have these ready</h2><ul>{g.prerequisites.map((p) => <li key={p.text}>{p.text} <Refs ids={p.claimIds} g={g} /></li>)}</ul></section>}

      <section>
        <h2>Steps</h2>
        <p>An agent can do {by("agent")} of {g.steps.length} alone and prepare {by("together")} more. {by("human")} need you, usually for a sign-in, a legal agreement or a decision.</p>
        <Steps slug={g.slug} groups={[{ heading: "Connect your own account", steps: view("own_account") }, { heading: "Open it to customers", steps: view("customers") }]} />
      </section>

      {g.blockers.length > 0 && <section><h2>If you get stuck</h2>{g.blockers.map((b) => (
        <details key={b.symptom}><summary>{b.symptom}</summary><p>{b.cause} <Refs ids={b.claimIds} g={g} /></p><p><b>Fix</b> {b.fix}</p></details>
      ))}</section>}

      {g.scopes.length > 0 && <section><h2>Scopes that matter</h2><div className="scroll"><table>
        <thead><tr><th scope="col">Scope</th><th scope="col">Use it for</th><th scope="col">What it costs you</th></tr></thead>
        <tbody>{g.scopes.map((s) => <tr key={s.name}><th scope="row"><code>{s.name}</code></th><td>{s.use}</td><td>{s.effect} <Refs ids={s.claimIds} g={g} /></td></tr>)}</tbody>
      </table></div></section>}

      {g.reviewKit && <section><h2>Text for the review or request</h2><p>Replace the bracketed parts. Only claim what your product really does.</p><pre>{g.reviewKit}</pre><CopyButton text={g.reviewKit} label="Copy text" /></section>}

      <section><h2>Technical details</h2><dl>
        <dt>Developer portal</dt><dd><Url href={g.technical.portalUrl} /></dd>
        <dt>Authorize URL</dt><dd>{g.technical.authorizeUrl ? <code>{g.technical.authorizeUrl}</code> : "Not found"}</dd>
        <dt>Token URL</dt><dd>{g.technical.tokenUrl ? <code>{g.technical.tokenUrl}</code> : "Not found"}</dd>
        <dt>PKCE</dt><dd>{g.technical.pkce.replace("_", " ")}</dd>
        <dt>Redirect URIs</dt><dd>{g.technical.redirectRules}</dd>
        <dt>Token lifetime</dt><dd>{g.technical.tokenLifetime} <Refs ids={g.technical.claimIds} g={g} /></dd>
      </dl></section>

      {g.unknowns.length > 0 && <section><h2>Still uncertain</h2><ul>{g.unknowns.map((u) => <li key={u.question}><b>{u.question}</b> {u.howToFindOut}</li>)}</ul></section>}

      <section id="evidence">
        <h2>Evidence</h2>
        <p>Researched {day(g.meta.createdAt)}, checked {day(g.verification.checkedAt)}. Software re-opened each cited page and looked for the quoted words: {e.confirmed} found, {e.unreachable} on pages it could not read, {e.quote_missing} not found. {e.inferred} are the agent's judgement. A found quote shows those words are on the page. It does not prove every part of the fact, or that the provider still works that way.</p>
        {g.meta.origin === "live" && <p><b>Nobody has reviewed this guide.</b> An agent wrote it and software checked the quotes.</p>}
        {g.verification.probes.length > 0 && <><h3>What we tried</h3><p className="dim">Requests with a made-up client id. We did not create an account or an app.</p><ul className="probes">{g.verification.probes.map((p) => <li key={p.name} data-o={p.outcome}><b>{p.name}</b> {p.detail}</li>)}</ul></>}
        {g.meta.corrections.length > 0 && <><h3>Corrected after review</h3><ul>{g.meta.corrections.map((x) => <li key={x.note}>{x.note} <span className="dim">{day(x.date)}</span></li>)}</ul></>}
        <details className="sources"><summary>All {g.claims.length} facts and their sources</summary><ol className="claims">{g.claims.map((x) => {
          const v = g.verification.claims[x.id] ?? { result: "quote_missing" as const, detail: "" };
          return <li key={x.id} id={x.id}><p>{x.text}</p>{x.quote && <blockquote>{x.quote}</blockquote>}<p><span className="result" data-r={v.result} title={v.detail}>{RESULT[v.result]}</span> {x.sourceUrl && <a href={x.sourceUrl} rel="noreferrer">{x.sourceUrl.replace(/^https?:\/\/(www\.)?/, "")}</a>}</p></li>;
        })}</ol></details>
        {engineName() !== "none" && canSave && <Again app={g.app.name} />}
      </section>
    </article>
  );
}
