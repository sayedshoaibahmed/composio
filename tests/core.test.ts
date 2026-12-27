import { describe, expect, it } from "vitest";
import { containsQuote, probe, quoteInUrl, verifyClaims } from "../lib/verify";
import { assertSafeUrl, isPublicAddress, safeFetch } from "../lib/safe-fetch";
import { DraftSchema, draftProblems, type Claim, type Draft } from "../lib/schema";
import { cleanInput, findToolkit, hostOf } from "../lib/find";
import { isSlug, slugify } from "../lib/store";
import { draftJsonSchema, unescapeDeep } from "../lib/engine";

const claim = (o: Partial<Claim> = {}): Claim => ({
  id: "c1", text: "t", basis: "documented", sourceUrl: "https://docs.example.com/a", quote: "refresh tokens expire after seven days", ...o,
});
const page = (body: string, status = 200) => async (url: string) => ({ status, url, headers: {}, body });
const long = "filler words here ".repeat(200);

export const draft = (o: Partial<Draft> = {}): Draft => ({
  app: { name: "Example", website: "https://example.com", description: "d" },
  identity: "found", oauthSupport: "yes", difficulty: "easy", headline: "h", approval: "none", approvalNote: "n",
  timeline: {
    ownAccount: { handsOnMinutes: { min: 5, max: 10 }, waitDays: { min: 0, max: 0 }, basis: "estimated", note: "", claimIds: [] },
    customers: { handsOnMinutes: { min: 5, max: 10 }, waitDays: null, basis: "estimated", note: "", claimIds: [] },
  },
  prerequisites: [],
  steps: [{ stage: "own_account", title: "Create", actor: "human", why: "w", detail: "d", doneWhen: "x", link: null, claimIds: ["c1"] }],
  scopes: [],
  technical: { portalUrl: null, authorizeUrl: null, tokenUrl: null, redirectRules: "", tokenLifetime: "", pkce: "unknown", claimIds: [] },
  blockers: [], unknowns: [], reviewKit: null, claims: [claim()], ...o,
});

describe("quote check", () => {
  it("matches through markup, entities and curly quotes", () => {
    expect(containsQuote("<p>Your <b>refresh</b> tokens&nbsp;expire after <a href='#'>seven</a> days.</p>", "refresh tokens expire after seven days")).toBe(true);
    expect(containsQuote("<p>app&#8217;s owner must approve</p>", "app's owner must approve")).toBe(true);
  });
  it("does not split a word at inline tags", () => expect(containsQuote("<p>use Post<b>Script</b> files now</p>", "use PostScript files now")).toBe(true));
  it("finds text shipped as JSON in a script tag", () =>
    expect(containsQuote('<script>x={"h":"\\u003cp\\u003erefresh tokens\\nexpire after seven days"}</script>', "refresh tokens expire after seven days")).toBe(true));
  it("rejects a changed number and a partial word", () => {
    expect(containsQuote("<p>refresh tokens expire after thirty days</p>", "refresh tokens expire after seven days")).toBe(false);
    expect(containsQuote("<p>unrefresh tokens expire soon</p>", "refresh tokens expire")).toBe(false);
  });
  it("refuses quotes too short to prove anything", () => expect(containsQuote("<p>the app</p>", "the app")).toBe(false));
});

describe("quote check, cases found in review", () => {
  const no = (html: string, q: string) => expect(containsQuote(`<html><body>${html}`, q), q).toBe(false);
  const yes = (html: string, q: string) => expect(containsQuote(`<html><body>${html}`, q), q).toBe(true);
  it("does not stitch words across cells, blocks or sentences", () => {
    no("<td>Security audit: no</td><td>Review required for all apps</td>", "no review required for all apps");
    no("<p>We say no. Review required for all apps.</p>", "no review required for all apps");
  });
  it("ignores comments, even with tags inside", () => no("<!-- <b>refresh tokens expire after seven days</b> -->", "refresh tokens expire after seven days"));
  it("needs four words", () => no("<p>access token is</p>", "access token is"));
  it("spots a page that echoes its own address", () => expect(quoteInUrl("https://x.com/search?q=refresh+tokens+expire+after", "refresh tokens expire after")).toBe(true));
  it("reads entities, zero-width characters, escapes and odd attributes", () => {
    yes("<p>open Settings &rarr; Apps &rarr; New</p>", "open Settings → Apps → New");
    yes("<p>le caf&eacute; est ouvert</p>", "le café est ouvert");
    yes("<p>refresh\u200b tokens expire after</p>", "refresh tokens expire after");
    yes("<p>the app&amp;#39;s owner decides</p>", "the app's owner decides");
    yes('<script>{"t":"the app\\u2019s owner decides"}</script>', "the app's owner decides");
    yes('<a title="a > b">refresh tokens expire after</a>', "refresh tokens expire after");
  });
  it("stays fast on hostile pages", () => {
    const t = Date.now();
    for (const evil of ["<!--", "<svg ", "<script>", '<a b="', "<", "</"]) containsQuote("<html>" + evil.repeat(3_000_000 / evil.length), "refresh tokens expire after");
    expect(Date.now() - t).toBeLessThan(8000);
  }, 20_000);
});

describe("claim results", () => {
  const one = async (c: Claim, f: any) => (await verifyClaims([c], f, 0)).c1.result;
  it("covers every outcome", async () => {
    expect(await one(claim(), page("refresh tokens expire after seven days"))).toBe("confirmed");
    expect(await one(claim(), page(long))).toBe("quote_missing");
    expect(await one(claim(), page("<html><div id=root></div><script>go()</script>"))).toBe("unreachable");
    expect(await one(claim(), page(long, 403))).toBe("unreachable");
    expect(await one(claim(), async () => { throw new Error("down"); })).toBe("unreachable");
    expect(await one(claim({ basis: "inferred" }), page(""))).toBe("inferred");
  });
  it("does not excuse a short static page", async () => expect(await one(claim(), page("<html><p>Nothing here.</p>"))).toBe("quote_missing"));
  it("retries a temporary refusal once", async () => {
    let n = 0;
    const f = async (u: string) => (n++ ? page("refresh tokens expire after seven days")(u) : page("", 429)(u));
    expect(await one(claim(), f)).toBe("confirmed");
  });
  it("opens a page once for many claims", async () => {
    let n = 0;
    await verifyClaims([claim(), claim({ id: "c2", sourceUrl: "https://docs.example.com/a#x" })], async (u) => (n++, page(long)(u)));
    expect(n).toBe(1);
  });
});

describe("probes", () => {
  const tech = (o: object) => draft({ technical: { ...draft().technical, ...o } });
  it("recognises a real token endpoint", async () => {
    const [p] = await probe(tech({ tokenUrl: "https://a.example.com/t" }), page('{"error":"invalid_client"}', 401));
    expect(p.outcome).toBe("pass");
  });
  it("does not treat 404 on a token endpoint as proof (GitHub does this)", async () => {
    const [p] = await probe(tech({ tokenUrl: "https://a.example.com/t" }), page("", 404));
    expect(p.outcome).toBe("inconclusive");
  });
  it("is not fooled by a site that answers every address alike", async () => {
    const same = await probe(tech({ authorizeUrl: "https://a.example.com/auth" }), page("ok"));
    expect(same[0].outcome).toBe("inconclusive");
    const real = await probe(tech({ authorizeUrl: "https://a.example.com/auth" }), async (u) => page("", u.includes("no-such-page") ? 404 : 400)(u));
    expect(real[0].outcome).toBe("pass");
  });
  it("does not call a trailing slash a sign-in page", async () => {
    const [p] = await probe(tech({ portalUrl: "https://a.example.com/oauth-apps" }), async () => ({ ...(await page("hi")("")), url: "https://a.example.com/oauth-apps/" }));
    expect(p.detail).not.toContain("sends you");
  });
  it("skips per-customer hosts and apps without OAuth", async () => {
    expect(await probe(tech({ tokenUrl: "https://{shop}.example.com/t" }), page(""))).toEqual([]);
    expect(await probe(draft({ oauthSupport: "no" }), page(""))).toEqual([]);
  });
});

describe("safe fetch", () => {
  it("knows private addresses", () => {
    for (const ip of ["127.0.0.1", "10.1.1.1", "169.254.169.254", "192.168.0.1", "::1", "fd00::1", "::ffff:127.0.0.1", "2002:7f00:1::"]) expect(isPublicAddress(ip), ip).toBe(false);
    for (const ip of ["1.1.1.1", "2606:4700::1111"]) expect(isPublicAddress(ip), ip).toBe(true);
  });
  it("refuses unsafe URLs", () => {
    for (const u of ["file:///etc/passwd", "http://localhost/", "http://127.0.0.1/", "http://2130706433/", "http://[::1]/", "https://a:b@example.com/", "https://example.com:8080/"])
      expect(() => assertSafeUrl(u), u).toThrow();
  });
  it("refuses a public name that resolves to a private address", async () => {
    await expect(safeFetch("http://localtest.me/")).rejects.toThrow();
  });
});

describe("draft rules", () => {
  it("accepts a sound draft", () => expect(draftProblems(DraftSchema.parse(draft()))).toEqual([]));
  it("catches dangling references, missing evidence and bad ranges", () => {
    const d = draft({ claims: [claim({ id: "c9", quote: null })] });
    d.timeline.customers.handsOnMinutes = { min: 9, max: 1 };
    d.timeline.customers.basis = "documented";
    const p = draftProblems(d).join("\n");
    for (const s of ["missing claim c1", "c9 is documented but lacks", "min is above max", "documented wait needs a documented"]) expect(p).toContain(s);
  });
  it("rejects non-http links", () => {
    expect(DraftSchema.safeParse(draft({ app: { name: "x", website: "javascript:alert(1)", description: "" } })).success).toBe(false);
  });
  it("produces a JSON schema small enough for a Windows command line", () => expect(JSON.stringify(draftJsonSchema()).length).toBeLessThan(20_000));
});

describe("text cleanup", () => {
  it("removes doubled escapes", () => expect(unescapeDeep({ a: ['say \\"hi\\"'] })).toEqual({ a: ['say "hi"'] }));
});

describe("input", () => {
  it("cleans names and rejects junk", () => {
    expect(cleanInput("  Linear \n app ")).toBe("Linear app");
    for (const bad of ["", "a", "!!!", null, 5, "x".repeat(101)]) expect(cleanInput(bad)).toBeNull();
  });
  it("reads hosts", () => {
    expect(hostOf("https://www.linear.app/docs")).toBe("linear.app");
    expect(hostOf("Linear app")).toBeNull();
  });
  it("makes safe slugs", () => {
    expect(slugify("Café & Co!")).toBe("cafe-co");
    expect(isSlug("../etc")).toBe(false);
  });
  it("matches Composio toolkits", () => expect(findToolkit("GitHub")?.managed).toBe(true));
});
