import { z } from "zod";

/** What the agent writes. Everything the model is NOT trusted to say (did the quote
 *  exist, does the endpoint answer) lives in `Verification`, which only code fills in. */

const url = z.string().regex(/^https?:\/\/\S+$/, "must be an absolute http(s) URL");
const claimIds = z.array(z.string()).describe("ids of the claims that support this; empty if none do");
const range = z.object({ min: z.number().min(0), max: z.number().min(0) });

export const ClaimSchema = z.object({
  id: z.string().describe("short id such as c1"),
  text: z.string().describe("one checkable fact, in plain words"),
  basis: z.enum(["documented", "inferred"]).describe(
    "documented = a page you opened says so; inferred = your judgement from what you read",
  ),
  sourceUrl: url.nullable().describe("the exact page you opened; required when documented"),
  quote: z.string().nullable().describe(
    "4 to 15 consecutive words copied exactly from that page; required when documented",
  ),
});

const StageSchema = z.object({
  handsOnMinutes: range.describe("active human or agent work, not waiting"),
  waitDays: range.nullable().describe("time waiting on the provider; null if not known; 0-0 if none"),
  basis: z.enum(["documented", "estimated"]).describe("whether the WAIT is published by the provider"),
  note: z.string(),
  claimIds,
});

export const DraftSchema = z.object({
  app: z.object({
    name: z.string(),
    website: url,
    description: z.string().describe("what the app is, under 15 words"),
  }),
  identity: z.enum(["found", "not_found", "ambiguous"]).default("found").describe(
    "found = you are sure which real product this is; not_found = no such product; ambiguous = several products fit and nothing decides between them",
  ),
  oauthSupport: z.enum(["yes", "no", "unclear"]).describe(
    "can a third-party developer register an OAuth 2 app for other people's accounts?",
  ),
  difficulty: z.enum(["easy", "moderate", "hard", "blocked"]).describe(
    "easy = self-serve, same day; moderate = self-serve with real setup or light review; hard = formal review, audit or weeks of waiting; blocked = no path without a partnership, or no OAuth",
  ),
  headline: z.string().describe("the verdict in one sentence under 25 words, naming the deciding factor"),
  approval: z.enum(["none", "conditional", "required", "partner_only", "unknown"]).describe(
    "what is needed before customers outside the developer's own account can connect",
  ),
  approvalNote: z.string().describe("when approval applies and how to avoid it, if possible"),
  timeline: z.object({
    ownAccount: StageSchema.describe("until the developer can connect their own or a test account"),
    customers: StageSchema.describe("further work until any customer can connect"),
  }),
  prerequisites: z.array(z.object({ text: z.string(), claimIds })),
  steps: z.array(
    z.object({
      stage: z.enum(["own_account", "customers"]),
      title: z.string().describe("imperative, under 10 words"),
      actor: z.enum(["agent", "human", "together"]).describe(
        "agent = no login, identity, payment or legal acceptance needed; human = one of those is needed; together = agent prepares, human submits",
      ),
      why: z.string().describe("why a human is needed, or what the agent can do"),
      detail: z.string().describe("exact menu names, field names and values"),
      doneWhen: z.string().describe("an observable result"),
      link: url.nullable(),
      claimIds,
    }),
  ),
  scopes: z.array(
    z.object({ name: z.string(), use: z.string(), effect: z.string().describe("what asking for it costs: review, warning, nothing"), claimIds }),
  ).describe("the scopes that change the path, plus a sensible minimal set; at most 8"),
  technical: z.object({
    portalUrl: url.nullable().describe("where the OAuth app is created"),
    authorizeUrl: url.nullable(),
    tokenUrl: url.nullable(),
    redirectRules: z.string(),
    tokenLifetime: z.string(),
    pkce: z.enum(["required", "supported", "not_supported", "unknown"]),
    claimIds,
  }),
  blockers: z.array(
    z.object({ symptom: z.string().describe("the error text or situation the developer sees"), cause: z.string(), fix: z.string(), claimIds }),
  ),
  unknowns: z.array(z.object({ question: z.string(), howToFindOut: z.string() })),
  reviewKit: z.string().nullable().describe(
    "if there is a review or a request to send: a ready-to-adapt text for it with [BRACKETED] blanks; otherwise null",
  ),
  claims: z.array(ClaimSchema),
});

export type Draft = z.infer<typeof DraftSchema>;
export type Claim = z.infer<typeof ClaimSchema>;

export type ClaimResult = "confirmed" | "quote_missing" | "unreachable" | "inferred";
export type Probe = {
  name: string;
  target: string;
  outcome: "pass" | "fail" | "inconclusive";
  detail: string;
};
export type Verification = {
  checkedAt: string;
  claims: Record<string, { result: ClaimResult; detail: string }>;
  probes: Probe[];
};
export type Guide = Draft & {
  slug: string;
  verification: Verification;
  meta: {
    createdAt: string;
    origin: "library" | "live";
    engine: string;
    durationMs: number | null;
    repair: { attempted: number; fixed: number } | null;
    /** What people typed to get this guide, so the same words find it again. */
    askedAs?: string[];
    corrections: { date: string; note: string }[];
  };
};

/** Rules that a JSON schema cannot express. Returned to the agent as fixable messages. */
/** "No approval" is often just "we did not see one". True when no quote actually says so. */
export function approvalUnsourced(d: Draft): boolean {
  if (d.approval !== "none" || d.oauthSupport !== "yes") return false;
  const says = /\b(no|not|without|never|isn't|doesn't|don't)\b[^.]{0,60}\b(review|approv|verif)|\b(review|approv|verif)\w*\b[^.]{0,40}\b(not|isn't|optional)\b/i;
  return !d.claims.some((c) => c.basis === "documented" && c.quote && says.test(c.quote));
}

/** Says so plainly on the guide, whatever the agent wrote. */
export function cautious(d: Draft): Draft {
  if (!approvalUnsourced(d) || d.unknowns.some((u) => /review|approv/i.test(u.question))) return d;
  return {
    ...d,
    approvalNote: `No page we read says whether a review is needed, so confirm before you promise a launch date. The agent's own reading: ${d.approvalNote}`,
    unknowns: [{ question: `Does ${d.app.name} review apps before customers can connect?`, howToFindOut: "The pages we read describe no review, but none says there isn't one. Ask developer support, or create a production app and connect an account outside your organisation." }, ...d.unknowns],
  };
}

const WORDS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];
const IN_DAYS: Record<string, number> = { minute: 1 / 1440, hour: 1 / 24, day: 1, week: 7, month: 31 };
/** The longest wait a text names, in calendar days. Null when it names none. */
export function longestWait(text: string): number | null {
  const plain = text.toLowerCase().replace(new RegExp(`\\b(${WORDS.join("|")})\\b`, "g"), (w) => String(WORDS.indexOf(w)));
  const found = [...plain.matchAll(/(\d+(?:\.\d+)?)[\s-]*(business|working)?[\s-]*(minute|hour|day|week|month)s?\b/g)].map((m) => Number(m[1]) * IN_DAYS[m[3]] * (m[2] ? 1.4 : 1));
  return found.length ? Math.max(...found) : null;
}

const ABOUT_WAITING = /review|approv|verif|certif|assess|audit|\b(minute|hour|day|week|month)s?\b|immediate|instant|right away|straight away/i;

export function draftProblems(d: Draft): string[] {
  if (d.identity !== "found") return []; // nothing will be published
  const out: string[] = [];
  const ids = new Set<string>();
  for (const c of d.claims) {
    if (ids.has(c.id)) out.push(`duplicate claim id ${c.id}`);
    ids.add(c.id);
    if (c.basis === "documented" && (!c.sourceUrl || !c.quote))
      out.push(`claim ${c.id} is documented but lacks a sourceUrl or quote`);
    if (c.quote && c.quote.trim().split(/\s+/).length > 25) out.push(`claim ${c.id}: quote is over 25 words`);
  }
  const refs: [string, string[]][] = [
    ["timeline.ownAccount", d.timeline.ownAccount.claimIds],
    ["timeline.customers", d.timeline.customers.claimIds],
    ["technical", d.technical.claimIds],
    ...d.prerequisites.map((x, i): [string, string[]] => [`prerequisites[${i}]`, x.claimIds]),
    ...d.steps.map((x, i): [string, string[]] => [`steps[${i}]`, x.claimIds]),
    ...d.scopes.map((x, i): [string, string[]] => [`scopes[${i}]`, x.claimIds]),
    ...d.blockers.map((x, i): [string, string[]] => [`blockers[${i}]`, x.claimIds]),
  ];
  for (const [where, list] of refs)
    for (const id of list) if (!ids.has(id)) out.push(`${where} refers to missing claim ${id}`);
  for (const [k, s] of Object.entries(d.timeline)) {
    if (s.handsOnMinutes.min > s.handsOnMinutes.max) out.push(`timeline.${k}: handsOnMinutes min is above max`);
    if (s.waitDays && s.waitDays.min > s.waitDays.max) out.push(`timeline.${k}: waitDays min is above max`);
    if (s.basis === "documented" && !d.claims.some((c) => s.claimIds.includes(c.id) && c.basis === "documented"))
      out.push(`timeline.${k}: a documented wait needs a documented supporting claim`);
    else if (s.basis === "documented" && !d.claims.some((c) => s.claimIds.includes(c.id) && ABOUT_WAITING.test(`${c.quote} ${c.text}`)))
      out.push(`timeline.${k}: none of the supporting quotes talk about review, approval or time. Cite one that does, or set basis to "estimated" and say in the note that the provider documents no review time`);
  }
  for (const [k, s] of Object.entries(d.timeline)) {
    if (s.basis !== "documented" || !s.waitDays || s.waitDays.max < 1) continue;
    const quotes = d.claims.filter((c) => s.claimIds.includes(c.id) && c.basis === "documented").map((c) => c.quote ?? "");
    const most = Math.max(...quotes.map((q) => longestWait(q) ?? 0));
    // Room for rounding and weekends, not for an invented upper end.
    if (s.waitDays.max > most * 1.5 + 2)
      out.push(`timeline.${k}: waitDays goes up to ${s.waitDays.max}, but the supporting quotes ${most ? `name at most about ${Math.ceil(most)} calendar days` : "name no length of time"}. Use what the quotes say, or set basis to "estimated" and explain the guess in the note`);
  }
  if (d.oauthSupport === "yes" && d.steps.length === 0) out.push("steps is empty although OAuth is supported");
  if (d.claims.length === 0) out.push("claims is empty");
  return out;
}
