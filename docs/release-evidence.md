# Release evidence

What was checked before this release, and what wasn't.

|              |                                                                                                                                |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------ |
| Date         | 30 December 2026                                                                                                               |
| Code tested  | branch `fix/alumnx-release`, `6f4811c`                                                                    |
| Started from | `63b7cc5`                                                                                                                      |
| Where        | Node 22, Postgres 16, a separate database for tests and one for the build                                                      |
| Model | `gemini-3.1-flash-lite` and `gemini-embedding-001`, through Alumnx's gateway |
| Jobs portal | The real one, through MCP |
| Live site | https://alumnx-assistant-two.vercel.app |

**The main flows work on the live site. The quality of the answers has not been scored yet.**

## Live, on the real model and portal

`npm run smoke` against the live site, with a made-up resume. Every step passed:

- Gives both plan fees, and the quote is in the document section it links to
- "What does the second one include?" is understood as the second plan
- Says it has nothing on refunds
- The chat survives a reload, and another visitor can't open it
- "React jobs in Pune" found one job, and its link opens on alumnx.com
- The same resume as PDF and as Word gives the same skills, years and education
- "Only remote ones" needs no second upload. It found none and said so
- A scanned PDF gets a clear message
- Deleting removes the chat

## On stand-ins

| Check | Result |
|---|---|
| `npm ci`, `npm run typecheck`, `npm run build` | Pass |
| `npm test` | 147 passed, 0 failed |
| `npm run check:claims` | 53 of 53 false claims stopped, 102 of 110 true ones let through |
| The same, on 30 + 30 blind claims, first run | 21 of 30 stopped, 23 of 30 let through. After fixes: 22 and 25 |
| `npm run eval:retrieval`, words only, top five | 29 of 32, 27 of 30, and 38 of 50 unseen |
| `npm run smoke` on stand-ins | All steps pass. One is skipped, because it needs the real model |
| Browser, desktop and phone | Chat, sources, reload during a resume, retry, switching chats, dashboard. No errors |
| Two visitors | Neither can open, rate or see the cost of the other's chat |
| Secrets | None in the built files, the browser code or the git history |
| `npm audit`, packages the app uses | 0 known problems |
| Alumnx's two documents | Unchanged since they were copied |

## Still open

| Check | Why |
|---|---|
| The 40 questions (`npm run eval`) | Stopped partway to save credit, so there is no score |
| Search with Gemini's embeddings (`npm run eval:retrieval:gemini`) | The same |
| The portal's order next to mine (`npm run eval:jobs`) | The same |
| Ratings and labels, checked by hand on the live dashboard | Not done yet |

The older figure of 45 of 50 passages was measured with multilingual-e5-small, an open model. It is not a Gemini result.

## Cost

Tokens are what the gateway reported on the live site. The money is my estimate from Google's price list.

| | Average | Cost |
|---|---|---|
| One call to answer a question (13 calls) | 2,810 in, 104 out | $0.0009, about ₹0.08 |
| One resume match (2 matches) | 1,290 in, 1,300 out | $0.0023, about ₹0.21 |

- The key from the hunt has ₹50 ($0.55) a month, and 30 requests a minute for everyone together. A question takes three or four.
- The daily cap is $0.20, about 160 questions or 30 resumes, so one busy day can't use up the month. Those are from my first estimates, so the real number is a little higher.
- One network can send 80 messages a day, and a resume counts as four. Several judges in one office share that. `IP_UNITS_PER_DAY` changes it.
- The app counts the tokens Google reports for each call. The money is my estimate from the price list.

## Better and worse, on made-up candidates

- **Better:** a React fresher gets the two junior React jobs. The portal stand-in lists senior jobs, a job abroad, a repeat and one with no link next to them.
- **Better:** a post that only says "React Developer, great place to grow" used to hide the near misses worth seeing. Now it is listed separately, without a score.
- **Worse:** four years as an accountant count as four years of experience for a data analyst job. The level score is too kind to someone changing careers.
- **Worse:** a job in the right city and level can pass 60 with only a quarter of the skills.

## Risks

1. The portal's jobs often say little. In one match, three of six jobs shown had too few skills to score.
2. The real model may quote badly and lose good answers to the source check. The 40 questions will show how often.
3. Two real quotes can still be combined into a false sentence.
4. The weights 50, 25, 15 and 10 have not been tested against real choices.
