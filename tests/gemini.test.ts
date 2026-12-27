import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

const pages = vi.hoisted(() => ({ get: async (_u: string): Promise<unknown> => null }));
vi.mock("../lib/safe-fetch", async (o) => ({ ...(await o<typeof import("../lib/safe-fetch")>()), safeFetch: (u: string) => pages.get(u) }));
const { runGemini, simplify, fillNulls } = await import("../lib/gemini");
const { check, draftJsonSchema, UserError } = await import("../lib/engine");
const { approvalLabel } = await import("../lib/format");
const { DraftSchema, longestWait } = await import("../lib/schema");
const { containsQuote, readableText } = await import("../lib/verify");

const guide = DraftSchema.parse(JSON.parse(readFileSync("data/guides/github.json", "utf8")));
/** What the model sends: nulls are left out. */
const sent = JSON.parse(JSON.stringify(guide, (_k, v) => (v === null ? undefined : v)));
const call = (name: string, args: unknown, id = name) => ({ type: "function_call", id, name, arguments: args });
const ok = (...steps: unknown[]) => Response.json({ status: "requires_action", steps });
const limit = (code: string) => Response.json({ error: { code, message: "" } }, { status: 429 });

type Sent = { model: string; store: boolean; input: { type: string; call_id?: string; result?: { text: string }[] }[] };
let asked: Sent[];
let searches: RequestInit[];
function gemini(...replies: ((b: Sent) => Response)[]) {
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    if (url.includes("tavily")) return searches.push(init), Response.json({ results: [{ title: "Docs", url: "https://x.example.com/docs", content: "snippet" }] });
    const b = JSON.parse(init.body as string) as Sent;
    asked.push(b);
    return (replies[asked.length - 1] ?? replies.at(-1)!)(b);
  });
}
const activity: string[] = [];
const run = () => runGemini({ prompt: "p", signal: AbortSignal.timeout(10_000), onActivity: (a) => activity.push(a.kind) });
beforeEach(() => {
  asked = []; searches = []; activity.length = 0;
  process.env.GEMINI_API_KEY = "test";
  process.env.GEMINI_MODELS = "a,b";
  delete process.env.TAVILY_API_KEY;
  pages.get = async (u) => ({ status: 200, url: u, headers: {}, body: `<html><body><p>${"Useful text. ".repeat(40)}</p><a href="/next">n</a></body>` });
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("schema sent to Gemini", () => {
  it("uses only plain keywords, and a full guide survives the round trip", () => {
    expect(JSON.stringify(simplify(draftJsonSchema()))).not.toMatch(/"(anyOf|pattern|default|additionalProperties|minimum)":|"null"/);
    const r = check(fillNulls(draftJsonSchema(), sent));
    expect(r.ok && r.draft).toEqual(guide);
  });
  it("does not hide a field that is required and missing", () => {
    const { headline: _h, ...rest } = sent;
    expect(check(fillNulls(draftJsonSchema(), rest)).ok).toBe(false);
  });
});

describe("Gemini agent", () => {
  it("searches, opens a page, submits, and echoes model steps unchanged", async () => {
    const thought = { type: "thought", signature: "sig" };
    gemini(() => ok(thought, call("web_search", { query: "q" }), call("open_page", { url: "https://x.example.com/docs" })), () => ok(call("submit_guide", sent)));
    const r = await run();
    expect(r).toEqual({ draft: guide, model: "a" });
    expect(asked[1].store).toBe(false);
    expect(asked[1].input[1]).toEqual(thought);
    const results = asked[1].input.filter((s) => s.type === "function_result");
    expect(results.map((s) => s.call_id)).toEqual(["web_search", "open_page"]);
    expect(results[1].result![0].text).toContain("https://x.example.com/next");
    expect(new Headers(searches[0].headers).get("x-tavily-access-mode")).toBe("keyless");
    expect(activity).toEqual(["search", "open", "note", "note", "note"]);
    expect(asked[2].input.at(-1)!.result![0].text).toContain("sceptical reviewer");
  });
  it("sends problems back and accepts the corrected guide", async () => {
    gemini(() => ok(call("submit_guide", { ...sent, headline: undefined })), (b) => (expect(b.input.at(-1)!.result![0].text).toContain("headline"), ok(call("submit_guide", sent))));
    expect((await run()).draft).toEqual(guide);
  });
  it("moves to the next model at a limit", async () => {
    gemini(() => limit("rate_limit_exceeded"), () => ok(call("submit_guide", sent)));
    expect((await run()).model).toBe("b");
  });
  it("moves to the next model when one is overloaded", async () => {
    const busy = () => Response.json({ error: { code: "service_unavailable", message: "high demand" } }, { status: 503 });
    gemini(busy, busy, busy, () => ok(call("submit_guide", sent)));
    expect((await run()).model).toBe("b");
  });
  it("runs keyless searches one at a time and waits out a short limit", async () => {
    gemini(() => ok(call("web_search", { query: "a" }, "1"), call("web_search", { query: "b" }, "2")), () => ok(call("submit_guide", sent)));
    const inner = fetch;
    let open = 0, most = 0, first = true;
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      if (!url.includes("tavily")) return inner(url, init);
      if (first) return (first = false), new Response("{}", { status: 429, headers: { "retry-after": "0" } });
      most = Math.max(most, ++open);
      await new Promise((r) => setTimeout(r, 10));
      open--;
      return inner(url, init);
    });
    await run();
    expect(most).toBe(1);
    expect(asked[1].input.filter((s) => s.type === "function_result").every((s) => s.result![0].text.includes("snippet"))).toBe(true);
  });
  it("keeps the first valid draft if the review turn fails", async () => {
    gemini(() => ok(call("submit_guide", sent)), () => limit("quota_exceeded"));
    expect((await run()).draft).toEqual(guide);
  });
  it("does not go back to a model whose daily allowance is gone", async () => {
    gemini(() => limit("quota_exceeded"), () => ok(call("open_page", { url: "https://x.example.com" })), () => ok(call("submit_guide", sent)));
    expect((await run()).model).toBe("b");
    expect(asked.map((a) => a.model)).toEqual(["a", "b", "b", "b"]);
  });
  it("says so when every free allowance is used up", async () => {
    gemini(() => limit("quota_exceeded"));
    await expect(run()).rejects.toThrow("free research allowance is used up");
    expect(asked).toHaveLength(2);
  });
  it("reports a rejected key, in the shape Google really sends", async () => {
    gemini(() => Response.json([{ error: { code: 400, message: "API key not valid. Please pass a valid API key.", details: [{ reason: "API_KEY_INVALID" }] } }], { status: 400 }));
    await expect(run()).rejects.toThrow("Gemini API key was rejected");
  });
  it("survives a failed page and stops the agent opening pages forever", async () => {
    let opened = 0;
    pages.get = async () => { opened++; throw new Error("timed out"); };
    let n = 0;
    gemini((b) => {
      const last = b.input.at(-1)?.result?.[0].text ?? "";
      return last.includes("budget is used up") ? ok(call("submit_guide", sent)) : ok(call("open_page", { url: `https://x.example.com/${n++}` }));
    });
    expect((await run()).draft).toEqual(guide);
    expect(opened).toBe(14);
  });
  it("gives up on a model that never calls a tool", async () => {
    gemini(() => Response.json({ status: "completed", steps: [{ type: "model_output", content: [] }] }));
    await expect(run()).rejects.toBeInstanceOf(UserError);
    expect(asked).toHaveLength(3);
  });
});

it("never lets a model change the callback address", () => {
  const bad = { ...guide, headline: "Use https://backend.calendly.dev/api/v3/toolkits/auth/callback here" };
  const r = check(bad);
  expect(r.ok && r.draft.headline).toBe("Use https://backend.composio.dev/api/v3/toolkits/auth/callback here");
});
it("does not present an unmentioned review as proof there is none", () => {
  const silent = { ...guide, unknowns: [], approvalNote: "No approval needed." };
  const r = check(silent);
  expect(r.ok && r.draft.unknowns[0].question).toBe("Does GitHub review apps before customers can connect?");
  expect(approvalLabel(guide)).toBe("No review documented");
  const said = structuredClone(silent);
  said.claims.push({ id: "zz", text: "No review", basis: "documented", sourceUrl: "https://x.example.com", quote: "Apps do not need to be reviewed by us" });
  const s = check(said);
  expect(s.ok && s.draft.unknowns).toEqual([]);
});
it("rejects a documented wait longer than its quotes support", () => {
  const t = structuredClone(guide);
  t.claims.push({ id: "zz", text: "Review time", basis: "documented", sourceUrl: "https://x.example.com", quote: "The app review submission response time is within 5 business days." });
  const at = (max: number) => (Object.assign(t.timeline.customers, { basis: "documented", claimIds: ["zz"], waitDays: { min: 1, max } }), check(t));
  expect(at(7).ok).toBe(true);
  const r = at(84); // what a real run claimed
  expect(!r.ok && r.problems).toContain("name at most about 7 calendar days");
  expect(longestWait("usually takes four to six weeks")).toBe(42);
  expect(longestWait("reviewed in order")).toBeNull();
});
it("rejects a documented wait whose quote is about something else", () => {
  const t = structuredClone(guide);
  t.claims.push({ id: "zz", text: "Pick an environment", basis: "documented", sourceUrl: "https://x.example.com", quote: "Select Sandbox for testing or Production" });
  Object.assign(t.timeline.customers, { basis: "documented", claimIds: ["zz"] });
  const r = check(t);
  expect(!r.ok && r.problems).toContain("none of the supporting quotes");
});

it("a quote copied from what the agent reads passes the quote check", () => {
  const html = '<html><body><h1>Apps &amp; keys</h1><p>Refresh tokens <b>expire</b> after&nbsp;sixty days.</p></body>';
  const { text } = readableText(html, "https://x.example.com");
  expect(text).toBe("Apps & keys\nRefresh tokens expire after sixty days.");
  expect(containsQuote(html, "Refresh tokens expire after sixty days")).toBe(true);
});
