# OAuth launch guides

Look up an app your users want to connect. Get a guide that says how hard it is to set up your OAuth app, how long approval takes, what usually goes wrong, and what to do next. If the app is not in the library, an agent researches it while you watch and gives you a link to share.

**Live link:** https://composio-dusky-nine.vercel.app

The public site has five fact-checked guides and four guides the agent wrote in live runs (Xero, Klaviyo, Jobber, Hacker News). **Researching a new app is off there**, because it needs a paid API key. It works locally with a Claude sign-in and no key: follow [Run it](#run-it).

## Run it

Needs Node 20 or later.

```bash
npm install
npm run dev        # http://localhost:3000
```

The library works straight away. Live research needs one of these:

- the [Claude CLI](https://code.claude.com/docs) signed in: `claude auth login`. No key needed, local use only.
- `ANTHROPIC_API_KEY` in `.env.local` (copy `.env.example`).

```bash
npm test                      # unit tests
npm run typecheck
npm run guide -- "Xero"       # run the live agent from the terminal
npm run verify                # re-check every library fact against its source
npm run toolkits              # refresh Composio's list of 1,089 OAuth toolkits
```

`npm run verify` exits with an error if a quote has disappeared from its source, so it can run on a schedule.

## What to try

1. Compare **GitHub** (no approval), **QuickBooks** (questionnaire before any live company), **LinkedIn** (depends on the product), **Gmail** (review and yearly security assessment) and **Slack** (selling requires Marketplace approval).
2. Running locally, type an app that is not there. Expect about three minutes.
3. On a guide, use **Copy brief for your agent** and paste it into a coding agent. It gets the steps it can do and stops at the ones that need you.

## Key decisions

- **Two milestones, not one estimate.** Connecting your own account often takes minutes. Opening the app to customers can take weeks. Each guide shows work and waiting separately, and says whether the provider published the wait or we estimated it.
- **The agent does not mark its own work.** Every documented fact needs a URL and an exact short quote. Code re-opens the page and looks for the quote, then requests the portal, authorize and token endpoints with a made-up client id. Failed facts go back to the agent once.
- **"Do you need this now?" comes before the steps.** Composio has a managed OAuth app for 159 of 1,089 toolkits. For those, registering your own can often wait.
- **Every step has an owner.** Agents draft, configure and check. People sign in, accept terms, pay and submit.
- **Saying "not found" is a valid result.** An app without OAuth gets a plain no and the best alternative. A name that matches no product gets a question, not a guide.

More in [docs/architecture.md](docs/architecture.md). What was tested, corrected and left unproven is in [docs/verification-report.md](docs/verification-report.md).

## Limitations

- No OAuth app was registered and no review was submitted. That needs someone's identity and acceptance of terms. Steps come from documentation plus endpoint requests.
- A confirmed quote proves the page says it, not that the agent understood it or that the provider still behaves that way. The five library guides had a separate fact-check. Live guides did not.
- Some provider pages need JavaScript or block automated requests. Those facts are labelled as unreadable.
- Work estimates are judgement.
- The Anthropic API engine and Redis storage are type-checked but have not been run, because no keys were available. The live runs used the CLI engine on a laptop. The public site runs without either.
- Live guides are public to anyone with the link and are listed on the home page.

## Deploy

On Vercel:

1. Import the repository.
2. To research new apps on the site, add `ANTHROPIC_API_KEY`. Skip this and step 3 to publish the existing guides only.
3. Add an Upstash Redis store from the Vercel marketplace. Without it, live guides disappear when the server restarts.
4. Deploy. If you added a key, research one app to confirm the API engine works.

Each function run is capped at 300 seconds, so the agent gets 240 and skips the repair pass if time is short. Any Node host works too: `npm run build && npm start`, with `DATA_DIR` on a persistent disk. Limits for new guides are 6 an hour per visitor and 40 a day in total. Change them in `.env`.
