/** npm run guide -- "App name or website": runs the live agent from the terminal. */
import { existsSync } from "node:fs";
import { generateGuide } from "../lib/pipeline";
import { saveLive, slugify } from "../lib/store";

if (existsSync(".env.local")) process.loadEnvFile(".env.local");

const app = process.argv.slice(2).join(" ").trim();
if (!app) throw new Error('usage: npm run guide -- "App name"');
const t0 = Date.now();
const guide = await generateGuide(app, {
  slugFor: async (d) => slugify(d.app.name),
  save: saveLive,
  onProgress: (p) => console.log(`${((Date.now() - t0) / 1000).toFixed(0).padStart(4)}s`, JSON.stringify(p)),
});
console.log(`\n${guide.headline}\nSaved as ${guide.slug}`);
