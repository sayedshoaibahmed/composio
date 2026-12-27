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
  }
  if (d.oauthSupport === "yes" && d.steps.length === 0) out.push("steps is empty although OAuth is supported");
  if (d.claims.length === 0) out.push("claims is empty");
  return out;
}
