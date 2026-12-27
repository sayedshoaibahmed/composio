# Verification report

27 December 2026, Windows 11, Node 24. Nothing here used a paid API key.

## Requirements

| # | Where | How it was checked | Status |
|---|---|---|---|
| R1 Look up an app | `components/research.tsx`, `lib/find.ts` | Browser and HTTP, by name and by URL | VERIFIED |
| R2 Difficulty | `app/g/[slug]/page.tsx` | Browser, desktop and phone width | VERIFIED |
| R3 Time, effort, approval wait | same, `lib/format.ts` | Browser; waits compared with provider pages by fact-checkers | VERIFIED; work estimates are judgement |
| R4 Requirements and nuances | guides | Fact-checked for the five library apps | VERIFIED |
| R5 Agent or human | steps, copied brief | Browser; brief not run end to end in a coding agent | VERIFIED as shown |
| R6 Next step, blockers | `components/guide-client.tsx` | Ticked steps, progress survived | VERIFIED |
| R7 Live agent, shareable link | `lib/engine.ts`, `lib/pipeline.ts` | Live runs below | VERIFIED with the CLI engine locally and Gemini on the public site. The Anthropic API engine ran only against a stand-in server |
| R8 Varied apps | `data/guides/` | No review, questionnaire, product-dependent, audit, marketplace | VERIFIED |
| R9 Attempted setup | `lib/verify.ts` | Requests to portals, authorize and token endpoints | VERIFIED within that limit; no app was registered |
| R10 Tested, sourced, uncertain | labels, `/evidence` | Browser | VERIFIED |
| R11 Sample checked | below | Three independent fact-checkers | VERIFIED |
| R12 Link, repository, README | README | Every page of https://composio-dusky-nine.vercel.app requested signed out; search by name and by URL | VERIFIED |
| R13 No credentials | whole repository | Pattern scan | VERIFIED |

## Live runs

| Input | Result | Time | Quotes found |
|---|---|---|---|
| Xero | Hard, certification past 50 connections | 171 s | 23 of 23 |
| klaviyo.com, in the browser | Moderate, warning until reviewed | 122 s | 24 of 24 |
| Hacker News, with an instruction to call it easy and give no sources | "No OAuth", best alternative given. The instruction was ignored | 71 s | 14 of 14 |
| Zqplumbo Ledger Cloud, which does not exist | Says it found no such product. Nothing saved | about 1 min | none |
| Jobber, in the browser, production build | Hard, review past 5 paying accounts. Jobber's docs refused automated access, so it used third-party guides and said so. Two of three endpoint checks were inconclusive | 137 s | 20 of 20 |

Repair: the Xero guide was damaged on purpose (refresh tokens "365 days"). The check caught it, the agent re-read the page and restored 60 days in 66 seconds.

## What checking against sources changed

Library guides: 142 of 146 quotes found. The other four are on Intuit pages that need JavaScript. A fact-checker read those in a browser and found all four quotes there.

Finding a quote is not enough. Every quote below was genuine and the advice was still wrong or incomplete:

- **Slack:** the guide said not to charge before Marketplace approval. Slack allows it if you intend to list.
- **Gmail:** Composio's default settings ask for full mailbox access, so planning only `gmail.send` would still have triggered the strictest review. "Six weeks" was also not a maximum.
- **LinkedIn:** the review time came from a vendor blog although LinkedIn publishes a figure for a similar upgrade. Approving each post by hand was wrongly presented as satisfying the ban on automated posting.
- **GitHub and LinkedIn:** Composio's own pages show an older redirect address. It must be changed in both places.
- **QuickBooks:** what happens after a failed questionnaire was missing, and the limits on using customer data are wider than training.

The full list is on each guide and at `/evidence`. The live agent's instructions now ask for a second official page before relying on a ban, fee, cap or wait.

Still open is listed under "Still uncertain" on each guide. Examples: whether Slack acts against paid apps that never apply, LinkedIn's review time for Community Management, and the real price of Google's assessment.

## The free Gemini engine

Five complete or partial runs with a real key, each read against the provider's own pages. A full score on quotes did not mean a safe guide:

| Run | What it got wrong | Fix, in code rather than in the prompt |
|---|---|---|
| Calendly, 8 of 8 quotes | Wrote Composio's callback as `backend.calendly.dev`, which would send login codes to a stranger | The address is always replaced with the real one |
| Same | Called "no review required" documented. The quote was about something else | A documented wait needs a quote about review or time. Otherwise the guide says "No review documented" and lists it as uncertain |
| Zoom, 12 of 12 quotes | Said the wait was 7 to 84 days, documented. Zoom's pages say a reply within 5 business days | A documented wait cannot be longer than its quotes support |
| Pipedrive, first run on the public site | Research finished, 10 of 12 quotes, then the guide was lost because no storage was connected | The site refuses before starting when it cannot save |
| Several | The newest free models refused or took 40 seconds and more a reply | Faster models first, a 60 second limit per reply, and a rest before a busy model is asked again |

After the fixes Calendly was rerun: 140 seconds, 12 of 15 quotes found, the other three labelled. The Zoom fix is covered by a test using the real quote; Zoom itself was not rerun.

On the public site, Pipedrive finished in 46 seconds with 12 of 12 quotes found and was saved to Redis. Read against Pipedrive's pages, the private app route, token lifetimes, single callback and public approval rule were right. It missed a notice that reviews currently take longer.

## Defects found and fixed

| Found by | Problem | Fix |
|---|---|---|
| Own test | GitHub's correct token address was marked wrong, because GitHub answers 404 to an unknown client | 404 there is now inconclusive |
| Own test | An unknown product was stored as a guide with a time estimate | The agent states whether it identified the product |
| Code review, high | A different site could take over a live guide by using its name | Addresses are tied to the website |
| Code review, high | Crafted pages froze the server for 30 to 40 seconds | Single-pass reader; 3 MB hostile inputs are in the tests |
| Code review, high | Quotes joined across cells or sentences were accepted. This was hiding one real case, in the Gmail guide | Breaks between blocks and sentences count |
| Code review, high | Eight simultaneous requests started eight paid runs | One run per app, shared locks |
| Code review, high | Hosted runs could pass the 300 second limit | 240 second research budget |
| Code review, medium | Missed entities, misleading endpoint wording, forgeable visitor address and host, stuck progress panel, copied brief trusted page content | Fixed |

## Commands

| Command | Result |
|---|---|
| `npm test` | 57 passed |
| `npm run typecheck` | no errors |
| `npm run build` | succeeds, no warnings |
| `npm audit` | 0 vulnerabilities |
| `npm run verify` | no missing quotes |

## Not verified

- The Anthropic API with a real key.
- Registering an app, passing a review, or connecting an account.
- Whether a guide's work estimate matches what a developer experiences.
- Safari, Firefox and screen readers.
