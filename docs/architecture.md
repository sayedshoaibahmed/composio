# Architecture

```
browser ── POST /api/generate ──> job ──> agent (search + read) ──> draft guide
   ^            NDJSON progress     |                                   |
   |                                |        code: re-open every cited page, find the quote
   |                                |        code: request portal, authorize, token endpoints
   |                                |                                   |
   |                                |<── save ── failed facts? ── agent repairs once ── check again
   └──────────── /g/{slug} <────────┘
```

| File | Job |
|---|---|
| `lib/schema.ts` | Shape of a guide, plus rules a JSON schema cannot express |
| `lib/prompt.ts` | Research and repair instructions |
| `lib/engine.ts` | Picks the engine; runs the Anthropic API and the Claude CLI |
| `lib/gemini.ts` | Free engine: Gemini with Tavily search and our own page reader |
| `lib/verify.ts` | Quote checks and endpoint probes |
| `lib/safe-fetch.ts` | Fetches untrusted URLs without reaching private addresses |
| `lib/pipeline.ts` | Research, check, save, repair, check, save |
| `lib/jobs.ts` | Shares one run between people asking for the same app |
| `lib/store.ts` | Library files in the repo; live guides on disk or in Redis |

## Decisions

1. **Two milestones, not one time estimate.** "Works for me" and "works for my customers" are different projects. Mixing them is what surprises developers.
2. **The model does not grade itself.** It must hand over a URL and an exact short quote. Code decides whether that holds. The labels come from code, not the model.
3. **Quote matching ignores everything but letters and digits.** Markup, curly quotes and text shipped inside scripts would otherwise cause false failures.
4. **"Unreadable" is separate from "not found".** A page built by JavaScript is not evidence against a fact.
5. **One repair pass.** Failed facts go back once. The first version is saved before that, so a slow repair cannot lose the guide.
6. **Probes use a made-up client id and create nothing.** They show an endpoint exists and where sign-in starts. They do not prove the flow works.
7. **Library guides cannot be overwritten by live ones.** A live re-run of a library app gets its own address.
8. **Messages API with a plain loop, not Managed Agents or a framework.** The work is one agent with two read-only tools. The checking has to run in our code, and there is nothing to provision.
9. **A free engine.** Gemini's free tier does not include Google search, so Tavily searches and `lib/safe-fetch.ts` opens pages. The agent reads the same text the quote check later searches. The conversation is sent in full each turn, so a run can switch model at a limit.
10. **The Claude CLI as a local engine.** Anyone with a Claude sign-in can run the project without a key. It is never chosen automatically in production.
