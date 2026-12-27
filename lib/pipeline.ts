import { engineName, runEngine, UserError, type Activity } from "./engine";
import { researchPrompt, repairPrompt, type Failure } from "./prompt";
import type { Draft, Guide, Verification } from "./schema";
import { verify } from "./verify";

export type Progress =
  | { type: "stage"; stage: "research" | "check" | "repair" }
  | ({ type: "activity" } & Activity)
  | { type: "checked"; confirmed: number; total: number };

export const isFailure = (r: string) => r === "quote_missing" || r === "unreachable";
const today = () => new Date().toISOString().slice(0, 10);

export function failures(d: Draft, v: Verification): Failure[] {
  return d.claims
    .filter((c) => isFailure(v.claims[c.id]?.result))
    .map((c) => ({ id: c.id, text: c.text, sourceUrl: c.sourceUrl, quote: c.quote, reason: v.claims[c.id].detail }));
}

export function tally(d: Draft, v: Verification) {
  const documented = d.claims.filter((c) => c.basis === "documented");
  return { confirmed: documented.filter((c) => v.claims[c.id]?.result === "confirmed").length, total: documented.length };
}

type Options = {
  slugFor: (d: Draft) => Promise<string>;
  save: (g: Guide) => Promise<void>;
  onProgress: (p: Progress) => void;
  hint?: string;
  budgetMs?: number;
};

/** research -> check -> save -> repair once -> check -> save.
 *  The guide is saved before the repair pass, so a slow or failed repair cannot lose it. */
export async function generateGuide(app: string, o: Options): Promise<Guide> {
  const started = Date.now();
  const budget = o.budgetMs ?? Number(process.env.TIME_BUDGET_SECONDS || (process.env.VERCEL ? 240 : 780)) * 1000;
  const signal = AbortSignal.timeout(budget);
  const onActivity = (a: Activity) => o.onProgress({ type: "activity", ...a });
  const report = (d: Draft, v: Verification) => o.onProgress({ type: "checked", ...tally(d, v) });

  o.onProgress({ type: "stage", stage: "research" });
  let draft: Draft;
  let model: string;
  try {
    ({ draft, model } = await runEngine({ prompt: researchPrompt(app, today(), o.hint), signal, onActivity }));
  } catch (e) {
    if (signal.aborted) throw new UserError("Research took too long and was stopped. Try again, or use the app's full website address.");
    throw e;
  }

  if (draft.identity !== "found")
    throw new UserError(
      /website|url|spelling/i.test(draft.headline) ? draft.headline : `${draft.headline} Check the spelling, or enter the app's website.`,
    );

  o.onProgress({ type: "stage", stage: "check" });
  const first = await verify(draft);
  report(draft, first);
  const build = (d: Draft, v: Verification, slug: string, repair: Guide["meta"]["repair"]): Guide => ({
    ...d, slug, verification: v,
    meta: { createdAt: new Date().toISOString(), origin: "live", engine: `${engineName()}:${model}`, durationMs: Date.now() - started, repair, askedAs: [app], corrections: [] },
  });
  const slug = await o.slugFor(draft);
  let guide = build(draft, first, slug, null);
  await o.save(guide);

  const failed = failures(draft, first);
  if (failed.length && Date.now() - started < budget * 0.65) {
    o.onProgress({ type: "stage", stage: "repair" });
    try {
      const { draft: fixed } = await runEngine({ prompt: repairPrompt(draft, failed, today()), signal, onActivity });
      const second = await verify(fixed);
      const before = tally(draft, first);
      const after = tally(fixed, second);
      // Keep the repair only if it did not cost us evidence.
      if (failures(fixed, second).length < failed.length && after.confirmed >= before.confirmed) {
        guide = build(fixed, second, slug, { attempted: failed.length, fixed: failed.length - failures(fixed, second).length });
        report(fixed, second);
        await o.save(guide);
      }
    } catch (e) {
      console.error("[pipeline] repair skipped:", e instanceof Error ? e.message : e);
    }
  }
  return guide;
}
