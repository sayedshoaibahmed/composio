import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Draft, Guide } from "../lib/schema";

process.env.DATA_DIR = mkdtempSync(path.join(tmpdir(), "guides-"));
const engine = vi.hoisted(() => ({ runs: 0, next: null as unknown, delay: 20 }));
vi.mock("../lib/engine", async (original) => ({
  ...(await original<typeof import("../lib/engine")>()),
  engineName: () => "cli",
  runEngine: async () => {
    engine.runs++;
    await new Promise((r) => setTimeout(r, engine.delay));
    if (engine.next instanceof Error) throw engine.next;
    return { draft: structuredClone(engine.next), model: "test" };
  },
}));
const { joinOrStart, Refused, slugForDraft } = await import("../lib/jobs");
const { UserError } = await import("../lib/engine");
const { getGuide, saveLive } = await import("../lib/store");
const { findGuide } = await import("../lib/find");

const stage = { handsOnMinutes: { min: 1, max: 2 }, waitDays: null, basis: "estimated" as const, note: "", claimIds: [] };
const draft = (name: string, website: string): Draft => ({
  app: { name, website, description: "" }, identity: "found", oauthSupport: "no", difficulty: "blocked", headline: "h", approval: "none", approvalNote: "",
  timeline: { ownAccount: stage, customers: stage }, prerequisites: [], steps: [], scopes: [],
  technical: { portalUrl: null, authorizeUrl: null, tokenUrl: null, redirectRules: "", tokenLifetime: "", pkce: "unknown", claimIds: [] },
  blockers: [], unknowns: [], reviewKit: null, claims: [{ id: "c1", text: "t", basis: "inferred", sourceUrl: null, quote: null }],
});
beforeEach(() => Object.assign(engine, { runs: 0, delay: 20 }));

describe("jobs", () => {
  it("shares one run between simultaneous requests and finds it again by the words used", async () => {
    engine.next = draft("Acme Books", "https://acme.example.com");
    const all = await Promise.all(Array.from({ length: 8 }, () => joinOrStart("acme", "The Acme Books API", "v1")));
    await all[0].promise;
    expect(engine.runs).toBe(1);
    expect(all[7].events.at(-1)).toEqual({ type: "done", slug: "acme-books" });
    expect((await findGuide("the acme books api"))?.slug).toBe("acme-books");
  });
  it("caps runs at once, then frees the slots", async () => {
    engine.next = draft("Busy", "https://busy.example.com");
    const r = await Promise.allSettled(["a", "b", "c", "d"].map((k) => joinOrStart(k, k, "v2")));
    expect(r.filter((x) => x.status === "rejected").map((x) => (x as PromiseRejectedResult).reason)).toEqual([expect.any(Refused)]);
    await Promise.all(r.map((x) => x.status === "fulfilled" && x.value.promise));
    await (await joinOrStart("d", "d", "v2")).promise;
  });
  it("limits one visitor", async () => {
    engine.next = draft("Busy", "https://busy.example.com");
    const go = async (i: number) => (await joinOrStart(`v3-${i}`, "x", "v3")).promise;
    for (let i = 0; i < 6; i++) await go(i);
    await expect(go(7)).rejects.toThrow("hourly limit");
  });
  it("reports an unidentified product and stores nothing", async () => {
    engine.next = { ...draft("Nope", "https://nope.example.com"), identity: "not_found", headline: "No such product." };
    const job = await joinOrStart("nope", "nope", "v4");
    await job.promise;
    expect(job.events.at(-1)).toMatchObject({ type: "error", message: expect.stringContaining("No such product.") });
    expect(await getGuide("nope")).toBeNull();
  });
  it("shows a safe message for expected errors and hides unexpected ones", async () => {
    const run = async (e: Error, k: string) => { engine.next = e; const j = await joinOrStart(k, k, "v5"); await j.promise; return (j.events.at(-1) as { message: string }).message; };
    expect(await run(new UserError("Signed out."), "e1")).toBe("Signed out.");
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await run(new Error("secret path C:/x"), "e2")).not.toContain("secret");
  });
});

describe("guide addresses", () => {
  it("does not let another website take over a guide", async () => {
    const own = draft("Notable", "https://notable.example.com");
    await saveLive({ ...own, slug: "notable", verification: { checkedAt: "", claims: {}, probes: [] }, meta: { createdAt: "", origin: "live", engine: "", durationMs: 0, repair: null, corrections: [] } } as Guide);
    expect(await slugForDraft(own)).toBe("notable");
    expect(await slugForDraft(draft("Notable", "https://attacker.example.org"))).toBe("notable-attacker-example-org");
    expect(await slugForDraft(draft("GitHub", "https://github.com"))).toBe("github-live-github-com");
  });
  it("gives names without Latin letters separate addresses", async () => {
    const [a, b] = await Promise.all([slugForDraft(draft("微信", "https://a.example.com")), slugForDraft(draft("カカオ", "https://b.example.com"))]);
    expect(a).not.toBe(b);
  });
});
