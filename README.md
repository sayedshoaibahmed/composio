# OAuth launch guides

Look up an app your users want to connect. Get a guide that says how hard it is to set up your OAuth app, how long approval takes, what usually goes wrong, and what to do next. If the app is not in the library, an agent researches it while you watch and gives you a link to share.

**Live link:** https://composio-dusky-nine.vercel.app

The public site has five fact-checked guides and the guides the agent wrote in live runs. **Type any other app to watch the agent research it**, which usually takes one to three minutes. It runs on free tiers, so it can reach a daily limit. If it does, it says so, and every existing guide still opens.

## Run it

Needs Node 20 or later.

```bash
npm install
npm run dev        # http://localhost:3000
```

The library works straight away. Live research needs one of these:

- the [Claude CLI](https://code.claude.com/docs) signed in: `claude auth login`. No key needed, local use only.
- `GEMINI_API_KEY` in `.env.local`, free from [Google AI Studio](https://aistudio.google.com/apikey). Works locally and hosted. Add a free `TAVILY_API_KEY` from [Tavily](https://app.tavily.com) too: without it, search stops for ten minutes after a few queries.
- `ANTHROPIC_API_KEY` in `.env.local`, paid.

```bash
npm test                      # unit tests
npm run typecheck
npm run guide -- "Xero"       # run the live agent from the terminal
npm run verify                # re-check every library fact against its source
npm run toolkits              # refresh Composio's list of 1,089 OAuth toolkits
```

`npm run verify` exits with an error if a quote has disappeared from its source, so it can run on a schedule.

## What to try

1. Compare **GitHub** (no review documented), **QuickBooks** (questionnaire before any live company), **LinkedIn** (depends on the product), **Gmail** (review and yearly security assessment) and **Slack** (selling requires Marketplace approval).
2. Type an app that is not there. Expect one to three minutes.
3. On a guide, use **Copy brief for your agent** and paste it into a coding agent. It gets the steps it can do and stops at the ones that need you.

## Key decisions

- **Two milestones, not one estimate.** Connecting your own account often takes minutes. Opening the app to customers can take weeks. Each guide shows work and waiting separately, and says whether the provider published the wait or we estimated it.
- **The agent does not mark its own work.** Every documented fact needs a URL and an exact short quote. Code re-opens the page and looks for the quote, then requests the portal, authorize and token endpoints with a made-up client id. Failed facts go back to the agent once.
- **"Do you need this now?" comes before the steps.** Composio has a managed OAuth app for 159 of 1,089 toolkits. For those, registering your own can often wait.
- **Every step has an owner.** Agents draft, configure and check. People sign in, accept terms, pay and submit.
- **Saying "not found" is a valid result.** An app without OAuth gets a plain no and the best alternative. A name that matches no product gets a question, not a guide.

More in [docs/architecture.md](docs/architecture.md). What was tested, corrected and left unproven is in [docs/verification-report.md](docs/verification-report.md).

## Engines

| Engine | Cost | Search and page reading | Tried for real? |
|---|---|---|---|
| Claude CLI | Claude plan, local only | Claude's own tools | Yes, all sample guides |
| Gemini | Free tier | Tavily search, our own page reader | Yes. Calendly and Zoom locally, Pipedrive on the public site |
| Anthropic API | Paid | Anthropic's server tools | Not with a real key |

All three hand in the same guide format and go through the same checks. On Gemini's free tier, Google may use the prompts to improve its products. They contain only the app name and public web pages.

## Limitations

- No OAuth app was registered and no review was submitted. That needs someone's identity and acceptance of terms. Steps come from documentation plus endpoint requests.
- A confirmed quote proves the page says it, not that the agent understood it or that the provider still behaves that way. The five library guides had a separate fact-check. Live guides did not.
- Some provider pages need JavaScript or block automated requests. Those facts are labelled as unreadable.
- Work estimates are judgement.
- The Anthropic API engine has not been run with a real key. The four sample guides came from the CLI engine on a laptop, and the public site uses Gemini.
- The free Gemini engine writes shorter guides than Claude, and it runs out. The best free model allowed 20 requests a day when tried, about two guides. After that the run moves to another free model, and when all are used up it says so.
- Live guides are public to anyone with the link and are listed on the home page.

## Deploy

On Vercel:

1. Import the repository.
2. To research new apps on the site, add `GEMINI_API_KEY` (free) or `ANTHROPIC_API_KEY`. Skip this and step 3 to publish the existing guides only.
3. Add an Upstash Redis store from the Vercel marketplace. Without it, live guides disappear when the server restarts.
4. Deploy. If you added a key, research one app to confirm the API engine works.

Each function run is capped at 300 seconds, so the agent gets 240 and skips the repair pass if time is short. Any Node host works too: `npm run build && npm start`, with `DATA_DIR` on a persistent disk. Limits for new guides are 6 an hour per visitor and 40 a day in total. Change them in `.env`.
