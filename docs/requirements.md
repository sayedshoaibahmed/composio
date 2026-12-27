# Requirements

Source: "APM Integrations - Take-home Assignment", supplied as text.

## The problem in one paragraph

A provider OAuth app is the registration (client ID, secret, redirect URI, scopes) that a provider such as Google uses to identify whoever asks for access to a user's account. One app serves many users: each user's connection is a separate grant made to that one app. A developer can borrow a platform's app (Composio lists 159 toolkits with one) or register their own (930 more need that). Registering is often quick. Getting it open to strangers can take weeks, and developers tend to discover that late.

## Explicitly required

| # | Requirement | Acceptance |
|---|---|---|
| R1 | Look up an app and get a guide | Search by name or website opens a guide |
| R2 | Say how easy or hard it is | One verdict and the deciding factor at the top |
| R3 | Time and effort, including approval wait | Work and waiting shown separately, with who says so |
| R4 | Requirements and nuances | Prerequisites, scopes, blockers |
| R5 | What an agent can do, where a human takes over | Every step has an owner and a reason |
| R6 | Where to start, what is next, how to get past a blocker | Ordered steps with a visible result, next step marked, blockers with fixes |
| R7 | An agent investigates an unknown app and writes a shareable guide in real time | Works for a name or website outside the library; permanent URL |
| R8 | A few varied apps | Different setup problems, not five similar ones |
| R9 | Agents attempt as much of setup as practical | Real requests to real endpoints, without creating accounts |
| R10 | Clear about tested, sourced and uncertain | Visible per fact |
| R11 | Check a sample against real sources; show what was learned or corrected | Correction log in the product and the verification report |
| R12 | Working link, source repository, short README | See README for status |
| R13 | No credentials in the submission | Secret scan before commit |

## Strongly implied

- A shared guide makes sense without its author present.
- Live generation survives thin documentation, wrong names and apps without OAuth.
- The public endpoint cannot be used to run up a bill or reach private networks.

## Optional, included because cheap

- Markdown version and a copyable brief, so a coding agent can carry out its share.
- Saved step progress in the browser.

## Left out on purpose

- All 100 guides (the brief says not needed), user accounts, guide editing, scheduled re-checks.

## Assumptions

- The reader builds an agent product and may or may not use Composio.
- Registering real apps needs someone's identity and acceptance of terms, so it was not done.
