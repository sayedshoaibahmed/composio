import { approvalUnsourced } from "./schema";
import type { ClaimResult, Draft, Guide } from "./schema";

const span = (a: number, b: number, unit: string) => {
  const r = (n: number) => String(Math.round(n * 10) / 10);
  const plural = b === 1 ? unit : `${unit}s`;
  return a === b ? `${r(a)} ${plural}` : `${r(a)}–${r(b)} ${plural}`;
};
export function minutes({ min, max }: { min: number; max: number }) {
  if (max === 0) return "none";
  if (max < 90) return `${min === max ? max : `${min}–${max}`} min`;
  if (max < 60 * 16) return span(Math.round(min / 30) / 2, Math.round(max / 30) / 2, "hour");
  return span(Math.round(min / 240) / 2, Math.round(max / 240) / 2, "working day");
}
export function wait(w: { min: number; max: number } | null) {
  if (!w) return "unknown";
  if (w.max === 0) return "none";
  if (w.max < 1) return "under a day";
  if (w.max < 14) return w.min < 1 ? `up to ${span(w.max, w.max, "day")}` : span(w.min, w.max, "day");
  if (w.max < 70) return w.min < 7 ? `up to ${span(Math.round(w.max / 7), Math.round(w.max / 7), "week")}` : span(Math.round(w.min / 7), Math.round(w.max / 7), "week");
  return w.min < 30 ? `up to ${span(Math.round(w.max / 30), Math.round(w.max / 30), "month")}` : span(Math.round(w.min / 30), Math.round(w.max / 30), "month");
}

export const DIFFICULTY: Record<Draft["difficulty"], string> = { easy: "Easy", moderate: "Moderate", hard: "Hard", blocked: "Blocked" };
export const APPROVAL: Record<Draft["approval"], string> = {
  none: "No approval needed", conditional: "Approval in some cases", required: "Approval required",
  partner_only: "Partners only", unknown: "Approval unclear",
};
/** An app without OAuth must never read as "no approval needed". */
export const approvalLabel = (g: Draft) =>
  g.oauthSupport === "yes" ? (approvalUnsourced(g) ? "No review documented" : APPROVAL[g.approval]) : g.oauthSupport === "no" ? "No OAuth app available" : "OAuth support unclear";
export const RESULT: Record<ClaimResult, string> = {
  confirmed: "Quote found on source", unreachable: "Source not readable by our checker",
  quote_missing: "Quote not found on source", inferred: "Agent's judgement",
};
export const ACTOR = { agent: "Agent can do this", human: "You do this", together: "Agent prepares, you submit" } as const;
export const evidence = (g: Guide) => {
  const n = { confirmed: 0, unreachable: 0, quote_missing: 0, inferred: 0 };
  for (const c of g.claims) n[g.verification.claims[c.id]?.result ?? "quote_missing"]++;
  return n;
};
/** The public address, from configuration when there is any: a request header can be forged. */
export function siteUrl(host: string | null) {
  if (process.env.SITE_URL) return process.env.SITE_URL.replace(/\/$/, "");
  if (process.env.VERCEL_PROJECT_PRODUCTION_URL) return `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`;
  return `${/^(localhost|127\.)/.test(host ?? "") ? "http" : "https"}://${host ?? "localhost"}`;
}
export const day = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
