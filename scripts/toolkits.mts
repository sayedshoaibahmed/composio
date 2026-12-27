/** Refreshes data/toolkits.json from Composio's public managed-auth page. */
import { writeFileSync } from "node:fs";

const SOURCE = "https://docs.composio.dev/toolkits/managed-auth.md";
const res = await fetch(SOURCE);
if (!res.ok) throw new Error(`HTTP ${res.status}`);
const items: { name: string; slug: string; managed: boolean }[] = [];
let managed: boolean | null = null;
let expected = 0;
for (const line of (await res.text()).split("\n")) {
  const h = /^## (Composio-managed|Bring your own).*\((\d+)\)/.exec(line);
  if (h) {
    managed = h[1] === "Composio-managed";
    expected += Number(h[2]);
  }
  const row = /^\| \[(.+?)\]\(\S+\) \| `([^`]+)` \|/.exec(line);
  if (row && managed !== null) items.push({ name: row[1], slug: row[2].toLowerCase(), managed });
}
if (items.length !== expected || !items.length) throw new Error(`parsed ${items.length} rows, page says ${expected}`);
writeFileSync("data/toolkits.json", JSON.stringify({ source: SOURCE, fetchedAt: new Date().toISOString().slice(0, 10), items }) + "\n");
console.log(`${items.length} toolkits, ${items.filter((t) => t.managed).length} managed`);
