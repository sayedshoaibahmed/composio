/** npm run verify [slug...]              re-check stored guides against their sources
 *  npm run verify -- --write [slug...]   also store the result */
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { DraftSchema, draftProblems, type Guide } from "../lib/schema";
import { failures, tally } from "../lib/pipeline";
import { verify } from "../lib/verify";

const args = process.argv.slice(2);
const write = args.includes("--write");
const named = args.filter((a) => !a.startsWith("--"));
const files = ["data/guides", "data/samples"].flatMap((d) => (existsSync(d) ? readdirSync(d).map((f) => `${d}/${f}`) : []))
  .filter((f) => !named.length || named.some((n) => f.endsWith(`/${n}.json`)));
if (!files.length) throw new Error("no matching guides");
let bad = 0;

await Promise.all(files.map(async (file) => {
  const old = JSON.parse(readFileSync(file, "utf8")) as Guide;
  const draft = DraftSchema.parse(old);
  const problems = draftProblems(draft);
  const v = await verify(draft);
  const t = tally(draft, v);
  const failed = failures(draft, v);
  bad += problems.length + failed.filter((f) => v.claims[f.id].result === "quote_missing").length;
  console.log([
    `\n${old.slug}: ${t.confirmed}/${t.total} quotes found`,
    ...problems.map((p) => `  PROBLEM ${p}`),
    ...failed.map((f) => `  ${v.claims[f.id].result.toUpperCase()} ${f.id} ${f.sourceUrl}\n    "${f.quote}" (${f.reason})`),
    ...v.probes.map((p) => `  probe ${p.outcome}: ${p.name}: ${p.detail}`),
  ].join("\n"));
  if (write) writeFileSync(file, JSON.stringify({ ...draft, slug: old.slug, verification: v, meta: old.meta }, null, 2) + "\n");
}));
process.exitCode = bad ? 1 : 0;
