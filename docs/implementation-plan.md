# Implementation plan

COMPLETED means written. VERIFIED means exercised, with the result in `verification-report.md`.

| Phase | Work | Done by | Depends on | Status |
|---|---|---|---|---|
| 1 | Read brief and Composio docs; toolkit list | Lead, docs reader agent | | VERIFIED |
| 2 | Guide schema and prompts | Lead | 1 | VERIFIED |
| 3 | Research GitHub, Gmail, Slack, LinkedIn, QuickBooks | Five research agents, one file each | 2 | VERIFIED |
| 4 | Safe fetch, quote checks, probes | Lead | 2 | VERIFIED |
| 5 | Agent engine, CLI | Lead | 2 | VERIFIED |
| 6 | Agent engine, Anthropic API | Lead | 2 | COMPLETED, run only against a stand-in server |
| 6b | Agent engine, Gemini free tier | Lead | 2 | COMPLETED, not yet run with a real key |
| 7 | Pages, API route, storage | Lead | 4, 5 | VERIFIED (disk), COMPLETED (Redis) |
| 8 | Live runs and failure cases | Lead | 7 | VERIFIED |
| 9 | Code review and fact checks | Three independent agents | 3, 7 | VERIFIED |
| 10 | Deployment | Needs the owner's accounts | 9 | BLOCKED |

| Risk | Mitigation |
|---|---|
| The agent invents a fact | Quote check in code, labels, repair pass |
| Provider docs need JavaScript | Reported as unreadable, agent looks for another official page |
| Live demo is slow or fails | Progress shown as it happens, time limit, clear errors, library as fallback |
| Public endpoint is abused | Per-visitor, daily and concurrent limits |
| Guides go stale | Dates shown, "Research it again", `npm run verify` |
